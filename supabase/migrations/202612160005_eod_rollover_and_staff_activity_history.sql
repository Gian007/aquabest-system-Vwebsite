-- Forward Migration (PREPARED ONLY — NOT APPLIED TO PRODUCTION)
-- Execution Order: After 202612160004_atomic_delivery_settlement_and_order_rpcs.sql
-- Purpose (PART 3 — End-of-Day Order Management, Rollover & Staff Activity History):
--   1. Add additive carry-over metadata columns on public.orders (carried_over_at, carried_over_days,
--      eod_classification) without mutating historical completed orders.
--   2. Correct public.auto_cancel_overdue_orders_past_8pm() to strictly enforce the 3-case EOD policy:
--      - CASE A (Unclaimed, Unprocessed, Unpaid same-day/earlier-day): auto-expires past 8:00 PM Manila,
--        preserves full order record, safely releases station inventory & lent_assets, records audit_logs
--        and customer notification.
--      - CASE B (Already Claimed or Started by Staff): NEVER auto-cancels; preserves assignment, marks
--        carried_over_at / carried_over_days, notifies Manager, logs task_carried_over audit event.
--      - CASE C (Paid, Partially Paid, or Pending Digital Verification): NEVER auto-cancels; preserves
--        payment records, routes to Manager financial/payment review, logs eod_financial_review_hold.
--      - Future-scheduled orders, Walk-in counter sales, Delivered/Picked Up/Completed, and Failed visits
--        are strictly excluded.
--   3. Add public.list_my_staff_activity_history(p_limit) RPC scoped strictly to the authenticated
--      employee's auth.uid() / employees.id (prevents cross-employee leakage and preserves reassignment trails).
--   4. Add public.reassign_carried_over_order(p_order_id, p_target_employee_id, p_reason) RPC (Manager-only)
--      preserving both the original employee's history and the new employee's assignment audit event.

BEGIN;

-- 1. Additive carry-over tracking columns on public.orders
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS carried_over_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS carried_over_days INTEGER NOT NULL DEFAULT 0
    CHECK (carried_over_days >= 0),
  ADD COLUMN IF NOT EXISTS eod_classification TEXT
    CHECK (eod_classification IS NULL OR eod_classification IN ('auto_cancelled', 'carried_over', 'financial_review_hold'));

CREATE INDEX IF NOT EXISTS idx_orders_carried_over_active
  ON public.orders (assigned_employee_id, carried_over_at DESC)
  WHERE carried_over_at IS NOT NULL
    AND status NOT IN ('Completed', 'Delivered', 'Picked Up', 'Cancelled');

