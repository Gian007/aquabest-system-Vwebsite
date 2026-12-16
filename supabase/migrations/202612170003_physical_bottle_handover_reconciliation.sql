-- Forward Migration (PREPARED ONLY — NOT APPLIED TO PRODUCTION)
-- Execution Order: After 202612170002_cash_handover_concurrency_and_rbac.sql
-- Purpose (Phase E — Independent Physical Bottle Handover Reconciliation & Custody Separation):
--   1. Create public.bottle_handover_batches to track Staff-to-Station physical bottle handovers independently
--      from Customer-to-Staff surrender:
--      - Separates bottle ownership/custody:
--          * customer_owned_refill   -> NEVER enters station-owned saleable inventory!
--          * station_loan_return     -> updates station inventory ONLY for physically verified good bottles (never nonexistent missing ones)
--          * station_empty_collection -> empty returnable bottles collected during delivery; only verified good bottles restocked
--      - Example: Staff reports 10 collected bottles; Manager physically receives 9 ->
--          * Only 9 verified bottles are processed according to ownership/custody
--          * 1 missing bottle is recorded as a Staff-to-Station unresolved discrepancy
--          * Customer is NOT unfairly charged for a bottle already surrendered to Staff
--   2. Add idempotent RPCs:
--      - public.submit_bottle_handover(...) -> Staff records reported collected bottles + bottle IDs
--      - public.verify_bottle_handover(...) -> Manager independently counts physically received bottles,
--        blocks self-verification, prevents duplicate stock-in via stock_in_applied + command_results
--   3. Align verify_bottle_collection_return RBAC: routine physical bottle verification is Manager-only
--      (Owner monitors inventory & discrepancies without bypassing routine physical handover controls).

BEGIN;

-- 1. Physical Bottle Handover Batches table
CREATE TABLE IF NOT EXISTS public.bottle_handover_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.employees(id),
  staff_name TEXT NOT NULL DEFAULT '',
  submitted_by UUID NOT NULL REFERENCES auth.users(id),
  trip_id UUID REFERENCES public.delivery_trips(id),
  order_id TEXT REFERENCES public.orders(id),
  customer_id UUID REFERENCES public.customers(id),
  business_date DATE NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Manila')::date,
  bottle_ownership TEXT NOT NULL
    CHECK (bottle_ownership IN ('customer_owned_refill', 'station_loan_return', 'station_empty_collection')),
  bottle_type TEXT NOT NULL DEFAULT '5gal_round',
  product_id TEXT REFERENCES public.products(id),
  reported_qty INTEGER NOT NULL CHECK (reported_qty >= 1),
  reported_damaged_qty INTEGER NOT NULL DEFAULT 0 CHECK (reported_damaged_qty >= 0 AND reported_damaged_qty <= reported_qty),
  reported_bottle_ids TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  verified_qty INTEGER CHECK (verified_qty IS NULL OR (verified_qty >= 0 AND verified_qty <= reported_qty)),
  verified_damaged_qty INTEGER CHECK (verified_damaged_qty IS NULL OR verified_damaged_qty >= 0),
  verified_bottle_ids TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  missing_qty INTEGER GENERATED ALWAYS AS (
    CASE WHEN verified_qty IS NULL THEN NULL ELSE GREATEST(0, reported_qty - verified_qty) END
  ) STORED,
  condition_summary TEXT NOT NULL DEFAULT 'Good'
    CHECK (condition_summary IN ('Good', 'Fair', 'Damaged', 'Quarantined', 'Mixed')),
  status TEXT NOT NULL DEFAULT 'Pending'
    CHECK (status IN ('Pending', 'Verified', 'Discrepancy', 'Escalated')),
  staff_note TEXT NOT NULL DEFAULT '',
  verified_by UUID REFERENCES auth.users(id),
  reviewer_name TEXT NOT NULL DEFAULT '',
  verified_at TIMESTAMPTZ,
  discrepancy_note TEXT NOT NULL DEFAULT '',
  stock_in_applied BOOLEAN NOT NULL DEFAULT FALSE,
  stock_in_event_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_bottle_handover_batches_date_status
  ON public.bottle_handover_batches (business_date DESC, status);

CREATE INDEX IF NOT EXISTS idx_bottle_handover_batches_employee
  ON public.bottle_handover_batches (employee_id, created_at DESC);

ALTER TABLE public.bottle_handover_batches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS read_bottle_handover_batches ON public.bottle_handover_batches;
CREATE POLICY read_bottle_handover_batches ON public.bottle_handover_batches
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

