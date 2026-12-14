-- Local Migration Proposal (NOT applied to production)
-- Capstone Panel Revisions:
--   REV-04: Rush order priority flag and configurable rush fee
--   REV-05: Configurable down payment, partial payment amount paid, and remaining balance
--   REV-03: Standardized floor_no storage compatibility on customer_addresses
--
-- Review and test in isolated staging before any production application.

BEGIN;

-- 1. Rush Order fields on orders (REV-04)
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS is_rush BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS rush_fee_cents INTEGER NOT NULL DEFAULT 0
    CHECK (rush_fee_cents >= 0);

-- 2. Down Payment & Partial Payment Balance fields on orders (REV-05)
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS down_payment_required_cents INTEGER NOT NULL DEFAULT 0
    CHECK (down_payment_required_cents >= 0),
  ADD COLUMN IF NOT EXISTS amount_paid_cents INTEGER NOT NULL DEFAULT 0
    CHECK (amount_paid_cents >= 0),
  ADD COLUMN IF NOT EXISTS remaining_balance_cents INTEGER NOT NULL DEFAULT 0
    CHECK (remaining_balance_cents >= 0);

-- Ensure amount_paid_cents cannot exceed total_cents (prevents overpayment)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'orders_amount_paid_lte_total_chk'
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_amount_paid_lte_total_chk
      CHECK (amount_paid_cents <= total_cents);
  END IF;
END $$;

-- Allow 'Partially Paid' alongside existing payment_status values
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
    CHECK (payment_status IN ('Unpaid', 'Pending Verification', 'Partially Paid', 'Paid', 'Not Recorded'));
END $$;

-- Backfill existing Paid orders so amount_paid_cents = total_cents and remaining_balance_cents = 0
UPDATE public.orders
SET
  amount_paid_cents = CASE WHEN payment_status = 'Paid' THEN total_cents ELSE amount_paid_cents END,
  remaining_balance_cents = CASE WHEN payment_status = 'Paid' THEN 0 ELSE GREATEST(0, total_cents - amount_paid_cents) END
WHERE amount_paid_cents = 0 AND remaining_balance_cents = 0 AND total_cents > 0;

-- Index to prioritize active rush orders in operational queues
CREATE INDEX IF NOT EXISTS idx_orders_active_rush
  ON public.orders (is_rush DESC, created_at ASC)
  WHERE status NOT IN ('Completed', 'Delivered', 'Picked Up', 'Cancelled');

COMMIT;
