-- ============================================================================
-- AquaBest Borrowed-Bottle Reminder & Customer Confirmation Migration
-- Strictly additive & idempotent: adds reminder dispatch status & customer
-- reply/confirmation tracking columns on public.bottle_collection_tasks so
-- reminders are sent and confirmed BEFORE queueing Collect-Only pickup tasks.
-- ============================================================================

-- 1. Add reminder dispatch & customer confirmation columns (safe if re-run)
ALTER TABLE public.bottle_collection_tasks
  ADD COLUMN IF NOT EXISTS reminder_subject TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS reminder_sent_by TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS reminder_channel TEXT DEFAULT 'in_app_email',
  ADD COLUMN IF NOT EXISTS reminder_status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS customer_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS customer_confirmed_by TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS customer_reply_note TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS preferred_pickup_window TEXT DEFAULT '';

-- 2. Expand status check constraint to include pre-queue Reminder & Confirmation states
ALTER TABLE public.bottle_collection_tasks
  DROP CONSTRAINT IF EXISTS bottle_collection_tasks_status_check;

ALTER TABLE public.bottle_collection_tasks
  ADD CONSTRAINT bottle_collection_tasks_status_check
  CHECK (status IN (
    'Reminder Sent',
    'Customer Confirmed',
    'Queued',
    'In Progress',
    'Partial Return',
    'Completed',
    'Cancelled'
  ));

-- 3. Optional check constraint on reminder_status
ALTER TABLE public.bottle_collection_tasks
  DROP CONSTRAINT IF EXISTS bottle_collection_tasks_reminder_status_check;

ALTER TABLE public.bottle_collection_tasks
  ADD CONSTRAINT bottle_collection_tasks_reminder_status_check
  CHECK (reminder_status IN ('pending', 'sent', 'confirmed', 'queued'));

-- 4. Backfill reminder_status for any already-queued rows
UPDATE public.bottle_collection_tasks
SET reminder_status = 'queued'
WHERE status IN ('Queued', 'In Progress', 'Partial Return', 'Completed')
  AND reminder_status = 'pending';

-- 5. Refresh PostgREST schema cache immediately
NOTIFY pgrst, 'reload schema';
