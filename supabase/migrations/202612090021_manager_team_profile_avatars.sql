begin;

-- Allow active managers and owners to display active employee profile pictures
-- in the team monitor without exposing the account_preferences table.
create function public.list_team_profile_avatars()
returns table(auth_user_id uuid, avatar_path text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(public.aquabest_role(), '') not in ('manager', 'owner') then
    return;
  end if;

  return query
    select e.auth_user_id, p.avatar_path
    from public.employees e
    join public.account_preferences p on p.auth_user_id = e.auth_user_id
    where e.status = 'active'
      and e.auth_user_id is not null
      and p.avatar_path is not null;
end;
$$;

create function public.can_view_team_profile_avatar(p_object_name text)
returns boolean
language sql stable security definer set search_path = '' as $$
  select public.aquabest_role() in ('manager', 'owner')
    and exists (
      select 1
      from public.employees e
      where e.auth_user_id::text = split_part(p_object_name, '/', 1)
        and e.status = 'active'
    );
$$;

revoke all on function public.list_team_profile_avatars() from public, anon;
revoke all on function public.can_view_team_profile_avatar(text) from public, anon;
grant execute on function public.list_team_profile_avatars() to authenticated;
grant execute on function public.can_view_team_profile_avatar(text) to authenticated;

create policy profile_avatars_read_team on storage.objects
  for select to authenticated
  using (bucket_id = 'profile-avatars' and public.can_view_team_profile_avatar(name));

notify pgrst, 'reload schema';
commit;
