-- Forward Migration (PREPARED ONLY — NOT APPLIED TO PRODUCTION)
-- Execution Order: After 202612160007_customer_order_reviews.sql
-- Purpose (Phase A & Phase C — EOD Security Hardening, Scheduled Execution & Enriched Staff Activity History):
--   1. Replace overly permissive public.auto_cancel_overdue_orders_past_8pm() (which previously allowed any
--      authenticated customer to execute station-wide mutations AND returned silently when auth.uid() IS NULL
--      during cron/service_role runs).
--   2. Introduce aquabest_internal.process_eod_overdue_orders(p_actor_id, p_actor_name, p_actor_role) with:
--      - Transaction advisory locking (pg_try_advisory_xact_lock) for idempotent, race-safe execution
--      - Strict Asia/Manila 8:00 PM cutoff evaluation
--      - Safe handling when an order is BOTH claimed/started AND financially protected (preserves assignment
--        AND marks financial_hold_active in audit details without ever auto-cancelling)
--      - Explicit audit events: task_carried_over, eod_financial_review_hold, order_auto_cancelled_8pm
--   3. Expose:
--      - public.run_eod_overdue_orders_scheduled() -> executable ONLY by service_role / postgres (no auth.uid() required)
--      - public.auto_cancel_overdue_orders_past_8pm() -> restricted to active Manager / Owner (manual recovery)
--        or service_role; raises 42501 for customers and ordinary staff.
--   4. Upgrade public.list_my_staff_activity_history(p_limit) to return readable summaries, order references,
--      and all task, carry-over, reassignment, payment, cash handover, and bottle handover events scoped strictly
--      to the authenticated employee.

BEGIN;

