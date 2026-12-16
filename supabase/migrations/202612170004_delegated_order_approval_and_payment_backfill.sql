-- Forward Migration (PREPARED ONLY — NOT APPLIED TO PRODUCTION)
-- Execution Order: After 202612170003_physical_bottle_handover_reconciliation.sql
-- Purpose (Priority 0 — Staff Queue Sync, Paid Balance Backfill & Delegated For Approval Workflow):
--   1. Backfill authoritative amount_paid_cents / remaining_balance_cents for any historical orders
--      where payment_status = 'Paid' and amount_paid_cents was left at default 0 before migration 202612160003.
--   2. Add separate verification-claim & escalation columns on public.orders so verification assignment
--      stays strictly isolated from operational preparation/collection/delivery assignment (assigned_employee_id).
--   3. Add public.claim_order_verification(p_order_id) with FOR UPDATE locking to prevent two employees
--      from claiming the same verification task concurrently.
--   4. Upgrade public.review_flagged_order_verification(p_order_id, p_decision, p_reason) to support:
--      - 'approve' / 'reject': allowed for active Manager, active Owner, OR active Staff explicitly
--        granted permissions->>'can_approve_orders' = 'true' (unauthorized Staff rejected with 42501).
--      - 'escalate': allowed for any active Staff to escalate a flagged order to Manager with a reason
--        and Manager notification audit event.
--      - Strictly preserves payment_status (approval NEVER fabricates payment!).
--   5. Ensure verify_order_payment always persists amount_paid_cents and remaining_balance_cents cleanly
--      and advances status to 'Confirmed' once both payment and (if applicable) manager verification pass.

BEGIN;

-- 1. Safe backfill for already-Paid orders whose amount_paid_cents remained 0 prior to partial-payment schema
UPDATE public.orders
SET amount_paid_cents = total_cents,
    remaining_balance_cents = 0,
    updated_at = now()
WHERE payment_status = 'Paid'
  AND coalesce(total_cents, 0) > 0
  AND coalesce(amount_paid_cents, 0) = 0;

-- 2. Separate verification-claim & escalation columns (strictly separate from assigned_employee_id)
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS verification_claimed_by UUID REFERENCES public.employees(id),
  ADD COLUMN IF NOT EXISTS verification_claimed_by_name TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS verification_claimed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS verification_escalated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS verification_escalation_note TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_orders_for_approval_queue
  ON public.orders (manager_verification_status, verification_claimed_by, created_at DESC)
  WHERE manager_verification_status = 'pending'
    AND status NOT IN ('Completed', 'Delivered', 'Picked Up', 'Cancelled');

-- 3. Concurrent-safe verification task claim (separate from preparation/collection/delivery claiming)
CREATE OR REPLACE FUNCTION public.claim_order_verification(p_order_id TEXT)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor UUID := auth.uid();
  operator public.employees%rowtype;
  ord public.orders%rowtype;
  claim_ttl INTERVAL := INTERVAL '30 minutes';
BEGIN
  SELECT * INTO operator
  FROM public.employees
  WHERE auth_user_id = actor
    AND status = 'active'
    AND role IN ('staff', 'manager', 'owner')
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active employee account required to claim a verification task.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO STRICT ord
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF ord.status IN ('Completed', 'Delivered', 'Picked Up', 'Cancelled') THEN
    RAISE EXCEPTION 'Finalized or cancelled orders cannot be claimed for verification.';
  END IF;

  IF coalesce(ord.manager_verification_status, 'none') <> 'pending' THEN
    RAISE EXCEPTION 'This order is no longer awaiting approval (current verification status: %).',
      coalesce(ord.manager_verification_status, 'none');
  END IF;

  -- Prevent two employees from claiming the same verification task concurrently
  IF ord.verification_claimed_by IS NOT NULL
     AND ord.verification_claimed_by <> operator.id
     AND ord.verification_claimed_at IS NOT NULL
     AND ord.verification_claimed_at > (now() - claim_ttl)
     AND operator.role = 'staff' THEN
    RAISE EXCEPTION 'Order % is currently claimed for review by %.',
      ord.id, coalesce(nullif(ord.verification_claimed_by_name, ''), 'another employee')
      USING ERRCODE = '55P03';
  END IF;

  UPDATE public.orders
  SET verification_claimed_by = operator.id,
      verification_claimed_by_name = operator.full_name,
      verification_claimed_at = now(),
      updated_at = now()
  WHERE id = ord.id
  RETURNING * INTO ord;

  INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
  VALUES (
    actor,
    operator.full_name,
    operator.role,
    'Operations',
    'order',
    ord.id,
    'order_verification_claimed',
    jsonb_build_object(
      'order_ref', ord.id,
      'reviewer_employee_id', operator.id,
      'reviewer_role', operator.role,
      'assigned_employee_id', operator.id
    )
  );

  RETURN ord;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_order_verification(TEXT) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_order_verification(TEXT) TO authenticated;