-- 2. Corrected Asia/Manila End-of-Day 3-case processor
CREATE OR REPLACE FUNCTION public.auto_cancel_overdue_orders_past_8pm()
RETURNS SETOF TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  manila_now TIMESTAMP := (now() AT TIME ZONE 'Asia/Manila');
  manila_today DATE := manila_now::date;
  past_8pm BOOLEAN := extract(hour FROM manila_now) >= 20;
  ord public.orders%rowtype;
  item_rec RECORD;
  cutoff_reason TEXT := 'Not processed past 8:00 PM station cutoff';
  sched_date DATE;
  days_over INTEGER;
  is_claimed_or_started BOOLEAN;
  is_financial_protected BOOLEAN;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN;
  END IF;

  FOR ord IN
    SELECT o.*
    FROM public.orders o
    WHERE o.status NOT IN ('Completed', 'Delivered', 'Picked Up', 'Cancelled')
      AND NOT (o.source = 'Walk-in' AND o.service = 'Walk-in')
      AND (
        coalesce(o.preferred_delivery_date, o.business_date) < manila_today
        OR (past_8pm AND coalesce(o.preferred_delivery_date, o.business_date) = manila_today)
      )
    FOR UPDATE SKIP LOCKED
  LOOP
    sched_date := coalesce(ord.preferred_delivery_date, ord.business_date);
    days_over := GREATEST(1, (manila_today - sched_date));

    is_claimed_or_started :=
      ord.assigned_employee_id IS NOT NULL
      OR ord.staff_task_kind IS NOT NULL
      OR (nullif(btrim(coalesce(ord.assigned_staff, '')), '') IS NOT NULL
          AND lower(btrim(ord.assigned_staff)) NOT IN ('unassigned', 'station counter'))
      OR ord.status IN ('Preparing', 'Ready', 'Out for Delivery')
      OR coalesce(ord.actual_empties_collected, 0) > 0;

    is_financial_protected :=
      coalesce(ord.payment_status, 'Unpaid') IN ('Paid', 'Partially Paid', 'Pending Verification', 'Refunded')
      OR coalesce(ord.amount_paid_cents, 0) > 0
      OR (lower(coalesce(ord.payment_method, 'cash')) IN ('gcash', 'bpi', 'bdo')
          AND nullif(btrim(coalesce(ord.payment_reference, '')), '') IS NOT NULL);

    -- CASE B: Already claimed or started by Staff -> NEVER auto-cancel; mark carried over & notify Manager
    IF is_claimed_or_started THEN
      UPDATE public.orders
      SET carried_over_at = coalesce(carried_over_at, now()),
          carried_over_days = GREATEST(coalesce(carried_over_days, 0), days_over),
          eod_classification = 'carried_over',
          updated_at = now()
      WHERE id = ord.id;

      IF ord.carried_over_at IS NULL THEN
        INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
        VALUES (
          auth.uid(),
          'System EOD Rollover (Asia/Manila)',
          'system',
          'Operations',
          'order',
          ord.id,
          'task_carried_over',
          jsonb_build_object(
            'assigned_employee_id', ord.assigned_employee_id,
            'assigned_staff', ord.assigned_staff,
            'status', ord.status,
            'scheduled_date', sched_date,
            'days_carried_over', days_over
          )
        );
      END IF;
      CONTINUE;
    END IF;

    -- CASE C: Paid, Partially Paid, or Pending Digital Verification -> NEVER auto-cancel; route to Manager review
    IF is_financial_protected THEN
      UPDATE public.orders
      SET carried_over_at = coalesce(carried_over_at, now()),
          carried_over_days = GREATEST(coalesce(carried_over_days, 0), days_over),
          eod_classification = 'financial_review_hold',
          updated_at = now()
      WHERE id = ord.id;

      IF ord.carried_over_at IS NULL THEN
        INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
        VALUES (
          auth.uid(),
          'System EOD Financial Guard (Asia/Manila)',
          'system',
          'Payments',
          'order',
          ord.id,
          'eod_financial_review_hold',
          jsonb_build_object(
            'payment_status', ord.payment_status,
            'payment_method', ord.payment_method,
            'amount_paid_cents', coalesce(ord.amount_paid_cents, 0),
            'remaining_balance_cents', coalesce(ord.remaining_balance_cents, ord.total_cents),
            'scheduled_date', sched_date,
            'days_carried_over', days_over
          )
        );
      END IF;
      CONTINUE;
    END IF;

    -- CASE A: Unclaimed, unprocessed, unpaid order past 8:00 PM Manila -> Safe automatic expiration
    IF ord.status NOT IN ('Pending Confirmation', 'Confirmed') THEN
      CONTINUE;
    END IF;

    UPDATE public.refill_tasks
    SET task_status = 'cancelled', updated_at = now()
    WHERE order_id = ord.id AND task_status NOT IN ('completed', 'cancelled');

    -- Release allocated station inventory safely only for non-custom lent/sold items
    IF ord.ownership IN ('lent', 'sold') THEN
      FOR item_rec IN
        SELECT product_id, quantity
        FROM public.order_items
        WHERE order_id = ord.id
          AND NOT coalesce(is_custom_refill, false)
          AND quantity > 0
      LOOP
        UPDATE public.inventory
        SET quantity = quantity + item_rec.quantity,
            updated_at = now()
        WHERE id = item_rec.product_id;

        INSERT INTO public.inventory_movements(
          id, product_id, movement_type, quantity, reason, order_id, automatic, recorded_by, business_date
        )
        VALUES (
          gen_random_uuid()::text, item_rec.product_id, 'IN', item_rec.quantity,
          'Released from 8:00 PM auto-expired unclaimed order', ord.id, true, auth.uid(), manila_today
        );
      END LOOP;
    END IF;

    IF ord.ownership = 'lent' THEN
      UPDATE public.lent_assets
      SET status = 'Available', customer_id = NULL, customer_name = '', gallon_label = '', updated_at = now()
      WHERE notes = 'Order ' || ord.id AND status = 'For Refill' AND asset_type = 'Store-Owned Gallon';
    END IF;

    UPDATE public.orders
    SET status = 'Cancelled',
        eod_classification = 'auto_cancelled',
        cancel_reason = cutoff_reason,
        cancelled_by = 'System Auto-Cancel (8:00 PM Cutoff)',
        cancelled_at = now(),
        notes = coalesce(nullif(notes, '') || ' | ', '') || 'Auto-cancelled: ' || cutoff_reason,
        updated_at = now()
    WHERE id = ord.id;

    -- Notify customer via order_messages when linked to an online order
    IF ord.customer_id IS NOT NULL THEN
      BEGIN
        INSERT INTO public.order_messages(order_id, sender_role, sender_name, body)
        VALUES (
          ord.id,
          'system',
          'AquaBest Station',
          'Your unclaimed order was automatically expired after the 8:00 PM cutoff (' || sched_date::text || '). You may place a fresh order anytime.'
        );
      EXCEPTION WHEN OTHERS THEN
        -- Non-blocking if order_messages schema differs in older staging snapshots
        NULL;
      END;
    END IF;

    INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
    VALUES (
      auth.uid(),
      'System Auto-Cancel (8:00 PM Cutoff)',
      'system',
      'Operations',
      'order',
      ord.id,
      'order_auto_cancelled_8pm',
      jsonb_build_object(
        'reason', cutoff_reason,
        'scheduled_date', sched_date,
        'business_date', manila_today,
        'processed_at', now()
      )
    );

    RETURN NEXT ord.id;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.auto_cancel_overdue_orders_past_8pm() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.auto_cancel_overdue_orders_past_8pm() TO authenticated;