-- 1. Core internal EOD processor (callable by scheduled service_role runner or authorized Manager/Owner recovery)
CREATE OR REPLACE FUNCTION aquabest_internal.process_eod_overdue_orders(
  p_actor_id UUID DEFAULT NULL,
  p_actor_name TEXT DEFAULT 'System EOD Scheduler (Asia/Manila)',
  p_actor_role TEXT DEFAULT 'system'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  manila_now TIMESTAMP := (now() AT TIME ZONE 'Asia/Manila');
  manila_today DATE := manila_now::date;
  past_8pm BOOLEAN := extract(hour FROM manila_now) >= 20;
  lock_acquired BOOLEAN;
  ord public.orders%rowtype;
  item_rec RECORD;
  cutoff_reason TEXT := 'Not processed past 8:00 PM station cutoff';
  sched_date DATE;
  days_over INTEGER;
  is_claimed_or_started BOOLEAN;
  is_financial_protected BOOLEAN;
  cancelled_ids TEXT[] := ARRAY[]::TEXT[];
  carried_over_ids TEXT[] := ARRAY[]::TEXT[];
  financial_hold_ids TEXT[] := ARRAY[]::TEXT[];
  already_logged BOOLEAN;
BEGIN
  -- Prevent overlapping concurrent EOD executions across cron and manual recovery
  lock_acquired := pg_try_advisory_xact_lock(hashtext('aquabest_eod_overdue_processor_v2'));
  IF NOT lock_acquired THEN
    RETURN jsonb_build_object(
      'ok', true,
      'skipped_concurrent', true,
      'business_date', manila_today,
      'cancelled_ids', cancelled_ids,
      'carried_over_ids', carried_over_ids,
      'financial_hold_ids', financial_hold_ids
    );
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

    -- CASE B (including combined Claimed + Financially Protected): NEVER auto-cancel; preserve assignment & surface holds
    IF is_claimed_or_started THEN
      UPDATE public.orders
      SET carried_over_at = coalesce(carried_over_at, now()),
          carried_over_days = GREATEST(coalesce(carried_over_days, 0), days_over),
          eod_classification = 'carried_over',
          updated_at = now()
      WHERE id = ord.id;

      carried_over_ids := array_append(carried_over_ids, ord.id);

      -- Deduplicate per (order, business_date) so repeated EOD runs never spam Manager notifications
      SELECT EXISTS (
        SELECT 1 FROM public.audit_logs a
        WHERE a.entity_type = 'order'
          AND a.entity_id = ord.id
          AND a.action = 'task_carried_over'
          AND (a.details->>'business_date') = manila_today::text
      ) INTO already_logged;

      IF NOT already_logged THEN
        INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
        VALUES (
          p_actor_id,
          p_actor_name,
          p_actor_role,
          'Operations',
          'order',
          ord.id,
          'task_carried_over',
          jsonb_build_object(
            'order_ref', ord.id,
            'customer_name', ord.customer_name,
            'assigned_employee_id', ord.assigned_employee_id,
            'assigned_staff', coalesce(ord.assigned_staff, 'Assigned Staff'),
            'status', ord.status,
            'scheduled_date', sched_date,
            'business_date', manila_today,
            'days_carried_over', days_over,
            'financial_hold_active', is_financial_protected,
            'payment_status', ord.payment_status,
            'amount_paid_cents', coalesce(ord.amount_paid_cents, 0)
          )
        );
      END IF;

      -- If also financially protected, log a single daily financial hold alert as well
      IF is_financial_protected THEN
        financial_hold_ids := array_append(financial_hold_ids, ord.id);
        SELECT EXISTS (
          SELECT 1 FROM public.audit_logs a
          WHERE a.entity_type = 'order'
            AND a.entity_id = ord.id
            AND a.action = 'eod_financial_review_hold'
            AND (a.details->>'business_date') = manila_today::text
        ) INTO already_logged;

        IF NOT already_logged THEN
          INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
          VALUES (
            p_actor_id,
            p_actor_name,
            p_actor_role,
            'Payments',
            'order',
            ord.id,
            'eod_financial_review_hold',
            jsonb_build_object(
              'order_ref', ord.id,
              'customer_name', ord.customer_name,
              'assigned_employee_id', ord.assigned_employee_id,
              'assigned_staff', coalesce(ord.assigned_staff, 'Assigned Staff'),
              'payment_status', ord.payment_status,
              'payment_method', ord.payment_method,
              'amount_paid_cents', coalesce(ord.amount_paid_cents, 0),
              'remaining_balance_cents', coalesce(ord.remaining_balance_cents, ord.total_cents),
              'scheduled_date', sched_date,
              'business_date', manila_today,
              'days_carried_over', days_over
            )
          );
        END IF;
      END IF;

      CONTINUE;
    END IF;

    -- CASE C: Unclaimed but Paid, Partially Paid, or Pending Digital Verification -> NEVER auto-cancel
    IF is_financial_protected THEN
      UPDATE public.orders
      SET carried_over_at = coalesce(carried_over_at, now()),
          carried_over_days = GREATEST(coalesce(carried_over_days, 0), days_over),
          eod_classification = 'financial_review_hold',
          updated_at = now()
      WHERE id = ord.id;

      financial_hold_ids := array_append(financial_hold_ids, ord.id);

      SELECT EXISTS (
        SELECT 1 FROM public.audit_logs a
        WHERE a.entity_type = 'order'
          AND a.entity_id = ord.id
          AND a.action = 'eod_financial_review_hold'
          AND (a.details->>'business_date') = manila_today::text
      ) INTO already_logged;

      IF NOT already_logged THEN
        INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
        VALUES (
          p_actor_id,
          p_actor_name,
          p_actor_role,
          'Payments',
          'order',
          ord.id,
          'eod_financial_review_hold',
          jsonb_build_object(
            'order_ref', ord.id,
            'customer_name', ord.customer_name,
            'payment_status', ord.payment_status,
            'payment_method', ord.payment_method,
            'amount_paid_cents', coalesce(ord.amount_paid_cents, 0),
            'remaining_balance_cents', coalesce(ord.remaining_balance_cents, ord.total_cents),
            'scheduled_date', sched_date,
            'business_date', manila_today,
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

    -- Release reserved station stock ONLY if OUT allocation exists and no IN release already recorded
    IF ord.ownership IN ('lent', 'sold') THEN
      FOR item_rec IN
        SELECT product_id, quantity
        FROM public.order_items
        WHERE order_id = ord.id
          AND NOT coalesce(is_custom_refill, false)
          AND quantity > 0
      LOOP
        IF EXISTS (
          SELECT 1 FROM public.inventory_movements m
          WHERE m.order_id = ord.id AND m.product_id = item_rec.product_id AND m.movement_type = 'OUT'
        ) AND NOT EXISTS (
          SELECT 1 FROM public.inventory_movements m
          WHERE m.order_id = ord.id AND m.product_id = item_rec.product_id AND m.movement_type = 'IN'
            AND m.reason ILIKE '%auto-expired%'
        ) THEN
          UPDATE public.inventory
          SET quantity = quantity + item_rec.quantity,
              updated_at = now()
          WHERE id = item_rec.product_id;

          INSERT INTO public.inventory_movements(
            id, product_id, movement_type, quantity, reason, order_id, automatic, recorded_by, business_date
          )
          VALUES (
            gen_random_uuid()::text, item_rec.product_id, 'IN', item_rec.quantity,
            'Released from 8:00 PM auto-expired unclaimed order', ord.id, true, p_actor_id, manila_today
          );
        END IF;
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
        NULL;
      END;
    END IF;

    INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
    VALUES (
      p_actor_id,
      p_actor_name,
      p_actor_role,
      'Operations',
      'order',
      ord.id,
      'order_auto_cancelled_8pm',
      jsonb_build_object(
        'order_ref', ord.id,
        'customer_name', ord.customer_name,
        'reason', cutoff_reason,
        'scheduled_date', sched_date,
        'business_date', manila_today,
        'processed_at', now()
      )
    );

    cancelled_ids := array_append(cancelled_ids, ord.id);
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'skipped_concurrent', false,
    'business_date', manila_today,
    'past_8pm', past_8pm,
    'cancelled_ids', cancelled_ids,
    'carried_over_ids', carried_over_ids,
    'financial_hold_ids', financial_hold_ids
  );
END;
$$;

REVOKE ALL ON FUNCTION aquabest_internal.process_eod_overdue_orders(UUID, TEXT, TEXT) FROM public, anon, authenticated;

-- 2. Scheduled backend entrypoint (service_role / postgres cron ONLY — works with auth.uid() IS NULL)
CREATE OR REPLACE FUNCTION public.run_eod_overdue_orders_scheduled()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  jwt_role TEXT := coalesce(current_setting('request.jwt.claim.role', true), '');
BEGIN
  IF current_user NOT IN ('postgres', 'supabase_admin', 'service_role')
     AND jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Scheduled EOD execution requires service_role or database scheduler privileges.'
      USING ERRCODE = '42501';
  END IF;

  RETURN aquabest_internal.process_eod_overdue_orders(
    NULL,
    'System EOD Scheduler (Asia/Manila)',
    'system'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.run_eod_overdue_orders_scheduled() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.run_eod_overdue_orders_scheduled() TO service_role;

-- 3. Restrict public.auto_cancel_overdue_orders_past_8pm() to authorized Manager/Owner recovery or service_role
--    Customers and ordinary Staff are explicitly rejected with 42501.
CREATE OR REPLACE FUNCTION public.auto_cancel_overdue_orders_past_8pm()
RETURNS SETOF TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor UUID := auth.uid();
  jwt_role TEXT := coalesce(current_setting('request.jwt.claim.role', true), '');
  supervisor public.employees%rowtype;
  res JSONB;
  cid TEXT;
BEGIN
  IF current_user IN ('postgres', 'supabase_admin', 'service_role') OR jwt_role = 'service_role' THEN
    res := aquabest_internal.process_eod_overdue_orders(NULL, 'System EOD Scheduler (Asia/Manila)', 'system');
  ELSE
    IF actor IS NULL THEN
      RAISE EXCEPTION 'Authentication required to trigger EOD recovery.' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO supervisor
    FROM public.employees
    WHERE auth_user_id = actor
      AND status = 'active'
      AND role IN ('manager', 'owner')
    FOR SHARE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Only an active Manager or Owner may manually trigger EOD rollover processing.'
        USING ERRCODE = '42501';
    END IF;

    res := aquabest_internal.process_eod_overdue_orders(
      actor,
      supervisor.full_name || ' (Manual EOD Recovery)',
      supervisor.role
    );
  END IF;

  FOR cid IN
    SELECT jsonb_array_elements_text(coalesce(res->'cancelled_ids', '[]'::jsonb))
  LOOP
    RETURN NEXT cid;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.auto_cancel_overdue_orders_past_8pm() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.auto_cancel_overdue_orders_past_8pm() TO authenticated, service_role;

-- 4. Upgrade list_my_staff_activity_history to preserve backward-compatible columns while joining order metadata
--    and including cash handover & bottle handover events strictly scoped to the authenticated employee.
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
    coalesce(a.details, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
      'order_ref', coalesce(a.details->>'order_ref', a.details->>'order_id', o.order_number, CASE WHEN a.entity_type = 'order' THEN a.entity_id END),
      'customer_name', coalesce(a.details->>'customer_name', o.customer_name)
    )) AS details
  FROM public.audit_logs a
  LEFT JOIN public.orders o
    ON (a.entity_type = 'order' AND o.id = a.entity_id)
    OR (a.details->>'order_id' IS NOT NULL AND o.id = a.details->>'order_id')
  WHERE (
    a.actor_id = actor
    OR (a.details->>'assigned_employee_id') = emp.id::text
    OR (a.details->>'employee_id') = emp.id::text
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
    'down_payment_verified',
    'payment_balance_settled',
    'handover_submitted',
    'handover_auto_recorded',
    'handover_reviewed',
    'cash_handover_verified',
    'cash_handover_discrepancy',
    'bottle_handover_submitted',
    'bottle_handover_verified',
    'bottle_handover_discrepancy'
  )
  ORDER BY a.created_at DESC
  LIMIT safe_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.list_my_staff_activity_history(INTEGER) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_my_staff_activity_history(INTEGER) TO authenticated;

-- 5. Optional pg_cron schedule registration (runs daily at 8:05 PM Asia/Manila = 12:05 UTC when pg_cron is enabled)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    BEGIN
      PERFORM cron.unschedule('aquabest-eod-8pm-manila');
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
    PERFORM cron.schedule(
      'aquabest-eod-8pm-manila',
      '5 12 * * *',
      $cron$SELECT public.run_eod_overdue_orders_scheduled();$cron$
    );
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
