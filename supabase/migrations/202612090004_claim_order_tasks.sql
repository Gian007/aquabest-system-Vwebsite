begin;

alter table public.orders add column if not exists staff_task_kind text
  check (staff_task_kind in ('collection','refill','delivery'));

create function public.claim_order_tasks(p_ids text[],p_kind text)
returns setof public.orders language plpgsql security definer set search_path='' as $$
declare
  employee public.employees%rowtype;
  target public.orders%rowtype;
  order_id text;
begin
  select * into employee from public.employees where auth_user_id=auth.uid() and status='active' and role='staff' for share;
  if not found then raise exception 'Active staff account required' using errcode='42501'; end if;
  if p_kind is null or p_kind not in ('collection','refill','delivery')
    or coalesce(cardinality(p_ids),0) not between 1 and 100 or array_position(p_ids,null) is not null then
    raise exception 'Select eligible tasks to claim';
  end if;
  for order_id in select distinct item from unnest(p_ids) item order by item loop
    select * into strict target from public.orders where id=order_id for update;
    if target.staff_task_kind=p_kind and target.assigned_employee_id=employee.id then
      return next target;
      continue;
    end if;
    if target.staff_task_kind is not null
       or (target.assigned_employee_id is not null and target.assigned_employee_id<>employee.id)
       or (target.assigned_employee_id is null and coalesce(target.assigned_staff,'Unassigned') not in ('','Unassigned',employee.full_name)) then
      raise exception 'A selected task is already assigned or claimed';
    end if;
    if (p_kind='collection' and (target.status<>'Confirmed' or target.service<>'Collect & Return (Same Bottles)' or coalesce(target.actual_empties_collected,0)>0))
      or (p_kind='refill' and (target.status<>'Confirmed' or target.service='Walk-in'
        or (target.service='Collect & Return (Same Bottles)' and coalesce(target.actual_empties_collected,0)=0)))
      or (p_kind='delivery' and (target.status<>'Ready' or target.service in ('Walk-in','Pickup','Drop-off for Later Pickup'))) then
      raise exception 'A selected order is not ready for this task';
    end if;
    update public.orders set staff_task_kind=p_kind,assigned_employee_id=employee.id,assigned_staff=employee.full_name,
      status=case when p_kind='refill' then 'Preparing' else target.status end,updated_at=now()
      where id=target.id returning * into target;
    insert into public.audit_logs(actor_id,actor_name,actor_role,category,entity_type,entity_id,action,details)
    values(auth.uid(),employee.full_name,'staff','Operations','order',target.id,'task_claimed',jsonb_build_object('kind',p_kind));
    return next target;
  end loop;
end $$;

create function aquabest_internal.release_completed_claim()
returns trigger language plpgsql set search_path='' as $$
begin
  if old.staff_task_kind='collection' and new.assigned_staff='Unassigned' and new.actual_empties_collected>0
      or old.staff_task_kind='refill' and new.status='Ready' then
    new.staff_task_kind := null;
    new.assigned_employee_id := null;
    new.assigned_staff := 'Unassigned';
  elsif new.status in ('Out for Delivery','Cancelled','Delivered','Picked Up','Completed') then
    new.staff_task_kind := null;
  end if;
  return new;
end $$;
create trigger release_completed_claim before update on public.orders
  for each row when (old.staff_task_kind is not null)
  execute function aquabest_internal.release_completed_claim();
revoke all on function aquabest_internal.release_completed_claim() from public,anon,authenticated;
revoke all on function public.claim_order_tasks(text[],text) from public,anon,authenticated;
grant execute on function public.claim_order_tasks(text[],text) to authenticated;

commit;
