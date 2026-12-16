# AquaBest — Supabase Database Update Guide

> **Inspection Timestamp (Read-Only OpenAPI Verification):** `2026-12-16T20:08:55Z` against `xehofylbcgftqbprfkzn.supabase.co` (`GET /rest/v1/` — strictly read-only, zero mutations executed).
>
> **CRITICAL SAFETY NOTICE:** No production SQL migrations were executed automatically. Unverified migrations are explicitly marked **`UNVERIFIED`** — never assumed applied. Always take a full Supabase database backup/snapshot and test in staging before running any SQL against production.

---

## 1. Clear Distinction: Frontend Corrections vs. Database Changes

| Layer | What Changed | Requires Manual SQL Execution? |
|---|---|---|
| **Frontend Application (`src/`)** | 1. **`MyOrders.jsx` & `CustomerOrderRatingCard.jsx`:** Fixed broken `tab === 'completed'` condition (actual tab is `'history'`); added `isOrderEligibleForCustomerReview(order)` gate, visible **`Rate Order`** / **`Rated · View Rating`** modal button, pickup-appropriate service wording (`Pickup / Station Service` vs `Delivery Service`), and non-silent review loading error banner (`throwOnError: true`).<br>2. **`supabaseDataAdapter.js`, `CustomerWeb.jsx`, `StaffOperations.jsx`, `paymentBalance.js`, `orderVerificationService.js`:** Mapped authoritative `amount_paid_cents`, `remaining_balance_cents`, `down_payment_required_cents`, `payment_option`, `payment_status`, `payment_reference_review`, `requires_manager_verification`, `manager_verification_status`, and `manager_verification_reasons` across Customer, Manager, and Staff; reconciled pre-migration `Paid` rows where `amount_paid_cents` defaulted to `0`; added delegated **For Approval** Staff queue (`OrderApprovalModal.jsx`) and date-filter auto-collapse. | **No** — Takes effect immediately upon frontend build/deploy (and already works in Demo Mode and against existing live columns `amount_paid_cents` / `manager_verification_status`). |
| **Database Schema & RPCs (`supabase/migrations/`)** | 1. **`202612160002`** missing `public.staff_notifications` table & `list_my_staff_notifications` RPC (causes `404` on Staff chat notification fetch).<br>2. **`202612160005`–`202612160007`** (EOD rollover columns/RPCs, automated grouped `cash_handover_batches`, and **`customer_order_reviews` + `submit_customer_order_review`**) are **VERIFIED MISSING** live.<br>3. **`202612170001`–`202612170004`** (scheduled EOD security hardening, race-safe cash handover batching, physical `bottle_handover_batches`, and delegated `claim_order_verification` + `Paid` backfill) are **VERIFIED MISSING** live.<br>4. **`202612160001`, `202612160003`, `202612160004`** modify existing RPC bodies/triggers (`verify_order_payment`, `review_order_payment_reference`, `record_delivery_outcome_v2`, `record_order_v2`, `confirm_customer_order_v2`, `claim_order_tasks`) and are **`UNVERIFIED`** via OpenAPI alone — must be checked via `supabase_migrations.schema_migrations` / `pg_get_functiondef` before skipping. | **Yes — Manual review & sequential execution required** in Supabase SQL Editor or staging `supabase db push`. |

---

## 2. Master Status Matrix (Read-Only Live Schema Verification)

