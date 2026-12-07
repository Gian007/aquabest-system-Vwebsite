-- ============================================================================
-- AquaBest Overhaul Additive Migration (2026-12-07)
-- Strictly additive & idempotent: zero destructive drops or data wipes.
-- Covers:
--   1. Structured address fields on public.customer_addresses (Milan / Ayala / Other)
--   2. Customer activity timestamp & order scheduling / redelivery columns
--   3. Order-scoped chat table public.order_messages + RLS
--   4. Borrowed-bottle Collect-Only task table public.bottle_collection_tasks + RLS
--   5. Transaction-safe verify_bottle_collection_return RPC (prevents duplicate stock-in)
--   6. 10:00 PM Asia/Manila Daily Summary schedule seed in public.business_settings
-- ============================================================================

-- 1. Structured address columns (Milan Residence / Ayala Commercial / Other)
ALTER TABLE public.customer_addresses ADD COLUMN IF NOT EXISTS location_type TEXT NOT NULL DEFAULT 'other';
ALTER TABLE public.customer_addresses ADD COLUMN IF NOT EXISTS tower TEXT DEFAULT '';
ALTER TABLE public.customer_addresses ADD COLUMN IF NOT EXISTS floor_no TEXT DEFAULT '';
ALTER TABLE public.customer_addresses ADD COLUMN IF NOT EXISTS unit_no TEXT DEFAULT '';
ALTER TABLE public.customer_addresses ADD COLUMN IF NOT EXISTS business_name TEXT DEFAULT '';
ALTER TABLE public.customer_addresses ADD COLUMN IF NOT EXISTS building_area TEXT DEFAULT '';
ALTER TABLE public.customer_addresses ADD COLUMN IF NOT EXISTS delivery_instructions TEXT DEFAULT '';

-- 2. Customer inactivity & Order scheduling / redelivery columns
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS last_order_at TIMESTAMPTZ;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS preferred_delivery_date DATE;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS reschedule_requested_date DATE;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS redelivery_of_order_id TEXT DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_orders_preferred_date
  ON public.orders(preferred_delivery_date)
  WHERE preferred_delivery_date IS NOT NULL;

-- 3. Order-scoped customer <-> staff/manager chat table + RLS
CREATE TABLE IF NOT EXISTS public.order_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id TEXT NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  sender_role TEXT NOT NULL CHECK (sender_role IN ('customer', 'staff', 'manager', 'owner')),
  sender_name TEXT NOT NULL DEFAULT 'Customer',
  sender_auth_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  message TEXT NOT NULL,
  preset_key TEXT DEFAULT '',
  requested_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_messages_order_id
  ON public.order_messages(order_id, created_at ASC);

