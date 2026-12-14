-- Local Migration (PREPARED ONLY — NOT APPLIED TO PRODUCTION)
-- Execution Order: 2 of 3 (after 202612140001_panel_revisions_rush_and_downpayment.sql)
-- Purpose (REV-01 / REV-06 / REV-08):
--   1. Add granular operational permissions JSONB column on public.employees.
--   2. Strictly enforce four access types (Customer, Staff, Manager, Admin['owner']).
--   3. Prevent Admin ('owner') from holding or executing operational POS, preparation,
--      delivery, or payment collection duties, and prevent self-escalation.
--   4. Require explicit can_pos / can_verify_payment assignment on Manager and Staff.
--
-- Review and test in isolated staging with a database backup before any production execution.

BEGIN;

-- 1. Granular operational permissions column on public.employees
ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS permissions JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 2. Backfill role-appropriate defaults without breaking existing active employee accounts
UPDATE public.employees
SET permissions = CASE
  WHEN role = 'owner' THEN jsonb_build_object(
    'can_pos', false,
    'can_prepare', false,
    'can_handle_bottles', false,
    'can_deliver', false,
    'can_verify_payment', false
  )
  WHEN role = 'manager' THEN jsonb_build_object(
    'can_pos', COALESCE((permissions->>'can_pos')::boolean, false),
    'can_prepare', false,
    'can_handle_bottles', COALESCE((permissions->>'can_handle_bottles')::boolean, true),
    'can_deliver', false,
    'can_verify_payment', COALESCE((permissions->>'can_verify_payment')::boolean, true)
  )
  ELSE jsonb_build_object(
    'can_pos', COALESCE((permissions->>'can_pos')::boolean, true),
    'can_prepare', COALESCE((permissions->>'can_prepare')::boolean, true),
    'can_handle_bottles', COALESCE((permissions->>'can_handle_bottles')::boolean, true),
    'can_deliver', COALESCE((permissions->>'can_deliver')::boolean, true),
    'can_verify_payment', COALESCE((permissions->>'can_verify_payment')::boolean, false)
  )
END
WHERE permissions = '{}'::jsonb OR role = 'owner';

-- 3. Trigger preventing privilege escalation, self-assignment, and Admin operational permissions
CREATE OR REPLACE FUNCTION public.enforce_strict_employee_rbac_permissions()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
  actor_role text;
BEGIN
  -- Admin ('owner') can NEVER carry operational POS, preparation, delivery, or payment-collection flags
  IF NEW.role = 'owner' THEN
    NEW.permissions := jsonb_build_object(
      'can_pos', false,
      'can_prepare', false,
      'can_handle_bottles', false,
      'can_deliver', false,
      'can_verify_payment', false
    );
  ELSIF NEW.role = 'manager' THEN
    NEW.permissions := jsonb_build_object(
      'can_pos', COALESCE((NEW.permissions->>'can_pos')::boolean, false),
      'can_prepare', false,
      'can_handle_bottles', COALESCE((NEW.permissions->>'can_handle_bottles')::boolean, true),
      'can_deliver', false,
      'can_verify_payment', COALESCE((NEW.permissions->>'can_verify_payment')::boolean, true)
    );
  ELSE
    NEW.permissions := jsonb_build_object(
      'can_pos', COALESCE((NEW.permissions->>'can_pos')::boolean, true),
      'can_prepare', COALESCE((NEW.permissions->>'can_prepare')::boolean, true),
      'can_handle_bottles', COALESCE((NEW.permissions->>'can_handle_bottles')::boolean, true),
      'can_deliver', COALESCE((NEW.permissions->>'can_deliver')::boolean, true),
      'can_verify_payment', COALESCE((NEW.permissions->>'can_verify_payment')::boolean, false)
    );
  END IF;

  -- When invoked by an authenticated user (not service_role migration), enforce no self-escalation
  IF TG_OP = 'UPDATE' AND actor IS NOT NULL THEN
    IF NEW.role IS DISTINCT FROM OLD.role OR NEW.permissions IS DISTINCT FROM OLD.permissions THEN
      SELECT e.role INTO actor_role
      FROM public.employees e
      WHERE e.auth_user_id = actor AND e.status = 'active'
      LIMIT 1;

      IF actor_role IS DISTINCT FROM 'owner' THEN
        RAISE EXCEPTION 'Only an active Admin account may modify roles or operational permissions.'
          USING ERRCODE = '42501';
      END IF;

      IF NEW.auth_user_id = actor THEN
        RAISE EXCEPTION 'Self-assignment of roles or operational permissions is prohibited.'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_strict_employee_rbac ON public.employees;
CREATE TRIGGER trg_enforce_strict_employee_rbac
  BEFORE INSERT OR UPDATE ON public.employees
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_strict_employee_rbac_permissions();

