-- Forward Migration (PREPARED ONLY — NOT APPLIED TO PRODUCTION)
-- Execution Order: After 202612160005_eod_rollover_and_staff_activity_history.sql
-- Purpose (PART 5 — Automated Cash Remittance & Grouped Physical Handover Verification):
--   1. Create public.cash_handover_batches header table grouping order-level cash remittances by
--      (employee_id, trip_id, business_date) while maintaining 100% backward compatibility with
--      existing public.cash_remittances rows.
--   2. Add additive batch_id column on public.cash_remittances.
--   3. Upgrade public.record_delivery_outcome_v2 so successful deliveries with actual cash collected > 0
--      AUTOMATICALLY generate the order-level cash_remittances record + link it to the employee/trip/day
--      cash_handover_batches record atomically (idempotent — zero duplicates, zero false remittances when
--      cash = 0, and exact remaining cash ONLY for Partially Paid down-payment orders).
--   4. Add public.verify_cash_handover_batch(p_batch_id, p_counted_cents, p_note, p_report_discrepancy)
--      so Manager confirms physical cash receipt per grouped handover, automatically detects variances,
--      requires a reason on discrepancy, preserves all individual order records, and logs an audit event.

BEGIN;

-- 1. Grouped Cash Handover Batches table (additive header over public.cash_remittances)
CREATE TABLE IF NOT EXISTS public.cash_handover_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.employees(id),
  staff_name TEXT NOT NULL DEFAULT '',
  trip_id UUID REFERENCES public.delivery_trips(id),
  business_date DATE NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Manila')::date,
  expected_cash_cents INTEGER NOT NULL DEFAULT 0 CHECK (expected_cash_cents >= 0),
  counted_cash_cents INTEGER CHECK (counted_cash_cents IS NULL OR counted_cash_cents >= 0),
  difference_cents INTEGER GENERATED ALWAYS AS (
    CASE WHEN counted_cash_cents IS NULL THEN NULL ELSE counted_cash_cents - expected_cash_cents END
  ) STORED,
  order_count INTEGER NOT NULL DEFAULT 0 CHECK (order_count >= 0),
  status TEXT NOT NULL DEFAULT 'Pending'
    CHECK (status IN ('Pending', 'Verified', 'Discrepancy', 'Correction Requested', 'Escalated')),
  verified_by UUID REFERENCES auth.users(id),
  reviewer_name TEXT NOT NULL DEFAULT '',
  verified_at TIMESTAMPTZ,
  review_note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One active handover batch per (employee, trip or daily non-trip bucket, business_date)
CREATE UNIQUE INDEX IF NOT EXISTS idx_cash_handover_batches_emp_trip_day
  ON public.cash_handover_batches (employee_id, coalesce(trip_id, '00000000-0000-0000-0000-000000000000'::uuid), business_date);

CREATE INDEX IF NOT EXISTS idx_cash_handover_batches_date_status
  ON public.cash_handover_batches (business_date DESC, status);

ALTER TABLE public.cash_handover_batches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS read_cash_handover_batches ON public.cash_handover_batches;
CREATE POLICY read_cash_handover_batches ON public.cash_handover_batches
  FOR SELECT TO authenticated
  USING (
    public.aquabest_role() IN ('owner', 'manager')
    OR (
      public.aquabest_role() = 'staff'
      AND employee_id IN (
        SELECT e.id FROM public.employees e WHERE e.auth_user_id = (SELECT auth.uid()) AND e.status = 'active'
      )
    )
  );

REVOKE INSERT, UPDATE, DELETE ON public.cash_handover_batches FROM public, anon, authenticated;
GRANT SELECT ON public.cash_handover_batches TO authenticated;

-- 2. Link existing order-level public.cash_remittances rows to cash_handover_batches
ALTER TABLE public.cash_remittances
  ADD COLUMN IF NOT EXISTS batch_id UUID REFERENCES public.cash_handover_batches(id);

CREATE INDEX IF NOT EXISTS idx_cash_remittances_batch_id
  ON public.cash_remittances (batch_id)
  WHERE batch_id IS NOT NULL;

