begin;

create table public.account_preferences (
  auth_user_id uuid primary key references auth.users(id) on delete cascade,
  avatar_path text,
  theme text check (theme in ('light','dark')),
  check (avatar_path is null or avatar_path like auth_user_id::text || '/%')
);
alter table public.account_preferences enable row level security;
revoke all on public.account_preferences from public,anon,authenticated;

create function public.get_my_account_profile()
returns jsonb language sql stable security definer set search_path='' as $$
  with account as (
    select e.role, e.id, e.full_name, null::text first_name, null::text last_name, null::text suffix, e.phone
      from public.employees e
      where e.auth_user_id=(select auth.uid()) and e.status='active' and e.role in ('staff','manager','owner')
    union all
    select 'customer', c.id, btrim(concat_ws(' ',c.first_name,c.last_name,c.suffix)),c.first_name,c.last_name,c.suffix,c.phone
      from public.customers c
      where c.auth_user_id=(select auth.uid()) and c.active
        and not exists(select 1 from public.employees e where e.auth_user_id=c.auth_user_id)
  )
  select jsonb_build_object('account_id',a.id,'role',a.role,'name',a.full_name,'first_name',a.first_name,
    'last_name',a.last_name,'suffix',a.suffix,'phone',a.phone,'email',u.email,
    'email_verified',u.email_confirmed_at is not null,'avatar_path',p.avatar_path,'theme',p.theme)
  from account a join auth.users u on u.id=(select auth.uid())
  left join public.account_preferences p on p.auth_user_id=u.id;
$$;