REVOKE INSERT, UPDATE, DELETE ON public.bottle_handover_batches FROM public, anon, authenticated;
GRANT SELECT ON public.bottle_handover_batches TO authenticated;

-- 2. Staff submits collected bottles for independent physical station handover verification
CREATE OR REPLACE FUNCTION public.submit_bottle_handover(
  p_key TEXT,
  p_bottle_ownership TEXT,
  p_bottle_type TEXT DEFAULT '5gal_round',
  p_product_id TEXT DEFAULT 'purified_round5',
  p_reported_qty INTEGER DEFAULT 1,
  p_reported_damaged_qty INTEGER DEFAULT 0,
  p_reported_bottle_ids TEXT[] DEFAULT ARRAY[]::TEXT[],
  p_trip_id UUID DEFAULT NULL,
  p_order_id TEXT DEFAULT NULL,
  p_customer_id UUID DEFAULT NULL,
  p_note TEXT DEFAULT ''
)
RETURNS public.bottle_handover_batches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor UUID := auth.uid();
  emp public.employees%rowtype;
  attempt aquabest_internal.command_results%rowtype;
  saved public.bottle_handover_batches%rowtype;
  clean_note TEXT := btrim(coalesce(p_note, ''));
  clean_ids TEXT[] := coalesce(p_reported_bottle_ids, ARRAY[]::TEXT[]);
  manila_today DATE := (now() AT TIME ZONE 'Asia/Manila')::date;
  args JSONB := jsonb_build_object(
    'ownership', p_bottle_ownership,
    'type', p_bottle_type,
    'product_id', p_product_id,
    'reported_qty', p_reported_qty,
    'damaged_qty', p_reported_damaged_qty,
    'trip_id', p_trip_id,
    'order_id', p_order_id
  );
BEGIN
  SELECT * INTO emp
  FROM public.employees
  WHERE auth_user_id = actor AND status = 'active' AND role = 'staff'
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only an active Staff account may submit a collected bottle handover.' USING ERRCODE = '42501';
  END IF;

  IF coalesce(length(p_key), 0) NOT BETWEEN 1 AND 128 THEN
    RAISE EXCEPTION 'Valid idempotency key required.';
  END IF;
  IF p_bottle_ownership NOT IN ('customer_owned_refill', 'station_loan_return', 'station_empty_collection') THEN
    RAISE EXCEPTION 'Invalid bottle ownership classification.';
  END IF;
  IF p_reported_qty IS NULL OR p_reported_qty < 1 OR p_reported_qty > 500 THEN
    RAISE EXCEPTION 'Reported bottle quantity must be between 1 and 500.';
  END IF;
  IF coalesce(p_reported_damaged_qty, 0) < 0 OR coalesce(p_reported_damaged_qty, 0) > p_reported_qty THEN
    RAISE EXCEPTION 'Damaged bottle count cannot exceed reported quantity.';
  END IF;
  IF char_length(clean_note) > 500 THEN
    RAISE EXCEPTION 'Handover note must be 500 characters or fewer.';
  END IF;

  INSERT INTO aquabest_internal.command_results(actor_id, operation, request_key, request)
  VALUES (actor, 'bottle_handover_submit', p_key, args)
  ON CONFLICT DO NOTHING;

  SELECT * INTO STRICT attempt
  FROM aquabest_internal.command_results
  WHERE actor_id = actor AND operation = 'bottle_handover_submit' AND request_key = p_key
  FOR UPDATE;

  IF attempt.request IS DISTINCT FROM args THEN
    RAISE EXCEPTION 'Handover request key already used with different details.';
  END IF;
  IF attempt.result IS NOT NULL THEN
    RETURN jsonb_populate_record(NULL::public.bottle_handover_batches, attempt.result);
  END IF;

  INSERT INTO public.bottle_handover_batches(
    employee_id, staff_name, submitted_by, trip_id, order_id, customer_id,
    business_date, bottle_ownership, bottle_type, product_id,
    reported_qty, reported_damaged_qty, reported_bottle_ids,
    condition_summary, status, staff_note
  )
  VALUES (
    emp.id, emp.full_name, actor, p_trip_id, nullif(btrim(coalesce(p_order_id, '')), ''), p_customer_id,
    manila_today, p_bottle_ownership, coalesce(nullif(btrim(p_bottle_type), ''), '5gal_round'),
    nullif(btrim(coalesce(p_product_id, '')), ''),
    p_reported_qty, coalesce(p_reported_damaged_qty, 0), clean_ids,
    CASE WHEN coalesce(p_reported_damaged_qty, 0) > 0 THEN 'Mixed' ELSE 'Good' END,
    'Pending', clean_note
  )
  RETURNING * INTO saved;

  INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
  VALUES (
    actor, emp.full_name, 'staff', 'Operations', 'bottle_handover', saved.id::text, 'bottle_handover_submitted',
    jsonb_build_object(
      'assigned_employee_id', emp.id,
      'order_id', saved.order_id,
      'trip_id', saved.trip_id,
      'bottle_ownership', saved.bottle_ownership,
      'bottle_type', saved.bottle_type,
      'reported_qty', saved.reported_qty,
      'reported_damaged_qty', saved.reported_damaged_qty,
      'reported_bottle_ids', saved.reported_bottle_ids
    )
  );

  UPDATE aquabest_internal.command_results
  SET result = to_jsonb(saved)
  WHERE actor_id = actor AND operation = 'bottle_handover_submit' AND request_key = p_key;

  RETURN saved;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_bottle_handover(TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER, TEXT[], UUID, TEXT, UUID, TEXT) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_bottle_handover(TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER, TEXT[], UUID, TEXT, UUID, TEXT) TO authenticated;

