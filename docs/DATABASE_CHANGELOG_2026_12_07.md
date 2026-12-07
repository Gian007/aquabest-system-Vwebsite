# AquaBest Database & Backend Changelog (2026-12-07 Overhaul)

> **Status:** Strictly **additive & idempotent** — **ZERO** tables, columns, or records were dropped or deleted.  
> **Migration Files to Run (in order):**
> 1. [`supabase/migrations/202612070001_overhaul_chat_address_collection.sql`](../supabase/migrations/202612070001_overhaul_chat_address_collection.sql)
> 2. [`supabase/migrations/202612070002_official_12_product_catalog.sql`](../supabase/migrations/202612070002_official_12_product_catalog.sql)
> 3. [`supabase/migrations/202612070003_bottle_reminder_confirmation.sql`](../supabase/migrations/202612070003_bottle_reminder_confirmation.sql)
> 4. [`supabase/migrations/202612070004_delivery_fee_config_and_distance.sql`](../supabase/migrations/202612070004_delivery_fee_config_and_distance.sql)  
> **Full Setup Script (Already Synced):** [`backend/schema/supabase-aquabest-setup.sql`](../backend/schema/supabase-aquabest-setup.sql)

---

## 1. Summary: What Was Added, Updated, or Removed

| Action | Target | Details |
| :--- | :--- | :--- |
| **Deleted / Dropped** | **None** | Zero destructive changes. Existing data, tables, and auth users stay intact. |
| **New Setting Seed + Order Columns** | `public.business_settings` & `public.orders` | Seeded `delivery_fee_config` (`delivery_fee_enabled`, `free_delivery_radius_km`, `delivery_fee_mode`, `delivery_rate_per_km`, `delivery_flat_fee`) and added `delivery_distance_km` & `delivery_fee_breakdown` on `public.orders` (`202612070004`). |
| **Updated (Reminder & Confirmation Columns)** | `public.bottle_collection_tasks` | Added `reminder_subject`, `reminder_sent_by`, `reminder_channel`, `reminder_status`, `customer_confirmed_at`, `customer_confirmed_by`, `customer_reply_note`, `preferred_pickup_window` + expanded `status` CHECK to include `'Reminder Sent'` and `'Customer Confirmed'` (`202612070003`). |
| **Updated (New Columns + Seed)** | `public.products` & `public.inventory` | Added `water_type`, `size_label`, `bottle_price_cents` + upserted all 12 official AquaBest catalog items (Purified, Mineral, Alkaline × 5 Gal / 1 L / 500 ml / 350 ml) while keeping `ayala_commercial5` & legacy SKUs intact (`202612070002`). |
| **Updated (New Columns)** | `public.customer_addresses` | 7 structured address columns for Milan Residence / Ayala Commercial / Other Location. |
| **Updated (New Column)** | `public.customers` | `last_order_at TIMESTAMPTZ` for 3+ months inactivity tracking. |
| **Updated (New Columns + Index)** | `public.orders` | `preferred_delivery_date`, `reschedule_requested_date`, `redelivery_of_order_id` + partial index `idx_orders_preferred_date`. |
| **New Table + RLS** | `public.order_messages` | Order-scoped Customer ↔ Staff/Manager/Owner chat + `idx_order_messages_order_id`. |
| **New Table + RLS** | `public.bottle_collection_tasks` | Borrowed-bottle Collect-Only queue, partial returns, shortage notes, and history. |
| **New RPC Function** | `public.verify_bottle_collection_return` | Transaction-safe (`FOR UPDATE`) partial/full bottle return verification & idempotent inventory stock-in. |
| **New Setting Seed** | `public.business_settings` | `key = 'daily_summary_email_schedule'` (`22:00`, `Asia/Manila`, `['manager', 'owner']`). |

---

## 2. Detailed Database Schema Changes

### A. `public.customer_addresses` (7 New Columns)
Supports the 3-type smart address form (`milan`, `ayala`, `other`):
- `location_type TEXT NOT NULL DEFAULT 'other'`
- `tower TEXT DEFAULT ''`
- `floor_no TEXT DEFAULT ''`
- `unit_no TEXT DEFAULT ''`
- `business_name TEXT DEFAULT ''`
- `building_area TEXT DEFAULT ''`
- `delivery_instructions TEXT DEFAULT ''`

### B. `public.customers` (1 New Column)
- `last_order_at TIMESTAMPTZ` — tracks last non-cancelled order timestamp for identifying inactive accounts (3+ months without an order).

### C. `public.orders` (3 New Columns + 1 Partial Index)
- `preferred_delivery_date DATE` — separates future-dated orders into the `Scheduled / Future` queue.
- `reschedule_requested_date DATE` — stores customer/manager reschedule target date (e.g. from chat preset *"Reschedule to tomorrow"*).
- `redelivery_of_order_id TEXT DEFAULT ''` — links a Re-order / Redelivery back to the original cancelled or completed order ID.
- Index: `idx_orders_preferred_date ON public.orders(preferred_delivery_date) WHERE preferred_delivery_date IS NOT NULL`.

### D. New Table: `public.order_messages`
Order-scoped chat messages between Customer and Station Staff / Manager / Owner.
- Columns:
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `order_id TEXT NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE`
  - `sender_role TEXT NOT NULL CHECK (sender_role IN ('customer', 'staff', 'manager', 'owner'))`
  - `sender_name TEXT NOT NULL DEFAULT 'Customer'`
  - `sender_auth_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL`
  - `message TEXT NOT NULL`
  - `preset_key TEXT DEFAULT ''`
  - `requested_date DATE`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- Index: `idx_order_messages_order_id ON public.order_messages(order_id, created_at ASC)`