-- 3. Internal helper to upsert/refresh a grouped cash handover batch from order-level remittances
CREATE OR REPLACE FUNCTION aquabest_internal.ensure_auto_cash_remittance(
  p_order_id TEXT,
  p_employee public.employees,
  p_trip_id UUID,
  p_cash_cents INTEGER,
  p_actor UUID
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  manila_today DATE := (now() AT TIME ZONE 'Asia/Manila')::date;
  batch_row public.cash_handover_batches%rowtype;
  remit_row public.cash_remittances%rowtype;
  receipt_row public.payments%rowtype;
  trip_key UUID := coalesce(p_trip_id, '00000000-0000-0000-0000-000000000000'::uuid);
BEGIN
  IF coalesce(p_cash_cents, 0) <= 0 THEN
    RETURN NULL;
  END IF;

  -- Idempotency: if order-level remittance already exists, do not duplicate
  SELECT * INTO remit_row FROM public.cash_remittances WHERE order_id = p_order_id;
  IF FOUND THEN
    RETURN remit_row.id;
  END IF;

  -- Lock or create employee/trip/date handover batch
  SELECT * INTO batch_row
  FROM public.cash_handover_batches
  WHERE employee_id = p_employee.id
    AND coalesce(trip_id, '00000000-0000-0000-0000-000000000000'::uuid) = trip_key
    AND business_date = manila_today
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.cash_handover_batches(
      employee_id, staff_name, trip_id, business_date, expected_cash_cents, order_count, status
    )
    VALUES (
      p_employee.id, p_employee.full_name, p_trip_id, manila_today, 0, 0, 'Pending'
    )
    RETURNING * INTO batch_row;
  END IF;

  INSERT INTO public.cash_remittances(
    order_id, trip_id, batch_id, employee_id, staff_name, submitted_by,
    expected_cash_cents, staff_declared_cash_cents, status, business_date
  )
  VALUES (
    p_order_id, p_trip_id, batch_row.id, p_employee.id, p_employee.full_name, p_actor,
    p_cash_cents, p_cash_cents, 'Pending', manila_today
  )
  ON CONFLICT (order_id) WHERE order_id IS NOT NULL DO NOTHING
  RETURNING * INTO remit_row;

  IF remit_row.id IS NULL THEN
    SELECT * INTO remit_row FROM public.cash_remittances WHERE order_id = p_order_id;
    RETURN remit_row.id;
  END IF;

  SELECT * INTO receipt_row FROM public.payments WHERE order_id = p_order_id LIMIT 1;
  IF FOUND THEN
    INSERT INTO public.remittance_payments(payment_id, remittance_id, amount_cents)
    VALUES (receipt_row.id, remit_row.id, p_cash_cents)
    ON CONFLICT (payment_id) DO NOTHING;
  END IF;

  -- Recompute grouped batch totals from linked order-level remittances
  UPDATE public.cash_handover_batches b
  SET expected_cash_cents = (
        SELECT coalesce(sum(r.expected_cash_cents), 0)
        FROM public.cash_remittances r
        WHERE r.batch_id = b.id
      ),
      order_count = (
        SELECT count(*)::integer
        FROM public.cash_remittances r
        WHERE r.batch_id = b.id
      ),
      status = CASE WHEN b.status = 'Verified' THEN 'Pending' ELSE b.status END,
      updated_at = now()
  WHERE b.id = batch_row.id;

  INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
  VALUES (
    p_actor, p_employee.full_name, p_employee.role, 'Cash', 'remittance', remit_row.id::text,
    'handover_auto_recorded',
    jsonb_build_object(
      'order_id', p_order_id,
      'trip_id', p_trip_id,
      'batch_id', batch_row.id,
      'cash_cents', p_cash_cents,
      'assigned_employee_id', p_employee.id
    )
  );

  RETURN remit_row.id;
END;
$$;

REVOKE ALL ON FUNCTION aquabest_internal.ensure_auto_cash_remittance(TEXT, public.employees, UUID, INTEGER, UUID) FROM public, anon, authenticated;

-- 4. Upgrade record_delivery_outcome_v2 to auto-generate cash remittance & grouped handover on delivery
CREATE OR REPLACE FUNCTION public.record_delivery_outcome_v2(
  p_key TEXT,
  p_order_id TEXT,
  p_result TEXT,
  p_delivered INTEGER,
  p_cash INTEGER,
  p_proof TEXT,
  p_note TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor UUID := auth.uid();
  employee public.employees%rowtype;
  target public.orders%rowtype;
  stop public.trip_stops%rowtype;
  has_stop BOOLEAN := false;
  previous aquabest_internal.command_results%rowtype;
  request JSONB := jsonb_build_array(p_order_id, p_result, p_delivered, p_cash, p_proof, p_note);
  answer JSONB;
  expected BIGINT;
  expected_cash INTEGER := 0;
  method_key TEXT;
  auto_remit_id UUID := NULL;
BEGIN
  SELECT * INTO employee
  FROM public.employees
  WHERE auth_user_id = actor AND status = 'active' AND role IN ('staff', 'manager')
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active assigned employee account required' USING ERRCODE = '42501';
  END IF;

  IF coalesce(length(p_key), 0) NOT BETWEEN 1 AND 128
     OR p_result IS NULL
     OR p_result NOT IN ('delivered', 'failed')
     OR length(coalesce(p_note, '')) > 1500 THEN
    RAISE EXCEPTION 'Invalid delivery outcome';
  END IF;

  INSERT INTO aquabest_internal.command_results(actor_id, operation, request_key, request)
  VALUES (actor, 'delivery_outcome', p_key, request)
  ON CONFLICT DO NOTHING;

  SELECT * INTO STRICT previous
  FROM aquabest_internal.command_results
  WHERE actor_id = actor AND operation = 'delivery_outcome' AND request_key = p_key
  FOR UPDATE;

  IF previous.request IS DISTINCT FROM request THEN
    RAISE EXCEPTION 'Delivery request key already used with different details';
  END IF;
  IF previous.result IS NOT NULL THEN
    RETURN previous.result;
  END IF;

  SELECT * INTO STRICT target FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF target.status <> 'Out for Delivery'
     OR (employee.role = 'staff' AND target.assigned_employee_id IS DISTINCT FROM employee.id) THEN
    RAISE EXCEPTION 'Delivery is no longer assigned to your active trip' USING ERRCODE = '42501';
  END IF;

  SELECT s.* INTO stop
  FROM public.trip_stops s
  JOIN public.delivery_trips t ON t.id = s.trip_id
  WHERE s.order_id = p_order_id
    AND s.stop_status = 'out_for_delivery'
    AND (t.assigned_employee_id = employee.id OR employee.role = 'manager')
  ORDER BY s.created_at DESC
  LIMIT 1
  FOR UPDATE OF s;
  has_stop := FOUND;

  IF p_result = 'delivered' THEN
    method_key := lower(btrim(coalesce(target.payment_method, 'cash')));

    IF NOT aquabest_internal.is_order_payment_eligible(target) THEN
      RAISE EXCEPTION 'Electronic payment must be verified before confirming delivery for order %.', p_order_id;
    END IF;

    SELECT sum(quantity) INTO expected FROM public.order_items WHERE order_id = p_order_id;
    IF expected IS NULL OR p_delivered IS DISTINCT FROM expected::integer THEN
      RAISE EXCEPTION 'Reconcile the delivery count (expected %, received %)', coalesce(expected, 0), coalesce(p_delivered, 0);
    END IF;

    IF p_proof IS NULL OR p_proof NOT LIKE 'proofs/' || actor::text || '/%' THEN
      RAISE EXCEPTION 'Upload the assigned delivery proof';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'delivery-proofs' AND o.name = p_proof
    ) THEN
      RAISE EXCEPTION 'Proof upload has not been acknowledged';
    END IF;

    IF target.payment_status = 'Paid' THEN
      expected_cash := 0;
    ELSIF target.payment_status = 'Partially Paid' THEN
      expected_cash := GREATEST(0, target.total_cents - coalesce(target.amount_paid_cents, 0));
    ELSIF method_key = 'cash' THEN
      expected_cash := GREATEST(0, target.total_cents - coalesce(target.amount_paid_cents, 0));
    ELSE
      RAISE EXCEPTION 'Electronic payment is not verified. Delivery cannot be completed.';
    END IF;

    IF p_cash IS NULL OR p_cash <> expected_cash THEN
      RAISE EXCEPTION 'Reconcile cash before closing this stop (expected % cents, submitted % cents).',
        expected_cash, coalesce(p_cash, -1);
    END IF;

    IF expected_cash > 0 THEN
      UPDATE public.payments
      SET status = 'Paid',
          verified_by = coalesce(verified_by, actor),
          verified_at = coalesce(verified_at, now())
      WHERE order_id = p_order_id
        AND status NOT IN ('Paid', 'Refunded', 'Rejected');

      UPDATE public.orders
      SET status = 'Delivered',
          payment_status = 'Paid',
          amount_paid_cents = target.total_cents,
          remaining_balance_cents = 0,
          actual_delivered_qty = p_delivered,
          actual_cash_collected_cents = p_cash,
          proof_photo_path = p_proof,
          notes = CASE WHEN nullif(btrim(coalesce(p_note, '')), '') IS NOT NULL THEN p_note ELSE notes END,
          completed_at = now(),
          updated_at = now()
      WHERE id = p_order_id;

      -- Automatically generate order-level cash remittance & update grouped employee/trip batch
      auto_remit_id := aquabest_internal.ensure_auto_cash_remittance(
        p_order_id, employee, CASE WHEN has_stop THEN stop.trip_id ELSE NULL END, p_cash, actor
      );
    ELSE
      UPDATE public.orders
      SET status = 'Delivered',
          actual_delivered_qty = p_delivered,
          actual_cash_collected_cents = 0,
          proof_photo_path = p_proof,
          notes = CASE WHEN nullif(btrim(coalesce(p_note, '')), '') IS NOT NULL THEN p_note ELSE notes END,
          completed_at = now(),
          updated_at = now()
      WHERE id = p_order_id;
    END IF;

    IF has_stop THEN
      UPDATE public.trip_stops
      SET stop_status = 'delivered',
          actual_delivered_qty = p_delivered,
          actual_empties_collected = target.actual_empties_collected,
          actual_cash_collected_cents = p_cash,
          proof_photo_path = p_proof,
          remarks = coalesce(p_note, ''),
          completed_at = now(),
          updated_at = now()
      WHERE id = stop.id;
    END IF;
  ELSE
    IF nullif(btrim(p_note), '') IS NULL THEN
      RAISE EXCEPTION 'Enter the reason for the unsuccessful visit';
    END IF;
    UPDATE public.orders
    SET status = 'Ready',
        staff_task_kind = NULL,
        assigned_employee_id = NULL,
        assigned_staff = 'Unassigned',
        updated_at = now()
    WHERE id = p_order_id;

    IF has_stop THEN
      UPDATE public.trip_stops
      SET stop_status = 'failed',
          remarks = p_note,
          completed_at = now(),
          updated_at = now()
      WHERE id = stop.id;
    END IF;
  END IF;

  INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
  VALUES (
    actor, employee.full_name, employee.role, 'Operations', 'order', p_order_id,
    'delivery_' || p_result,
    jsonb_build_object(
      'trip_id', CASE WHEN has_stop THEN stop.trip_id ELSE NULL END,
      'stop_id', CASE WHEN has_stop THEN stop.id ELSE NULL END,
      'cash_cents', coalesce(p_cash, 0),
      'expected_cash_cents', expected_cash,
      'remittance_id', auto_remit_id,
      'assigned_employee_id', employee.id,
      'note', coalesce(p_note, '')
    )
  );

  answer := jsonb_build_object(
    'order_id', p_order_id,
    'stop_id', CASE WHEN has_stop THEN stop.id ELSE NULL END,
    'status', p_result,
    'cash_collected_cents', coalesce(p_cash, 0),
    'remittance_id', auto_remit_id
  );

  UPDATE aquabest_internal.command_results
  SET result = answer
  WHERE actor_id = actor AND operation = 'delivery_outcome' AND request_key = p_key;

  RETURN answer;
END;
$$;

REVOKE ALL ON FUNCTION public.record_delivery_outcome_v2(TEXT, TEXT, TEXT, INTEGER, INTEGER, TEXT, TEXT) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_delivery_outcome_v2(TEXT, TEXT, TEXT, INTEGER, INTEGER, TEXT, TEXT) TO authenticated;

-- 5. Manager Grouped Physical Cash Handover Verification RPC (PART 5.2 Step 4)
CREATE OR REPLACE FUNCTION public.verify_cash_handover_batch(
  p_batch_id UUID,
  p_counted_cents INTEGER,
  p_note TEXT DEFAULT '',
  p_report_discrepancy BOOLEAN DEFAULT FALSE
)
RETURNS public.cash_handover_batches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor UUID := auth.uid();
  reviewer public.employees%rowtype;
  batch public.cash_handover_batches%rowtype;
  expected_sum INTEGER;
  diff_cents INTEGER;
  clean_note TEXT := btrim(coalesce(p_note, ''));
  next_status TEXT;
BEGIN
  SELECT * INTO reviewer
  FROM public.employees
  WHERE auth_user_id = actor AND status = 'active' AND role = 'manager'
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only an active Manager account may confirm physical cash handovers.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO STRICT batch FROM public.cash_handover_batches WHERE id = p_batch_id FOR UPDATE;

  IF batch.employee_id = reviewer.id THEN
    RAISE EXCEPTION 'Independent Manager confirmation is required; you cannot verify your own cash handover.' USING ERRCODE = '42501';
  END IF;

  IF p_counted_cents IS NULL OR p_counted_cents < 0 OR char_length(clean_note) > 500 THEN
    RAISE EXCEPTION 'Enter the physically counted cash amount (0 or higher) and an optional note up to 500 characters.';
  END IF;

  SELECT coalesce(sum(r.expected_cash_cents), 0)::integer
  INTO expected_sum
  FROM public.cash_remittances r
  WHERE r.batch_id = batch.id;

  IF expected_sum <= 0 THEN
    RAISE EXCEPTION 'This handover batch has no linked cash remittance orders.';
  END IF;

  diff_cents := p_counted_cents - expected_sum;
  next_status := CASE
    WHEN coalesce(p_report_discrepancy, false) OR diff_cents <> 0 THEN 'Discrepancy'
    ELSE 'Verified'
  END;

  IF next_status = 'Discrepancy' AND clean_note = '' THEN
    RAISE EXCEPTION 'A documented reason is required when reporting a cash discrepancy (difference: % cents).', diff_cents;
  END IF;

  IF batch.status = 'Verified' THEN
    RAISE EXCEPTION 'This cash handover batch is already verified. Use a financial adjustment for corrections.';
  END IF;

  UPDATE public.cash_handover_batches
  SET expected_cash_cents = expected_sum,
      counted_cash_cents = p_counted_cents,
      status = next_status,
      verified_by = actor,
      reviewer_name = reviewer.full_name,
      verified_at = now(),
      review_note = clean_note,
      updated_at = now()
  WHERE id = batch.id
  RETURNING * INTO batch;

  -- Synchronize linked order-level remittances while preserving every individual transaction record
  UPDATE public.cash_remittances
  SET status = next_status,
      remitted_cash_cents = CASE WHEN next_status = 'Verified' THEN expected_cash_cents ELSE remitted_cash_cents END,
      verified_by = actor,
      reviewer_name = reviewer.full_name,
      verified_at = now(),
      review_note = clean_note
  WHERE batch_id = batch.id;

  INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
  VALUES (
    actor, reviewer.full_name, 'manager', 'Cash', 'cash_handover_batch', batch.id::text,
    CASE WHEN next_status = 'Verified' THEN 'cash_handover_verified' ELSE 'cash_handover_discrepancy' END,
    jsonb_build_object(
      'batch_id', batch.id,
      'employee_id', batch.employee_id,
      'staff_name', batch.staff_name,
      'trip_id', batch.trip_id,
      'business_date', batch.business_date,
      'order_count', batch.order_count,
      'expected_cash_cents', expected_sum,
      'counted_cash_cents', p_counted_cents,
      'difference_cents', diff_cents,
      'status', next_status,
      'reason', clean_note
    )
  );

  RETURN batch;
END;
$$;

REVOKE ALL ON FUNCTION public.verify_cash_handover_batch(UUID, INTEGER, TEXT, BOOLEAN) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_cash_handover_batch(UUID, INTEGER, TEXT, BOOLEAN) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;