-- 3. Manager independently counts & verifies physically received bottles
--    * Customer-owned bottles NEVER become station-owned saleable inventory.
--    * Missing bottles are tracked strictly as Staff-to-Station discrepancies (never stocked in, never charged to customer).
--    * Damaged bottles are quarantined and NEVER added to good saleable inventory.
CREATE OR REPLACE FUNCTION public.verify_bottle_handover(
  p_key TEXT,
  p_batch_id UUID,
  p_verified_qty INTEGER,
  p_verified_damaged_qty INTEGER DEFAULT 0,
  p_verified_bottle_ids TEXT[] DEFAULT ARRAY[]::TEXT[],
  p_note TEXT DEFAULT '',
  p_report_discrepancy BOOLEAN DEFAULT FALSE
)
RETURNS public.bottle_handover_batches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor UUID := auth.uid();
  reviewer public.employees%rowtype;
  batch public.bottle_handover_batches%rowtype;
  attempt aquabest_internal.command_results%rowtype;
  clean_note TEXT := btrim(coalesce(p_note, ''));
  clean_ids TEXT[] := coalesce(p_verified_bottle_ids, ARRAY[]::TEXT[]);
  missing_count INTEGER;
  good_received INTEGER;
  next_status TEXT;
  stock_applied BOOLEAN := FALSE;
  args JSONB := jsonb_build_object(
    'batch_id', p_batch_id,
    'verified_qty', p_verified_qty,
    'verified_damaged_qty', p_verified_damaged_qty,
    'note', clean_note,
    'report_discrepancy', coalesce(p_report_discrepancy, false)
  );
