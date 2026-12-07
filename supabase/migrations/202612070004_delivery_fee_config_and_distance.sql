-- ============================================================================
-- AquaBest Delivery Fee Configuration & Pin-Distance Order Metadata Migration
-- Strictly additive & idempotent:
-- 1. Seeds `delivery_fee_config` in `public.business_settings`
-- 2. Adds optional `delivery_distance_km` & `delivery_fee_breakdown` on `public.orders`
-- ============================================================================

-- 1. Seed Admin Delivery Fee Configuration in public.business_settings (non-destructive)
INSERT INTO public.business_settings (setting_key, setting_value, updated_by_name)
VALUES (
  'delivery_fee_config',
  jsonb_build_object(
    'delivery_fee_enabled', true,
    'free_delivery_radius_km', 1.5,
    'delivery_fee_mode', 'per_km',
    'delivery_rate_per_km', 10,
    'delivery_flat_fee', 20
  ),
  'System Default'
)
ON CONFLICT (setting_key) DO NOTHING;

-- 2. Allow anonymous/authenticated customer checkout to read `delivery_fee_config` safely
-- (Existing `business_settings_read_all` policy already allows public/authenticated SELECT on public.business_settings.)

-- 3. Additive delivery pin-distance & breakdown metadata columns on public.orders
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS delivery_distance_km NUMERIC(6, 2),
  ADD COLUMN IF NOT EXISTS delivery_fee_breakdown TEXT NOT NULL DEFAULT '';

-- 4. Refresh PostgREST schema cache immediately
NOTIFY pgrst, 'reload schema';
