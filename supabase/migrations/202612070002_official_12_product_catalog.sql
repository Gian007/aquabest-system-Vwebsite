-- ============================================================================
-- AquaBest Official 12-Item Product Catalog & Item-Dependent Pricing Migration
-- Strictly additive & idempotent: keeps existing Ayala Commercial & legacy IDs
-- intact so existing order_items foreign keys never break.
-- ============================================================================

-- 1. Additive item-dependent pricing & metadata columns on public.products
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS water_type TEXT NOT NULL DEFAULT 'Purified Water';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS size_label TEXT NOT NULL DEFAULT '5 Gallon';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS bottle_price_cents INTEGER NOT NULL DEFAULT 0 CHECK (bottle_price_cents >= 0);

-- Backfill bottle_price_cents for any existing product rows where still 0
UPDATE public.products
SET bottle_price_cents = GREATEST(0, purchase_price_cents - refill_price_cents)
WHERE bottle_price_cents = 0 AND purchase_price_cents > refill_price_cents;

-- 2. Upsert all 12 Official AquaBest Store Catalog Items (Active)
INSERT INTO public.products (
  id, name, water_type, size_label, container_type,
  refill_price_cents, purchase_price_cents, bottle_price_cents, unit_cost_cents,
  category, description, availability, active
)
VALUES
  -- Purified Water
  ('purified_5gal',  'Purified Water — 5 Gallon', 'Purified Water', '5 Gallon', '5 Gallon', 5000, 26000, 21000, 1200, 'Water Refill', 'Multi-stage purified drinking water in standard 5-gallon container.', 'Walk-in & Online', TRUE),
  ('purified_1l',    'Purified Water — 1 Liter',  'Purified Water', '1 Liter',  '1 Liter',  1500,  2000,   500,  400, 'Water Refill', 'Crisp purified drinking water in handy 1-liter bottle.',             'Walk-in & Online', TRUE),
  ('purified_500ml', 'Purified Water — 500 ml',   'Purified Water', '500 ml',   '500 ml',   1000,  1500,   500,  300, 'Water Refill', 'On-the-go 500 ml purified drinking water bottle.',                   'Walk-in & Online', TRUE),
  ('purified_350ml', 'Purified Water — 350 ml',   'Purified Water', '350 ml',   '350 ml',    700,  1200,   500,  200, 'Water Refill', 'Compact 350 ml purified drinking water bottle.',                     'Walk-in & Online', TRUE),

  -- Mineral Water
  ('mineral_5gal',   'Mineral Water — 5 Gallon',  'Mineral Water',  '5 Gallon', '5 Gallon', 4000, 26000, 22000, 1000, 'Water Refill', 'Refreshing mineral drinking water in 5-gallon container.',           'Walk-in & Online', TRUE),
  ('mineral_1l',     'Mineral Water — 1 Liter',   'Mineral Water',  '1 Liter',  '1 Liter',  1500,  2000,   500,  400, 'Water Refill', 'Refreshing mineral drinking water in 1-liter bottle.',               'Walk-in & Online', TRUE),
  ('mineral_500ml',  'Mineral Water — 500 ml',    'Mineral Water',  '500 ml',   '500 ml',   1000,  1500,   500,  300, 'Water Refill', 'Convenient 500 ml mineral drinking water bottle.',                   'Walk-in & Online', TRUE),
  ('mineral_350ml',  'Mineral Water — 350 ml',    'Mineral Water',  '350 ml',   '350 ml',    700,  1200,   500,  200, 'Water Refill', 'Compact 350 ml mineral drinking water bottle.',                      'Walk-in & Online', TRUE),

  -- Alkaline Water
  ('alkaline_5gal',  'Alkaline Water — 5 Gallon', 'Alkaline Water', '5 Gallon', '5 Gallon', 7000, 27000, 20000, 2000, 'Water Refill', 'High-pH ionized alkaline water in 5-gallon container.',              'Walk-in & Online', TRUE),
  ('alkaline_1l',    'Alkaline Water — 1 Liter',  'Alkaline Water', '1 Liter',  '1 Liter',  2000,  2500,   500,  600, 'Water Refill', 'Ionized alkaline drinking water in 1-liter bottle.',                 'Walk-in & Online', TRUE),
  ('alkaline_500ml', 'Alkaline Water — 500 ml',   'Alkaline Water', '500 ml',   '500 ml',   1500,  2000,   500,  400, 'Water Refill', 'Ionized alkaline drinking water in 500 ml bottle.',                  'Walk-in & Online', TRUE),
  ('alkaline_350ml', 'Alkaline Water — 350 ml',   'Alkaline Water', '350 ml',   '350 ml',   1000,  1500,   500,  300, 'Water Refill', 'Compact 350 ml ionized alkaline drinking water bottle.',             'Walk-in & Online', TRUE)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  water_type = EXCLUDED.water_type,
  size_label = EXCLUDED.size_label,
  container_type = EXCLUDED.container_type,
  refill_price_cents = EXCLUDED.refill_price_cents,
  purchase_price_cents = EXCLUDED.purchase_price_cents,
  bottle_price_cents = EXCLUDED.bottle_price_cents,
  unit_cost_cents = EXCLUDED.unit_cost_cents,
  category = EXCLUDED.category,
  description = EXCLUDED.description,
  availability = EXCLUDED.availability,
  active = EXCLUDED.active,
  updated_at = NOW();

-- Ensure Ayala Commercial 5 Gal remains intact (non-destructive)
INSERT INTO public.products (
  id, name, water_type, size_label, container_type,
  refill_price_cents, purchase_price_cents, bottle_price_cents, unit_cost_cents,
  category, description, availability, active
)
VALUES (
  'ayala_commercial5', 'Ayala Commercial 5 Gal', 'Purified Water', '5 Gallon', '5 Gallon Commercial',
  4500, 18000, 13500, 1200,
  'Commercial Refill', 'Fixed commercial 5-gallon account rate for Ayala Fairview offices & clinics.',
  'Ayala Commercial Accounts', TRUE
)
ON CONFLICT (id) DO NOTHING;

-- 3. Seed baseline container inventory rows for the 12 official items (non-destructive)
INSERT INTO public.inventory (id, label, opening_quantity, quantity, minimum)
VALUES
  ('purified_5gal',  'Purified Water — 5 Gallon', 40, 40, 10),
  ('purified_1l',    'Purified Water — 1 Liter',  50, 50, 12),
  ('purified_500ml', 'Purified Water — 500 ml',   80, 80, 20),
  ('purified_350ml', 'Purified Water — 350 ml',   80, 80, 20),
  ('mineral_5gal',   'Mineral Water — 5 Gallon',  35, 35, 10),
  ('mineral_1l',     'Mineral Water — 1 Liter',   50, 50, 12),
  ('mineral_500ml',  'Mineral Water — 500 ml',    80, 80, 20),
  ('mineral_350ml',  'Mineral Water — 350 ml',    80, 80, 20),
  ('alkaline_5gal',  'Alkaline Water — 5 Gallon', 25, 25,  8),
  ('alkaline_1l',    'Alkaline Water — 1 Liter',  40, 40, 10),
  ('alkaline_500ml', 'Alkaline Water — 500 ml',   60, 60, 15),
  ('alkaline_350ml', 'Alkaline Water — 350 ml',   60, 60, 15)
ON CONFLICT (id) DO NOTHING;

-- Refresh PostgREST schema cache immediately
NOTIFY pgrst, 'reload schema';
