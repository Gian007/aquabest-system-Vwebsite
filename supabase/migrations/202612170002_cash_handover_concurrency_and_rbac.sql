-- Forward Migration (PREPARED ONLY — NOT APPLIED TO PRODUCTION)
-- Execution Order: After 202612170001_eod_security_and_activity_history_hardening.sql
-- Purpose (Phase A & Phase D — Race-Safe Cash Handover Batching, Late-Collection Audit Preservation & RBAC):
--   1. Add batch_sequence to public.cash_handover_batches so an already-Verified / Discrepancy / Escalated
--      handover batch is NEVER silently overwritten or reverted to 'Pending' if a late delivery arrives on the
--      same employee/trip/day. Instead, a fresh open batch (batch_sequence + 1) is opened cleanly.
--   2. Replace select-then-insert race in aquabest_internal.ensure_auto_cash_remittance with an atomic
--      INSERT ... ON CONFLICT DO NOTHING + SELECT ... FOR UPDATE against a partial unique index for open batches.
--   3. Add public.verify_legacy_cash_handover_group(...) so legacy unbatched cash_remittances are verified
--      atomically at group level without double-counting the group's counted cash across individual orders.
--   4. Align review_order_remittance_v2 RBAC: routine physical cash verification is Manager-only; Owner may
--      only decide escalated handovers where owner_review_required = true.

BEGIN;

-- 1. Add batch_sequence and replace rigid unique index with open-batch partial unique index + sequence index
ALTER TABLE public.cash_handover_batches
  ADD COLUMN IF NOT EXISTS batch_sequence INTEGER NOT NULL DEFAULT 1 CHECK (batch_sequence >= 1),
  ADD COLUMN IF NOT EXISTS staff_reported_cash_cents INTEGER NOT NULL DEFAULT 0 CHECK (staff_reported_cash_cents >= 0),
  ADD COLUMN IF NOT EXISTS owner_review_required BOOLEAN NOT NULL DEFAULT FALSE;

DROP INDEX IF EXISTS public.idx_cash_handover_batches_emp_trip_day;

CREATE UNIQUE INDEX IF NOT EXISTS idx_cash_handover_batches_emp_trip_day_seq
  ON public.cash_handover_batches (
    employee_id,
    coalesce(trip_id, '00000000-0000-0000-0000-000000000000'::uuid),
    business_date,
    batch_sequence
  );

-- Guarantee at most ONE open ('Pending') batch per (employee, trip or non-trip bucket, business_date)
CREATE UNIQUE INDEX IF NOT EXISTS idx_cash_handover_batches_one_open
  ON public.cash_handover_batches (
    employee_id,
    coalesce(trip_id, '00000000-0000-0000-0000-000000000000'::uuid),
    business_date
  )
  WHERE status = 'Pending';

-- Backfill staff_reported_cash_cents on any existing rows
UPDATE public.cash_handover_batches
SET staff_reported_cash_cents = expected_cash_cents
WHERE staff_reported_cash_cents = 0 AND expected_cash_cents > 0;

-- 2. Race-safe, late-collection-safe automatic cash remittance & grouped batch builder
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
  next_seq INTEGER;
