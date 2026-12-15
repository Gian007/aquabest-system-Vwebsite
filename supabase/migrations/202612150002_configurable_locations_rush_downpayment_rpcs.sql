-- Local Migration (PREPARED ONLY — NOT APPLIED TO PRODUCTION)
-- Execution Order: 3 of 3 (after 202612150001_rbac_strict_admin_and_permissions.sql)
-- Purpose (REV-03 / REV-04 / REV-05 / REV-06 / REV-09):
--   1. Add rush_fee_percent, payment_option, down_payment_percent, bottle_deposit_cents on public.orders.
--   2. Allow 'Refunded' alongside 'Unpaid', 'Pending Verification', 'Partially Paid', 'Paid' on orders.payment_status.
--   3. Extend save_owner_station_settings to accept 'delivery_locations_config', 'down_payment_policy',
--      and 'employee_permissions_map' (Admin-only, validated, audited).
--   4. Add set_manager_rush_availability RPC so Manager can temporarily pause/resume Rush Orders
--      during peak operational load without altering Admin pricing policy.
--   5. Add record_order_payment_collection RPC for centavo-safe verified down-payment & balance collection
--      (authorized Staff/Manager only — blocked for Admin — preventing overpayment & duplicate collection).
--   6. Seed default delivery_locations_config and down_payment_policy idempotently (ON CONFLICT DO NOTHING).

BEGIN;

-- 1. Additional policy snapshot & accounting columns on public.orders (preserves historical order values)
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS rush_fee_percent NUMERIC(5,2) NOT NULL DEFAULT 0
    CHECK (rush_fee_percent >= 0 AND rush_fee_percent <= 100),
  ADD COLUMN IF NOT EXISTS payment_option TEXT NOT NULL DEFAULT 'full_online'
    CHECK (payment_option IN ('full_online', 'down_payment', 'pay_on_pickup', 'pos_standard', 'pos_balance')),
  ADD COLUMN IF NOT EXISTS down_payment_percent NUMERIC(5,2) NOT NULL DEFAULT 0
    CHECK (down_payment_percent >= 0 AND down_payment_percent <= 100),
  ADD COLUMN IF NOT EXISTS bottle_deposit_cents INTEGER NOT NULL DEFAULT 0
    CHECK (bottle_deposit_cents >= 0);

-- 2. Extend orders_payment_status_check to include 'Refunded'
DO $$
DECLARE
  constraint_name text;
BEGIN
  SELECT conname INTO constraint_name
  FROM pg_constraint
  WHERE conrelid = 'public.orders'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%payment_status%'
  LIMIT 1;
  IF constraint_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.orders DROP CONSTRAINT %I', constraint_name);
  END IF;
  ALTER TABLE public.orders
    ADD CONSTRAINT orders_payment_status_check
    CHECK (payment_status IN ('Unpaid', 'Pending Verification', 'Partially Paid', 'Paid', 'Refunded', 'Not Recorded'));
END $$;

-- 3. Extend save_owner_station_settings to support configurable locations, down payment policy & employee permissions
CREATE OR REPLACE FUNCTION public.save_owner_station_settings(p_key text, p_value jsonb)
RETURNS public.business_settings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  owner_account public.employees%rowtype;
  saved public.business_settings%rowtype;
  pin jsonb;
  active_tariff aquabest_internal.delivery_tariffs%rowtype;
  max_distance numeric;
  free_distance numeric;
  price integer;
  basis text;
