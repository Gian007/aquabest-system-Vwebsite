begin;

create table aquabest_internal.address_lookup_limits (
  bucket text primary key,
  expires_at timestamptz not null,
  requests integer not null check(requests>=0)
);
create index address_lookup_expiry on aquabest_internal.address_lookup_limits(expires_at);
revoke all on aquabest_internal.address_lookup_limits from public,anon,authenticated;

create function public.reserve_address_lookup() returns boolean
language plpgsql security definer set search_path='' as $$
declare
  moment timestamptz := statement_timestamp();
  expiry_day timestamptz := date_trunc('day',moment,'UTC')+interval '1 day';
  expiry_second timestamptz := date_trunc('second',moment)+interval '1 second';
  expiry_minute timestamptz := date_trunc('minute',moment)+interval '1 minute';
  day_key text := 'daily:'||extract(epoch from expiry_day);
  second_key text := 'second:'||extract(epoch from expiry_second);
  member_key text := 'member:'||auth.uid()||':'||extract(epoch from expiry_minute);
begin
  if auth.uid() is null then return false; end if;
  delete from aquabest_internal.address_lookup_limits where expires_at < moment - interval '1 day';
  insert into aquabest_internal.address_lookup_limits values
    (day_key,expiry_day,0),(second_key,expiry_second,0),(member_key,expiry_minute,0)
    on conflict(bucket) do nothing;
  perform 1 from aquabest_internal.address_lookup_limits where bucket in (day_key,second_key,member_key)
    order by bucket for update;
  if exists(select 1 from aquabest_internal.address_lookup_limits where
    (bucket=day_key and requests>=2500) or (bucket=second_key and requests>=4)
    or (bucket=member_key and requests>=5)) then return false; end if;
  update aquabest_internal.address_lookup_limits set requests=requests+1 where bucket in (day_key,second_key,member_key);
  return true;
end $$;

create function public.record_staff_task_progress(p_key text,p_order_id text,p_kind text,p_qty integer default null)
returns public.orders language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  staff public.employees%rowtype;
  target public.orders%rowtype;
  attempt aquabest_internal.command_results%rowtype;
  args jsonb := jsonb_build_array(p_order_id,p_kind,p_qty);
  expected bigint;
begin
  select * into staff from public.employees where auth_user_id=actor and status='active' and role='staff' for share;
  if not found then raise exception 'Active staff account required' using errcode='42501'; end if;
  if coalesce(length(p_key),0) not between 1 and 128 or p_kind is null or p_kind not in
    ('collection_site','collection_station','refill_complete','pickup_complete','delivery_dispatch') then
    raise exception 'This action requires station review';
  end if;
  insert into aquabest_internal.command_results(actor_id,operation,request_key,request)
    values(actor,'staff_task_progress',p_key,args) on conflict do nothing;
  select * into strict attempt from aquabest_internal.command_results
    where actor_id=actor and operation='staff_task_progress' and request_key=p_key for update;
  if attempt.request is distinct from args then raise exception 'Task request already used'; end if;
  if attempt.result is not null then return jsonb_populate_record(null::public.orders,attempt.result); end if;

  select * into strict target from public.orders where id=p_order_id for update;
  if p_kind='pickup_complete' then
    if target.status<>'Ready' or target.service not in ('Pickup','Drop-off for Later Pickup')
      or (target.assigned_employee_id is not null and target.assigned_employee_id<>staff.id) then
      raise exception 'Pickup is not ready for this employee';
    end if;
    update public.orders set status='Picked Up',assigned_employee_id=staff.id,assigned_staff=staff.full_name,
      completed_at=now(),updated_at=now() where id=target.id returning * into target;
  else
    if target.assigned_employee_id is distinct from staff.id then raise exception 'This task belongs to another employee' using errcode='42501'; end if;
    if p_kind in ('collection_site','collection_station') then
      select sum(quantity) into expected from public.order_items where order_id=target.id;
      if target.status<>'Confirmed' or target.staff_task_kind is distinct from 'collection'
        or expected is null or p_qty is distinct from expected::integer then
        raise exception 'The collection count or task state needs review';
      end if;
      if p_kind='collection_station' and target.actual_empties_collected is distinct from p_qty then
        raise exception 'Record the collection before station receipt';
      end if;
      update public.orders set actual_empties_collected=p_qty,updated_at=now(),
        staff_task_kind=case when p_kind='collection_station' then null else staff_task_kind end,
        assigned_employee_id=case when p_kind='collection_station' then null else assigned_employee_id end,
        assigned_staff=case when p_kind='collection_station' then 'Unassigned' else assigned_staff end
        where id=target.id returning * into target;
    elsif p_kind='refill_complete' then
      if target.status<>'Preparing' or target.staff_task_kind is distinct from 'refill' then raise exception 'Claim the refill task before completing it'; end if;
      update public.orders set status='Ready',staff_task_kind=null,assigned_employee_id=null,assigned_staff='Unassigned',updated_at=now()
        where id=target.id returning * into target;
    elsif target.status<>'Out for Delivery' then
      raise exception 'The trip has not been dispatched';
    end if;
  end if;

  insert into public.audit_logs(actor_id,actor_name,actor_role,category,entity_type,entity_id,action,details)
  values(actor,staff.full_name,'staff','Operations','order',target.id,p_kind,
    jsonb_build_object('status',target.status,'quantity',p_qty));
  update aquabest_internal.command_results set result=to_jsonb(target)
    where actor_id=actor and operation='staff_task_progress' and request_key=p_key;
  return target;
end $$;

revoke all on function public.reserve_address_lookup(),public.record_staff_task_progress(text,text,text,integer)
  from public,anon,authenticated;
grant execute on function public.reserve_address_lookup(),public.record_staff_task_progress(text,text,text,integer)
  to authenticated;

alter table public.orders enable row level security;
drop policy if exists orders_update_ops on public.orders;
drop policy if exists orders_customer_cancel_early on public.orders;
create policy orders_update_supervisors on public.orders for update to authenticated
  using (public.aquabest_role() in ('owner','manager'))
  with check (public.aquabest_role() in ('owner','manager'));
revoke insert,update,delete on public.delivery_trips,public.trip_stops,public.refill_tasks from anon,authenticated;
revoke delete on public.customers,public.customer_addresses,public.expenses,public.lent_assets from anon,authenticated;

commit;
