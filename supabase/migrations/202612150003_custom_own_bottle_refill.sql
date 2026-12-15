-- Local Migration (PREPARED ONLY — NOT APPLIED TO PRODUCTION)
-- Execution Order: 4 of 4 (after 202612150002_configurable_locations_rush_downpayment_rpcs.sql)
-- Purpose:
--   1. Support Custom Water Capacity (Own Bottle / Refill Only) order item snapshots on public.order_items
--      without creating new bottle inventory SKUs, deposits, or borrowed-container records.
--   2. Preserve immutable historical price_per_liter_cents & capacity snapshots so future Admin rate edits
--      never alter existing orders.
--   3. Extend save_owner_station_settings to accept Admin-only 'custom_refill_config' with server-side
--      validation (cannot enable without at least one positive per-liter rate).
--   4. Seed 'custom_refill_config' safely DISABLED (enabled = false, null rates) with zero invented prices.

BEGIN;

-- 1. Custom refill snapshot columns on public.order_items (reuses existing order_items table)
ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS is_custom_refill BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS custom_capacity_liters NUMERIC(6,2)
    CHECK (custom_capacity_liters IS NULL OR (custom_capacity_liters > 0 AND custom_capacity_liters <= 500)),
  ADD COLUMN IF NOT EXISTS total_liters NUMERIC(8,2)
    CHECK (total_liters IS NULL OR total_liters > 0),
  ADD COLUMN IF NOT EXISTS price_per_liter_cents INTEGER
    CHECK (price_per_liter_cents IS NULL OR price_per_liter_cents > 0),
  ADD COLUMN IF NOT EXISTS water_type_snapshot TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'order_items_custom_refill_fields_chk'
  ) THEN
    ALTER TABLE public.order_items
      ADD CONSTRAINT order_items_custom_refill_fields_chk
      CHECK (
        NOT is_custom_refill
        OR (custom_capacity_liters IS NOT NULL AND custom_capacity_liters > 0 AND price_per_liter_cents IS NOT NULL AND price_per_liter_cents > 0)
      );
  END IF;
END $$;

-- 2. Extend save_owner_station_settings to whitelist and validate 'custom_refill_config' (Admin-only)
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
  min_cap numeric;
  max_cap numeric;
  has_positive_rate boolean;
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
    'employee_permissions_map',
    'custom_refill_config'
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
  ELSIF p_key = 'custom_refill_config' THEN
    min_cap := COALESCE((p_value->>'minCapacityLiters')::numeric, 0);
    max_cap := COALESCE((p_value->>'maxCapacityLiters')::numeric, 0);
    IF min_cap <= 0 OR max_cap < min_cap OR max_cap > 500 THEN
      RAISE EXCEPTION 'Custom capacity limits must satisfy 0 < minCapacityLiters <= maxCapacityLiters <= 500.';
    END IF;
    SELECT EXISTS (
      SELECT 1
      FROM jsonb_each_text(COALESCE(p_value->'pricePerLiterByWaterType', '{}'::jsonb)) AS kv(k, v)
      WHERE nullif(trim(v), '') IS NOT NULL AND (v)::numeric > 0
    ) INTO has_positive_rate;
    IF COALESCE((p_value->>'enabled')::boolean, false) AND NOT has_positive_rate THEN
      RAISE EXCEPTION 'Configure at least one positive price per liter before enabling custom-size refills.';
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

-- 3. Seed custom_refill_config safely DISABLED with zero invented prices
INSERT INTO public.business_settings(setting_key, setting_value, updated_by_name, updated_at)
VALUES (
  'custom_refill_config',
  jsonb_build_object(
    'enabled', false,
    'minCapacityLiters', 1,
    'maxCapacityLiters', 25,
    'pricePerLiterByWaterType', jsonb_build_object(
      'Purified Water', null,
      'Mineral Water', null,
      'Alkaline Water', null
    )
  ),
  'System Migration Seed',
  now()
)
ON CONFLICT (setting_key) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