BEGIN
  IF coalesce(p_cash_cents, 0) <= 0 THEN
    RETURN NULL;
  END IF;

  -- Idempotency: if order-level remittance already exists, never duplicate
  SELECT * INTO remit_row FROM public.cash_remittances WHERE order_id = p_order_id;
  IF FOUND THEN
    RETURN remit_row.id;
  END IF;

  -- Serialize batch allocation per (employee, trip_key, business_date) to eliminate concurrent race conditions
  PERFORM pg_advisory_xact_lock(
    hashtext('aquabest_cash_batch:' || p_employee.id::text || ':' || trip_key::text || ':' || manila_today::text)
  );

  -- Look ONLY for an OPEN ('Pending') batch — NEVER overwrite a Verified, Discrepancy, or Escalated batch!
  SELECT * INTO batch_row
  FROM public.cash_handover_batches
  WHERE employee_id = p_employee.id
    AND coalesce(trip_id, '00000000-0000-0000-0000-000000000000'::uuid) = trip_key
    AND business_date = manila_today
    AND status = 'Pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    SELECT coalesce(max(batch_sequence), 0) + 1
    INTO next_seq
    FROM public.cash_handover_batches
    WHERE employee_id = p_employee.id
      AND coalesce(trip_id, '00000000-0000-0000-0000-000000000000'::uuid) = trip_key
      AND business_date = manila_today;

    INSERT INTO public.cash_handover_batches(
      employee_id, staff_name, trip_id, business_date, batch_sequence,
      expected_cash_cents, staff_reported_cash_cents, order_count, status
    )
    VALUES (
      p_employee.id, p_employee.full_name, p_trip_id, manila_today, next_seq,
      0, 0, 0, 'Pending'
    )
    ON CONFLICT DO NOTHING;

    SELECT * INTO STRICT batch_row
    FROM public.cash_handover_batches
    WHERE employee_id = p_employee.id
      AND coalesce(trip_id, '00000000-0000-0000-0000-000000000000'::uuid) = trip_key
      AND business_date = manila_today
      AND status = 'Pending'
    FOR UPDATE;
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

  -- Recompute open batch totals strictly from linked order-level remittances
  UPDATE public.cash_handover_batches b
  SET expected_cash_cents = (
        SELECT coalesce(sum(r.expected_cash_cents), 0)::integer
        FROM public.cash_remittances r
        WHERE r.batch_id = b.id
      ),
      staff_reported_cash_cents = (
        SELECT coalesce(sum(coalesce(r.staff_declared_cash_cents, r.expected_cash_cents)), 0)::integer
        FROM public.cash_remittances r
        WHERE r.batch_id = b.id
      ),
      order_count = (
        SELECT count(*)::integer
        FROM public.cash_remittances r
        WHERE r.batch_id = b.id
      ),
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
      'batch_sequence', batch_row.batch_sequence,
      'cash_cents', p_cash_cents,
      'assigned_employee_id', p_employee.id
    )
  );

  RETURN remit_row.id;
END;
$$;

REVOKE ALL ON FUNCTION aquabest_internal.ensure_auto_cash_remittance(TEXT, public.employees, UUID, INTEGER, UUID) FROM public, anon, authenticated;

-- 3. Harden verify_cash_handover_batch: idempotent on exact repeat, Manager-only routine verification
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
  reported_sum INTEGER;
  diff_cents INTEGER;
  clean_note TEXT := btrim(coalesce(p_note, ''));
  next_status TEXT;
BEGIN
  SELECT * INTO reviewer
  FROM public.employees
  WHERE auth_user_id = actor AND status = 'active' AND role = 'manager'
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only an active Manager account may confirm routine physical cash handovers.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO STRICT batch FROM public.cash_handover_batches WHERE id = p_batch_id FOR UPDATE;

  IF batch.employee_id = reviewer.id THEN
    RAISE EXCEPTION 'Independent Manager confirmation is required; you cannot verify your own cash handover.' USING ERRCODE = '42501';
  END IF;

  IF p_counted_cents IS NULL OR p_counted_cents < 0 OR char_length(clean_note) > 500 THEN
    RAISE EXCEPTION 'Enter the physically counted cash amount (0 or higher) and an optional note up to 500 characters.';
  END IF;

  SELECT
    coalesce(sum(r.expected_cash_cents), 0)::integer,
    coalesce(sum(coalesce(r.staff_declared_cash_cents, r.expected_cash_cents)), 0)::integer
  INTO expected_sum, reported_sum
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

  -- Idempotent retry guard: return existing batch if exact same manager repeats exact same confirmation
  IF batch.status = next_status
     AND batch.verified_by = actor
     AND batch.counted_cash_cents = p_counted_cents
     AND batch.review_note = clean_note THEN
    RETURN batch;
  END IF;

  IF batch.status = 'Verified' THEN
    RAISE EXCEPTION 'This cash handover batch is already verified. Use a financial adjustment for corrections.';
  END IF;

  UPDATE public.cash_handover_batches
  SET expected_cash_cents = expected_sum,
      staff_reported_cash_cents = reported_sum,
      counted_cash_cents = p_counted_cents,
      status = next_status,
      verified_by = actor,
      reviewer_name = reviewer.full_name,
      verified_at = now(),
      review_note = clean_note,
      updated_at = now()
  WHERE id = batch.id
  RETURNING * INTO batch;

  -- Update linked order-level statuses cleanly:
  --   * Verified -> every order is fully reconciled (remitted_cash_cents = expected_cash_cents)
  --   * Discrepancy -> keep unattributed discrepancy at the batch level (remitted_cash_cents stays NULL, never fabricated!)
  UPDATE public.cash_remittances
  SET status = next_status,
      remitted_cash_cents = CASE WHEN next_status = 'Verified' THEN expected_cash_cents ELSE NULL END,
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
      'batch_sequence', batch.batch_sequence,
      'employee_id', batch.employee_id,
      'assigned_employee_id', batch.employee_id,
      'staff_name', batch.staff_name,
      'trip_id', batch.trip_id,
      'business_date', batch.business_date,
      'order_count', batch.order_count,
      'expected_cash_cents', expected_sum,
      'staff_reported_cash_cents', reported_sum,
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