BEGIN
  SELECT * INTO reviewer
  FROM public.employees
  WHERE auth_user_id = actor AND status = 'active' AND role = 'manager'
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only an active Manager account may verify physical bottle handovers.' USING ERRCODE = '42501';
  END IF;

  IF coalesce(length(p_key), 0) NOT BETWEEN 1 AND 128 THEN
    RAISE EXCEPTION 'Valid verification idempotency key required.';
  END IF;

  INSERT INTO aquabest_internal.command_results(actor_id, operation, request_key, request)
  VALUES (actor, 'bottle_handover_verify', p_key, args)
  ON CONFLICT DO NOTHING;

  SELECT * INTO STRICT attempt
  FROM aquabest_internal.command_results
  WHERE actor_id = actor AND operation = 'bottle_handover_verify' AND request_key = p_key
  FOR UPDATE;

  IF attempt.request IS DISTINCT FROM args THEN
    RAISE EXCEPTION 'Verification key already used with different values.';
  END IF;
  IF attempt.result IS NOT NULL THEN
    RETURN jsonb_populate_record(NULL::public.bottle_handover_batches, attempt.result);
  END IF;

  SELECT * INTO STRICT batch FROM public.bottle_handover_batches WHERE id = p_batch_id FOR UPDATE;

  IF batch.employee_id = reviewer.id OR batch.submitted_by = actor THEN
    RAISE EXCEPTION 'Independent Manager confirmation is required; you cannot verify your own bottle handover.' USING ERRCODE = '42501';
  END IF;

  IF batch.status = 'Verified' THEN
    RAISE EXCEPTION 'This bottle handover is already verified.';
  END IF;

  IF p_verified_qty IS NULL OR p_verified_qty < 0 OR p_verified_qty > batch.reported_qty THEN
    RAISE EXCEPTION 'Physically verified bottle count must be between 0 and reported quantity (%).', batch.reported_qty;
  END IF;

  IF coalesce(p_verified_damaged_qty, 0) < 0 OR coalesce(p_verified_damaged_qty, 0) > p_verified_qty THEN
    RAISE EXCEPTION 'Damaged count cannot exceed physically received bottles (%).', p_verified_qty;
  END IF;

  IF char_length(clean_note) > 500 THEN
    RAISE EXCEPTION 'Verification note must be 500 characters or fewer.';
  END IF;

  missing_count := batch.reported_qty - p_verified_qty;
  good_received := GREATEST(0, p_verified_qty - coalesce(p_verified_damaged_qty, 0));
  next_status := CASE
    WHEN coalesce(p_report_discrepancy, false) OR missing_count > 0 OR coalesce(p_verified_damaged_qty, 0) > 0 THEN 'Discrepancy'
    ELSE 'Verified'
  END;

  IF next_status = 'Discrepancy' AND clean_note = '' THEN
    RAISE EXCEPTION 'Document the missing or damaged bottle discrepancy (% missing, % damaged) before saving.',
      missing_count, coalesce(p_verified_damaged_qty, 0);
  END IF;

  -- Stock in ONLY verified GOOD station-owned returned bottles, strictly ONCE (never customer-owned, never missing, never damaged)
  IF NOT batch.stock_in_applied
     AND good_received > 0
     AND batch.bottle_ownership IN ('station_loan_return', 'station_empty_collection')
     AND batch.product_id IS NOT NULL THEN
    PERFORM public.record_stock_movement_v2(
      'bottle-handover:' || batch.id::text,
      batch.product_id,
      'IN',
      good_received,
      'Verified physical bottle handover (' || batch.bottle_ownership || ') — ' || batch.staff_name
    );
    stock_applied := TRUE;
  ELSE
    stock_applied := batch.stock_in_applied;
  END IF;

  UPDATE public.bottle_handover_batches
  SET verified_qty = p_verified_qty,
      verified_damaged_qty = coalesce(p_verified_damaged_qty, 0),
      verified_bottle_ids = CASE WHEN array_length(clean_ids, 1) > 0 THEN clean_ids ELSE verified_bottle_ids END,
      condition_summary = CASE
        WHEN coalesce(p_verified_damaged_qty, 0) = p_verified_qty AND p_verified_qty > 0 THEN 'Quarantined'
        WHEN coalesce(p_verified_damaged_qty, 0) > 0 THEN 'Mixed'
        ELSE 'Good'
      END,
      status = next_status,
      verified_by = actor,
      reviewer_name = reviewer.full_name,
      verified_at = now(),
      discrepancy_note = clean_note,
      stock_in_applied = stock_applied,
      stock_in_event_id = CASE WHEN stock_applied THEN coalesce(stock_in_event_id, 'bottle-handover:' || batch.id::text) ELSE stock_in_event_id END,
      updated_at = now()
  WHERE id = batch.id
  RETURNING * INTO batch;

  INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
  VALUES (
    actor, reviewer.full_name, 'manager', 'Operations', 'bottle_handover', batch.id::text,
    CASE WHEN next_status = 'Verified' THEN 'bottle_handover_verified' ELSE 'bottle_handover_discrepancy' END,
    jsonb_build_object(
      'assigned_employee_id', batch.employee_id,
      'staff_name', batch.staff_name,
      'bottle_ownership', batch.bottle_ownership,
      'bottle_type', batch.bottle_type,
      'reported_qty', batch.reported_qty,
      'verified_qty', batch.verified_qty,
      'good_restocked_qty', good_received,
      'damaged_qty', batch.verified_damaged_qty,
      'missing_qty', missing_count,
      'stock_in_applied', stock_applied,
      'customer_charged', false,
      'note', clean_note
    )
  );

  UPDATE aquabest_internal.command_results
  SET result = to_jsonb(batch)
  WHERE actor_id = actor AND operation = 'bottle_handover_verify' AND request_key = p_key;

  RETURN batch;
END;
$$;

REVOKE ALL ON FUNCTION public.verify_bottle_handover(TEXT, UUID, INTEGER, INTEGER, TEXT[], TEXT, BOOLEAN) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_bottle_handover(TEXT, UUID, INTEGER, INTEGER, TEXT[], TEXT, BOOLEAN) TO authenticated;

