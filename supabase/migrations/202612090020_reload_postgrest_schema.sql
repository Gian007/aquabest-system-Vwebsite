-- Refresh PostgREST after the delivery quote RPC and the other new routines
-- have been installed by the preceding migrations.
begin;
notify pgrst, 'reload schema';
commit;