BEGIN
  SELECT * INTO owner_account
  FROM public.employees
  WHERE auth_user_id = auth.uid() AND role = 'owner' AND status = 'active'
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'An active Admin account is required' USING ERRCODE = '42501';
  END IF;

  IF p_key IS NULL OR p_key NOT IN (
    'operating_schedule',
    'station_location',
    'delivery_fee_config',
    'delivery_locations_config',
    'down_payment_policy',
    'employee_permissions_map'
  ) OR jsonb_typeof(p_value) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid station settings key or payload';
  END IF;

  PERFORM pg_advisory_xact_lock(2801549);

  IF p_key = 'operating_schedule' THEN
    IF COALESCE(jsonb_typeof(p_value->'openDays'), '') <> 'array'
       OR jsonb_array_length(p_value->'openDays') < 1
       OR nullif(p_value->>'openTime', '') IS NULL
       OR nullif(p_value->>'closeTime', '') IS NULL
       OR (p_value->>'openTime')::time >= (p_value->>'closeTime')::time
       OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_value->'openDays') d WHERE d !~ '^[0-6]$') THEN
      RAISE EXCEPTION 'Enter operating days and valid opening and closing times';
    END IF;
  ELSIF p_key = 'station_location' THEN
    IF p_value->>'latitude' IS NULL OR p_value->>'longitude' IS NULL
       OR (p_value->>'latitude')::numeric NOT BETWEEN -90 AND 90
       OR (p_value->>'longitude')::numeric NOT BETWEEN -180 AND 180 THEN
      RAISE EXCEPTION 'Choose a valid station pin';
    END IF;
    SELECT * INTO active_tariff FROM aquabest_internal.delivery_tariffs WHERE starts_at <= now() ORDER BY starts_at DESC LIMIT 1;
    IF FOUND THEN
      INSERT INTO aquabest_internal.delivery_tariffs(starts_at, station_lat, station_lon, free_km, max_km, mode, rate_cents, approved_by)
      VALUES (
        clock_timestamp(), (p_value->>'latitude')::numeric, (p_value->>'longitude')::numeric,
        active_tariff.free_km, active_tariff.max_km, active_tariff.mode, active_tariff.rate_cents, auth.uid()
      );
    END IF;
  ELSIF p_key = 'delivery_fee_config' THEN
    SELECT setting_value INTO pin FROM public.business_settings WHERE setting_key = 'station_location';
    IF pin->>'latitude' IS NULL OR pin->>'longitude' IS NULL THEN
      RAISE EXCEPTION 'Save the station pin before publishing a tariff';
    END IF;
    max_distance := (p_value->>'max_service_radius_km')::numeric;
    free_distance := (p_value->>'free_delivery_radius_km')::numeric;
    basis := CASE WHEN p_value->>'delivery_fee_enabled' = 'false' THEN 'free' ELSE p_value->>'delivery_fee_mode' END;
    price := CASE basis
      WHEN 'free' THEN 0
      WHEN 'flat' THEN (100 * (p_value->>'delivery_flat_fee')::numeric)::integer
      WHEN 'per_km' THEN (100 * (p_value->>'delivery_rate_per_km')::numeric)::integer
    END;
    IF max_distance IS NULL OR free_distance IS NULL OR max_distance NOT BETWEEN free_distance AND 100
       OR free_distance < 0 OR basis IS NULL OR basis NOT IN ('free', 'flat', 'per_km')
       OR price IS NULL OR price NOT BETWEEN 0 AND 100000 THEN
      RAISE EXCEPTION 'Enter approved coverage, free radius and rate';
    END IF;
    INSERT INTO aquabest_internal.delivery_tariffs(starts_at, station_lat, station_lon, free_km, max_km, mode, rate_cents, approved_by)
    VALUES (clock_timestamp(), (pin->>'latitude')::numeric, (pin->>'longitude')::numeric, free_distance, max_distance, basis, price, auth.uid());
  ELSIF p_key = 'down_payment_policy' THEN
    IF COALESCE((p_value->>'value')::numeric, 0) < 0 THEN
      RAISE EXCEPTION 'Down payment percentage or amount cannot be negative';
    END IF;
  ELSIF p_key = 'delivery_locations_config' THEN
    IF COALESCE(jsonb_typeof(p_value->'milanTowers'), '') <> 'array' THEN
      RAISE EXCEPTION 'milanTowers must be a valid array';
    END IF;
  END IF;

  INSERT INTO public.business_settings(setting_key, setting_value, updated_by, updated_by_name, updated_at)
  VALUES (p_key, p_value, auth.uid(), owner_account.full_name, now())
  ON CONFLICT (setting_key) DO UPDATE
    SET setting_value = excluded.setting_value,
        updated_by = excluded.updated_by,
        updated_by_name = excluded.updated_by_name,
        updated_at = excluded.updated_at
  RETURNING * INTO saved;

  INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
  VALUES (auth.uid(), owner_account.full_name, 'owner', 'Settings', 'business_settings', p_key, 'station_settings_saved', jsonb_build_object('setting', p_key));

  RETURN saved;
END;
$$;

