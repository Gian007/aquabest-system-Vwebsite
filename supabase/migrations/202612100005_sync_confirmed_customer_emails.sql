begin;

-- Auth confirmation can update email_confirmed_at without changing the email
-- value. Keep the customer directory's verification flag in sync in that case.
create or replace function aquabest_internal.sync_verified_profile_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email is null or new.email_confirmed_at is null then
    return new;
  end if;

  update public.customers
  set email = new.email,
      email_verified = true,
      updated_at = now()
  where auth_user_id = new.id
    and (email is distinct from new.email or email_verified is distinct from true);

  update public.employees
  set email = new.email,
      updated_at = now()
  where auth_user_id = new.id
    and email is distinct from new.email;

  return new;
end;
$$;

drop trigger if exists auth_sync_verified_profile_email on auth.users;
create trigger auth_sync_verified_profile_email
after update of email, email_confirmed_at on auth.users
for each row
when (
  new.email is not null
  and new.email_confirmed_at is not null
  and (
    new.email is distinct from old.email
    or new.email_confirmed_at is distinct from old.email_confirmed_at
  )
)
execute function aquabest_internal.sync_verified_profile_email();

-- Repair existing linked profiles whose Auth email was confirmed before the
-- customer-side verification trigger could observe the confirmation.
update public.customers c
set email = u.email,
    email_verified = true,
    updated_at = now()
from auth.users u
where c.auth_user_id = u.id
  and u.email is not null
  and u.email_confirmed_at is not null
  and (c.email is distinct from u.email or c.email_verified is distinct from true);

revoke all on function aquabest_internal.sync_verified_profile_email() from public, anon, authenticated;

commit;