| Seq | Exact SQL Filename | Live Verification Status | Manual Execution Required? |
|---|---|---|---|
| 1 | `supabase/migrations/202612140001_panel_revisions_rush_and_downpayment.sql` | **VERIFIED APPLIED** (`orders` has `is_rush`, `rush_fee_cents`, `down_payment_required_cents`, `amount_paid_cents`, `remaining_balance_cents`) | No |
| 2 | `supabase/migrations/202612150001_rbac_strict_admin_and_permissions.sql` | **VERIFIED APPLIED** (`employees.permissions` & RPC `current_employee_has_permission` exist) | No |
| 3 | `supabase/migrations/202612150002_configurable_locations_rush_downpayment_rpcs.sql` | **VERIFIED APPLIED** (`orders.payment_option`, `rush_fee_percent`, `down_payment_percent`, `bottle_deposit_cents` & RPCs `set_manager_rush_availability`, `record_order_payment_collection` exist) | No |
| 4 | `supabase/migrations/202612150003_custom_own_bottle_refill.sql` | **VERIFIED APPLIED** (`order_items` has `is_custom_refill`, `custom_capacity_liters`, `total_liters`, `price_per_liter_cents`, `water_type_snapshot`) | No |
| 5 | `supabase/migrations/202612160001_reliable_digital_payment_approval.sql` | **UNVERIFIED — CHECK `schema_migrations` & `pg_get_functiondef`** (modifies existing RPC bodies; OpenAPI cannot inspect SQL bodies) | **Verify first** (superseded/upgraded by `202612160003` & `202612170004`) |
| 6 | `supabase/migrations/202612160002_customer_chat_notifications_and_cancellation_review.sql` | **PARTIALLY APPLIED — MISSING `staff_notifications`** (`orders.cancellation_request_status` & `review_customer_order_cancellation` exist, but `public.staff_notifications` & `list_my_staff_notifications` are **MISSING**) | **Yes — Re-run safely (idempotent)** |
| 7 | `supabase/migrations/202612160003_payment_integrity_rbac_and_gates.sql` | **UNVERIFIED — CHECK `schema_migrations` & `aquabest_internal.is_order_payment_eligible`** | **Yes — Verify; apply if missing** |
| 8 | `supabase/migrations/202612160004_atomic_delivery_settlement_and_order_rpcs.sql` | **UNVERIFIED — CHECK `schema_migrations` & `pg_get_functiondef('public.enforce_paid_on_delivery_completion'::regproc)`** | **Yes — Verify; apply if missing** |
| 9 | `supabase/migrations/202612160005_eod_rollover_and_staff_activity_history.sql` | **VERIFIED MISSING — MANUAL EXECUTION REQUIRED** (`orders.carried_over_at`, `list_my_staff_activity_history`, `reassign_carried_over_order` missing) | **Yes — Mandatory** |
| 10 | `supabase/migrations/202612160006_automated_grouped_cash_remittance.sql` | **VERIFIED MISSING — MANUAL EXECUTION REQUIRED** (`cash_handover_batches`, `cash_remittances.batch_id`, `verify_cash_handover_batch` missing) | **Yes — Mandatory** |
| 11 | `supabase/migrations/202612160007_customer_order_reviews.sql` | **VERIFIED MISSING — MANUAL EXECUTION REQUIRED** (`customer_order_reviews`, `submit_customer_order_review` missing; PostgreSQL regex bug fixed on line 97) | **Yes — Mandatory (for live Customer Ratings)** |
| 12 | `supabase/migrations/202612170001_eod_security_and_activity_history_hardening.sql` | **VERIFIED MISSING — MANUAL EXECUTION REQUIRED** (`run_eod_overdue_orders_scheduled` missing) | **Yes — Mandatory** |
| 13 | `supabase/migrations/202612170002_cash_handover_concurrency_and_rbac.sql` | **VERIFIED MISSING — MANUAL EXECUTION REQUIRED** (`verify_legacy_cash_handover_group`, `cash_handover_batches.batch_sequence` missing) | **Yes — Mandatory** |
| 14 | `supabase/migrations/202612170003_physical_bottle_handover_reconciliation.sql` | **VERIFIED MISSING — MANUAL EXECUTION REQUIRED** (`bottle_handover_batches`, `submit_bottle_handover`, `verify_bottle_handover` missing) | **Yes — Mandatory** |
| 15 | `supabase/migrations/202612170004_delegated_order_approval_and_payment_backfill.sql` | **VERIFIED MISSING — MANUAL EXECUTION REQUIRED** (`orders.verification_claimed_by`, `claim_order_verification` missing) | **Yes — Mandatory (for Delegated For Approval & `Paid` backfill)** |

---

## 3. Pre-Flight Check Query (Run FIRST in Supabase SQL Editor — Read-Only)

Before executing ANY migration, run this read-only check to inspect `supabase_migrations.schema_migrations` and key RPC signatures:

```sql
SELECT version, name
FROM supabase_migrations.schema_migrations
WHERE version >= '202612140001'
ORDER BY version;

SELECT n.nspname AS schema_name, p.proname AS function_name, pg_get_function_identity_arguments(p.oid) AS args
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE p.proname IN (
  'is_order_payment_eligible',
  'enforce_paid_on_delivery_completion',
  'submit_customer_order_review',
  'review_flagged_order_verification',
  'claim_order_verification',
  'verify_order_payment',
  'review_order_payment_reference',
  'confirm_customer_order_v2',
  'claim_order_tasks',
  'run_eod_overdue_orders_scheduled',
  'list_my_staff_activity_history',
  'verify_cash_handover_batch',
  'submit_bottle_handover',
  'list_my_staff_notifications'
)
ORDER BY 1, 2;
```

---

## 4. Detailed 10-Point Migration Specifications

### Migration 1–4 (Baseline Revisions Already Verified Applied)