REVOKE ALL ON FUNCTION public.save_owner_station_settings(text, jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_owner_station_settings(text, jsonb) TO authenticated;

-- 4. Manager operational Rush Order temporary pause/resume RPC (REV-04)
CREATE OR REPLACE FUNCTION public.set_manager_rush_availability(p_paused boolean, p_reason text DEFAULT '')
RETURNS public.business_settings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  mgr public.employees%rowtype;
  existing jsonb;
  next_value jsonb;
  saved public.business_settings%rowtype;
BEGIN
  SELECT * INTO mgr
  FROM public.employees
  WHERE auth_user_id = auth.uid() AND role = 'manager' AND status = 'active'
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only an active Manager account may temporarily pause or resume Rush Order operational availability.'
      USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(2801549);

  SELECT setting_value INTO existing
  FROM public.business_settings
  WHERE setting_key = 'delivery_fee_config';

  next_value := COALESCE(existing, '{}'::jsonb) || jsonb_build_object(
    'rush_temporarily_paused', COALESCE(p_paused, false),
    'rush_pause_reason', CASE WHEN COALESCE(p_paused, false) THEN left(trim(COALESCE(p_reason, 'Station capacity full.')), 180) ELSE '' END,
    'rush_paused_by', CASE WHEN COALESCE(p_paused, false) THEN mgr.full_name ELSE '' END
  );

  INSERT INTO public.business_settings(setting_key, setting_value, updated_by, updated_by_name, updated_at)
  VALUES ('delivery_fee_config', next_value, auth.uid(), mgr.full_name, now())
  ON CONFLICT (setting_key) DO UPDATE
    SET setting_value = excluded.setting_value,
        updated_by = excluded.updated_by,
        updated_by_name = excluded.updated_by_name,
        updated_at = excluded.updated_at
  RETURNING * INTO saved;

  INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
  VALUES (
    auth.uid(),
    mgr.full_name,
    'manager',
    'Operations',
    'business_settings',
    'delivery_fee_config',
    CASE WHEN COALESCE(p_paused, false) THEN 'manager_pause_rush_orders' ELSE 'manager_resume_rush_orders' END,
    jsonb_build_object('paused', COALESCE(p_paused, false), 'reason', left(trim(COALESCE(p_reason, '')), 180))
  );

  RETURN saved;
END;
$$;

REVOKE ALL ON FUNCTION public.set_manager_rush_availability(boolean, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_manager_rush_availability(boolean, text) TO authenticated;

-- 5. Server-side centavo-safe down payment / partial payment / final balance collection RPC (REV-05 / REV-09)
CREATE OR REPLACE FUNCTION public.record_order_payment_collection(
  p_order_id text,
  p_amount_cents integer,
  p_note text DEFAULT ''
)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
  operator public.employees%rowtype;
  saved public.orders%rowtype;
  current_paid integer;
  next_paid integer;
  next_remaining integer;
  next_payment_status text;
  next_order_status text;
BEGIN
  SELECT * INTO operator
  FROM public.employees
  WHERE auth_user_id = actor AND status = 'active' AND role IN ('staff', 'manager', 'owner')
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active employee account required.' USING ERRCODE = '42501';
  END IF;

  IF operator.role = 'owner' THEN
    RAISE EXCEPTION 'Admin accounts are monitoring-only and cannot collect or record operational payments.'
      USING ERRCODE = '42501';
  END IF;

  IF operator.role = 'staff' AND NOT COALESCE((operator.permissions->>'can_verify_payment')::boolean, false)
     AND NOT COALESCE((operator.permissions->>'can_deliver')::boolean, false)
     AND NOT COALESCE((operator.permissions->>'can_pos')::boolean, false) THEN
    RAISE EXCEPTION 'Insufficient operational permission to record payment collection.'
      USING ERRCODE = '42501';
  END IF;

  IF p_amount_cents IS NULL OR p_amount_cents <= 0 THEN
    RAISE EXCEPTION 'Collection amount must be greater than zero.';
  END IF;

  SELECT * INTO STRICT saved FROM public.orders WHERE id = p_order_id FOR UPDATE;

  IF saved.status = 'Cancelled' OR saved.payment_status = 'Refunded' THEN
    RAISE EXCEPTION 'Cannot record payment on a cancelled or refunded order.';
  END IF;

  current_paid := COALESCE(saved.amount_paid_cents, 0);
  IF saved.payment_status = 'Paid' OR current_paid >= saved.total_cents THEN
    RAISE EXCEPTION 'Order is already fully paid. Duplicate collection blocked.';
  END IF;

  IF current_paid + p_amount_cents > saved.total_cents THEN
    RAISE EXCEPTION 'Collection amount exceeds the remaining balance (% cents remaining).',
      (saved.total_cents - current_paid);
  END IF;

  next_paid := current_paid + p_amount_cents;
  next_remaining := GREATEST(0, saved.total_cents - next_paid);
  next_payment_status := CASE WHEN next_remaining = 0 THEN 'Paid' ELSE 'Partially Paid' END;

  -- REV-06: Once verified down payment or full payment is recorded, auto-release from Pending Confirmation
  next_order_status := CASE
    WHEN saved.status = 'Pending Confirmation'
         AND (next_payment_status = 'Paid' OR next_paid >= COALESCE(saved.down_payment_required_cents, 0))
      THEN 'Confirmed'
    ELSE saved.status
  END;

  UPDATE public.orders
  SET amount_paid_cents = next_paid,
      remaining_balance_cents = next_remaining,
      payment_status = next_payment_status,
      status = next_order_status,
      updated_at = now()
  WHERE id = saved.id
  RETURNING * INTO saved;

  INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
  VALUES (
    actor,
    operator.full_name,
    operator.role,
    'Payments',
    'order',
    saved.id,
    CASE WHEN next_payment_status = 'Paid' THEN 'payment_balance_settled' ELSE 'payment_partial_recorded' END,
    jsonb_build_object(
      'collected_cents', p_amount_cents,
      'amount_paid_cents', next_paid,
      'remaining_balance_cents', next_remaining,
      'payment_status', next_payment_status,
      'note', left(trim(COALESCE(p_note, '')), 200)
    )
  );

  RETURN saved;
END;
$$;

REVOKE ALL ON FUNCTION public.record_order_payment_collection(text, integer, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_order_payment_collection(text, integer, text) TO authenticated;

-- 6. Seed default configurable settings idempotently (never overwrites existing station records)
INSERT INTO public.business_settings(setting_key, setting_value, updated_by_name, updated_at)
VALUES (
  'down_payment_policy',
  jsonb_build_object(
    'enabled', true,
    'mode', 'percent',
    'value', 30,
    'appliesTo', 'delivery',
    'allowZeroDownOnlineDelivery', false,
    'minOrderAmount', 0,
    'instructions', 'Online delivery requires either full electronic payment or the configured electronic down payment to confirm processing.'
  ),
  'System Migration Seed',
  now()
)
ON CONFLICT (setting_key) DO NOTHING;

INSERT INTO public.business_settings(setting_key, setting_value, updated_by_name, updated_at)
VALUES (
  'delivery_locations_config',
  jsonb_build_object(
    'configurationNote', 'Starter tower/floor presets — Admin should verify exact building towers and floor levels in Business Settings.',
    'milanTowers', jsonb_build_array(
      jsonb_build_object('id', 'milan-t1', 'name', 'Tower 1', 'active', true, 'floors', jsonb_build_array('Ground Floor (GF)','2nd Floor (2F)','3rd Floor (3F)','4th Floor (4F)','5th Floor (5F)','6th Floor (6F)','7th Floor (7F)','8th Floor (8F)','9th Floor (9F)','10th Floor (10F)','11th Floor (11F)','12th Floor (12F)')),
      jsonb_build_object('id', 'milan-t2', 'name', 'Tower 2', 'active', true, 'floors', jsonb_build_array('Ground Floor (GF)','2nd Floor (2F)','3rd Floor (3F)','4th Floor (4F)','5th Floor (5F)','6th Floor (6F)','7th Floor (7F)','8th Floor (8F)','9th Floor (9F)','10th Floor (10F)','11th Floor (11F)','12th Floor (12F)')),
      jsonb_build_object('id', 'milan-t9', 'name', 'Tower 9', 'active', true, 'floors', jsonb_build_array('Ground Floor (GF)','2nd Floor (2F)','3rd Floor (3F)','4th Floor (4F)','5th Floor (5F)','6th Floor (6F)','7th Floor (7F)','8th Floor (8F)','9th Floor (9F)','10th Floor (10F)','11th Floor (11F)','12th Floor (12F)'))
    ),
    'ayalaBuildings', jsonb_build_array(
      jsonb_build_object('id', 'ayala-terraces', 'name', 'Ayala Fairview Terraces', 'active', true, 'floors', jsonb_build_array('Lower Ground Floor (LGF)','Ground Floor (GF)','Upper Ground Floor (UGF)','2nd Floor (2F)','3rd Floor (3F)','4th Floor (4F)','Not Applicable (N/A)'))
    )
  ),
  'System Migration Seed',
  now()
)
ON CONFLICT (setting_key) DO NOTHING;

-- Notify PostgREST to reload schema cache after execution
NOTIFY pgrst, 'reload schema';

COMMIT;