-- 3. Authenticated Employee-Specific Activity History RPC (PART 3.4)
CREATE OR REPLACE FUNCTION public.list_my_staff_activity_history(p_limit INTEGER DEFAULT 100)
RETURNS TABLE (
  id UUID,
  created_at TIMESTAMPTZ,
  action TEXT,
  category TEXT,
  entity_type TEXT,
  entity_id TEXT,
  actor_id UUID,
  actor_name TEXT,
  actor_role TEXT,
  details JSONB
)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = ''
AS $$
DECLARE
  actor UUID := auth.uid();
  emp public.employees%rowtype;
  safe_limit INTEGER := LEAST(GREATEST(coalesce(p_limit, 100), 1), 250);
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Sign in to view activity history' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO emp
  FROM public.employees e
  WHERE e.auth_user_id = actor AND e.status = 'active'
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active employee account required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    a.id,
    a.created_at,
    a.action,
    a.category,
    a.entity_type,
    a.entity_id,
    a.actor_id,
    a.actor_name,
    a.actor_role,
    a.details
  FROM public.audit_logs a
  WHERE (
    a.actor_id = actor
    OR (a.details->>'assigned_employee_id') = emp.id::text
    OR (a.details->>'previous_employee_id') = emp.id::text
    OR (a.details->>'new_employee_id') = emp.id::text
  )
  AND a.action IN (
    'task_claimed',
    'collection_site',
    'collection_station',
    'refill_complete',
    'delivery_dispatch',
    'delivery_delivered',
    'delivery_failed',
    'pickup_complete',
    'task_carried_over',
    'task_reassigned',
    'order_cancelled_by_staff',
    'order_auto_cancelled_8pm',
    'payment_verified',
    'payment_balance_settled',
    'handover_submitted',
    'handover_auto_recorded',
    'handover_reviewed'
  )
  ORDER BY a.created_at DESC
  LIMIT safe_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.list_my_staff_activity_history(INTEGER) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_my_staff_activity_history(INTEGER) TO authenticated;

-- 4. Manager Reassignment of Carried-Over / Active Tasks (Preserves Prior Employee History)
CREATE OR REPLACE FUNCTION public.reassign_carried_over_order(
  p_order_id TEXT,
  p_target_employee_id UUID,
  p_reason TEXT
)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor UUID := auth.uid();
  mgr public.employees%rowtype;
  target_emp public.employees%rowtype;
  ord public.orders%rowtype;
  clean_reason TEXT := btrim(coalesce(p_reason, ''));
  prev_emp_id UUID;
  prev_staff_name TEXT;
BEGIN
  SELECT * INTO mgr
  FROM public.employees
  WHERE auth_user_id = actor AND status = 'active' AND role = 'manager'
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only an active Manager may reassign operational tasks.' USING ERRCODE = '42501';
  END IF;

  IF char_length(clean_reason) NOT BETWEEN 3 AND 400 THEN
    RAISE EXCEPTION 'Enter a reassignment reason (3 to 400 characters).';
  END IF;

  SELECT * INTO target_emp
  FROM public.employees
  WHERE id = p_target_employee_id AND status = 'active' AND role = 'staff'
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Select an active Staff member to reassign this order.';
  END IF;

  SELECT * INTO STRICT ord FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF ord.status IN ('Completed', 'Delivered', 'Picked Up', 'Cancelled') THEN
    RAISE EXCEPTION 'Finalized or cancelled orders cannot be reassigned.';
  END IF;

  prev_emp_id := ord.assigned_employee_id;
  prev_staff_name := coalesce(ord.assigned_staff, 'Unassigned');

  UPDATE public.orders
  SET assigned_employee_id = target_emp.id,
      assigned_staff = target_emp.full_name,
      notes = coalesce(nullif(notes, '') || ' | ', '') || 'Reassigned from ' || prev_staff_name || ' to ' || target_emp.full_name || ': ' || clean_reason,
      updated_at = now()
  WHERE id = ord.id
  RETURNING * INTO ord;

  -- Preserves traceability for BOTH previous employee and new employee
  INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
  VALUES (
    actor, mgr.full_name, 'manager', 'Operations', 'order', ord.id, 'task_reassigned',
    jsonb_build_object(
      'previous_employee_id', prev_emp_id,
      'previous_staff_name', prev_staff_name,
      'new_employee_id', target_emp.id,
      'new_staff_name', target_emp.full_name,
      'reason', clean_reason,
      'carried_over_days', coalesce(ord.carried_over_days, 0)
    )
  );

  RETURN ord;
END;
$$;

REVOKE ALL ON FUNCTION public.reassign_carried_over_order(TEXT, UUID, TEXT) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reassign_carried_over_order(TEXT, UUID, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;