#### 1. `supabase/migrations/202612140001_panel_revisions_rush_and_downpayment.sql`
1. **Exact SQL filename:** `supabase/migrations/202612140001_panel_revisions_rush_and_downpayment.sql`
2. **Purpose:** Adds centavo-precise Rush Order and Down Payment / Amount Paid / Remaining Balance columns and `'Partially Paid'` payment status to `public.orders`.
3. **Dependencies:** Baseline through `202612100008_register_bottle_ids_at_loan_handoff.sql`.
4. **Current verified application status:** **VERIFIED APPLIED** (confirmed live on `orders` via OpenAPI: `is_rush`, `rush_fee_cents`, `down_payment_required_cents`, `amount_paid_cents`, `remaining_balance_cents`).
5. **Tables, columns, policies, and RPCs affected:** `public.orders` (`is_rush`, `rush_fee_cents`, `down_payment_required_cents`, `amount_paid_cents`, `remaining_balance_cents`, `orders_amount_paid_lte_total_chk`, `orders_payment_status_check`, `idx_orders_active_rush`).
6. **Manual execution required:** **No** (already applied).
7. **Safe execution sequence:** Step 1 (already completed).
8. **Verification query:**
   ```sql
   SELECT column_name, data_type FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'orders'
     AND column_name IN ('is_rush','rush_fee_cents','down_payment_required_cents','amount_paid_cents','remaining_balance_cents')
   ORDER BY column_name;
   ```
9. **Expected result:** 5 rows returned.
10. **Compatibility risks & recovery:** Additive columns only; never drop columns if rush/partial orders exist — recover via backup snapshot if ever needed.

#### 2. `supabase/migrations/202612150001_rbac_strict_admin_and_permissions.sql`
1. **Exact SQL filename:** `supabase/migrations/202612150001_rbac_strict_admin_and_permissions.sql`
2. **Purpose:** Enforces strict 4-role RBAC (`employees.permissions` JSONB + anti-self-escalation trigger + `current_employee_has_permission`).
3. **Dependencies:** `202612140001`.
4. **Current verified application status:** **VERIFIED APPLIED** (`employees.permissions` and `public.current_employee_has_permission` exist live).
5. **Tables, columns, policies, and RPCs affected:** `public.employees` (`permissions`, `trg_enforce_strict_employee_rbac`), `public.enforce_strict_employee_rbac_permissions()`, `public.current_employee_has_permission(text)`, `public.verify_order_payment(text, jsonb)`.
6. **Manual execution required:** **No** (already applied; `verify_order_payment` later refined by `202612160003` & `202612170004`).
7. **Safe execution sequence:** Step 2 (already completed).
8. **Verification query:**
   ```sql
   SELECT proname FROM pg_proc WHERE proname IN ('current_employee_has_permission','enforce_strict_employee_rbac_permissions');
   ```
9. **Expected result:** 2 rows returned.
10. **Compatibility risks & recovery:** Trigger prevents non-Admin employee permission mutations; recovery requires restoring prior trigger/function from backup.

#### 3. `supabase/migrations/202612150002_configurable_locations_rush_downpayment_rpcs.sql`
1. **Exact SQL filename:** `supabase/migrations/202612150002_configurable_locations_rush_downpayment_rpcs.sql`
2. **Purpose:** Adds immutable policy snapshot columns on `orders`, extends `save_owner_station_settings` keys, adds `set_manager_rush_availability` and `record_order_payment_collection`.
3. **Dependencies:** `202612150001`.
4. **Current verified application status:** **VERIFIED APPLIED** (columns and both new RPCs exist live).
5. **Tables, columns, policies, and RPCs affected:** `public.orders` (`rush_fee_percent`, `payment_option`, `down_payment_percent`, `bottle_deposit_cents`), `public.business_settings`, `public.save_owner_station_settings`, `public.set_manager_rush_availability`, `public.record_order_payment_collection`.
6. **Manual execution required:** **No**.
7. **Safe execution sequence:** Step 3 (already completed).
8. **Verification query:**
   ```sql
   SELECT proname FROM pg_proc WHERE proname IN ('set_manager_rush_availability','record_order_payment_collection');
   ```
9. **Expected result:** 2 rows returned.
10. **Compatibility risks & recovery:** Seed rows use `ON CONFLICT DO NOTHING`; safe and non-destructive.

#### 4. `supabase/migrations/202612150003_custom_own_bottle_refill.sql`
1. **Exact SQL filename:** `supabase/migrations/202612150003_custom_own_bottle_refill.sql`
2. **Purpose:** Adds custom own-bottle refill volume and immutable per-liter price snapshots on `public.order_items` and whitelists `custom_refill_config` in `save_owner_station_settings`.
3. **Dependencies:** `202612150002`.
4. **Current verified application status:** **VERIFIED APPLIED** (`order_items` has all 5 columns live).
5. **Tables, columns, policies, and RPCs affected:** `public.order_items` (`is_custom_refill`, `custom_capacity_liters`, `total_liters`, `price_per_liter_cents`, `water_type_snapshot`), `public.business_settings`, `public.save_owner_station_settings`.
6. **Manual execution required:** **No**.
7. **Safe execution sequence:** Step 4 (already completed).
8. **Verification query:**
   ```sql
   SELECT column_name FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'order_items'
     AND column_name IN ('is_custom_refill','custom_capacity_liters','total_liters','price_per_liter_cents','water_type_snapshot');
   ```