-- 4. Phase E5: Align verify_bottle_collection_return to Manager-only routine physical verification
CREATE OR REPLACE FUNCTION public.verify_bottle_collection_return(
  p_task_id TEXT,
  p_returned_qty INTEGER,
  p_shortage_note TEXT DEFAULT '',
  p_event_id TEXT DEFAULT NULL,
  p_verified_by TEXT DEFAULT 'Manager'
)
RETURNS public.bottle_collection_tasks
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  supervisor public.employees%rowtype;
  saved public.bottle_collection_tasks%rowtype;
  attempt aquabest_internal.command_results%rowtype;
  args JSONB := jsonb_build_array(p_task_id, p_returned_qty, p_shortage_note);
BEGIN
  SELECT * INTO supervisor
  FROM public.employees
  WHERE auth_user_id = auth.uid()
    AND role = 'manager'
    AND status = 'active'
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active Manager account required for physical bottle return verification.' USING ERRCODE = '42501';
  END IF;

  IF coalesce(length(p_event_id), 0) NOT BETWEEN 1 AND 110
     OR p_returned_qty IS NULL
     OR p_returned_qty < 0
     OR length(coalesce(p_shortage_note, '')) > 500 THEN
    RAISE EXCEPTION 'Enter a valid return count and reason';
  END IF;

  INSERT INTO aquabest_internal.command_results(actor_id, operation, request_key, request)
  VALUES (auth.uid(), 'bottle_return', p_event_id, args)
  ON CONFLICT DO NOTHING;

  SELECT * INTO STRICT attempt
  FROM aquabest_internal.command_results
  WHERE actor_id = auth.uid() AND operation = 'bottle_return' AND request_key = p_event_id
  FOR UPDATE;

  IF attempt.request IS DISTINCT FROM args THEN
    RAISE EXCEPTION 'Return request already used';
  END IF;
  IF attempt.result IS NOT NULL THEN
    RETURN jsonb_populate_record(NULL::public.bottle_collection_tasks, attempt.result);
  END IF;

  SELECT * INTO STRICT saved FROM public.bottle_collection_tasks WHERE id = p_task_id FOR UPDATE;
  IF saved.return_history @> jsonb_build_array(jsonb_build_object('eventId', p_event_id)) THEN
    RAISE EXCEPTION 'This return was already recorded by another reviewer';
  END IF;
  IF saved.status NOT IN ('Queued', 'In Progress', 'Partial Return') OR p_returned_qty > saved.remaining_qty THEN
    RAISE EXCEPTION 'Return exceeds the outstanding collection or the collection is closed';
  END IF;

  IF p_returned_qty > 0 THEN
    PERFORM 1 FROM public.customers WHERE id = saved.customer_id AND active FOR NO KEY UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Link this return to an active customer before restocking';
    END IF;
    IF p_returned_qty > aquabest_internal.order_bottle_balance(saved.customer_id) THEN
      RAISE EXCEPTION 'Return exceeds this customer''s outstanding order bottle loans';
    END IF;
    PERFORM public.record_stock_movement_v2('bottle-return:' || p_event_id, saved.product_id, 'IN',
      p_returned_qty, 'Verified return ' || saved.id);
  END IF;

  UPDATE public.bottle_collection_tasks
  SET returned_qty = returned_qty + p_returned_qty,
      remaining_qty = remaining_qty - p_returned_qty,
      status = CASE WHEN remaining_qty = p_returned_qty THEN 'Completed' ELSE 'Partial Return' END,
      shortage_note = coalesce(nullif(trim(p_shortage_note), ''), shortage_note),
      stock_in_event_id = p_event_id,
      verified_by = supervisor.full_name,
      verified_at = now(),
      updated_at = now(),
      return_history = return_history || jsonb_build_array(jsonb_build_object(
        'eventId', p_event_id,
        'returnedQty', p_returned_qty,
        'remainingAfter', remaining_qty - p_returned_qty,
        'shortageNote', p_shortage_note,
        'verifiedBy', supervisor.full_name,
        'verifiedAt', now()
      ))
  WHERE id = saved.id
  RETURNING * INTO saved;

  INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
  VALUES (
    auth.uid(), supervisor.full_name, supervisor.role, 'Operations', 'bottle_collection', saved.id,
    'bottle_return_verified',
    jsonb_build_object('returned_qty', p_returned_qty, 'remaining_qty', saved.remaining_qty)
  );

  UPDATE aquabest_internal.command_results
  SET result = to_jsonb(saved)
  WHERE actor_id = auth.uid() AND operation = 'bottle_return' AND request_key = p_event_id;

  RETURN saved;
END;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
