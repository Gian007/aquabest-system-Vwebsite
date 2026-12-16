# AquaBest Live Hosting & Supabase BaaS Setup Guide

AquaBest runs as a **100% serverless Frontend + Supabase BaaS** architecture (React 19 + Vite 8 + Supabase PostgreSQL/Auth/Storage + Capacitor Android/iOS). There is no local Node/Express server or SQLite database required.

---

## Step 1: Create Your Supabase Project (Free Tier)

1. Go to [https://supabase.com](https://supabase.com) and sign in.
2. Click **New project**, pick a project name (e.g., `aquabest-fairview`), choose a strong database password, and select the **Singapore (`ap-southeast-1`)** region for fastest Philippines latency.
3. Wait ~1 minute for the PostgreSQL database to finish provisioning.

---

## Step 2: Run the Complete Database, RLS & Storage SQL Script

1. In your Supabase dashboard, click **SQL Editor** in the left sidebar → **New query**.
2. Open [`backend/schema/supabase-aquabest-setup.sql`](../backend/schema/supabase-aquabest-setup.sql) from this repository and copy its **entire contents**.
3. Paste it into the Supabase SQL Editor and click **Run**.

This single idempotent script creates:
- All **19 normalized tables** (`customers`, `customer_addresses`, `employees`, `employee_status_events`, `products`, `orders`, `order_items`, `refill_tasks`, `delivery_trips`, `trip_stops`, `payments`, `cash_remittances`, `expenses`, `inventory`, `inventory_movements`, `lent_assets`, `payment_configs`, `payment_config_audit_logs`, `audit_logs`)
- `gallon_label` support across customer addresses, orders, refill tasks, and lent assets
- Strict 4-method `payment_method` check constraints: `('cash', 'gcash', 'bpi', 'bdo')`
- **Row Level Security (RLS)** policies separating `customer`, `staff`, `manager`, and `owner` access
- **Storage buckets** `delivery-proofs` (authenticated staff/manager/owner) and `payment-qrs` (authenticated read, owner/admin-only write)

---

## Step 3: Paste Your Supabase URL & Anon Key into `.env`

1. In Supabase, go to **Project Settings → API**.
2. Copy:
   - **Project URL** (looks like `https://xxxxxxxxxxxx.supabase.co`)
   - **anon public** API key (starts with `eyJ...`)
3. Copy `.env.example` to `.env` in the repository root and paste both values:

```env
VITE_SUPABASE_URL=https://YOUR-PROJECT-REF.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR-ANON-PUBLIC-KEY
```

4. Restart `npm run dev` (or rebuild `npm run build` + `npx cap sync` for mobile).
   - **Automatic Mode Detection:** When both values are present, AquaBest automatically connects to Supabase BaaS.
   - **Zero-Crash Fallback:** If `.env` keys are not pasted yet, AquaBest safely falls back to local **Demo Mode** (`localStorage` + `IndexedDB`) so development and previews never crash.

---

## Step 4: Configure Admin Payment Methods & QR Codes

1. Sign in as **Owner / Super Admin** in the Business workspace (`?view=business`).
2. Open **Payment Settings** from the sidebar or More menu.
3. Configure account details and upload QR images (`PNG`, `JPG`, or `WEBP`, max `5 MB`) for **GCash**, **BPI**, and **BDO**.
   - **Cash** requires no QR or account details.
   - Every edit is logged in `payment_config_audit_logs` (who changed what and when).
   - Historical orders store a snapshot of payment method/reference so future account updates never rewrite past transactions.

---

## Step 5: GitHub Actions Secrets for Production Mobile Builds

In your GitHub repository → **Settings → Secrets and variables → Actions → Variables** (or Secrets):
- Add `VITE_SUPABASE_URL`
- Add `VITE_SUPABASE_ANON_KEY`

When pushed to `main`, both `Build AquaBest Dual Android APKs` and `Build AquaBest Dual iOS IPAs` will bundle your live Supabase BaaS credentials automatically.

---

## Step 6: Incremental Database Migrations & Verification

For all forward migrations (`202612140001` through `202612170004`), live schema verification status, safe execution sequence, verification SQL queries, and rollback guidance, see:
- [`docs/SUPABASE_DATABASE_UPDATE_GUIDE.md`](./SUPABASE_DATABASE_UPDATE_GUIDE.md)