ALTER TABLE public.order_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS order_messages_read_participants ON public.order_messages;
CREATE POLICY order_messages_read_participants ON public.order_messages
  FOR SELECT TO authenticated
  USING (
    public.aquabest_role() IN ('staff', 'manager', 'owner')
    OR EXISTS (
      SELECT 1
      FROM public.orders o
      JOIN public.customers c ON c.id = o.customer_id
      WHERE o.id = order_id AND c.auth_user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS order_messages_insert_participants ON public.order_messages;
CREATE POLICY order_messages_insert_participants ON public.order_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    public.aquabest_role() IN ('staff', 'manager', 'owner')
    OR (
      sender_role = 'customer'
      AND EXISTS (
        SELECT 1
        FROM public.orders o
        JOIN public.customers c ON c.id = o.customer_id
        WHERE o.id = order_id AND c.auth_user_id = auth.uid()
      )
    )
  );

-- 4. Borrowed-bottle Collect-Only task queue + partial return & shortage tracking
CREATE TABLE IF NOT EXISTS public.bottle_collection_tasks (
  id TEXT PRIMARY KEY,
  customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL,
  customer_email TEXT DEFAULT '',
  customer_phone TEXT DEFAULT '',
  gallon_label TEXT DEFAULT '',
  product_id TEXT NOT NULL DEFAULT 'purified_round5' REFERENCES public.products(id) ON DELETE RESTRICT,
  expected_qty INTEGER NOT NULL CHECK (expected_qty > 0),
  returned_qty INTEGER NOT NULL DEFAULT 0 CHECK (returned_qty >= 0),
  remaining_qty INTEGER NOT NULL DEFAULT 0 CHECK (remaining_qty >= 0),
  shortage_note TEXT DEFAULT '',
  reminder_message TEXT DEFAULT '',
  reminder_sent_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'Queued'
    CHECK (status IN ('Queued', 'In Progress', 'Partial Return', 'Completed', 'Cancelled')),
  stock_in_event_id TEXT,
  return_history JSONB NOT NULL DEFAULT '[]'::JSONB,
  created_by TEXT DEFAULT 'Manager',
  verified_by TEXT DEFAULT '',
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bottle_collection_tasks_status
  ON public.bottle_collection_tasks(status, created_at DESC);

ALTER TABLE public.bottle_collection_tasks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS bottle_collection_tasks_ops ON public.bottle_collection_tasks;
CREATE POLICY bottle_collection_tasks_ops ON public.bottle_collection_tasks
  FOR ALL TO authenticated
  USING (public.aquabest_role() IN ('staff', 'manager', 'owner'))
  WITH CHECK (public.aquabest_role() IN ('staff', 'manager', 'owner'));

-- 5. Transaction-safe bottle return verification & idempotent stock-in RPC (Manager/Owner only)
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
  v_task public.bottle_collection_tasks;
  v_event_id TEXT;
  v_next_returned INTEGER;
  v_next_remaining INTEGER;
  v_next_status TEXT;
  v_now TIMESTAMPTZ := NOW();
  v_inserted_move INTEGER := 0;
BEGIN
  IF public.aquabest_role() NOT IN ('manager', 'owner') THEN
    RAISE EXCEPTION 'Only managers or owners can verify bottle returns and stock in inventory.';
  END IF;

  SELECT * INTO v_task
  FROM public.bottle_collection_tasks
  WHERE id = p_task_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bottle collection task % not found.', p_task_id;
  END IF;

  IF p_returned_qty IS NULL OR p_returned_qty < 0 OR p_returned_qty > v_task.remaining_qty THEN
    RAISE EXCEPTION 'Returned quantity must be between 0 and %.', v_task.remaining_qty;
  END IF;

  v_event_id := COALESCE(
    NULLIF(BTRIM(p_event_id), ''),
    'COLRET-' || v_task.id || '-' || EXTRACT(EPOCH FROM v_now)::BIGINT::TEXT
  );

  -- Idempotent stock-in: prevents duplicate inventory increments for the same verification event
  IF p_returned_qty > 0 THEN
    INSERT INTO public.inventory_movements (
      id, product_id, movement_type, quantity, reason, automatic, recorded_by, business_date
    )
    VALUES (
      v_event_id,
      v_task.product_id,
      'IN',
      p_returned_qty,
      'Verified borrowed bottle return (' || v_task.customer_name || ' · ' || v_task.id || ')',
      TRUE,
      auth.uid(),
      CURRENT_DATE
    )
    ON CONFLICT (id) DO NOTHING;

    GET DIAGNOSTICS v_inserted_move = ROW_COUNT;
    IF v_inserted_move = 0 THEN
      RETURN v_task;
    END IF;

    UPDATE public.inventory
    SET quantity = quantity + p_returned_qty, updated_at = v_now
    WHERE id = v_task.product_id;
  END IF;

  v_next_returned := v_task.returned_qty + p_returned_qty;
  v_next_remaining := GREATEST(0, v_task.expected_qty - v_next_returned);
  v_next_status := CASE WHEN v_next_remaining = 0 THEN 'Completed' ELSE 'Partial Return' END;

  UPDATE public.bottle_collection_tasks
  SET
    returned_qty = v_next_returned,
    remaining_qty = v_next_remaining,
    shortage_note = COALESCE(NULLIF(BTRIM(p_shortage_note), ''), shortage_note),
    status = v_next_status,
    stock_in_event_id = v_event_id,
    verified_by = COALESCE(NULLIF(BTRIM(p_verified_by), ''), 'Manager'),
    verified_at = v_now,
    return_history = COALESCE(return_history, '[]'::JSONB) || jsonb_build_array(
      jsonb_build_object(
        'eventId', v_event_id,
        'returnedQty', p_returned_qty,
        'remainingAfter', v_next_remaining,
        'shortageNote', COALESCE(BTRIM(p_shortage_note), ''),
        'verifiedBy', COALESCE(NULLIF(BTRIM(p_verified_by), ''), 'Manager'),
        'verifiedAt', v_now
      )
    ),
    updated_at = v_now
  WHERE id = p_task_id
  RETURNING * INTO v_task;

  INSERT INTO public.audit_logs (
    actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details
  )
  VALUES (
    auth.uid(),
    COALESCE(NULLIF(BTRIM(p_verified_by), ''), 'Manager'),
    public.aquabest_role(),
    'Operations',
    'bottle_collection_task',
    p_task_id,
    CASE WHEN v_next_remaining = 0 THEN 'bottle_return_verified' ELSE 'bottle_partial_return_verified' END,
    jsonb_build_object(
      'returned_qty', p_returned_qty,
      'remaining_qty', v_next_remaining,
      'shortage_note', COALESCE(BTRIM(p_shortage_note), ''),
      'event_id', v_event_id
    )
  );

  RETURN v_task;
END;
$$;

GRANT EXECUTE ON FUNCTION public.verify_bottle_collection_return(TEXT, INTEGER, TEXT, TEXT, TEXT) TO authenticated;

-- 6. 10:00 PM Asia/Manila Daily Summary & Closing Check setting
INSERT INTO public.business_settings (setting_key, setting_value, updated_by_name)
VALUES (
  'daily_summary_email_schedule',
  jsonb_build_object(
    'enabled', TRUE,
    'send_time_local', '22:00',
    'timezone', 'Asia/Manila',
    'recipients', jsonb_build_array('manager', 'owner'),
    'include_unverified_payments', TRUE,
    'include_unremitted_cod', TRUE
  ),
  'System Default'
)
ON CONFLICT (setting_key) DO NOTHING;

-- Refresh PostgREST schema cache immediately
NOTIFY pgrst, 'reload schema';