9. **Expected result:** 5 rows returned.
10. **Compatibility risks & recovery:** `custom_refill_config.enabled` defaults to `false`; no impact on standard SKUs until Admin enters rates.

---

### Migration 5–8 (Verify / Re-Run Missing Objects First)

#### 5. `supabase/migrations/202612160001_reliable_digital_payment_approval.sql`
1. **Exact SQL filename:** `supabase/migrations/202612160001_reliable_digital_payment_approval.sql`
2. **Purpose:** Hardens digital payment verification RPC behavior before `202612160003`.
3. **Dependencies:** `202612150003`.
4. **Current verified application status:** **UNVERIFIED — CHECK `supabase_migrations.schema_migrations`** (no new table/column/RPC name to detect via OpenAPI).
5. **Tables, columns, policies, and RPCs affected:** `public.verify_order_payment`, `public.review_order_payment_reference`.
6. **Manual execution required:** **Verify first.** If `202612160003` is applied cleanly in sequence, `202612160003` replaces both functions cleanly — apply `202612160001` only if missing from `schema_migrations`.
7. **Safe execution sequence:** Step 5 (before `202612160002`–`202612160003`).
8. **Verification query:**
   ```sql
   SELECT version FROM supabase_migrations.schema_migrations WHERE version = '202612160001';
   ```
9. **Expected result:** 1 row (`202612160001`) if previously applied via CLI; otherwise inspect `pg_get_functiondef('public.verify_order_payment(text,jsonb)'::regprocedure)`.
10. **Compatibility risks & recovery:** Wrapped in `BEGIN ... COMMIT`; later superseded by `202612160003` and `202612170004`.

#### 6. `supabase/migrations/202612160002_customer_chat_notifications_and_cancellation_review.sql`
1. **Exact SQL filename:** `supabase/migrations/202612160002_customer_chat_notifications_and_cancellation_review.sql`
2. **Purpose:** Adds customer cancellation-review columns/RPC AND persistent `public.staff_notifications` table + `list_my_staff_notifications` / `mark_staff_notifications_read` RPCs for customer chat alerts.
3. **Dependencies:** `202612160001`, `public.order_messages`.
4. **Current verified application status:** **PARTIALLY APPLIED — `staff_notifications` & `list_my_staff_notifications` VERIFIED MISSING** (`orders.cancellation_request_status` and `review_customer_order_cancellation` exist live, but `public.staff_notifications` returns `404` on `/rest/v1/staff_notifications`!).
5. **Tables, columns, policies, and RPCs affected:** `public.orders` (cancellation request columns), `public.staff_notifications` (table + `staff_notifications_read_own` RLS), `public.list_my_staff_notifications()`, `public.review_customer_order_cancellation(...)`.
6. **Manual execution required:** **Yes — Mandatory** (script uses `ADD COLUMN IF NOT EXISTS` and `CREATE TABLE IF NOT EXISTS`, so re-running safely creates the missing `staff_notifications` table and RPCs!).
7. **Safe execution sequence:** Step 6 (immediately before `202612160003`).
8. **Verification query:**
   ```sql
   SELECT to_regclass('public.staff_notifications') AS tbl,
          EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'list_my_staff_notifications') AS rpc_ok;
   ```
9. **Expected result:** `tbl = 'staff_notifications'`, `rpc_ok = true`.
10. **Compatibility risks & recovery:** Idempotent DDL; if `orders_cancellation_request_status_check` already exists, the `EXCEPTION WHEN duplicate_object THEN NULL` block handles it safely.

#### 7. `supabase/migrations/202612160003_payment_integrity_rbac_and_gates.sql`
1. **Exact SQL filename:** `supabase/migrations/202612160003_payment_integrity_rbac_and_gates.sql`
2. **Purpose:** Adds `aquabest_internal.is_order_payment_eligible()`, server-side GCash/BPI/BDO reference validation, duplicate-verified-reference partial index, reconciled `verify_order_payment` / `review_order_payment_reference` RBAC (down-payment aware), and DB-level payment gates in `confirm_customer_order_v2`, `claim_order_tasks`, and `record_staff_task_progress`.
3. **Dependencies:** `202612160002`, `public.payments`.
4. **Current verified application status:** **UNVERIFIED — CHECK `aquabest_internal.is_order_payment_eligible`** (internal schema helpers are not exposed in public PostgREST OpenAPI).
5. **Tables, columns, policies, and RPCs affected:** `public.payments` (`payments_status_check`, `idx_payments_digital_verified_ref_lookup`), `aquabest_internal.is_order_payment_eligible`, `public.verify_order_payment`, `public.review_order_payment_reference`, `public.submit_order_payment_reference`, `public.confirm_customer_order_v2`, `public.claim_order_tasks`, `public.record_staff_task_progress`.
6. **Manual execution required:** **Yes — Verify via SQL check below; execute if missing.**
7. **Safe execution sequence:** Step 7 (after `202612160002`, before `202612160004`).
8. **Verification query:**
   ```sql
   SELECT to_regproc('aquabest_internal.is_order_payment_eligible') IS NOT NULL AS helper_exists,
          EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'idx_payments_digital_verified_ref_lookup') AS ref_idx_exists;
   ```
