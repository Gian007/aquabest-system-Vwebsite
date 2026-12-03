-- Apply this in Supabase SQL Editor if the app reports
-- "permission denied for table employees" for a signed-in staff account.
-- This does not grant employee access to anon/public users.

GRANT USAGE ON SCHEMA public TO authenticated;
GRANT SELECT ON TABLE public.employees TO authenticated;

-- Keep the existing RLS policies enabled; this migration only restores the
-- SQL table privilege required before those policies can filter employee rows.
