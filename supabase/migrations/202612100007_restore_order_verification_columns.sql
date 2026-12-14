begin;

-- The order confirmation trigger can already exist on databases missing these columns.
alter table public.orders
  add column if not exists requires_manager_verification boolean not null default false,
  add column if not exists manager_verification_status text not null default 'none'
    check (manager_verification_status in ('none', 'pending', 'approved', 'rejected')),
  add column if not exists manager_verification_reasons jsonb not null default '[]'::jsonb,
  add column if not exists manager_verified_by text not null default '',
  add column if not exists manager_verified_at timestamptz,
  add column if not exists manager_verification_note text not null default '';

notify pgrst, 'reload schema';

commit;
