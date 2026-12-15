-- Forward Migration (PREPARED ONLY — NOT APPLIED TO PRODUCTION)
-- Execution Order: After 202612160002_customer_chat_notifications_and_cancellation_review.sql
-- Purpose (Phase 1 / Phase 2 / Phase 8 / Phase 15):
--   1. Add server-side digital payment reference validation helper (leading-zero preserving,
--      method-specific GCash/BPI/BDO rules, blocks empty/malformed/placeholder/reused verified refs).
--   2. Add fast partial lookup index on public.payments for duplicate verified reference checks.
--   3. Add centralized payment eligibility gate helper aquabest_internal.is_order_payment_eligible().
--   4. Reconcile verify_order_payment RBAC conflict (202612150001 vs 202612160001):
--      - Admin ('owner'): authorized electronic payment oversight & verification ONLY (no cash/ops).
--      - Manager ('manager'): authorized payment verification & operational management.
--      - Staff ('staff'): electronic verification ONLY when employees.permissions->>'can_verify_payment' = 'true'.
--      - Down-payment aware: verifying a down_payment order records 'Partially Paid' with accurate
--        amount_paid_cents and remaining_balance_cents instead of falsely marking it 'Paid'.
--   5. Align review_order_payment_reference and submit_order_payment_reference with down-payment orders,
--      staff can_verify_payment permission, strict reference validation, and duplicate prevention.
--   6. Enforce electronic payment eligibility gate at confirm_customer_order_v2, claim_order_tasks,
--      and record_staff_task_progress (DB-level enforcement, not UI-only).

BEGIN;

-- 1. Ensure payments.status allows 'Partially Paid' alongside existing statuses
DO $$
DECLARE
  constraint_name text;
BEGIN
  SELECT conname INTO constraint_name
  FROM pg_constraint
  WHERE conrelid = 'public.payments'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%status%'
  LIMIT 1;
  IF constraint_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.payments DROP CONSTRAINT %I', constraint_name);
  END IF;
  ALTER TABLE public.payments
    ADD CONSTRAINT payments_status_check
    CHECK (status IN ('Unpaid', 'Pending Verification', 'Partially Paid', 'Paid', 'Rejected', 'Refunded', 'Not Recorded'));
END $$;

-- 2. Partial lookup index for fast duplicate verified digital reference checks (supabase-postgres-best-practices)
CREATE INDEX IF NOT EXISTS idx_payments_digital_verified_ref_lookup
  ON public.payments (payment_method, upper(btrim(reference_number)))
  WHERE payment_method IN ('gcash', 'bpi', 'bdo')
    AND status IN ('Paid', 'Partially Paid')
    AND nullif(btrim(reference_number), '') IS NOT NULL;

-- 3. Pure SQL helper: validate electronic payment reference format while preserving leading zeros
CREATE OR REPLACE FUNCTION aquabest_internal.is_valid_digital_reference(p_method text, p_ref text)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  cleaned text := regexp_replace(btrim(coalesce(p_ref, '')), '\s+', '', 'g');
  digits_only text;
  method_key text := lower(btrim(coalesce(p_method, '')));
BEGIN
  IF method_key NOT IN ('gcash', 'bpi', 'bdo') THEN
    RETURN true;
  END IF;
  IF cleaned = '' OR cleaned ~ '[[:cntrl:]]' THEN
    RETURN false;
  END IF;
  IF cleaned !~ '^[A-Za-z0-9-]+$' THEN
    RETURN false;
  END IF;
  IF method_key = 'gcash' THEN
    IF char_length(cleaned) NOT BETWEEN 9 AND 32 THEN
      RETURN false;
    END IF;
    IF cleaned ~ '^[0-9]+$' AND char_length(cleaned) NOT BETWEEN 10 AND 20 THEN
      RETURN false;
    END IF;
  ELSE
    IF char_length(cleaned) NOT BETWEEN 8 AND 32 THEN
      RETURN false;
    END IF;
  END IF;
  digits_only := regexp_replace(cleaned, '[^0-9]', '', 'g');
  IF char_length(digits_only) < 6 THEN
    RETURN false;
  END IF;
  -- Reject all-identical numeric placeholders (e.g. 0000000000000)
  IF cleaned ~ '^([0-9])\1+$' THEN
    RETURN false;
  END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION aquabest_internal.is_valid_digital_reference(text, text) FROM public, anon, authenticated;

