begin;

create index if not exists lent_assets_active_customer
  on public.lent_assets(customer_id) where asset_type='Store-Owned Gallon' and status='With Customer';
create index if not exists collection_tasks_verified_customer
  on public.bottle_collection_tasks(customer_id) where returned_qty>0;

create function aquabest_internal.order_bottle_balance(p_customer uuid)
returns integer language sql stable security definer set search_path='' as $$
  select greatest(0,
    coalesce((select sum(quantity) from public.lent_assets where customer_id=p_customer
       and asset_type='Store-Owned Gallon' and status='With Customer'),0)
    - coalesce((select sum(returned_qty) from public.bottle_collection_tasks where customer_id=p_customer and returned_qty>0),0)
  )::integer;
$$;
revoke all on function aquabest_internal.order_bottle_balance(uuid) from public,anon,authenticated;

create function public.get_customer_bottle_balance(p_customer_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  profile jsonb := public.get_my_account_profile();
begin
  if profile is null or (profile->>'role'='customer'
    and p_customer_id is distinct from (profile->>'account_id')::uuid) then
    raise exception 'This bottle balance is unavailable' using errcode='42501';
  end if;
  return jsonb_build_object('order_loan_balance',aquabest_internal.order_bottle_balance(p_customer_id),
    'serialized_with_customer',(select count(*) from public.bottle_units where holder_id=p_customer_id and state='With Customer'));
end $$;
revoke all on function public.get_customer_bottle_balance(uuid) from public,anon,authenticated;
grant execute on function public.get_customer_bottle_balance(uuid) to authenticated;

create function aquabest_internal.guard_verified_bottle_return()
returns trigger language plpgsql set search_path='' as $$
begin
  if current_user in ('authenticated','anon') then
    if tg_op='INSERT' and coalesce(new.returned_qty,0)<>0 then
      raise exception 'Use the verified return command to record returned quantity' using errcode='42501';
    elsif tg_op='UPDATE' and new.returned_qty is distinct from old.returned_qty then
      raise exception 'Use the verified return command to record returned quantity' using errcode='42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function aquabest_internal.guard_verified_bottle_return() from public,anon,authenticated;
create trigger collection_guard_return_quantity before insert or update of returned_qty on public.bottle_collection_tasks
  for each row execute function aquabest_internal.guard_verified_bottle_return();

create or replace function public.verify_bottle_collection_return(
  p_task_id text,p_returned_qty integer,p_shortage_note text default '',
  p_event_id text default null,p_verified_by text default 'Manager'
) returns public.bottle_collection_tasks
language plpgsql security definer set search_path='' as $$
declare
  supervisor public.employees%rowtype;
  saved public.bottle_collection_tasks%rowtype;
  attempt aquabest_internal.command_results%rowtype;
  args jsonb := jsonb_build_array(p_task_id,p_returned_qty,p_shortage_note);
begin
  select * into supervisor from public.employees where auth_user_id=auth.uid() and role in ('owner','manager') and status='active' for share;
  if not found then raise exception 'Active supervisor required' using errcode='42501'; end if;
  if coalesce(length(p_event_id),0) not between 1 and 110 or p_returned_qty is null or p_returned_qty<0
    or length(coalesce(p_shortage_note,''))>500 then raise exception 'Enter a valid return count and reason'; end if;
  insert into aquabest_internal.command_results(actor_id,operation,request_key,request)
    values(auth.uid(),'bottle_return',p_event_id,args) on conflict do nothing;
  select * into strict attempt from aquabest_internal.command_results
    where actor_id=auth.uid() and operation='bottle_return' and request_key=p_event_id for update;
  if attempt.request is distinct from args then raise exception 'Return request already used'; end if;
  if attempt.result is not null then return jsonb_populate_record(null::public.bottle_collection_tasks,attempt.result); end if;
  select * into strict saved from public.bottle_collection_tasks where id=p_task_id for update;
  if saved.return_history @> jsonb_build_array(jsonb_build_object('eventId',p_event_id)) then
    raise exception 'This return was already recorded by another reviewer';
  end if;
  if saved.status not in ('Queued','In Progress','Partial Return') or p_returned_qty>saved.remaining_qty then
    raise exception 'Return exceeds the outstanding collection or the collection is closed';
  end if;
  if p_returned_qty>0 then
    perform 1 from public.customers where id=saved.customer_id and active for no key update;
    if not found then raise exception 'Link this return to an active customer before restocking'; end if;
    if p_returned_qty > aquabest_internal.order_bottle_balance(saved.customer_id) then
      raise exception 'Return exceeds this customer''s outstanding order bottle loans';
    end if;
    perform public.record_stock_movement_v2('bottle-return:'||p_event_id,saved.product_id,'IN',
      p_returned_qty,'Verified return '||saved.id);
  end if;
  update public.bottle_collection_tasks set returned_qty=returned_qty+p_returned_qty,
    remaining_qty=remaining_qty-p_returned_qty,status=case when remaining_qty=p_returned_qty then 'Completed' else 'Partial Return' end,
    shortage_note=coalesce(nullif(trim(p_shortage_note),''),shortage_note),
    stock_in_event_id=p_event_id,verified_by=supervisor.full_name,verified_at=now(),updated_at=now(),
    return_history=return_history||jsonb_build_array(jsonb_build_object('eventId',p_event_id,'returnedQty',p_returned_qty,
      'remainingAfter',remaining_qty-p_returned_qty,'shortageNote',p_shortage_note,'verifiedBy',supervisor.full_name,'verifiedAt',now()))
    where id=saved.id returning * into saved;
  insert into public.audit_logs(actor_id,actor_name,actor_role,category,entity_type,entity_id,action,details)
    values(auth.uid(),supervisor.full_name,supervisor.role,'Operations','bottle_collection',saved.id,'bottle_return_verified',
      jsonb_build_object('returned_qty',p_returned_qty,'remaining_qty',saved.remaining_qty));
  update aquabest_internal.command_results set result=to_jsonb(saved)
    where actor_id=auth.uid() and operation='bottle_return' and request_key=p_event_id;
  return saved;
end $$;
commit;
