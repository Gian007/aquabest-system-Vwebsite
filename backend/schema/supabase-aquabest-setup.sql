-- ============================================================================
-- AquaBest Water Refilling Station Management System
-- Complete Supabase PostgreSQL + Row Level Security (RLS) + Storage Setup
-- Branch: Milan Residenze, Fairview, Quezon City
--
-- HOW TO RUN:
--   1. Open your Supabase project -> SQL Editor -> New Query.
--   2. Paste this entire file and click "Run".
--   3. Safe to re-run (idempotent tables, column upgrades, constraints,
--      RLS policies, storage buckets, and seeds).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- 1. CORE IDENTITY & DIRECTORY TABLES (WITH SAFE UPGRADE FOR PRE-EXISTING TABLES)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  first_name TEXT,
  last_name TEXT,
  suffix TEXT,
  phone TEXT,
  email TEXT UNIQUE,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  gallon_label TEXT DEFAULT '',
  customer_type TEXT NOT NULL DEFAULT 'residential'
    CHECK (customer_type IN ('residential', 'commercial', 'walk_in')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS auth_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS first_name TEXT;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS last_name TEXT;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS suffix TEXT;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS gallon_label TEXT DEFAULT '';
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS customer_type TEXT NOT NULL DEFAULT 'residential';
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE TABLE IF NOT EXISTS public.customer_addresses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT 'Home',
  street TEXT NOT NULL,
  barangay TEXT NOT NULL DEFAULT 'Fairview',
  city TEXT NOT NULL DEFAULT 'Quezon City',
  landmark TEXT DEFAULT '',
  gallon_label TEXT DEFAULT '',
  is_default BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.customer_addresses ADD COLUMN IF NOT EXISTS gallon_label TEXT DEFAULT '';
ALTER TABLE public.customer_addresses ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION;
ALTER TABLE public.customer_addresses ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION;
ALTER TABLE public.customer_addresses ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE TABLE IF NOT EXISTS public.employees (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  employee_code TEXT UNIQUE NOT NULL,
  full_name TEXT NOT NULL,
  email TEXT UNIQUE,
  phone TEXT,
  role TEXT NOT NULL CHECK (role IN ('staff', 'manager', 'owner')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'suspended')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS auth_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS employee_code TEXT;
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'staff';
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'employees' AND column_name = 'primary_role'
  ) THEN
    UPDATE public.employees
    SET role = primary_role
    WHERE primary_role IN ('staff', 'manager', 'owner')
      AND (role IS NULL OR role = '' OR role <> primary_role);
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'employees' AND column_name = 'active'
  ) THEN
    UPDATE public.employees
    SET status = CASE WHEN active THEN 'active' ELSE 'inactive' END
    WHERE status IS NULL OR status = '';
  END IF;

  UPDATE public.employees
  SET employee_code = 'EMP-' || LEFT(id::text, 8)
  WHERE employee_code IS NULL OR employee_code = '';
END $$;

CREATE TABLE IF NOT EXISTS public.employee_status_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  previous_status TEXT,
  new_status TEXT NOT NULL,
  changed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reason TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.employee_status_events ADD COLUMN IF NOT EXISTS previous_status TEXT;
ALTER TABLE public.employee_status_events ADD COLUMN IF NOT EXISTS new_status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE public.employee_status_events ADD COLUMN IF NOT EXISTS changed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.employee_status_events ADD COLUMN IF NOT EXISTS reason TEXT DEFAULT '';
ALTER TABLE public.employee_status_events ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- ============================================================================
-- 2. PRODUCT CATALOG & INVENTORY
--    Safely archives any legacy UUID-keyed `public.products` table before
--    creating the TEXT-keyed catalog (`purified_round5`, `alkaline5`, etc.).
-- ============================================================================

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'products'
      AND column_name = 'id'
      AND data_type = 'uuid'
  ) THEN
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'products_legacy_backup'
    ) THEN
      ALTER TABLE public.products RENAME TO products_legacy_backup;
    ELSE
      DROP TABLE public.products;
    END IF;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  water_type TEXT NOT NULL DEFAULT 'Purified Water',
  size_label TEXT NOT NULL DEFAULT '5 Gallon',
  container_type TEXT NOT NULL,
  refill_price_cents INTEGER NOT NULL CHECK (refill_price_cents >= 0),
  purchase_price_cents INTEGER NOT NULL CHECK (purchase_price_cents >= 0),
  bottle_price_cents INTEGER NOT NULL DEFAULT 0 CHECK (bottle_price_cents >= 0),
  unit_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost_cents >= 0),
  category TEXT NOT NULL DEFAULT 'Water Refill',
  description TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  availability TEXT NOT NULL DEFAULT 'Walk-in & Online',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS water_type TEXT NOT NULL DEFAULT 'Purified Water';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS size_label TEXT NOT NULL DEFAULT '5 Gallon';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS bottle_price_cents INTEGER NOT NULL DEFAULT 0 CHECK (bottle_price_cents >= 0);
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'Water Refill';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS image_url TEXT NOT NULL DEFAULT '';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS availability TEXT NOT NULL DEFAULT 'Walk-in & Online';