-- 4. Atomic grouped verification for legacy unbatched cash_remittances (prevents double-counting counted cash!)
--    Automatically wraps legacy unbatched rows into an auditable cash_handover_batches record and verifies atomically.
CREATE OR REPLACE FUNCTION public.verify_legacy_cash_handover_group(
  p_remittance_ids UUID[],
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
  first_remit public.cash_remittances%rowtype;
  batch public.cash_handover_batches%rowtype;
  distinct_emps INTEGER;
  distinct_days INTEGER;
  matched_count INTEGER;
  next_seq INTEGER;
BEGIN
  SELECT * INTO reviewer
  FROM public.employees
  WHERE auth_user_id = actor AND status = 'active' AND role = 'manager'
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only an active Manager account may confirm routine physical cash handovers.' USING ERRCODE = '42501';
  END IF;

  IF p_remittance_ids IS NULL OR coalesce(array_length(p_remittance_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Select at least one remittance record to verify.';
  END IF;

  -- Lock all selected legacy rows in deterministic order to prevent partial updates or deadlocks
  SELECT count(*)::integer, count(DISTINCT employee_id)::integer, count(DISTINCT business_date)::integer
  INTO matched_count, distinct_emps, distinct_days
  FROM (
    SELECT employee_id, business_date
    FROM public.cash_remittances
    WHERE id = ANY(p_remittance_ids)
      AND batch_id IS NULL
      AND status <> 'Verified'
    ORDER BY id
    FOR UPDATE
  ) locked;

  IF matched_count <> array_length(p_remittance_ids, 1) THEN
    RAISE EXCEPTION 'One or more remittances were already batched, verified, or missing. Refresh and retry.';
  END IF;

  IF distinct_emps <> 1 OR distinct_days <> 1 THEN
    RAISE EXCEPTION 'Grouped handover verification requires remittances from one employee and one business date.';
  END IF;

  SELECT * INTO STRICT first_remit
  FROM public.cash_remittances
  WHERE id = p_remittance_ids[1];

  IF first_remit.employee_id = reviewer.id OR first_remit.submitted_by = actor THEN
    RAISE EXCEPTION 'Independent Manager confirmation is required; you cannot verify your own cash handover.' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(max(batch_sequence), 0) + 1
  INTO next_seq
  FROM public.cash_handover_batches
  WHERE employee_id = first_remit.employee_id
    AND coalesce(trip_id, '00000000-0000-0000-0000-000000000000'::uuid)
        = coalesce(first_remit.trip_id, '00000000-0000-0000-0000-000000000000'::uuid)
    AND business_date = first_remit.business_date;

  INSERT INTO public.cash_handover_batches(
    employee_id, staff_name, trip_id, business_date, batch_sequence,
    expected_cash_cents, staff_reported_cash_cents, order_count, status
  )
  SELECT
    first_remit.employee_id,
    coalesce(first_remit.staff_name, 'Assigned Staff'),
    first_remit.trip_id,
    first_remit.business_date,
    next_seq,
    coalesce(sum(r.expected_cash_cents), 0)::integer,
    coalesce(sum(coalesce(r.staff_declared_cash_cents, r.expected_cash_cents)), 0)::integer,
    count(*)::integer,
    'Pending'
  FROM public.cash_remittances r
  WHERE r.id = ANY(p_remittance_ids)
  RETURNING * INTO batch;

  UPDATE public.cash_remittances
  SET batch_id = batch.id
  WHERE id = ANY(p_remittance_ids);

  RETURN public.verify_cash_handover_batch(batch.id, p_counted_cents, p_note, p_report_discrepancy);
END;
$$;

REVOKE ALL ON FUNCTION public.verify_legacy_cash_handover_group(UUID[], INTEGER, TEXT, BOOLEAN) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_legacy_cash_handover_group(UUID[], INTEGER, TEXT, BOOLEAN) TO authenticated;

-- 5. Align legacy review_order_remittance_v2 RBAC:
--    Routine physical cash verification is Manager-only; Owner may ONLY decide escalated handovers
--    (owner_review_required = true) and cannot bypass Manager physical verification.
CREATE OR REPLACE FUNCTION public.review_order_remittance_v2(
  p_id UUID,
  p_counted INTEGER,
  p_note TEXT,
  p_disputed BOOLEAN DEFAULT FALSE
)
RETURNS public.cash_remittances
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  employee public.employees%rowtype;
  saved public.cash_remittances%rowtype;
  expected BIGINT;
  decision TEXT;
  note_value TEXT := trim(coalesce(p_note, ''));
BEGIN
  SELECT * INTO employee
  FROM public.employees
  WHERE auth_user_id = auth.uid()
    AND status = 'active'
    AND role IN ('manager', 'owner')
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active Manager account required for physical cash verification.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO STRICT saved FROM public.cash_remittances WHERE id = p_id FOR UPDATE;

  IF employee.role = 'owner' AND NOT coalesce(saved.owner_review_required, false) THEN
    RAISE EXCEPTION 'Owner accounts monitor cash handovers read-only and may only decide escalated discrepancies.'
      USING ERRCODE = '42501';
  END IF;

  IF saved.submitted_by IS NULL OR saved.submitted_by = auth.uid() THEN
    RAISE EXCEPTION 'Independent review of a shared handover is required.' USING ERRCODE = '42501';
  END IF;
  IF saved.status IN ('Rejected', 'Correction Requested') THEN
    RAISE EXCEPTION 'This handover needs a new staff response before counting.';
  END IF;
  IF saved.owner_review_required AND employee.role <> 'owner' THEN
    RAISE EXCEPTION 'This escalated handover requires Owner resolution.' USING ERRCODE = '42501';
  END IF;
  IF p_counted IS NULL OR p_counted < 0 OR length(note_value) > 500 THEN
    RAISE EXCEPTION 'Enter physically counted cash.';
  END IF;

  SELECT sum(amount_cents) INTO expected FROM public.remittance_payments WHERE remittance_id = p_id;
  IF expected IS NULL OR expected <> saved.expected_cash_cents THEN
    RAISE EXCEPTION 'Linked receipt needs reconciliation.';
  END IF;

  decision := CASE
    WHEN p_disputed OR p_counted <> expected OR p_counted <> saved.staff_declared_cash_cents THEN 'Discrepancy'
    ELSE 'Verified'
  END;

  IF decision = 'Discrepancy' AND note_value = '' THEN
    RAISE EXCEPTION 'Explain the discrepancy.';
  END IF;

  IF saved.status = decision AND saved.verified_by = auth.uid() AND saved.remitted_cash_cents = p_counted AND saved.review_note = note_value THEN
    RETURN saved;
  END IF;
  IF saved.status = 'Verified' THEN
    RAISE EXCEPTION 'Verified handovers require a separate correction.';
  END IF;

  UPDATE public.cash_remittances
  SET remitted_cash_cents = p_counted,
      status = decision,
      verified_by = auth.uid(),
      reviewer_name = employee.full_name,
      verified_at = now(),
      review_note = note_value,
      owner_review_required = CASE WHEN decision = 'Verified' THEN false ELSE owner_review_required END
  WHERE id = p_id
  RETURNING * INTO saved;

  INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
  VALUES (
    auth.uid(), employee.full_name, employee.role, 'Cash', 'remittance', saved.id::text, 'handover_reviewed',
    jsonb_build_object(
      'status', decision,
      'variance_cents', saved.variance_cents,
      'reason', note_value,
      'assigned_employee_id', saved.employee_id,
      'original_amount_cents', saved.staff_declared_cash_cents,
      'resulting_amount_cents', saved.remitted_cash_cents
    )
  );
  RETURN saved;
END;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