9. **Expected result:** `helper_exists = true`, `ref_idx_exists = true`.
10. **Compatibility risks & recovery:** Enforces stricter digital reference validation and blocks claiming unpaid digital orders; ensure existing valid digital orders have verified payment statuses before enabling, and keep DB snapshot for instant function restore if rollback is ever required.

#### 8. `supabase/migrations/202612160004_atomic_delivery_settlement_and_order_rpcs.sql`
1. **Exact SQL filename:** `supabase/migrations/202612160004_atomic_delivery_settlement_and_order_rpcs.sql`
2. **Purpose:** Disables unsafe auto-`Paid` fabrication trigger on completion; makes `record_delivery_outcome_v2` atomically settle prepaid/partial/COD deliveries; upgrades `submit_order_remittance_v2` for partial-payment remaining cash; upgrades `record_order_v2` for Rush, Down Payment, and Custom Own-Bottle Refill server validation.
3. **Dependencies:** `202612160003`.
4. **Current verified application status:** **UNVERIFIED — CHECK `pg_get_functiondef`** (modifies existing functions/triggers without adding new public RPC names).
5. **Tables, columns, policies, and RPCs affected:** `public.enforce_paid_on_delivery_completion()`, `public.record_delivery_outcome_v2(...)`, `public.submit_order_remittance_v2(...)`, `public.record_order_v2(...)`.
6. **Manual execution required:** **Yes — Verify via SQL check below; execute if missing.**
7. **Safe execution sequence:** Step 8 (after `202612160003`, before `202612160005`).
8. **Verification query:**
   ```sql
   SELECT pg_get_functiondef('public.enforce_paid_on_delivery_completion()'::regprocedure) ILIKE '%Automatic payment fabrication is disabled%' AS strict_settlement_guard_active;
   ```
9. **Expected result:** `strict_settlement_guard_active = true`.
10. **Compatibility risks & recovery:** Any caller attempting to mark an unpaid order `Delivered` without settling cash/payment in `record_delivery_outcome_v2` will now be rejected cleanly (preventing silent revenue fabrication). Recover via snapshot if legacy callers fail.

---

### Migration 9–15 (ALL VERIFIED MISSING LIVE — MANDATORY EXECUTION IN EXACT ORDER)

#### 9. `supabase/migrations/202612160005_eod_rollover_and_staff_activity_history.sql`
1. **Exact SQL filename:** `supabase/migrations/202612160005_eod_rollover_and_staff_activity_history.sql`
2. **Purpose:** Adds carry-over metadata columns on `orders`, corrects 3-case Asia/Manila 8 PM EOD policy, adds scoped `list_my_staff_activity_history` and Manager-only `reassign_carried_over_order`.
3. **Dependencies:** `202612160004`.
4. **Current verified application status:** **VERIFIED MISSING — MANUAL EXECUTION REQUIRED** (`orders.carried_over_at`, `list_my_staff_activity_history`, `reassign_carried_over_order` are absent live).
5. **Tables, columns, policies, and RPCs affected:** `public.orders` (`carried_over_at`, `carried_over_days`, `eod_classification`, `idx_orders_carried_over_active`), `public.auto_cancel_overdue_orders_past_8pm()`, `public.list_my_staff_activity_history(integer)`, `public.reassign_carried_over_order(text, uuid, text)`.
6. **Manual execution required:** **Yes — Mandatory**.
7. **Safe execution sequence:** Step 9 (before `202612160006` and `202612170001`).
8. **Verification query:**
   ```sql
   SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='orders' AND column_name='carried_over_at') AS col_ok,
          EXISTS (SELECT 1 FROM pg_proc WHERE proname='list_my_staff_activity_history') AS hist_rpc_ok,
          EXISTS (SELECT 1 FROM pg_proc WHERE proname='reassign_carried_over_order') AS reassign_rpc_ok;
   ```
9. **Expected result:** `col_ok = true`, `hist_rpc_ok = true`, `reassign_rpc_ok = true`.
10. **Compatibility risks & recovery:** Purely additive columns + new RPCs; `auto_cancel_overdue_orders_past_8pm` is further hardened immediately in Step 12 (`202612170001`).