-- 4. Helper function for RLS/RPC operational permission checks
CREATE OR REPLACE FUNCTION public.current_employee_has_permission(p_perm text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.employees e
    WHERE e.auth_user_id = auth.uid()
      AND e.status = 'active'
      AND e.role IN ('staff', 'manager')
      AND COALESCE((e.permissions ->> p_perm)::boolean, false) = true
  );
$$;

REVOKE ALL ON FUNCTION public.current_employee_has_permission(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.current_employee_has_permission(text) TO authenticated;

-- 5. Tighten verify_order_payment so Admin ('owner') is strictly monitoring-only and
--    authorized Staff (with can_verify_payment) or Manager verify payments cleanly without Admin bottleneck.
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

  -- REV-01: Admin ('owner') is strictly monitoring/configuration and cannot collect/verify operational payments
  IF operator.role = 'owner' THEN
    RAISE EXCEPTION 'Admin accounts are monitoring-only and cannot execute operational payment verification or collection. Use a separate Staff or Manager account.'
      USING ERRCODE = '42501';
  END IF;

  can_verify_digital := COALESCE((operator.permissions->>'can_verify_payment')::boolean, operator.role = 'manager');

  IF jsonb_typeof(p_change) IS DISTINCT FROM 'object'
     OR p_change - ARRAY['status','actual_cash_collected_cents','actual_delivered_qty','actual_empties_collected','proof_photo_path','notes'] <> '{}'::jsonb THEN
    RAISE EXCEPTION 'Unsupported payment verification fields';
  END IF;

  SELECT * INTO STRICT saved FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF saved.status = 'Cancelled' THEN
    RAISE EXCEPTION 'Cancelled orders require a financial correction';
  END IF;

  IF next_status IS NOT NULL AND next_status <> saved.status
     AND NOT (saved.status = 'Out for Delivery' AND next_status = 'Delivered')
     AND NOT (saved.status = 'Ready' AND saved.service IN ('Drop-off for Later Pickup', 'Pickup') AND next_status IN ('Picked Up', 'Completed')) THEN
    RAISE EXCEPTION 'This fulfillment transition cannot confirm payment';
  END IF;

  IF saved.payment_method <> 'cash' AND NOT can_verify_digital THEN
    RAISE EXCEPTION 'Manual electronic payment verification requires can_verify_payment permission.'
      USING ERRCODE = '42501';
  END IF;

  IF operator.role = 'staff' AND saved.payment_method = 'cash' AND (
       saved.assigned_employee_id IS DISTINCT FROM operator.id
       OR saved.status NOT IN ('Out for Delivery', 'Delivered', 'Ready', 'Picked Up', 'Completed')
       OR cash IS DISTINCT FROM GREATEST(0, saved.total_cents - COALESCE(saved.amount_paid_cents, 0))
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
  IF saved.payment_method <> 'cash' AND nullif(trim(receipt.reference_number), '') IS NULL THEN
    RAISE EXCEPTION 'Record a verified payment reference before approval';
  END IF;

  IF receipt.status = 'Paid' AND saved.payment_status = 'Paid'
     AND (next_status IS NULL OR next_status = saved.status) THEN
    RETURN saved;
  END IF;

  UPDATE public.payments
  SET status = 'Paid',
      verified_by = COALESCE(verified_by, actor),
      verified_at = COALESCE(verified_at, now())
  WHERE id = receipt.id;

  -- REV-06: Verified online delivery orders automatically transition out of Pending Confirmation into Confirmed/Preparing queue
  UPDATE public.orders
  SET payment_status = 'Paid',
      amount_paid_cents = saved.total_cents,
      remaining_balance_cents = 0,
      status = COALESCE(
        next_status,
        CASE WHEN saved.status = 'Pending Confirmation' THEN 'Confirmed' ELSE saved.status END
      ),
      actual_cash_collected_cents = COALESCE(cash, actual_cash_collected_cents),
      actual_delivered_qty = COALESCE(delivered, actual_delivered_qty),
      actual_empties_collected = COALESCE(empties, actual_empties_collected),
      proof_photo_path = COALESCE(nullif(p_change->>'proof_photo_path', ''), proof_photo_path),
      notes = COALESCE(p_change->>'notes', notes),
      updated_at = now(),
      completed_at = CASE
        WHEN next_status IN ('Delivered', 'Picked Up', 'Completed') THEN COALESCE(completed_at, now())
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
    'payment_verified',
    jsonb_build_object('payment_id', receipt.id, 'amount_cents', saved.total_cents, 'method', receipt.payment_method)
  );

  RETURN saved;
END;
$$;

REVOKE ALL ON FUNCTION public.verify_order_payment(text, jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_order_payment(text, jsonb) TO authenticated;

COMMIT;