-- 4. Helper: check whether a verified electronic reference already exists on another non-cancelled order
CREATE OR REPLACE FUNCTION aquabest_internal.is_verified_reference_reused(
  p_method text,
  p_ref text,
  p_exclude_order_id text DEFAULT NULL
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.payments p
    JOIN public.orders o ON o.id = p.order_id
    WHERE p.payment_method = lower(btrim(coalesce(p_method, '')))
      AND p.payment_method IN ('gcash', 'bpi', 'bdo')
      AND p.status IN ('Paid', 'Partially Paid')
      AND o.status <> 'Cancelled'
      AND (p_exclude_order_id IS NULL OR o.id <> p_exclude_order_id)
      AND upper(regexp_replace(btrim(coalesce(p.reference_number, '')), '\s+', '', 'g'))
          = upper(regexp_replace(btrim(coalesce(p_ref, '')), '\s+', '', 'g'))
  );
$$;
REVOKE ALL ON FUNCTION aquabest_internal.is_verified_reference_reused(text, text, text) FROM public, anon, authenticated;

-- 5. Centralized payment eligibility gate helper (keeps payment state strictly separate from operational state)
CREATE OR REPLACE FUNCTION aquabest_internal.is_order_payment_eligible(p_order public.orders)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  method_key text := lower(btrim(coalesce(p_order.payment_method, 'cash')));
  pay_status text := coalesce(p_order.payment_status, 'Unpaid');
  req_down integer := coalesce(p_order.down_payment_required_cents, 0);
  paid_cents integer := coalesce(p_order.amount_paid_cents, 0);
BEGIN
  IF p_order.status = 'Cancelled' THEN
    RETURN false;
  END IF;
  IF method_key = 'cash' THEN
    RETURN true;
  END IF;
  IF p_order.payment_reference_review IN ('needs_correction', 'rejected') THEN
    RETURN false;
  END IF;
  IF pay_status = 'Paid' THEN
    RETURN true;
  END IF;
  IF pay_status = 'Partially Paid' AND paid_cents > 0 AND paid_cents >= req_down THEN
    RETURN true;
  END IF;
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION aquabest_internal.is_order_payment_eligible(public.orders) FROM public, anon, authenticated;

-- 6. Reconciled verify_order_payment:
--    - Admin ('owner'): electronic payment oversight & verification ONLY (expected_reference only; no cash/ops).
--    - Manager ('manager'): authorized verification & operational management.
--    - Staff ('staff'): electronic verification ONLY when permissions->>'can_verify_payment' = 'true'.
--    - Down-payment aware: marks down_payment orders 'Partially Paid' (preserving exact remaining balance),
--      NEVER falsely marking a partial deposit as 'Paid'.
CREATE OR REPLACE FUNCTION public.verify_order_payment(p_order_id text, p_change jsonb DEFAULT '{}')
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
  operator public.employees%rowtype;
  saved public.orders%rowtype;
  receipt public.payments%rowtype;
  cash integer := nullif(p_change->>'actual_cash_collected_cents', '')::integer;
  next_status text := p_change->>'status';
  delivered integer := nullif(p_change->>'actual_delivered_qty', '')::integer;
  empties integer := nullif(p_change->>'actual_empties_collected', '')::integer;
  can_verify_digital boolean := false;
  is_down_payment_verification boolean := false;
  verified_cents integer := 0;
  next_paid_cents integer := 0;
  next_remaining_cents integer := 0;
  next_payment_status text := 'Paid';
  next_order_status text;
  held_for_manager boolean := false;