CREATE TABLE IF NOT EXISTS public.inventory (
  id TEXT PRIMARY KEY REFERENCES public.products(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  opening_quantity INTEGER NOT NULL DEFAULT 0 CHECK (opening_quantity >= 0),
  quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  minimum INTEGER NOT NULL DEFAULT 5 CHECK (minimum >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.inventory_movements (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('IN', 'OUT', 'ADJUST')),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  reason TEXT NOT NULL DEFAULT '',
  order_id TEXT,
  automatic BOOLEAN NOT NULL DEFAULT FALSE,
  recorded_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  business_date DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.lent_assets (
  id TEXT PRIMARY KEY,
  asset_type TEXT NOT NULL DEFAULT 'Store-Owned Gallon',
  model TEXT NOT NULL DEFAULT '5-Gallon Container',
  customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL,
  gallon_label TEXT DEFAULT '',
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  status TEXT NOT NULL DEFAULT 'With Customer'
    CHECK (status IN ('Available', 'With Customer', 'Returned', 'For Refill', 'Damaged', 'Lost', 'Sold')),
  notes TEXT DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 3. ORDERS, ITEMS, REFILL TASKS & DELIVERY TRIPS
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.orders (
  id TEXT PRIMARY KEY,
  order_number TEXT UNIQUE NOT NULL,
  customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL,
  gallon_label TEXT DEFAULT '',
  source TEXT NOT NULL DEFAULT 'Walk-in'
    CHECK (source IN ('Walk-in', 'Online', 'Messenger', 'Phone')),
  service TEXT NOT NULL DEFAULT 'Walk-in',
  ownership TEXT NOT NULL DEFAULT 'own' CHECK (ownership IN ('own', 'lent', 'sold')),
  arrangement TEXT NOT NULL DEFAULT 'refill' CHECK (arrangement IN ('refill', 'returnable', 'purchase')),
  status TEXT NOT NULL DEFAULT 'Pending Confirmation'
    CHECK (status IN (
      'Pending Confirmation', 'Confirmed', 'Preparing', 'Ready',
      'Out for Delivery', 'Delivered', 'Picked Up', 'Completed', 'Cancelled'
    )),
  payment_method TEXT NOT NULL DEFAULT 'cash'
    CONSTRAINT orders_payment_method_check CHECK (payment_method IN ('cash', 'gcash', 'bpi', 'bdo')),
  payment_status TEXT NOT NULL DEFAULT 'Unpaid'
    CHECK (payment_status IN ('Paid', 'Unpaid', 'Pending Verification', 'Refunded')),
  payment_reference TEXT DEFAULT '',
  payment_account_snapshot JSONB DEFAULT '{}'::JSONB,
  subtotal_cents INTEGER NOT NULL DEFAULT 0 CHECK (subtotal_cents >= 0),
  delivery_fee_cents INTEGER NOT NULL DEFAULT 0 CHECK (delivery_fee_cents >= 0),
  total_cents INTEGER NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
  assigned_staff TEXT DEFAULT 'Unassigned',
  assigned_employee_id UUID REFERENCES public.employees(id) ON DELETE SET NULL,
  notes TEXT DEFAULT '',
  delivery_address TEXT DEFAULT '',
  customer_phone TEXT DEFAULT '',
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  proof_photo_path TEXT DEFAULT '',
  actual_delivered_qty INTEGER,
  actual_empties_collected INTEGER,
  actual_cash_collected_cents INTEGER DEFAULT 0,
  cancel_reason TEXT DEFAULT '',
  cancelled_by TEXT DEFAULT '',
  cancelled_at TIMESTAMPTZ,
  process_steps TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  client_event_id TEXT UNIQUE,
  business_date DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS last_order_at TIMESTAMPTZ;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cancel_reason TEXT DEFAULT '';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cancelled_by TEXT DEFAULT '';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS process_steps TEXT[] NOT NULL DEFAULT '{}'::TEXT[];
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS preferred_delivery_date DATE;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS reschedule_requested_date DATE;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS redelivery_of_order_id TEXT DEFAULT '';

-- Order-scoped customer <-> staff/manager chat table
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

CREATE INDEX IF NOT EXISTS idx_order_messages_order_id ON public.order_messages(order_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_orders_preferred_date ON public.orders(preferred_delivery_date) WHERE preferred_delivery_date IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id TEXT NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  line_total_cents INTEGER NOT NULL CHECK (line_total_cents >= 0),
  ownership TEXT NOT NULL DEFAULT 'own',
  arrangement TEXT NOT NULL DEFAULT 'refill'
);

CREATE TABLE IF NOT EXISTS public.refill_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id TEXT NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  assigned_employee_id UUID REFERENCES public.employees(id) ON DELETE SET NULL,
  assigned_staff_name TEXT DEFAULT 'Unassigned',
  task_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (task_status IN ('pending', 'claimed', 'refilling', 'completed', 'cancelled')),
  gallon_label TEXT DEFAULT '',
  claimed_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  client_event_id TEXT UNIQUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.delivery_trips (
  id TEXT PRIMARY KEY,
  assigned_employee_id UUID REFERENCES public.employees(id) ON DELETE SET NULL,
  assigned_staff_name TEXT NOT NULL DEFAULT 'Staff A',
  trip_status TEXT NOT NULL DEFAULT 'Active'
    CHECK (trip_status IN ('Preparing', 'Active', 'Out for Delivery', 'Completed', 'Cancelled')),
  expected_bottles INTEGER NOT NULL DEFAULT 0,
  bottles_loaded INTEGER NOT NULL DEFAULT 0,
  empties_collected INTEGER NOT NULL DEFAULT 0,
  collected_cash_cents INTEGER NOT NULL DEFAULT 0,
  remittance_status TEXT NOT NULL DEFAULT 'Pending'
    CHECK (remittance_status IN ('Not collected', 'Pending', 'Remitted', 'Verified')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.trip_stops (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id TEXT NOT NULL REFERENCES public.delivery_trips(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  stop_sequence INTEGER NOT NULL DEFAULT 1,
  stop_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (stop_status IN ('pending', 'out_for_delivery', 'delivered', 'failed')),
  actual_delivered_qty INTEGER,
  actual_empties_collected INTEGER,
  actual_cash_collected_cents INTEGER NOT NULL DEFAULT 0,
  proof_photo_path TEXT DEFAULT '',
  remarks TEXT DEFAULT '',
  client_event_id TEXT UNIQUE,
  completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 4. PAYMENTS, REMITTANCES & EXPENSES (STRICT 4-METHOD CONSTRAINT)
--    Allowed payment methods: 'cash', 'gcash', 'bpi', 'bdo'
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id TEXT NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  payment_method TEXT NOT NULL
    CONSTRAINT payments_payment_method_check CHECK (payment_method IN ('cash', 'gcash', 'bpi', 'bdo')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  status TEXT NOT NULL DEFAULT 'Pending Verification'
    CHECK (status IN ('Paid', 'Unpaid', 'Pending Verification', 'Rejected', 'Refunded')),
  reference_number TEXT DEFAULT '',
  account_name_snapshot TEXT DEFAULT '',
  account_number_snapshot TEXT DEFAULT '',
  verified_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  verified_at TIMESTAMPTZ,
  client_event_id TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.cash_remittances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id TEXT REFERENCES public.delivery_trips(id) ON DELETE SET NULL,
  employee_id UUID REFERENCES public.employees(id) ON DELETE SET NULL,
  staff_name TEXT NOT NULL,
  expected_cash_cents INTEGER NOT NULL DEFAULT 0,
  remitted_cash_cents INTEGER NOT NULL DEFAULT 0,
  variance_cents INTEGER GENERATED ALWAYS AS (remitted_cash_cents - expected_cash_cents) STORED,
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Verified', 'Discrepancy')),
  verified_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  verified_at TIMESTAMPTZ,
  notes TEXT DEFAULT '',
  business_date DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.expenses (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  payment_method TEXT NOT NULL DEFAULT 'cash'
    CONSTRAINT expenses_payment_method_check CHECK (payment_method IN ('cash', 'gcash', 'bpi', 'bdo')),
  payment_status TEXT NOT NULL DEFAULT 'Paid' CHECK (payment_status IN ('Paid', 'Unpaid')),
  vendor TEXT DEFAULT '',
  receipt_reference TEXT DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  recorded_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  business_date DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 5. ADMIN PAYMENT SETTINGS & AUDIT TRAIL (4 FIXED METHODS)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.payment_configs (
  method_id TEXT PRIMARY KEY
    CONSTRAINT payment_configs_method_id_check CHECK (method_id IN ('cash', 'gcash', 'bpi', 'bdo')),
  display_name TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  account_name TEXT NOT NULL DEFAULT '',
  account_number TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  qr_image_path TEXT NOT NULL DEFAULT '',
  qr_image_url TEXT NOT NULL DEFAULT '',
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by_name TEXT NOT NULL DEFAULT 'System',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.payment_config_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  method_id TEXT NOT NULL REFERENCES public.payment_configs(method_id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  changed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  changed_by_name TEXT NOT NULL DEFAULT 'Owner / Super Admin',
  previous_values JSONB DEFAULT '{}'::JSONB,
  new_values JSONB DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL DEFAULT 'System',
  actor_role TEXT NOT NULL DEFAULT 'staff',
  category TEXT NOT NULL DEFAULT 'Operations',
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  details JSONB DEFAULT '{}'::JSONB,
  client_event_id TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.business_settings (
  setting_key TEXT PRIMARY KEY,
  setting_value JSONB NOT NULL DEFAULT '{}'::JSONB,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by_name TEXT NOT NULL DEFAULT 'Owner / Super Admin',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.business_settings (setting_key, setting_value, updated_by_name)
VALUES (
  'operating_schedule',
  '{"openDays":[1,2,3,4,5,6],"closedDays":[0],"openTime":"07:00","closeTime":"19:00","deliveryFee":"0","lowStock":"15","closedNote":"Station closed on scheduled rest days (Sunday)."}'::JSONB,
  'System Default'
)
ON CONFLICT (setting_key) DO NOTHING;

-- Migrate any legacy standalone 'qr' records to 'gcash' and enforce 4-method CHECK constraints
UPDATE public.orders SET payment_method = 'gcash' WHERE payment_method = 'qr';
UPDATE public.payments SET payment_method = 'gcash' WHERE payment_method = 'qr';
UPDATE public.expenses SET payment_method = 'gcash' WHERE payment_method = 'qr';
DELETE FROM public.payment_configs WHERE method_id = 'qr';

ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_payment_method_check;
ALTER TABLE public.orders ADD CONSTRAINT orders_payment_method_check CHECK (payment_method IN ('cash', 'gcash', 'bpi', 'bdo'));

ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_payment_method_check;
ALTER TABLE public.payments ADD CONSTRAINT payments_payment_method_check CHECK (payment_method IN ('cash', 'gcash', 'bpi', 'bdo'));

ALTER TABLE public.expenses DROP CONSTRAINT IF EXISTS expenses_payment_method_check;
ALTER TABLE public.expenses ADD CONSTRAINT expenses_payment_method_check CHECK (payment_method IN ('cash', 'gcash', 'bpi', 'bdo'));

ALTER TABLE public.payment_configs DROP CONSTRAINT IF EXISTS payment_configs_method_id_check;
ALTER TABLE public.payment_configs ADD CONSTRAINT payment_configs_method_id_check CHECK (method_id IN ('cash', 'gcash', 'bpi', 'bdo'));

-- ============================================================================
-- 6. INDEXES FOR FAST QUERIES & OFFLINE MERGE
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_orders_business_date ON public.orders(business_date DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status ON public.orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_customer_id ON public.orders(customer_id);
CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON public.order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_payments_order_id ON public.payments(order_id);
CREATE INDEX IF NOT EXISTS idx_expenses_business_date ON public.expenses(business_date DESC);
CREATE INDEX IF NOT EXISTS idx_trip_stops_trip_id ON public.trip_stops(trip_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON public.audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_cfg_audit_created_at ON public.payment_config_audit_logs(created_at DESC);

-- ============================================================================
-- 7. SEED VERIFIED PRODUCTS, INITIAL INVENTORY & 4 FIXED PAYMENT METHODS
--    (NO hardcoded real account numbers or QR URLs!)
-- ============================================================================

-- Official 12 AquaBest Store Catalog Items (Active, Item-Dependent Pricing)
INSERT INTO public.products (
  id, name, water_type, size_label, container_type,
  refill_price_cents, purchase_price_cents, bottle_price_cents, unit_cost_cents,
  category, description, availability, active
)
VALUES
  ('purified_5gal',  'Purified Water — 5 Gallon', 'Purified Water', '5 Gallon', '5 Gallon', 5000, 26000, 21000, 1200, 'Water Refill', 'Multi-stage purified drinking water in standard 5-gallon container.', 'Walk-in & Online', TRUE),
  ('purified_1l',    'Purified Water — 1 Liter',  'Purified Water', '1 Liter',  '1 Liter',  1500,  2000,   500,  400, 'Water Refill', 'Crisp purified drinking water in handy 1-liter bottle.',             'Walk-in & Online', TRUE),
  ('purified_500ml', 'Purified Water — 500 ml',   'Purified Water', '500 ml',   '500 ml',   1000,  1500,   500,  300, 'Water Refill', 'On-the-go 500 ml purified drinking water bottle.',                   'Walk-in & Online', TRUE),
  ('purified_350ml', 'Purified Water — 350 ml',   'Purified Water', '350 ml',   '350 ml',    700,  1200,   500,  200, 'Water Refill', 'Compact 350 ml purified drinking water bottle.',                     'Walk-in & Online', TRUE),
  ('mineral_5gal',   'Mineral Water — 5 Gallon',  'Mineral Water',  '5 Gallon', '5 Gallon', 4000, 26000, 22000, 1000, 'Water Refill', 'Refreshing mineral drinking water in 5-gallon container.',           'Walk-in & Online', TRUE),
  ('mineral_1l',     'Mineral Water — 1 Liter',   'Mineral Water',  '1 Liter',  '1 Liter',  1500,  2000,   500,  400, 'Water Refill', 'Refreshing mineral drinking water in 1-liter bottle.',               'Walk-in & Online', TRUE),
  ('mineral_500ml',  'Mineral Water — 500 ml',    'Mineral Water',  '500 ml',   '500 ml',   1000,  1500,   500,  300, 'Water Refill', 'Convenient 500 ml mineral drinking water bottle.',                   'Walk-in & Online', TRUE),
  ('mineral_350ml',  'Mineral Water — 350 ml',    'Mineral Water',  '350 ml',   '350 ml',    700,  1200,   500,  200, 'Water Refill', 'Compact 350 ml mineral drinking water bottle.',                      'Walk-in & Online', TRUE),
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

-- Commercial & Legacy Product IDs (kept intact for existing order_items FK compatibility)
INSERT INTO public.products (
  id, name, water_type, size_label, container_type,
  refill_price_cents, purchase_price_cents, bottle_price_cents, unit_cost_cents,
  category, description, availability, active
)
VALUES
  ('purified_round5',   'Purified 5 Gal (Round)', 'Purified Water', '5 Gallon', 'Round Container',       4500, 18000, 13500, 1200, 'Water Refill',      'Legacy 5-gallon round container SKU.',                               'Walk-in & Online',         FALSE),
  ('purified_slim5',    'Purified 5 Gal (Slim)',  'Purified Water', '5 Gallon', 'Slim Container',        4500, 18000, 13500, 1200, 'Water Refill',      'Legacy 5-gallon slim container SKU.',                                'Walk-in & Online',         FALSE),
  ('alkaline5',         'Alkaline 5 Gal',         'Alkaline Water', '5 Gallon', 'Slim / Round Container', 6500, 20000, 13500, 1800, 'Water Refill',     'Legacy 5-gallon alkaline container SKU.',                            'Walk-in & Online',         FALSE),
  ('ayala_commercial5', 'Ayala Commercial 5 Gal', 'Purified Water', '5 Gallon', '5 Gallon Commercial',   4500, 18000, 13500, 1200, 'Commercial Refill', 'Fixed commercial 5-gallon account rate for Ayala Fairview offices.', 'Ayala Commercial Accounts', TRUE)
ON CONFLICT (id) DO NOTHING;

UPDATE public.products
SET bottle_price_cents = GREATEST(0, purchase_price_cents - refill_price_cents)
WHERE bottle_price_cents = 0 AND purchase_price_cents > refill_price_cents;

INSERT INTO public.inventory (id, label, opening_quantity, quantity, minimum)
VALUES
  ('purified_5gal',     'Purified Water — 5 Gallon',        40, 40, 10),
  ('purified_1l',       'Purified Water — 1 Liter',         50, 50, 12),
  ('purified_500ml',    'Purified Water — 500 ml',          80, 80, 20),
  ('purified_350ml',    'Purified Water — 350 ml',          80, 80, 20),
  ('mineral_5gal',      'Mineral Water — 5 Gallon',         35, 35, 10),
  ('mineral_1l',        'Mineral Water — 1 Liter',          50, 50, 12),
  ('mineral_500ml',     'Mineral Water — 500 ml',           80, 80, 20),
  ('mineral_350ml',     'Mineral Water — 350 ml',           80, 80, 20),
  ('alkaline_5gal',     'Alkaline Water — 5 Gallon',        25, 25,  8),
  ('alkaline_1l',       'Alkaline Water — 1 Liter',         40, 40, 10),
  ('alkaline_500ml',    'Alkaline Water — 500 ml',          60, 60, 15),
  ('alkaline_350ml',    'Alkaline Water — 350 ml',          60, 60, 15),
  ('purified_round5',   'Purified 5 Gal (Round Container)', 40, 40, 10),
  ('purified_slim5',    'Purified 5 Gal (Slim Container)',  35, 35, 10),
  ('alkaline5',         'Alkaline 5 Gal Container',         25, 25,  8),
  ('ayala_commercial5', 'Ayala Commercial 5 Gal Container', 30, 30, 10)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.payment_configs (method_id, display_name, enabled, account_name, account_number, instructions)
VALUES
  ('cash', 'Cash', TRUE, '', '', 'Pay directly in cash upon counter checkout or delivery handover.'),
  ('gcash', 'GCash', TRUE, '', '', 'Scan the official station GCash QR or send to the configured account number, then share your reference number for staff verification.'),
  ('bpi', 'BPI', TRUE, '', '', 'Transfer via BPI QR or account number and keep your reference number for station verification.'),
  ('bdo', 'BDO', TRUE, '', '', 'Transfer via BDO QR or account number and keep your reference number for station verification.')
ON CONFLICT (method_id) DO NOTHING;

-- ============================================================================
-- 8. TABLE PRIVILEGES & ROW LEVEL SECURITY (RLS) ROLE HELPER + POLICIES
-- ============================================================================

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
-- Make the intended employee read permission explicit for existing projects.
-- RLS below still limits which employee rows each authenticated user can see.
GRANT SELECT ON TABLE public.employees TO authenticated;
GRANT SELECT ON public.products, public.payment_configs TO anon;

CREATE OR REPLACE FUNCTION public.aquabest_role()
RETURNS TEXT
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT e.role FROM public.employees e WHERE e.auth_user_id = auth.uid() AND e.status = 'active' LIMIT 1),
    'customer'
  );
$$;

GRANT EXECUTE ON FUNCTION public.aquabest_role() TO authenticated, anon;

-- Enable RLS on all application tables
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_status_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lent_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.refill_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_trips ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trip_stops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cash_remittances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_config_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS business_settings_read_all ON public.business_settings;
CREATE POLICY business_settings_read_all ON public.business_settings
  FOR SELECT TO authenticated, anon USING (TRUE);

DROP POLICY IF EXISTS business_settings_owner_write ON public.business_settings;
CREATE POLICY business_settings_owner_write ON public.business_settings
  FOR ALL TO authenticated
  USING (public.aquabest_role() = 'owner')
  WITH CHECK (public.aquabest_role() = 'owner');

-- Products & Payment Configs: readable by authenticated & anon; owner/manager write
DROP POLICY IF EXISTS products_read_all ON public.products;
CREATE POLICY products_read_all ON public.products
  FOR SELECT TO authenticated, anon USING (TRUE);

DROP POLICY IF EXISTS products_owner_write ON public.products;
CREATE POLICY products_owner_write ON public.products
  FOR ALL TO authenticated
  USING (public.aquabest_role() IN ('owner', 'manager'))
  WITH CHECK (public.aquabest_role() IN ('owner', 'manager'));

DROP POLICY IF EXISTS payment_configs_read_all ON public.payment_configs;
CREATE POLICY payment_configs_read_all ON public.payment_configs
  FOR SELECT TO authenticated, anon USING (TRUE);

DROP POLICY IF EXISTS payment_configs_owner_write ON public.payment_configs;
CREATE POLICY payment_configs_owner_write ON public.payment_configs
  FOR ALL TO authenticated
  USING (public.aquabest_role() = 'owner')
  WITH CHECK (public.aquabest_role() = 'owner');

DROP POLICY IF EXISTS payment_config_audit_owner_all ON public.payment_config_audit_logs;
CREATE POLICY payment_config_audit_owner_all ON public.payment_config_audit_logs
  FOR ALL TO authenticated
  USING (public.aquabest_role() = 'owner')
  WITH CHECK (public.aquabest_role() = 'owner');

-- Customers & Addresses: own profile OR staff/manager/owner
DROP POLICY IF EXISTS customers_self_or_ops ON public.customers;
CREATE POLICY customers_self_or_ops ON public.customers
  FOR ALL TO authenticated
  USING (auth_user_id = auth.uid() OR public.aquabest_role() IN ('staff', 'manager', 'owner'))
  WITH CHECK (auth_user_id = auth.uid() OR public.aquabest_role() IN ('staff', 'manager', 'owner'));

DROP POLICY IF EXISTS customer_addresses_self_or_ops ON public.customer_addresses;
CREATE POLICY customer_addresses_self_or_ops ON public.customer_addresses
  FOR ALL TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.customers c WHERE c.id = customer_id AND c.auth_user_id = auth.uid())
    OR public.aquabest_role() IN ('staff', 'manager', 'owner')
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.customers c WHERE c.id = customer_id AND c.auth_user_id = auth.uid())
    OR public.aquabest_role() IN ('staff', 'manager', 'owner')
  );

-- Employees: staff/manager read, owner manage
DROP POLICY IF EXISTS employees_ops_read ON public.employees;
CREATE POLICY employees_ops_read ON public.employees
  FOR SELECT TO authenticated
  USING (auth_user_id = auth.uid() OR public.aquabest_role() IN ('staff', 'manager', 'owner'));

DROP POLICY IF EXISTS employees_owner_write ON public.employees;
CREATE POLICY employees_owner_write ON public.employees
  FOR ALL TO authenticated
  USING (public.aquabest_role() = 'owner')
  WITH CHECK (public.aquabest_role() = 'owner');

DROP POLICY IF EXISTS employee_status_owner_all ON public.employee_status_events;
CREATE POLICY employee_status_owner_all ON public.employee_status_events
  FOR ALL TO authenticated
  USING (public.aquabest_role() IN ('manager', 'owner'))
  WITH CHECK (public.aquabest_role() = 'owner');

-- Orders & Order Items: customer sees/creates own; staff/manager/owner full operational access
DROP POLICY IF EXISTS orders_customer_or_ops ON public.orders;
CREATE POLICY orders_customer_or_ops ON public.orders
  FOR SELECT TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.customers c WHERE c.id = customer_id AND c.auth_user_id = auth.uid())
    OR public.aquabest_role() IN ('staff', 'manager', 'owner')
  );

DROP POLICY IF EXISTS orders_insert_auth ON public.orders;
CREATE POLICY orders_insert_auth ON public.orders
  FOR INSERT TO authenticated
  WITH CHECK (
    public.aquabest_role() IN ('staff', 'manager', 'owner')
    OR EXISTS (SELECT 1 FROM public.customers c WHERE c.id = customer_id AND c.auth_user_id = auth.uid())
  );

DROP POLICY IF EXISTS orders_update_ops ON public.orders;
CREATE POLICY orders_update_ops ON public.orders
  FOR UPDATE TO authenticated
  USING (public.aquabest_role() IN ('staff', 'manager', 'owner'))
  WITH CHECK (public.aquabest_role() IN ('staff', 'manager', 'owner'));

-- Customer self-cancellation is strictly allowed ONLY while an order is still in
-- early pre-fulfillment stages (Pending Confirmation / Confirmed, before collection/refill starts).
DROP POLICY IF EXISTS orders_customer_cancel_early ON public.orders;
CREATE POLICY orders_customer_cancel_early ON public.orders
  FOR UPDATE TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.customers c WHERE c.id = customer_id AND c.auth_user_id = auth.uid())
    AND status IN ('Pending Confirmation', 'Confirmed')
    AND COALESCE(actual_empties_collected, 0) = 0
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.customers c WHERE c.id = customer_id AND c.auth_user_id = auth.uid())
    AND status = 'Cancelled'
  );

CREATE OR REPLACE FUNCTION public.cancel_my_order(
  p_order_id TEXT,
  p_reason TEXT DEFAULT 'Changed mind / Ordered by mistake',
  p_note TEXT DEFAULT ''
)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_customer_id UUID;
  v_order public.orders%ROWTYPE;
  v_reason TEXT := COALESCE(NULLIF(TRIM(p_reason), ''), 'Cancelled by customer');
  v_detail TEXT := TRIM(COALESCE(p_note, ''));
  v_tag TEXT;
  v_next_notes TEXT;
  v_now TIMESTAMPTZ := NOW();
BEGIN
  SELECT c.id INTO v_customer_id
  FROM public.customers c
  WHERE c.auth_user_id = auth.uid()
  LIMIT 1;

  IF v_customer_id IS NULL THEN
    RAISE EXCEPTION 'Customer profile not found for signed-in user.';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id AND customer_id = v_customer_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found for this customer.', p_order_id;
  END IF;

  IF v_order.status = 'Cancelled' THEN
    RETURN v_order;
  END IF;

  IF v_order.status NOT IN ('Pending Confirmation', 'Confirmed')
     OR COALESCE(v_order.actual_empties_collected, 0) > 0 THEN
    RAISE EXCEPTION 'Order is already in progress — contact station staff or manager for changes.';
  END IF;

  v_tag := CASE
    WHEN v_detail <> '' THEN format('Cancelled by Customer (%s): %s', v_reason, v_detail)
    ELSE format('Cancelled by Customer (%s)', v_reason)
  END;
  v_next_notes := CASE
    WHEN COALESCE(TRIM(v_order.notes), '') <> '' THEN v_order.notes || ' | ' || v_tag
    ELSE v_tag
  END;

  UPDATE public.orders
  SET
    status = 'Cancelled',
    actual_cash_collected_cents = 0,
    cancel_reason = v_reason,
    cancelled_by = 'Customer',
    cancelled_at = v_now,
    notes = v_next_notes,
    process_steps = CASE
      WHEN 'Cancelled' = ANY(COALESCE(process_steps, '{}'::TEXT[])) THEN COALESCE(process_steps, '{}'::TEXT[])
      ELSE array_append(COALESCE(process_steps, '{}'::TEXT[]), 'Cancelled')
    END,
    updated_at = v_now
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  INSERT INTO public.audit_logs (actor_name, actor_role, entity_type, entity_id, action, details)
  VALUES (
    COALESCE(NULLIF(v_order.customer_name, ''), 'Customer'),
    'customer',
    'order',
    p_order_id,
    'customer_order_cancelled',
    jsonb_build_object('reason', v_reason, 'note', v_detail, 'cancelled_at', v_now)
  );

  RETURN v_order;
END;
$$;

GRANT EXECUTE ON FUNCTION public.cancel_my_order(TEXT, TEXT, TEXT) TO authenticated;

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

-- 10:00 PM Daily Summary & Unverified Payment Reminder settings (stored in business_settings)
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

DROP POLICY IF EXISTS order_items_access ON public.order_items;
CREATE POLICY order_items_access ON public.order_items
  FOR ALL TO authenticated
  USING (
    public.aquabest_role() IN ('staff', 'manager', 'owner')
    OR EXISTS (
      SELECT 1 FROM public.orders o
      JOIN public.customers c ON c.id = o.customer_id
      WHERE o.id = order_id AND c.auth_user_id = auth.uid()
    )
  )
  WITH CHECK (
    public.aquabest_role() IN ('staff', 'manager', 'owner')
    OR EXISTS (
      SELECT 1 FROM public.orders o
      JOIN public.customers c ON c.id = o.customer_id
      WHERE o.id = order_id AND c.auth_user_id = auth.uid()
    )
  );

-- Operational Tables: staff / manager / owner
DROP POLICY IF EXISTS refill_tasks_ops ON public.refill_tasks;
CREATE POLICY refill_tasks_ops ON public.refill_tasks
  FOR ALL TO authenticated
  USING (public.aquabest_role() IN ('staff', 'manager', 'owner'))
  WITH CHECK (public.aquabest_role() IN ('staff', 'manager', 'owner'));

DROP POLICY IF EXISTS delivery_trips_ops ON public.delivery_trips;
CREATE POLICY delivery_trips_ops ON public.delivery_trips
  FOR ALL TO authenticated
  USING (public.aquabest_role() IN ('staff', 'manager', 'owner'))
  WITH CHECK (public.aquabest_role() IN ('staff', 'manager', 'owner'));

DROP POLICY IF EXISTS trip_stops_ops ON public.trip_stops;
CREATE POLICY trip_stops_ops ON public.trip_stops
  FOR ALL TO authenticated
  USING (public.aquabest_role() IN ('staff', 'manager', 'owner'))
  WITH CHECK (public.aquabest_role() IN ('staff', 'manager', 'owner'));

DROP POLICY IF EXISTS inventory_ops ON public.inventory;
CREATE POLICY inventory_ops ON public.inventory
  FOR ALL TO authenticated
  USING (public.aquabest_role() IN ('staff', 'manager', 'owner'))
  WITH CHECK (public.aquabest_role() IN ('staff', 'manager', 'owner'));

DROP POLICY IF EXISTS inventory_movements_ops ON public.inventory_movements;
CREATE POLICY inventory_movements_ops ON public.inventory_movements
  FOR ALL TO authenticated
  USING (public.aquabest_role() IN ('staff', 'manager', 'owner'))
  WITH CHECK (public.aquabest_role() IN ('staff', 'manager', 'owner'));

DROP POLICY IF EXISTS lent_assets_ops ON public.lent_assets;
CREATE POLICY lent_assets_ops ON public.lent_assets
  FOR ALL TO authenticated
  USING (public.aquabest_role() IN ('staff', 'manager', 'owner'))
  WITH CHECK (public.aquabest_role() IN ('staff', 'manager', 'owner'));

-- Payments & Remittances: customer reads/creates own order payments; staff/manager/owner full operational access
DROP POLICY IF EXISTS payments_access ON public.payments;
DROP POLICY IF EXISTS payments_select_access ON public.payments;
CREATE POLICY payments_select_access ON public.payments
  FOR SELECT TO authenticated
  USING (
    public.aquabest_role() IN ('staff', 'manager', 'owner')
    OR EXISTS (
      SELECT 1 FROM public.orders o
      JOIN public.customers c ON c.id = o.customer_id
      WHERE o.id = order_id AND c.auth_user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS payments_insert_access ON public.payments;
CREATE POLICY payments_insert_access ON public.payments
  FOR INSERT TO authenticated
  WITH CHECK (
    public.aquabest_role() IN ('staff', 'manager', 'owner')
    OR EXISTS (
      SELECT 1 FROM public.orders o
      JOIN public.customers c ON c.id = o.customer_id
      WHERE o.id = order_id AND c.auth_user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS payments_update_ops ON public.payments;
CREATE POLICY payments_update_ops ON public.payments
  FOR UPDATE TO authenticated
  USING (public.aquabest_role() IN ('staff', 'manager', 'owner'))
  WITH CHECK (public.aquabest_role() IN ('staff', 'manager', 'owner'));

DROP POLICY IF EXISTS cash_remittances_ops ON public.cash_remittances;
CREATE POLICY cash_remittances_ops ON public.cash_remittances
  FOR ALL TO authenticated
  USING (public.aquabest_role() IN ('staff', 'manager', 'owner'))
  WITH CHECK (public.aquabest_role() IN ('staff', 'manager', 'owner'));

-- Expenses & Audit Logs: manager / owner
DROP POLICY IF EXISTS expenses_mgmt ON public.expenses;
CREATE POLICY expenses_mgmt ON public.expenses
  FOR ALL TO authenticated
  USING (public.aquabest_role() IN ('manager', 'owner'))
  WITH CHECK (public.aquabest_role() IN ('manager', 'owner'));

DROP POLICY IF EXISTS audit_logs_read_mgmt ON public.audit_logs;
CREATE POLICY audit_logs_read_mgmt ON public.audit_logs
  FOR SELECT TO authenticated
  USING (public.aquabest_role() IN ('manager', 'owner'));

DROP POLICY IF EXISTS audit_logs_insert_ops ON public.audit_logs;
CREATE POLICY audit_logs_insert_ops ON public.audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (public.aquabest_role() IN ('staff', 'manager', 'owner'));

-- ============================================================================
-- 9. SUPABASE STORAGE BUCKETS & POLICIES
--    - delivery-proofs: private, authenticated staff/manager/owner upload & read
--    - payment-qrs: authenticated read, owner/admin-only write
-- ============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('delivery-proofs', 'delivery-proofs', FALSE, 5242880, ARRAY['image/png', 'image/jpeg', 'image/webp']),
  ('payment-qrs', 'payment-qrs', FALSE, 5242880, ARRAY['image/png', 'image/jpeg', 'image/webp']),
  ('product-images', 'product-images', TRUE, 2097152, ARRAY['image/png', 'image/jpeg', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS storage_product_images_read ON storage.objects;
CREATE POLICY storage_product_images_read ON storage.objects
  FOR SELECT TO public
  USING (bucket_id = 'product-images');

DROP POLICY IF EXISTS storage_product_images_write ON storage.objects;
CREATE POLICY storage_product_images_write ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'product-images' AND public.aquabest_role() IN ('owner', 'manager'));

DROP POLICY IF EXISTS storage_product_images_update ON storage.objects;
CREATE POLICY storage_product_images_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'product-images' AND public.aquabest_role() IN ('owner', 'manager'))
  WITH CHECK (bucket_id = 'product-images' AND public.aquabest_role() IN ('owner', 'manager'));

DROP POLICY IF EXISTS storage_product_images_delete ON storage.objects;
CREATE POLICY storage_product_images_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'product-images' AND public.aquabest_role() IN ('owner', 'manager'));

DROP POLICY IF EXISTS storage_delivery_proofs_read ON storage.objects;
CREATE POLICY storage_delivery_proofs_read ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'delivery-proofs' AND public.aquabest_role() IN ('staff', 'manager', 'owner'));

DROP POLICY IF EXISTS storage_delivery_proofs_write ON storage.objects;
CREATE POLICY storage_delivery_proofs_write ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'delivery-proofs' AND public.aquabest_role() IN ('staff', 'manager', 'owner'));

DROP POLICY IF EXISTS storage_delivery_proofs_update ON storage.objects;
CREATE POLICY storage_delivery_proofs_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'delivery-proofs' AND public.aquabest_role() IN ('staff', 'manager', 'owner'))
  WITH CHECK (bucket_id = 'delivery-proofs' AND public.aquabest_role() IN ('staff', 'manager', 'owner'));

DROP POLICY IF EXISTS storage_payment_qrs_read ON storage.objects;
CREATE POLICY storage_payment_qrs_read ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'payment-qrs');

DROP POLICY IF EXISTS storage_payment_qrs_owner_insert ON storage.objects;
CREATE POLICY storage_payment_qrs_owner_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'payment-qrs' AND public.aquabest_role() = 'owner');

DROP POLICY IF EXISTS storage_payment_qrs_owner_update ON storage.objects;
CREATE POLICY storage_payment_qrs_owner_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'payment-qrs' AND public.aquabest_role() = 'owner')
  WITH CHECK (bucket_id = 'payment-qrs' AND public.aquabest_role() = 'owner');

DROP POLICY IF EXISTS storage_payment_qrs_owner_delete ON storage.objects;
CREATE POLICY storage_payment_qrs_owner_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'payment-qrs' AND public.aquabest_role() = 'owner');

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

-- 4. Borrowed-bottle Collect-Only task queue + reminder/confirmation + partial return & shortage tracking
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
  reminder_subject TEXT DEFAULT '',
  reminder_message TEXT DEFAULT '',
  reminder_sent_at TIMESTAMPTZ,
  reminder_sent_by TEXT DEFAULT '',
  reminder_channel TEXT DEFAULT 'in_app_email',
  reminder_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (reminder_status IN ('pending', 'sent', 'confirmed', 'queued')),
  customer_confirmed_at TIMESTAMPTZ,
  customer_confirmed_by TEXT DEFAULT '',
  customer_reply_note TEXT DEFAULT '',
  preferred_pickup_window TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Queued'
    CHECK (status IN ('Reminder Sent', 'Customer Confirmed', 'Queued', 'In Progress', 'Partial Return', 'Completed', 'Cancelled')),
  stock_in_event_id TEXT,
  return_history JSONB NOT NULL DEFAULT '[]'::JSONB,
  created_by TEXT DEFAULT 'Manager',
  verified_by TEXT DEFAULT '',
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.bottle_collection_tasks
  ADD COLUMN IF NOT EXISTS reminder_subject TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS reminder_sent_by TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS reminder_channel TEXT DEFAULT 'in_app_email',
  ADD COLUMN IF NOT EXISTS reminder_status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS customer_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS customer_confirmed_by TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS customer_reply_note TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS preferred_pickup_window TEXT DEFAULT '';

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

-- 7. Automatic Pin-to-Store Delivery Fee Configuration + Order Distance Metadata
INSERT INTO public.business_settings (setting_key, setting_value, updated_by_name)
VALUES (
  'delivery_fee_config',
  jsonb_build_object(
    'delivery_fee_enabled', TRUE,
    'free_delivery_radius_km', 1.5,
    'delivery_fee_mode', 'per_km',
    'delivery_rate_per_km', 10,
    'delivery_flat_fee', 20
  ),
  'System Default'
)
ON CONFLICT (setting_key) DO NOTHING;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS delivery_distance_km NUMERIC(6, 2),
  ADD COLUMN IF NOT EXISTS delivery_fee_breakdown TEXT NOT NULL DEFAULT '';

-- Force PostgREST to reload the updated schema cache immediately
NOTIFY pgrst, 'reload schema';
