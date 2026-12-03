-- AquaBest v2 Relational Schema (PostgreSQL / Supabase)
-- Single-branch Milan Residenze, Fairview, Quezon City operations.
-- Three-role staff model (owner, manager, staff) + Email/Password/Phone Customer Auth
-- + Gallon Labels + Lent Bottles & Ayala Water Dispensers.

create table customers (
  id uuid primary key,
  auth_user_id uuid unique,
  first_name text,
  last_name text,
  suffix text,
  email text not null unique,
  email_verified boolean not null default false,
  phone text not null,
  gallon_label text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table customer_addresses (
  id uuid primary key,
  customer_id uuid not null references customers(id) on delete cascade,
  label text,
  street text not null,
  barangay text,
  city text not null default 'Quezon City',
  landmark text,
  is_default boolean not null default false
);

create table employees (
  id uuid primary key,
  auth_user_id uuid unique,
  full_name text not null,
  phone text,
  primary_role text not null check (primary_role in ('owner', 'manager', 'staff')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table products (
  id uuid primary key,
  code text not null unique,
  name text not null,
  description text,
  category text not null,
  refill_price_cents bigint not null check (refill_price_cents >= 0),
  purchase_price_cents bigint not null check (purchase_price_cents >= 0),
  unit_cost_cents bigint not null default 0 check (unit_cost_cents >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table orders (
  id uuid primary key,
  customer_id uuid references customers(id),
  address_id uuid references customer_addresses(id),
  gallon_label text,
  source text not null check (source in ('Walk-in', 'Online', 'Messenger', 'Phone')),
  fulfillment text not null check (fulfillment in ('Walk-in', 'Delivery', 'Collect & Return (Same Bottles)', 'Drop-off for Later Pickup')),
  status text not null check (status in ('pending_confirmation', 'confirmed', 'preparing', 'ready', 'out_for_delivery', 'delivered', 'completed', 'cancelled')),
  payment_status text not null check (payment_status in ('unpaid', 'pending_verification', 'collected', 'paid', 'rejected', 'refunded')),
  payment_method text check (payment_method in ('cash', 'gcash', 'bpi', 'bdo')),
  assigned_employee_id uuid references employees(id),
  subtotal_cents bigint not null check (subtotal_cents >= 0),
  delivery_fee_cents bigint not null default 0 check (delivery_fee_cents >= 0),
  total_cents bigint not null check (total_cents >= 0),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

create table order_items (
  id uuid primary key,
  order_id uuid not null references orders(id) on delete cascade,
  product_id uuid references products(id),
  product_name text not null,
  quantity integer not null check (quantity > 0),
  ownership text not null check (ownership in ('own', 'lent', 'sold')),
  unit_price_cents bigint not null check (unit_price_cents >= 0),
  line_total_cents bigint not null check (line_total_cents >= 0)
);

create table lent_assets (
  id uuid primary key,
  asset_type text not null check (asset_type in ('Store-Owned Gallon', 'Water Dispenser')),
  model text not null,
  customer_id uuid references customers(id),
  customer_name text not null,
  gallon_label text,
  quantity integer not null check (quantity > 0),
  status text not null check (status in ('Available', 'With Customer', 'Returned', 'For Refill', 'Damaged', 'Lost', 'Sold')),
  notes text,
  updated_at timestamptz not null default now()
);

create table delivery_trips (
  id uuid primary key,
  assigned_staff_id uuid references employees(id),
  status text not null,
  remittance_status text not null default 'Not collected',
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create table trip_stops (
  id uuid primary key,
  trip_id uuid not null references delivery_trips(id) on delete cascade,
  order_id uuid not null references orders(id),
  sequence_no integer not null,
  status text not null,
  empties_collected integer not null default 0 check (empties_collected >= 0),
  cash_collected_cents bigint not null default 0 check (cash_collected_cents >= 0),
  unique (trip_id, order_id)
);

create table payments (
  id uuid primary key,
  order_id uuid not null references orders(id),
  method text not null check (method in ('cash', 'gcash', 'bpi', 'bdo')),
  status text not null check (status in ('pending_verification', 'collected', 'paid', 'rejected', 'refunded')),
  amount_cents bigint not null check (amount_cents > 0),
  reference text,
  received_by uuid references employees(id),
  verified_by uuid references employees(id),
  created_at timestamptz not null default now(),
  verified_at timestamptz
);

create table inventory (
  product_id uuid primary key references products(id),
  on_hand integer not null check (on_hand >= 0),
  minimum integer not null check (minimum >= 0),
  updated_at timestamptz not null default now()
);

create table stock_movements (
  id uuid primary key,
  product_id uuid not null references products(id),
  direction text not null check (direction in ('in', 'out')),
  quantity integer not null check (quantity > 0),
  reason text not null,
  order_id uuid references orders(id),
  employee_id uuid references employees(id),
  created_at timestamptz not null default now()
);

create table expenses (
  id uuid primary key,
  category text not null,
  description text not null,
  amount_cents bigint not null check (amount_cents > 0),
  expense_date date not null,
  payment_status text not null default 'Paid',
  active boolean not null default true,
  created_by uuid references employees(id),
  created_at timestamptz not null default now()
);

create table audit_logs (
  id uuid primary key,
  actor_employee_id uuid references employees(id),
  action text not null,
  entity_name text not null,
  entity_id text not null,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz not null default now()
);

create index orders_customer_created on orders(customer_id, created_at desc);
create index orders_status on orders(status);
create index lent_assets_status on lent_assets(status);
create index stock_movements_product on stock_movements(product_id, created_at desc);