BEGIN
  SELECT * INTO operator
  FROM public.employees
  WHERE auth_user_id = actor
    AND status = 'active'
    AND role IN ('staff', 'manager', 'owner')
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active employee required' USING ERRCODE = '42501';
  END IF;

  -- Unified RBAC policy (Phase 1 Section 7.3):
  -- Admin = electronic payment oversight; Manager = authorized; Staff = explicit can_verify_payment only
  can_verify_digital :=
    operator.role = 'owner'
    OR (operator.role = 'manager' AND coalesce((operator.permissions->>'can_verify_payment')::boolean, true))
    OR (operator.role = 'staff' AND coalesce((operator.permissions->>'can_verify_payment')::boolean, false));

  IF jsonb_typeof(p_change) IS DISTINCT FROM 'object'
     OR p_change - ARRAY['status','actual_cash_collected_cents','actual_delivered_qty','actual_empties_collected','proof_photo_path','notes','expected_reference'] <> '{}'::jsonb THEN
    RAISE EXCEPTION 'Unsupported payment verification fields';
  END IF;

  SELECT * INTO STRICT saved FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF saved.status = 'Cancelled' THEN
    RAISE EXCEPTION 'Cancelled orders require a financial correction';
  END IF;

  -- Admin ('owner') cannot collect cash or mutate operational fulfillment fields
  IF operator.role = 'owner' AND (saved.payment_method = 'cash' OR p_change - ARRAY['expected_reference'] <> '{}'::jsonb) THEN
    RAISE EXCEPTION 'Admin accounts may verify electronic payments only. Use a Manager or assigned Staff account for cash or operational changes.'
      USING ERRCODE = '42501';
  END IF;

  IF next_status IS NOT NULL AND next_status <> saved.status
     AND NOT (saved.status = 'Out for Delivery' AND next_status = 'Delivered')
     AND NOT (saved.status = 'Ready' AND saved.service IN ('Drop-off for Later Pickup', 'Pickup') AND next_status IN ('Picked Up', 'Completed')) THEN
    RAISE EXCEPTION 'This fulfillment transition cannot confirm payment';
  END IF;

  IF saved.payment_method <> 'cash' AND NOT can_verify_digital THEN
    RAISE EXCEPTION 'Electronic payment verification requires explicit payment verification permission.'
      USING ERRCODE = '42501';
  END IF;

  IF operator.role = 'staff' AND saved.payment_method = 'cash' AND (
       saved.assigned_employee_id IS DISTINCT FROM operator.id
       OR saved.status NOT IN ('Out for Delivery', 'Delivered', 'Ready', 'Picked Up', 'Completed')
       OR cash IS DISTINCT FROM greatest(0, saved.total_cents - coalesce(saved.amount_paid_cents, 0))
     ) THEN
    RAISE EXCEPTION 'Staff can record exact remaining cash only for their assigned fulfillment'
      USING ERRCODE = '42501';
  END IF;

  IF delivered < 0 OR empties < 0 THEN
    RAISE EXCEPTION 'Quantities must not be negative';
  END IF;

  SELECT * INTO STRICT receipt FROM public.payments WHERE order_id = saved.id FOR UPDATE;
  IF receipt.status IN ('Rejected', 'Refunded') THEN
    RAISE EXCEPTION 'Payment record needs reconciliation';
  END IF;

  IF saved.payment_method <> 'cash' THEN
    IF nullif(btrim(receipt.reference_number), '') IS NULL
       OR p_change->>'expected_reference' IS DISTINCT FROM receipt.reference_number
       OR saved.payment_reference IS DISTINCT FROM receipt.reference_number THEN
      RAISE EXCEPTION 'Payment reference changed or is missing. Refresh the order and review the current reference.';
    END IF;
    IF NOT aquabest_internal.is_valid_digital_reference(saved.payment_method, receipt.reference_number) THEN
      RAISE EXCEPTION 'Submitted electronic payment reference format is invalid. Request customer correction before verifying.';
    END IF;
    IF aquabest_internal.is_verified_reference_reused(saved.payment_method, receipt.reference_number, saved.id) THEN
      RAISE EXCEPTION 'This electronic payment reference was already verified on another order. Review for duplicate payment reuse.';
    END IF;
    IF saved.payment_status IN ('Paid', 'Partially Paid')
       AND receipt.status IN ('Paid', 'Partially Paid')
       AND (next_status IS NULL OR next_status = saved.status) THEN
      RETURN saved;
    END IF;
    IF receipt.status <> 'Pending Verification' OR saved.payment_status <> 'Pending Verification' THEN
      RAISE EXCEPTION 'Payment is no longer pending verification';
    END IF;

    -- Determine whether this verification is for a configured electronic down payment or full payment
    is_down_payment_verification :=
      coalesce(saved.payment_option, 'full_online') = 'down_payment'
      AND coalesce(saved.down_payment_required_cents, 0) > 0
      AND coalesce(saved.down_payment_required_cents, 0) < saved.total_cents;

    IF is_down_payment_verification THEN
      verified_cents := saved.down_payment_required_cents;
      next_paid_cents := verified_cents;
      next_remaining_cents := greatest(0, saved.total_cents - next_paid_cents);
      next_payment_status := 'Partially Paid';
    ELSE
      verified_cents := saved.total_cents;
      next_paid_cents := saved.total_cents;
      next_remaining_cents := 0;
      next_payment_status := 'Paid';
    END IF;
  ELSE
    IF p_change ? 'expected_reference' THEN
      RAISE EXCEPTION 'Cash payment verification cannot include an electronic reference';
    END IF;
    IF receipt.status = 'Paid' AND saved.payment_status = 'Paid'
       AND (next_status IS NULL OR next_status = saved.status) THEN
      RETURN saved;
    END IF;
    verified_cents := greatest(0, saved.total_cents - coalesce(saved.amount_paid_cents, 0));
    IF cash IS NOT NULL AND cash <> verified_cents THEN
      RAISE EXCEPTION 'Collected cash must match the exact remaining balance (% cents).', verified_cents;
    END IF;
    next_paid_cents := saved.total_cents;
    next_remaining_cents := 0;
    next_payment_status := 'Paid';
  END IF;

  -- Preserve manager exception hold if flagged for high-value / anti-spam review
  held_for_manager :=
    coalesce(saved.requires_manager_verification, false)
    AND coalesce(saved.manager_verification_status, '') = 'pending';

  next_order_status := coalesce(
    next_status,
    CASE
      WHEN saved.status = 'Pending Confirmation' AND NOT held_for_manager THEN 'Confirmed'
      ELSE saved.status
    END
  );

  UPDATE public.payments
  SET status = next_payment_status,
      amount_cents = CASE WHEN saved.payment_method <> 'cash' THEN verified_cents ELSE saved.total_cents END,
      verified_by = coalesce(verified_by, actor),
      verified_at = coalesce(verified_at, now())
  WHERE id = receipt.id;

  UPDATE public.orders
  SET payment_status = next_payment_status,
      amount_paid_cents = next_paid_cents,
      remaining_balance_cents = next_remaining_cents,
      payment_reference_review = NULL,
      payment_reference_review_reason = NULL,
      status = next_order_status,
      actual_cash_collected_cents = coalesce(cash, actual_cash_collected_cents),
      actual_delivered_qty = coalesce(delivered, actual_delivered_qty),
      actual_empties_collected = coalesce(empties, actual_empties_collected),
      proof_photo_path = coalesce(nullif(p_change->>'proof_photo_path', ''), proof_photo_path),
      notes = coalesce(p_change->>'notes', notes),
      updated_at = now(),
      completed_at = CASE
        WHEN next_status IN ('Delivered', 'Picked Up', 'Completed') THEN coalesce(completed_at, now())
        ELSE completed_at
      END
  WHERE id = saved.id
  RETURNING * INTO saved;

  INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
  VALUES (
    actor,
    operator.full_name,
    operator.role,
    'Sales',
    'order',
    saved.id,
    CASE WHEN next_payment_status = 'Partially Paid' THEN 'down_payment_verified' ELSE 'payment_verified' END,
    jsonb_build_object(
      'payment_id', receipt.id,
      'method', receipt.payment_method,
      'reference_number', receipt.reference_number,
      'verified_amount_cents', verified_cents,
      'amount_paid_cents', next_paid_cents,
      'remaining_balance_cents', next_remaining_cents,
      'payment_status', next_payment_status,
      'order_status', saved.status
    )
  );

  RETURN saved;