#### 10. `supabase/migrations/202612160006_automated_grouped_cash_remittance.sql`
1. **Exact SQL filename:** `supabase/migrations/202612160006_automated_grouped_cash_remittance.sql`
2. **Purpose:** Creates `public.cash_handover_batches`, adds `cash_remittances.batch_id`, upgrades `record_delivery_outcome_v2` to auto-generate cash remittances/batches on cash deliveries, and adds `verify_cash_handover_batch`.
3. **Dependencies:** `202612160005`, `public.cash_remittances`, `public.delivery_trips`.
4. **Current verified application status:** **VERIFIED MISSING — MANUAL EXECUTION REQUIRED** (`cash_handover_batches` and `verify_cash_handover_batch` absent live).
5. **Tables, columns, policies, and RPCs affected:** `public.cash_handover_batches` (table + RLS + indexes), `public.cash_remittances` (`batch_id`), `aquabest_internal.ensure_auto_cash_remittance`, `public.record_delivery_outcome_v2`, `public.verify_cash_handover_batch`.
6. **Manual execution required:** **Yes — Mandatory**.
7. **Safe execution sequence:** Step 10 (before `202612160007` and `202612170002`).
8. **Verification query:**
   ```sql
   SELECT to_regclass('public.cash_handover_batches') AS tbl,
          EXISTS (SELECT 1 FROM pg_proc WHERE proname='verify_cash_handover_batch') AS rpc_ok;
   ```
9. **Expected result:** `tbl = 'cash_handover_batches'`, `rpc_ok = true`.
10. **Compatibility risks & recovery:** Backward compatible with existing unbatched `cash_remittances` rows (which stay readable and get group verification in `202612170002`).

#### 11. `supabase/migrations/202612160007_customer_order_reviews.sql`
1. **Exact SQL filename:** `supabase/migrations/202612160007_customer_order_reviews.sql`
2. **Purpose:** Creates dedicated `public.customer_order_reviews` table (strictly separate from operational `delivery_reviews`), restrictive RLS (customers read own; Manager/Owner read analytics), and `submit_customer_order_review` SECURITY DEFINER RPC enforcing ownership, completed-order-only status (`Delivered` / `Picked Up` / `Completed`), 1–5 ratings, and duplicate prevention. *(Includes PostgreSQL control-char regex fix on line 97: replaced invalid `[[:cntrl:]&&[^\n\r\t]]` with `E'[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]'`.)*
3. **Dependencies:** `public.orders(id)` (`TEXT`), `public.customers(id, auth_user_id, active, first_name, last_name)`, `public.employees(id)`, `public.audit_logs`, `public.aquabest_role()` — **all dependencies verified present live!**
4. **Current verified application status:** **VERIFIED MISSING — MANUAL EXECUTION REQUIRED** (`customer_order_reviews` table and `submit_customer_order_review` RPC do not exist live yet!).
5. **Tables, columns, policies, and RPCs affected:** `public.customer_order_reviews` (table, 3 indexes, RLS policy `customer_order_reviews_read_own`, `REVOKE INSERT/UPDATE/DELETE`), `public.submit_customer_order_review(text, integer, integer, integer, text)`.
6. **Manual execution required:** **Yes — Mandatory** (required for live Customer `Rate Order` submissions to persist in Supabase; until applied, `MyOrders.jsx` surfaces an explicit pending-migration error banner instead of silently failing).
7. **Safe execution sequence:** Step 11 (after `202612160006`; can also run independently of `0005`/`0006` in emergency because its FKs only depend on `orders`, `customers`, `employees`, `audit_logs`, and `aquabest_role()`, though running in chronological order is recommended).
8. **Verification query:**
   ```sql
   SELECT to_regclass('public.customer_order_reviews') AS reviews_table,
          relrowsecurity AS rls_enabled,
          EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'submit_customer_order_review') AS submit_rpc_ok
   FROM pg_class
   WHERE oid = to_regclass('public.customer_order_reviews');
   ```
9. **Expected result:** `reviews_table = 'customer_order_reviews'`, `rls_enabled = true`, `submit_rpc_ok = true`.
10. **Compatibility risks & recovery:** Completely additive table + RPC — zero impact on `delivery_reviews` or existing orders. Rollback before reviews are collected: `DROP FUNCTION IF EXISTS public.submit_customer_order_review(text,integer,integer,integer,text); DROP TABLE IF EXISTS public.customer_order_reviews;`.