- RLS Policies (`authenticated`):
  - `order_messages_read_participants` (`SELECT`): `staff` / `manager` / `owner`, or the customer who owns `order_id`.
  - `order_messages_insert_participants` (`INSERT`): `staff` / `manager` / `owner`, or the owning customer with `sender_role = 'customer'`.

### E. New Table: `public.bottle_collection_tasks`
Collect-Only borrowed container retrieval queue with partial return and shortage tracking.
- Columns:
  - `id TEXT PRIMARY KEY` (e.g., `COL-...`)
  - `customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL`
  - `customer_name TEXT NOT NULL`
  - `customer_email TEXT DEFAULT ''`
  - `customer_phone TEXT DEFAULT ''`
  - `gallon_label TEXT DEFAULT ''`
  - `product_id TEXT NOT NULL DEFAULT 'purified_round5' REFERENCES public.products(id) ON DELETE RESTRICT`
  - `expected_qty INTEGER NOT NULL CHECK (expected_qty > 0)`
  - `returned_qty INTEGER NOT NULL DEFAULT 0 CHECK (returned_qty >= 0)`
  - `remaining_qty INTEGER NOT NULL DEFAULT 0 CHECK (remaining_qty >= 0)`
  - `shortage_note TEXT DEFAULT ''`
  - `reminder_message TEXT DEFAULT ''`
  - `reminder_sent_at TIMESTAMPTZ`
  - `status TEXT NOT NULL DEFAULT 'Queued' CHECK (status IN ('Queued', 'In Progress', 'Partial Return', 'Completed', 'Cancelled'))`
  - `stock_in_event_id TEXT`
  - `return_history JSONB NOT NULL DEFAULT '[]'::JSONB`
  - `created_by TEXT DEFAULT 'Manager'`
  - `verified_by TEXT DEFAULT ''`
  - `verified_at TIMESTAMPTZ`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
  - `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- Index: `idx_bottle_collection_tasks_status ON public.bottle_collection_tasks(status, created_at DESC)`
- RLS Policy (`authenticated`):
  - `bottle_collection_tasks_ops` (`FOR ALL`): `public.aquabest_role() IN ('staff', 'manager', 'owner')`.

### F. New RPC: `public.verify_bottle_collection_return(...)`
Signature:
```sql
public.verify_bottle_collection_return(
  p_task_id TEXT,
  p_returned_qty INTEGER,
  p_shortage_note TEXT DEFAULT '',
  p_event_id TEXT DEFAULT NULL,
  p_verified_by TEXT DEFAULT 'Manager'
) RETURNS public.bottle_collection_tasks
```
- `SECURITY DEFINER`, `SET search_path = ''`, granted to `authenticated`.
- Enforces `public.aquabest_role() IN ('manager', 'owner')`.
- Locks the task row with `FOR UPDATE`, validates `0 <= p_returned_qty <= remaining_qty`.
- Inserts into `public.inventory_movements` with `id = v_event_id` and `ON CONFLICT (id) DO NOTHING` — **if `ROW_COUNT = 0`, returns immediately so duplicate clicks/retries never double-stock inventory**.
- Updates `public.inventory.quantity`, `returned_qty`, `remaining_qty`, `status` (`Partial Return` vs `Completed`), `return_history`, and logs to `public.audit_logs`.

### G. `public.business_settings` Seeds
- `setting_key = 'daily_summary_email_schedule'`
  - `setting_value = {"enabled": true, "send_time_local": "22:00", "timezone": "Asia/Manila", "recipients": ["manager", "owner"], "include_unverified_payments": true, "include_unremitted_cod": true}`
- `setting_key = 'delivery_fee_config'`
  - `setting_value = {"delivery_fee_enabled": true, "free_delivery_radius_km": 1.5, "delivery_fee_mode": "per_km", "delivery_rate_per_km": 10, "delivery_flat_fee": 20}`

---

## 3. Action Checklist for Backend Developer

1. **Apply SQL Migrations in Order (Required):**
   Run these 4 strictly additive, idempotent migrations in the **Supabase SQL Editor** (each ends with `NOTIFY pgrst, 'reload schema';`):
   - [`supabase/migrations/202612070001_overhaul_chat_address_collection.sql`](../supabase/migrations/202612070001_overhaul_chat_address_collection.sql)
   - [`supabase/migrations/202612070002_official_12_product_catalog.sql`](../supabase/migrations/202612070002_official_12_product_catalog.sql)
   - [`supabase/migrations/202612070003_bottle_reminder_confirmation.sql`](../supabase/migrations/202612070003_bottle_reminder_confirmation.sql)
   - [`supabase/migrations/202612070004_delivery_fee_config_and_distance.sql`](../supabase/migrations/202612070004_delivery_fee_config_and_distance.sql)
2. **Enable Realtime on Chat (Recommended):**
   ```sql
   ALTER PUBLICATION supabase_realtime ADD TABLE public.order_messages;
   ```
3. **Configure Auth Redirect URLs for Forgot Password (Required):**
   - In **Supabase Dashboard → Authentication → URL Configuration → Redirect URLs**, add:
     - Customer reset: `<YOUR_APP_ORIGIN>/?recovery=1`
     - Employee reset: `<YOUR_APP_ORIGIN>/?view=business&recovery=1`
   - Configure **Custom SMTP** (e.g. Resend / SendGrid) under **Authentication → SMTP Settings** so password reset & verification emails do not hit Supabase's default hourly rate limit.
4. **Optional Server-Side Cron (10:00 PM PHT Daily Summary Email):**
   - Schedule a Supabase Edge Function via `pg_cron` at `0 14 * * *` (UTC = **10:00 PM Asia/Manila**) that reads `business_settings` (`daily_summary_email_schedule`), summarizes today's sales + `Pending Verification` digital payments + unremitted COD cash, and emails active `manager` and `owner` accounts.