END;
$$;

REVOKE ALL ON FUNCTION public.verify_order_payment(text, jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_order_payment(text, jsonb) TO authenticated;

-- 7. Align review_order_payment_reference with unified RBAC (Admin, Manager, Staff with can_verify_payment)
--    and support down-payment orders (where receipt.amount_cents may equal down_payment_required_cents).
CREATE OR REPLACE FUNCTION public.review_order_payment_reference(
  p_order_id text,
  p_expected_reference text,
  p_decision text,
  p_reason text
)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  reviewer public.employees%rowtype;
  target public.orders%rowtype;
  receipt public.payments%rowtype;
  reason text := btrim(coalesce(p_reason, ''));
  can_review boolean := false;
BEGIN
  SELECT * INTO reviewer
  FROM public.employees
  WHERE auth_user_id = auth.uid()
    AND status = 'active'
    AND role IN ('staff', 'manager', 'owner')
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active employee required' USING ERRCODE = '42501';
  END IF;

  can_review :=
    reviewer.role = 'owner'
    OR (reviewer.role = 'manager' AND coalesce((reviewer.permissions->>'can_verify_payment')::boolean, true))
    OR (reviewer.role = 'staff' AND coalesce((reviewer.permissions->>'can_verify_payment')::boolean, false));

  IF NOT can_review THEN
    RAISE EXCEPTION 'Reviewing electronic payment references requires payment verification permission.'
      USING ERRCODE = '42501';
  END IF;

  IF p_decision NOT IN ('needs_correction', 'rejected') OR p_decision IS NULL OR char_length(reason) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Choose a decision and enter a reason up to 500 characters';
  END IF;

  SELECT * INTO STRICT target FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF target.status = 'Cancelled' OR target.payment_status <> 'Pending Verification' OR target.payment_method = 'cash' THEN
    RAISE EXCEPTION 'This order no longer has a digital reference awaiting review';
  END IF;
  IF p_decision = 'needs_correction' AND (target.source <> 'Online' OR target.customer_id IS NULL) THEN
    RAISE EXCEPTION 'Only a linked online order can be returned to the customer';
  END IF;

  SELECT * INTO STRICT receipt FROM public.payments WHERE order_id = target.id FOR UPDATE;
  IF nullif(btrim(receipt.reference_number), '') IS NULL
     OR receipt.reference_number IS DISTINCT FROM p_expected_reference
     OR target.payment_reference IS DISTINCT FROM receipt.reference_number THEN
    RAISE EXCEPTION 'Payment reference changed or is missing. Reload the order';
  END IF;

  IF receipt.status = 'Rejected'
     AND target.payment_reference_review = p_decision
     AND target.payment_reference_review_reason = reason THEN
    RETURN target;
  END IF;

  IF receipt.status <> 'Pending Verification' OR receipt.payment_method <> target.payment_method THEN
    RAISE EXCEPTION 'Payment needs reconciliation';
  END IF;

  UPDATE public.payments SET status = 'Rejected' WHERE id = receipt.id;
  UPDATE public.orders
  SET payment_reference_review = p_decision,
      payment_reference_review_reason = reason,
      updated_at = now()
  WHERE id = target.id
  RETURNING * INTO target;

  INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
  VALUES (
    auth.uid(), reviewer.full_name, reviewer.role, 'Sales', 'order', target.id,
    'payment_reference_' || p_decision,
    jsonb_build_object(
      'reason', reason,
      'payment_id', receipt.id,
      'reference_number', receipt.reference_number,
      'amount_cents', receipt.amount_cents
    )
  );
  RETURN target;
END;
$$;

REVOKE ALL ON FUNCTION public.review_order_payment_reference(text, text, text, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_order_payment_reference(text, text, text, text) TO authenticated;

-- 8. Strengthen submit_order_payment_reference:
--    - Enforces method-specific validation (preserving leading zeros)
--    - Prevents reusing already-verified reference numbers
--    - Supports down-payment orders without rejecting receipt.amount_cents < total_cents
CREATE OR REPLACE FUNCTION public.submit_order_payment_reference(p_order_id text, p_reference text)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
  customer public.customers%rowtype;
  saved public.orders%rowtype;
  receipt public.payments%rowtype;
  reference text := regexp_replace(btrim(coalesce(p_reference, '')), '\s+', '', 'g');
BEGIN
  SELECT * INTO customer
  FROM public.customers c
  WHERE c.auth_user_id = actor
    AND c.active
    AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = actor AND u.email_confirmed_at IS NOT NULL)
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active verified customer required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO saved
  FROM public.orders
  WHERE id = p_order_id AND customer_id = customer.id AND source = 'Online'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This order is unavailable' USING ERRCODE = '42501';
  END IF;

  IF saved.status = 'Cancelled' OR saved.payment_status <> 'Pending Verification' OR saved.payment_method NOT IN ('gcash', 'bpi', 'bdo') THEN
    RAISE EXCEPTION 'Only an active order awaiting digital payment verification can accept a reference';
  END IF;

  IF NOT aquabest_internal.is_valid_digital_reference(saved.payment_method, reference) THEN
    RAISE EXCEPTION 'Enter a valid % payment reference number from your transfer receipt (leading zeros are preserved).', upper(saved.payment_method);
  END IF;

  IF aquabest_internal.is_verified_reference_reused(saved.payment_method, reference, saved.id) THEN
    RAISE EXCEPTION 'This payment reference has already been used on another verified order. Please double-check your receipt.';
  END IF;

  SELECT * INTO STRICT receipt FROM public.payments WHERE order_id = saved.id FOR UPDATE;
  IF NOT (
      receipt.status = 'Pending Verification'
      OR (receipt.status = 'Rejected' AND saved.payment_reference_review IN ('needs_correction', 'rejected'))
     )
     OR receipt.payment_method <> saved.payment_method THEN
    RAISE EXCEPTION 'Payment record needs reconciliation';
  END IF;

  IF saved.payment_reference = reference AND receipt.reference_number = reference THEN
    IF saved.payment_reference_review IS NOT NULL THEN
      RAISE EXCEPTION 'Enter a corrected payment reference';
    END IF;
    RETURN saved;
  END IF;

  UPDATE public.payments
  SET status = 'Pending Verification', reference_number = reference
  WHERE id = receipt.id;

  UPDATE public.orders
  SET payment_reference = reference,
      payment_reference_review = NULL,
      payment_reference_review_reason = NULL,
      updated_at = now()
  WHERE id = saved.id
  RETURNING * INTO saved;

  INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
  VALUES (
    actor,
    btrim(concat_ws(' ', customer.first_name, customer.last_name)),
    'customer',
    'Sales',
    'order',
    saved.id,
    'payment_reference_submitted',
    jsonb_build_object(
      'payment_id', receipt.id,
      'method', receipt.payment_method,
      'reference_number', reference,
      'amount_cents', receipt.amount_cents
    )
  );
  RETURN saved;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_order_payment_reference(text, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_order_payment_reference(text, text) TO authenticated;

-- 9. Enforce electronic payment gate in confirm_customer_order_v2 (Phase 1 Section 7.4)
--    An order confirmation must NEVER bypass unverified electronic payment!
CREATE OR REPLACE FUNCTION public.confirm_customer_order_v2(p_order_id text)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
  operator public.employees%rowtype;
  target public.orders%rowtype;
  threshold_php integer := 300;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Sign in before confirming an order' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO operator
  FROM public.employees
  WHERE auth_user_id = actor AND status = 'active'
    AND role IN ('staff', 'manager', 'owner')
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'An active staff, manager, or admin account is required' USING ERRCODE = '42501';
  END IF;

  IF operator.role = 'owner' THEN
    RAISE EXCEPTION 'Admin accounts are monitoring-only and cannot confirm operational orders directly. Verify electronic payment or use a Manager account.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO target FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF target.source <> 'Online' THEN RAISE EXCEPTION 'Only customer online orders can be confirmed here'; END IF;
  IF target.status = 'Confirmed' THEN RETURN target; END IF;
  IF target.status <> 'Pending Confirmation' THEN RAISE EXCEPTION 'This order is no longer awaiting confirmation'; END IF;

  IF NOT aquabest_internal.is_order_payment_eligible(target) THEN
    RAISE EXCEPTION 'Electronic payment must be verified (full payment or required down payment) before confirming this order for fulfillment.';
  END IF;

  IF operator.role = 'staff' AND (
    target.total_cents >= threshold_php * 100
    OR lower(coalesce(target.payment_method, '')) NOT IN ('gcash', 'bpi', 'bdo')
    OR target.requires_manager_verification
    OR target.manager_verification_status = 'pending'
    OR target.notes ~* '\[Manager Verification Required:'
  ) THEN
    RAISE EXCEPTION 'Staff may confirm only verified e-payment orders below ₱% that are not held for manager review', threshold_php
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.orders SET status = 'Confirmed', updated_at = now()
  WHERE id = target.id RETURNING * INTO target;

  INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
  VALUES (
    actor, operator.full_name, operator.role, 'Operations', 'order', target.id,
    'customer_order_confirmed',
    jsonb_build_object('payment_method', target.payment_method, 'payment_status', target.payment_status, 'total_cents', target.total_cents, 'status', target.status)
  );

  RETURN target;
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_customer_order_v2(text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_customer_order_v2(text) TO authenticated;

-- 10. Enforce electronic payment gate + manager-hold gate + operational permissions in claim_order_tasks
CREATE OR REPLACE FUNCTION public.claim_order_tasks(p_ids text[], p_kind text)
RETURNS SETOF public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  employee public.employees%rowtype;
  target public.orders%rowtype;
  order_id text;
BEGIN
  SELECT * INTO employee
  FROM public.employees
  WHERE auth_user_id = auth.uid() AND status = 'active' AND role = 'staff'
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active staff account required' USING ERRCODE = '42501';
  END IF;

  IF p_kind IS NULL OR p_kind NOT IN ('collection', 'refill', 'delivery')
     OR coalesce(cardinality(p_ids), 0) NOT BETWEEN 1 AND 100
     OR array_position(p_ids, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Select eligible tasks to claim';
  END IF;

  IF p_kind = 'collection' AND NOT coalesce((employee.permissions->>'can_handle_bottles')::boolean, true) THEN
    RAISE EXCEPTION 'Bottle collection permission is required for this task.' USING ERRCODE = '42501';
  END IF;
  IF p_kind = 'refill' AND NOT coalesce((employee.permissions->>'can_prepare')::boolean, true) THEN
    RAISE EXCEPTION 'Order preparation permission is required for this task.' USING ERRCODE = '42501';
  END IF;
  IF p_kind = 'delivery' AND NOT coalesce((employee.permissions->>'can_deliver')::boolean, true) THEN
    RAISE EXCEPTION 'Delivery permission is required for this task.' USING ERRCODE = '42501';
  END IF;

  FOR order_id IN SELECT DISTINCT item FROM unnest(p_ids) item ORDER BY item LOOP
    SELECT * INTO STRICT target FROM public.orders WHERE id = order_id FOR UPDATE;

    IF target.staff_task_kind = p_kind AND target.assigned_employee_id = employee.id THEN
      RETURN NEXT target;
      CONTINUE;
    END IF;

    IF target.staff_task_kind IS NOT NULL
       OR (target.assigned_employee_id IS NOT NULL AND target.assigned_employee_id <> employee.id)
       OR (target.assigned_employee_id IS NULL AND coalesce(target.assigned_staff, 'Unassigned') NOT IN ('', 'Unassigned', employee.full_name)) THEN
      RAISE EXCEPTION 'A selected task is already assigned or claimed by another employee';
    END IF;

    IF coalesce(target.requires_manager_verification, false) AND coalesce(target.manager_verification_status, '') = 'pending' THEN
      RAISE EXCEPTION 'Order % is held for Manager verification and cannot be claimed yet.', target.id;
    END IF;

    IF NOT aquabest_internal.is_order_payment_eligible(target) THEN
      RAISE EXCEPTION 'Order % requires verified electronic payment before fulfillment can start.', target.id;
    END IF;

    IF (p_kind = 'collection' AND (target.status <> 'Confirmed' OR target.service <> 'Collect & Return (Same Bottles)' OR coalesce(target.actual_empties_collected, 0) > 0))
       OR (p_kind = 'refill' AND (target.status <> 'Confirmed' OR target.service = 'Walk-in'
           OR (target.service = 'Collect & Return (Same Bottles)' AND coalesce(target.actual_empties_collected, 0) = 0)))
       OR (p_kind = 'delivery' AND (target.status <> 'Ready' OR target.service IN ('Walk-in', 'Pickup', 'Drop-off for Later Pickup'))) THEN
      RAISE EXCEPTION 'Order % is not ready for this task stage.', target.id;
    END IF;

    UPDATE public.orders
    SET staff_task_kind = p_kind,
        assigned_employee_id = employee.id,
        assigned_staff = employee.full_name,
        status = CASE WHEN p_kind = 'refill' THEN 'Preparing' ELSE target.status END,
        updated_at = now()
    WHERE id = target.id
    RETURNING * INTO target;

    INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
    VALUES (auth.uid(), employee.full_name, 'staff', 'Operations', 'order', target.id, 'task_claimed', jsonb_build_object('kind', p_kind));

    RETURN NEXT target;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_order_tasks(text[], text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_order_tasks(text[], text) TO authenticated;

-- 11. Enforce payment eligibility & atomic pickup settlement in record_staff_task_progress
CREATE OR REPLACE FUNCTION public.record_staff_task_progress(p_key text, p_order_id text, p_kind text, p_qty integer DEFAULT NULL)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
  staff public.employees%rowtype;
  target public.orders%rowtype;
  attempt aquabest_internal.command_results%rowtype;
  args jsonb := jsonb_build_array(p_order_id, p_kind, p_qty);
  expected bigint;
  remaining_cents integer := 0;
BEGIN
  SELECT * INTO staff
  FROM public.employees
  WHERE auth_user_id = actor AND status = 'active' AND role = 'staff'
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active staff account required' USING ERRCODE = '42501';
  END IF;

  IF coalesce(length(p_key), 0) NOT BETWEEN 1 AND 128
     OR p_kind IS NULL
     OR p_kind NOT IN ('collection_site', 'collection_station', 'refill_complete', 'pickup_complete', 'delivery_dispatch') THEN
    RAISE EXCEPTION 'This action requires station review';
  END IF;

  INSERT INTO aquabest_internal.command_results(actor_id, operation, request_key, request)
  VALUES (actor, 'staff_task_progress', p_key, args)
  ON CONFLICT DO NOTHING;

  SELECT * INTO STRICT attempt
  FROM aquabest_internal.command_results
  WHERE actor_id = actor AND operation = 'staff_task_progress' AND request_key = p_key
  FOR UPDATE;

  IF attempt.request IS DISTINCT FROM args THEN
    RAISE EXCEPTION 'Task request already used';
  END IF;
  IF attempt.result IS NOT NULL THEN
    RETURN jsonb_populate_record(NULL::public.orders, attempt.result);
  END IF;

  SELECT * INTO STRICT target FROM public.orders WHERE id = p_order_id FOR UPDATE;

  IF NOT aquabest_internal.is_order_payment_eligible(target) THEN
    RAISE EXCEPTION 'Electronic payment must be verified before progressing order %.', target.id;
  END IF;

  IF p_kind = 'pickup_complete' THEN
    IF target.status <> 'Ready' OR target.service NOT IN ('Pickup', 'Drop-off for Later Pickup')
       OR (target.assigned_employee_id IS NOT NULL AND target.assigned_employee_id <> staff.id) THEN
      RAISE EXCEPTION 'Pickup is not ready for this employee';
    END IF;

    -- For pickup completion, never fabricate payment on an unverified electronic order.
    -- Cash pay-upon-pickup or verified partial-paid order settles its exact remaining cash balance atomically.
    remaining_cents := greatest(0, target.total_cents - coalesce(target.amount_paid_cents, 0));
    IF target.payment_status <> 'Paid' AND remaining_cents > 0 THEN
      IF target.payment_method <> 'cash' AND target.payment_status <> 'Partially Paid' THEN
        RAISE EXCEPTION 'Verify electronic payment before completing customer pickup.';
      END IF;
      UPDATE public.payments
      SET status = 'Paid',
          verified_by = coalesce(verified_by, actor),
          verified_at = coalesce(verified_at, now())
      WHERE order_id = target.id AND status NOT IN ('Paid', 'Refunded', 'Rejected');

      UPDATE public.orders
      SET status = 'Picked Up',
          payment_status = 'Paid',
          amount_paid_cents = target.total_cents,
          remaining_balance_cents = 0,
          actual_cash_collected_cents = coalesce(actual_cash_collected_cents, 0) + remaining_cents,
          assigned_employee_id = staff.id,
          assigned_staff = staff.full_name,
          completed_at = now(),
          updated_at = now()
      WHERE id = target.id
      RETURNING * INTO target;
    ELSE
      UPDATE public.orders
      SET status = 'Picked Up',
          assigned_employee_id = staff.id,
          assigned_staff = staff.full_name,
          completed_at = now(),
          updated_at = now()
      WHERE id = target.id
      RETURNING * INTO target;
    END IF;
  ELSE
    IF target.assigned_employee_id IS DISTINCT FROM staff.id THEN
      RAISE EXCEPTION 'This task belongs to another employee' USING ERRCODE = '42501';
    END IF;
    IF p_kind IN ('collection_site', 'collection_station') THEN
      SELECT sum(quantity) INTO expected FROM public.order_items WHERE order_id = target.id;
      IF target.status <> 'Confirmed' OR target.staff_task_kind IS DISTINCT FROM 'collection'
         OR expected IS NULL OR p_qty IS DISTINCT FROM expected::integer THEN
        RAISE EXCEPTION 'The collection count or task state needs review';
      END IF;
      IF p_kind = 'collection_station' AND target.actual_empties_collected IS DISTINCT FROM p_qty THEN
        RAISE EXCEPTION 'Record the collection before station receipt';
      END IF;
      UPDATE public.orders
      SET actual_empties_collected = p_qty,
          updated_at = now(),
          staff_task_kind = CASE WHEN p_kind = 'collection_station' THEN NULL ELSE staff_task_kind END,
          assigned_employee_id = CASE WHEN p_kind = 'collection_station' THEN NULL ELSE assigned_employee_id END,
          assigned_staff = CASE WHEN p_kind = 'collection_station' THEN 'Unassigned' ELSE assigned_staff END
      WHERE id = target.id
      RETURNING * INTO target;
    ELSIF p_kind = 'refill_complete' THEN
      IF target.status <> 'Preparing' OR target.staff_task_kind IS DISTINCT FROM 'refill' THEN
        RAISE EXCEPTION 'Start the preparation task before marking it prepared';
      END IF;
      UPDATE public.orders
      SET status = 'Ready',
          staff_task_kind = NULL,
          assigned_employee_id = NULL,
          assigned_staff = 'Unassigned',
          updated_at = now()
      WHERE id = target.id
      RETURNING * INTO target;
    ELSIF target.status <> 'Out for Delivery' THEN
      RAISE EXCEPTION 'The trip has not been dispatched';
    END IF;
  END IF;

  INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
  VALUES (
    actor, staff.full_name, 'staff', 'Operations', 'order', target.id, p_kind,
    jsonb_build_object('status', target.status, 'quantity', p_qty, 'payment_status', target.payment_status)
  );

  UPDATE aquabest_internal.command_results
  SET result = to_jsonb(target)
  WHERE actor_id = actor AND operation = 'staff_task_progress' AND request_key = p_key;

  RETURN target;
END;
$$;

REVOKE ALL ON FUNCTION public.record_staff_task_progress(text, text, text, integer) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_staff_task_progress(text, text, text, integer) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