create function public.save_my_account_details(p_name text,p_first text,p_last text,p_suffix text,p_phone text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  profile jsonb := public.get_my_account_profile();
  clean_phone text := nullif(btrim(coalesce(p_phone,'')),'');
  clean_full_name text := btrim(coalesce(p_name,''));
  clean_first_name text := btrim(coalesce(p_first,''));
  clean_last_name text := btrim(coalesce(p_last,''));
  clean_suffix text := nullif(btrim(coalesce(p_suffix,'')),'');
begin
  if profile is null or profile->>'email_verified'<>'true' then
    raise exception 'An active verified AquaBest account is required' using errcode='42501';
  end if;
  if clean_phone is not null and clean_phone !~ '^\+639[0-9]{9}$' then
    raise exception 'Enter a valid Philippine mobile number';
  end if;

  if profile->>'role'='customer' then
    if char_length(clean_first_name) not between 1 and 80 or char_length(clean_last_name) not between 1 and 100
      or char_length(coalesce(clean_suffix,''))>12 or clean_phone is null then
      raise exception 'Enter your first name, last name and mobile number';
    end if;
    update public.customers c set first_name=clean_first_name,
      last_name=clean_last_name,suffix=clean_suffix,
      phone=clean_phone,updated_at=now()
      where c.auth_user_id=actor and c.active;
  else
    if char_length(clean_full_name) not between 1 and 180 then raise exception 'Enter your full name'; end if;
    update public.employees e set full_name=clean_full_name,
      phone=clean_phone,updated_at=now()
      where e.auth_user_id=actor and e.status='active';
  end if;
  if not found then raise exception 'This account is no longer active' using errcode='42501'; end if;
  return public.get_my_account_profile();
end $$;

create function public.save_my_account_theme(p_theme text)
returns text language plpgsql security definer set search_path='' as $$
begin
  if public.get_my_account_profile()->>'email_verified' is distinct from 'true' then
    raise exception 'An active verified AquaBest account is required' using errcode='42501';
  end if;
  if p_theme is null or p_theme not in ('light','dark') then raise exception 'Choose light or dark'; end if;
  insert into public.account_preferences(auth_user_id,theme) values(auth.uid(),p_theme)
    on conflict (auth_user_id) do update set theme=excluded.theme;
  return p_theme;
end $$;

create function public.save_my_account_avatar(p_expected_path text,p_avatar_path text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  current_path text;
begin
  if public.get_my_account_profile()->>'email_verified' is distinct from 'true' then
    raise exception 'An active verified AquaBest account is required' using errcode='42501';
  end if;
  insert into public.account_preferences(auth_user_id) values(actor) on conflict do nothing;
  select p.avatar_path into current_path from public.account_preferences p where p.auth_user_id=actor for update;
  if current_path is not distinct from p_avatar_path then return jsonb_build_object('avatar_path',current_path); end if;
  if current_path is distinct from p_expected_path then raise exception 'Profile picture changed. Reopen your account and try again'; end if;
  if p_avatar_path is not null then
    if p_avatar_path !~ ('^'||actor::text||'/[0-9a-f-]{36}\.(png|jpg|webp)$') or not exists
      (select 1 from storage.objects where bucket_id='profile-avatars' and name=p_avatar_path) then
      raise exception 'The profile picture upload was not found';
    end if;
  end if;
  update public.account_preferences set avatar_path=p_avatar_path where auth_user_id=actor;
  return jsonb_build_object('avatar_path',p_avatar_path);
end $$;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
  values('profile-avatars','profile-avatars',false,2097152,array['image/png','image/jpeg','image/webp'])
  on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

create policy profile_avatars_read_own on storage.objects for select to authenticated using (
  bucket_id='profile-avatars' and split_part(name,'/',1)=(select auth.uid())::text
    and (select public.get_my_account_profile()->>'email_verified')='true'
);
create policy profile_avatars_insert_own on storage.objects for insert to authenticated with check (
  bucket_id='profile-avatars' and name ~ ('^'||(select auth.uid())::text||'/[0-9a-f-]{36}\.(png|jpg|webp)$')
    and (select public.get_my_account_profile()->>'email_verified')='true'
);
create policy profile_avatars_delete_inactive_own on storage.objects for delete to authenticated using (
  bucket_id='profile-avatars' and split_part(name,'/',1)=(select auth.uid())::text
    and (select public.get_my_account_profile()->>'email_verified')='true'
    and name is distinct from (select public.get_my_account_profile()->>'avatar_path')
);

-- Preserve legacy customer creation and contact editing, while guarding identity
-- and privilege-bearing fields against broad legacy customer policies.
create function aquabest_internal.guard_customer_account_fields()
returns trigger language plpgsql set search_path='' as $$
begin
  if current_user not in ('anon','authenticated') or public.aquabest_role()='owner' then return new; end if;
  if tg_op='INSERT' then
    if new.email_verified or not new.active
      or (new.auth_user_id is not null and (new.auth_user_id is distinct from auth.uid() or new.customer_type<>'residential'))
      or new.customer_type='commercial' then
      raise exception 'Customer account classification and verification are restricted' using errcode='42501';
    end if;
  elsif new.auth_user_id is distinct from old.auth_user_id
    or new.email is distinct from old.email or new.email_verified is distinct from old.email_verified
    or new.active is distinct from old.active or new.customer_type is distinct from old.customer_type then
    raise exception 'Customer account identity and status are restricted' using errcode='42501';
  end if;
  return new;
end $$;
create trigger customers_guard_account_fields before insert or update on public.customers
  for each row execute function aquabest_internal.guard_customer_account_fields();

-- Auth publishes the new email only when confirmation completes. Mirror it on
-- the already-linked profile so the station directory follows the verified login.
create function aquabest_internal.sync_verified_profile_email()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  update public.customers set email=new.email,email_verified=true,updated_at=now()
    where auth_user_id=new.id and email is distinct from new.email;
  update public.employees set email=new.email,updated_at=now()
    where auth_user_id=new.id and email is distinct from new.email;
  return new;
end $$;
create trigger auth_sync_verified_profile_email after update of email on auth.users
  for each row when (new.email is distinct from old.email and new.email is not null and new.email_confirmed_at is not null)
  execute function aquabest_internal.sync_verified_profile_email();
revoke all on function aquabest_internal.sync_verified_profile_email() from public,anon,authenticated;

revoke all on function aquabest_internal.guard_customer_account_fields() from public,anon,authenticated;
revoke all on function public.get_my_account_profile(),public.save_my_account_details(text,text,text,text,text),
  public.save_my_account_theme(text),public.save_my_account_avatar(text,text) from public,anon,authenticated;
grant execute on function public.get_my_account_profile(),public.save_my_account_details(text,text,text,text,text),
  public.save_my_account_theme(text),public.save_my_account_avatar(text,text) to authenticated;

commit;