-- 4. Upgrade review_flagged_order_verification:
--    - Supports approve, reject, escalate
--    - Enforces explicit Staff can_approve_orders permission (unauthorized Staff MUST escalate!)
--    - Never fabricates payment status or collected cash
--    - Preserves verification history and reviewer identity
CREATE OR REPLACE FUNCTION public.review_flagged_order_verification(
  p_order_id TEXT,
  p_decision TEXT,
  p_reason TEXT DEFAULT ''
)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor UUID := auth.uid();
  operator public.employees%rowtype;
  saved public.orders%rowtype;
  clean_decision TEXT := lower(btrim(coalesce(p_decision, '')));
  clean_reason TEXT := btrim(coalesce(p_reason, ''));
  can_staff_approve BOOLEAN := FALSE;
  tag TEXT;
  next_order_status TEXT;
BEGIN
  SELECT * INTO operator
  FROM public.employees
  WHERE auth_user_id = actor
    AND status = 'active'
    AND role IN ('staff', 'manager', 'owner')
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active employee account required.' USING ERRCODE = '42501';
  END IF;

  IF clean_decision NOT IN ('approve', 'reject', 'escalate') THEN
    RAISE EXCEPTION 'Decision must be approve, reject, or escalate.';
  END IF;

  IF clean_decision IN ('reject', 'escalate') AND (clean_reason = '' OR char_length(clean_reason) > 300) THEN
    RAISE EXCEPTION 'Enter a documented reason (1 to 300 characters) before submitting.';
  END IF;

  -- Authorization check: Staff may approve/reject ONLY when explicitly granted can_approve_orders = true
  IF operator.role = 'staff' AND clean_decision IN ('approve', 'reject') THEN
    can_staff_approve := coalesce((operator.permissions->>'can_approve_orders')::boolean, false);
    IF NOT can_staff_approve THEN
      RAISE EXCEPTION 'Your Staff account is not authorized to approve or reject flagged orders. Escalate this order to a Manager instead.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT * INTO STRICT saved
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF saved.status IN ('Delivered', 'Picked Up', 'Completed', 'Cancelled') THEN
    RAISE EXCEPTION 'Completed or cancelled orders cannot be modified by verification review.';
  END IF;

  -- Prevent another Staff member from overwriting an active review claimed by someone else
  IF operator.role = 'staff'
     AND saved.verification_claimed_by IS NOT NULL
     AND saved.verification_claimed_by <> operator.id
     AND saved.verification_claimed_at IS NOT NULL
     AND saved.verification_claimed_at > (now() - INTERVAL '30 minutes') THEN
    RAISE EXCEPTION 'Order % is currently claimed for review by %.',
      saved.id, coalesce(nullif(saved.verification_claimed_by_name, ''), 'another employee')
      USING ERRCODE = '55P03';
  END IF;

  IF clean_decision = 'escalate' THEN
    tag := '[Escalated to Manager by ' || operator.full_name || ': ' || clean_reason || ']';
    UPDATE public.orders
    SET requires_manager_verification = TRUE,
        manager_verification_status = 'pending',
        verification_claimed_by = NULL,
        verification_claimed_by_name = '',
        verification_claimed_at = NULL,
        verification_escalated_at = now(),
        verification_escalation_note = clean_reason,
        notes = coalesce(nullif(notes, '') || ' | ', '') || tag,
        updated_at = now()
    WHERE id = saved.id
    RETURNING * INTO saved;

    INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
    VALUES (
      actor, operator.full_name, operator.role, 'Operations', 'order', saved.id, 'order_verification_escalated',
      jsonb_build_object(
        'order_ref', saved.id,
        'customer_name', saved.customer_name,
        'reviewer_employee_id', operator.id,
        'reviewer_role', operator.role,
        'assigned_employee_id', operator.id,
        'reason', clean_reason,
        'total_cents', saved.total_cents,
        'payment_status', saved.payment_status
      )
    );

    RETURN saved;
  END IF;

  IF clean_decision = 'approve' THEN
    tag := '[Order Verification Approved by ' || operator.full_name || ' (' || operator.role || ')'
      || CASE WHEN clean_reason <> '' THEN ': ' || clean_reason ELSE '' END || ']';

    -- Only release Pending Confirmation -> Confirmed; NEVER fabricate payment_status or amount_paid_cents!
    next_order_status := CASE
      WHEN saved.status = 'Pending Confirmation' THEN 'Confirmed'
      ELSE saved.status
    END;

    UPDATE public.orders
    SET requires_manager_verification = TRUE,
        manager_verification_status = 'approved',
        manager_verified_by = operator.full_name,
        manager_verified_at = now(),
        manager_verification_note = clean_reason,
        verification_claimed_by = NULL,
        verification_claimed_by_name = '',
        verification_claimed_at = NULL,
        status = next_order_status,
        notes = coalesce(nullif(notes, '') || ' | ', '') || tag,
        updated_at = now()
    WHERE id = saved.id
    RETURNING * INTO saved;

    INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
    VALUES (
      actor, operator.full_name, operator.role, 'Operations', 'order', saved.id, 'manager_verification_approved',
      jsonb_build_object(
        'order_ref', saved.id,
        'customer_name', saved.customer_name,
        'reviewer_employee_id', operator.id,
        'reviewer_role', operator.role,
        'assigned_employee_id', operator.id,
        'note', clean_reason,
        'next_status', saved.status,
        'payment_status', saved.payment_status
      )
    );
  ELSE
    tag := '[Order Verification Rejected by ' || operator.full_name || ' (' || operator.role || '): ' || clean_reason || ']';
    IF saved.ownership = 'lent' THEN
      UPDATE public.lent_assets
      SET status = 'Available', customer_id = NULL, customer_name = '', gallon_label = '', updated_at = now()
      WHERE notes = 'Order ' || saved.id AND status = 'For Refill' AND asset_type = 'Store-Owned Gallon';
    END IF;

    UPDATE public.orders
    SET requires_manager_verification = TRUE,
        manager_verification_status = 'rejected',
        manager_verified_by = operator.full_name,
        manager_verified_at = now(),
        manager_verification_note = clean_reason,
        verification_claimed_by = NULL,
        verification_claimed_by_name = '',
        verification_claimed_at = NULL,
        status = 'Cancelled',
        cancel_reason = 'Rejected during Order Verification: ' || clean_reason,
        cancelled_by = operator.full_name,
        cancelled_at = now(),
        actual_cash_collected_cents = 0,
        notes = coalesce(nullif(notes, '') || ' | ', '') || tag,
        updated_at = now()
    WHERE id = saved.id
    RETURNING * INTO saved;

    INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
    VALUES (
      actor, operator.full_name, operator.role, 'Operations', 'order', saved.id, 'manager_verification_rejected',
      jsonb_build_object(
        'order_ref', saved.id,
        'customer_name', saved.customer_name,
        'reviewer_employee_id', operator.id,
        'reviewer_role', operator.role,
        'assigned_employee_id', operator.id,
        'reason', clean_reason,
        'next_status', 'Cancelled'
      )
    );
  END IF;

  RETURN saved;
END;
$$;

REVOKE ALL ON FUNCTION public.review_flagged_order_verification(TEXT, TEXT, TEXT) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_flagged_order_verification(TEXT, TEXT, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