#### 12. `supabase/migrations/202612170001_eod_security_and_activity_history_hardening.sql`
1. **Exact SQL filename:** `supabase/migrations/202612170001_eod_security_and_activity_history_hardening.sql`
2. **Purpose:** Locks down `auto_cancel_overdue_orders_past_8pm()` to Manager/Owner/service_role (blocks customer callers with `42501`), adds advisory-locked `aquabest_internal.process_eod_overdue_orders` and `run_eod_overdue_orders_scheduled()` for cron/GitHub Actions, and enriches `list_my_staff_activity_history`.
3. **Dependencies:** `202612160005`, `202612160006`, `202612160007`.
4. **Current verified application status:** **VERIFIED MISSING — MANUAL EXECUTION REQUIRED** (`run_eod_overdue_orders_scheduled` absent live).
5. **Tables, columns, policies, and RPCs affected:** `aquabest_internal.process_eod_overdue_orders`, `public.run_eod_overdue_orders_scheduled()`, `public.auto_cancel_overdue_orders_past_8pm()`, `public.list_my_staff_activity_history(integer)`.
6. **Manual execution required:** **Yes — Mandatory** (closes security gap where authenticated customers could trigger `auto_cancel_overdue_orders_past_8pm`).
7. **Safe execution sequence:** Step 12 (immediately after `202612160007`).
8. **Verification query:**
   ```sql
   SELECT proname, prosecdef FROM pg_proc
   WHERE proname IN ('run_eod_overdue_orders_scheduled','auto_cancel_overdue_orders_past_8pm');
   ```
9. **Expected result:** 2 rows, both `prosecdef = true`.
10. **Compatibility risks & recovery:** Customer clients must no longer call `auto_cancel_overdue_orders_past_8pm` (already removed from frontend polling in commit `2833f06`). Configure `pg_cron` or scheduled `service_role` runner to invoke `run_eod_overdue_orders_scheduled()`.

#### 13. `supabase/migrations/202612170002_cash_handover_concurrency_and_rbac.sql`
1. **Exact SQL filename:** `supabase/migrations/202612170002_cash_handover_concurrency_and_rbac.sql`
2. **Purpose:** Adds `batch_sequence` + partial unique open-batch index to prevent race conditions or overwriting verified batches on late deliveries; adds `verify_legacy_cash_handover_group`; restricts routine physical cash verification to Manager (Owner only decides escalated discrepancies).
3. **Dependencies:** `202612160006`, `202612170001`.
4. **Current verified application status:** **VERIFIED MISSING — MANUAL EXECUTION REQUIRED** (`verify_legacy_cash_handover_group` and `cash_handover_batches.batch_sequence` absent live).
5. **Tables, columns, policies, and RPCs affected:** `public.cash_handover_batches` (`batch_sequence`, `staff_reported_cash_cents`, `owner_review_required`, `idx_cash_handover_batches_one_open`), `aquabest_internal.ensure_auto_cash_remittance`, `public.verify_legacy_cash_handover_group`, `public.review_order_remittance_v2`.
6. **Manual execution required:** **Yes — Mandatory**.
7. **Safe execution sequence:** Step 13 (after `202612170001`).
8. **Verification query:**
   ```sql
   SELECT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname='idx_cash_handover_batches_one_open') AS idx_ok,
          EXISTS (SELECT 1 FROM pg_proc WHERE proname='verify_legacy_cash_handover_group') AS rpc_ok;
   ```
9. **Expected result:** `idx_ok = true`, `rpc_ok = true`.
10. **Compatibility risks & recovery:** Run immediately after `202612160006` before staff submit live batches so partial unique index builds cleanly with zero duplicate open batches.

#### 14. `supabase/migrations/202612170003_physical_bottle_handover_reconciliation.sql`
1. **Exact SQL filename:** `supabase/migrations/202612170003_physical_bottle_handover_reconciliation.sql`
2. **Purpose:** Creates `public.bottle_handover_batches` separating customer-owned refills from station loans/empty collections; adds idempotent `submit_bottle_handover` and Manager-only `verify_bottle_handover`.
3. **Dependencies:** `202612170002`, `public.products`, `public.delivery_trips`, `public.orders`, `public.customers`, `public.employees`.
4. **Current verified application status:** **VERIFIED MISSING — MANUAL EXECUTION REQUIRED** (`bottle_handover_batches`, `submit_bottle_handover`, `verify_bottle_handover` absent live).
5. **Tables, columns, policies, and RPCs affected:** `public.bottle_handover_batches` (table + RLS + indexes), `public.submit_bottle_handover`, `public.verify_bottle_handover`, `public.verify_bottle_collection_return`.
6. **Manual execution required:** **Yes — Mandatory** (for live Physical Bottle Handover Reconciliation).
7. **Safe execution sequence:** Step 14 (after `202612170002`).
8. **Verification query:**
   ```sql
   SELECT to_regclass('public.bottle_handover_batches') AS tbl,
          EXISTS (SELECT 1 FROM pg_proc WHERE proname='submit_bottle_handover') AS submit_ok,
          EXISTS (SELECT 1 FROM pg_proc WHERE proname='verify_bottle_handover') AS verify_ok;
   ```
9. **Expected result:** `tbl = 'bottle_handover_batches'`, `submit_ok = true`, `verify_ok = true`.
10. **Compatibility risks & recovery:** Purely additive table + RPCs; Staff/Manager UI gracefully displays pending-migration notice until applied.

#### 15. `supabase/migrations/202612170004_delegated_order_approval_and_payment_backfill.sql`
1. **Exact SQL filename:** `supabase/migrations/202612170004_delegated_order_approval_and_payment_backfill.sql`
2. **Purpose:** (1) Backfills `amount_paid_cents = total_cents, remaining_balance_cents = 0` for any historical `payment_status = 'Paid'` orders whose `amount_paid_cents` was still `0`; (2) adds isolated verification-claim columns on `orders` (separate from `assigned_employee_id`); (3) adds race-safe `claim_order_verification(p_order_id)`; (4) upgrades `review_flagged_order_verification` for delegated Staff (`permissions->>'can_approve_orders' = 'true'`), escalation to Manager, and strict payment preservation; (5) ensures `verify_order_payment` persists `amount_paid_cents`/`remaining_balance_cents` and releases eligible orders to `Confirmed`.
3. **Dependencies:** `202612170003`, `202612160003`, `public.orders`, `public.employees`.
4. **Current verified application status:** **VERIFIED MISSING — MANUAL EXECUTION REQUIRED** (`orders.verification_claimed_by` and `claim_order_verification` absent live).
5. **Tables, columns, policies, and RPCs affected:** `public.orders` (`verification_claimed_by`, `verification_claimed_by_name`, `verification_claimed_at`, `verification_escalated_at`, `verification_escalation_note`, `idx_orders_for_approval_queue`, data backfill on `Paid` rows), `public.claim_order_verification(text)`, `public.review_flagged_order_verification(text, text, text)`, `public.verify_order_payment(text, jsonb)`.
6. **Manual execution required:** **Yes — Mandatory** (required for server-side delegated `For Approval` claiming/escalation and DB backfill of historical `Paid` balances like `AB-299797`).
7. **Safe execution sequence:** Step 15 (final migration in the chain).
8. **Verification query:**
   ```sql
   SELECT
     (SELECT count(*) FROM public.orders WHERE payment_status = 'Paid' AND coalesce(total_cents,0) > 0 AND coalesce(amount_paid_cents,0) = 0) AS unbackfilled_paid_orders,
     EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='orders' AND column_name='verification_claimed_by') AS claim_col_ok,
     EXISTS (SELECT 1 FROM pg_proc WHERE proname='claim_order_verification') AS claim_rpc_ok;
   ```
9. **Expected result:** `unbackfilled_paid_orders = 0`, `claim_col_ok = true`, `claim_rpc_ok = true`.
10. **Compatibility risks & recovery:** `UPDATE` backfill only touches `Paid` rows with `amount_paid_cents = 0` (never alters `Unpaid`, `Pending Verification`, or `Partially Paid` rows). Wrapped in `BEGIN ... COMMIT`; restore pre-migration backup if rollback is ever required.

---

## 5. Safe Execution Sequence Summary (Staging First, Then Production)

1. Take a full Supabase database backup / snapshot.
2. Run the **Section 3 Pre-Flight Check Query** to confirm whether `202612160001`, `202612160003`, and `202612160004` are already applied.
3. Apply in strict chronological order (skipping ONLY those explicitly verified applied by Section 3):
   1. `202612160001_reliable_digital_payment_approval.sql` *(only if unapplied)*
   2. `202612160002_customer_chat_notifications_and_cancellation_review.sql` *(mandatory — creates missing `staff_notifications`)*
   3. `202612160003_payment_integrity_rbac_and_gates.sql` *(only if `aquabest_internal.is_order_payment_eligible` is missing)*
   4. `202612160004_atomic_delivery_settlement_and_order_rpcs.sql` *(only if strict settlement guard is missing)*
   5. `202612160005_eod_rollover_and_staff_activity_history.sql` *(mandatory)*
   6. `202612160006_automated_grouped_cash_remittance.sql` *(mandatory)*
   7. `202612160007_customer_order_reviews.sql` *(mandatory — live Customer Star Ratings)*
   8. `202612170001_eod_security_and_activity_history_hardening.sql` *(mandatory)*
   9. `202612170002_cash_handover_concurrency_and_rbac.sql` *(mandatory)*
   10. `202612170003_physical_bottle_handover_reconciliation.sql` *(mandatory)*
   11. `202612170004_delegated_order_approval_and_payment_backfill.sql` *(mandatory — `Paid` backfill & Delegated `For Approval`)*
4. Run `NOTIFY pgrst, 'reload schema';` (already included at the end of each migration) and verify every query in Section 4 returns its expected result.
