begin;

create function public.record_delivery_outcome_v2(
  p_key text,p_order_id text,p_result text,p_delivered integer,p_cash integer,p_proof text,p_note text
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  employee public.employees%rowtype;
  target public.orders%rowtype;
  stop public.trip_stops%rowtype;
  previous aquabest_internal.command_results%rowtype;
  request jsonb := jsonb_build_array(p_order_id,p_result,p_delivered,p_cash,p_proof,p_note);
  answer jsonb;
  expected bigint;
begin
  select * into employee from public.employees where auth_user_id=actor and status='active' and role='staff' for share;
  if not found then raise exception 'Active staff account required' using errcode='42501'; end if;
  if coalesce(length(p_key),0) not between 1 and 128 or p_result is null or p_result not in ('delivered','failed')
    or length(coalesce(p_note,''))>1500 then raise exception 'Invalid delivery outcome'; end if;
  insert into aquabest_internal.command_results(actor_id,operation,request_key,request)
    values(actor,'delivery_outcome',p_key,request) on conflict do nothing;
  select * into strict previous from aquabest_internal.command_results
    where actor_id=actor and operation='delivery_outcome' and request_key=p_key for update;
  if previous.request is distinct from request then raise exception 'Delivery request key already used with different details'; end if;
  if previous.result is not null then return previous.result; end if;
  select * into strict target from public.orders where id=p_order_id for update;
  if target.assigned_employee_id is distinct from employee.id or target.status<>'Out for Delivery' then
    raise exception 'Delivery is no longer assigned to your active trip' using errcode='42501';
  end if;
  select s.* into strict stop from public.trip_stops s join public.delivery_trips t on t.id=s.trip_id
    where s.order_id=p_order_id and s.stop_status='out_for_delivery' and t.assigned_employee_id=employee.id
    for update of s;
  if p_result='delivered' then
    select sum(quantity) into expected from public.order_items where order_id=p_order_id;
    if expected is null or p_delivered is distinct from expected::integer then raise exception 'Reconcile the delivery count'; end if;
    if p_proof is null or p_proof not like 'proofs/'||actor::text||'/%' then raise exception 'Upload the assigned delivery proof'; end if;
    if not exists(select 1 from storage.objects o where o.bucket_id='delivery-proofs' and o.name=p_proof) then
      raise exception 'Proof upload has not been acknowledged';
    end if;
    if p_cash is null or (target.payment_method='cash' and p_cash<>target.total_cents)
      or (target.payment_method<>'cash' and p_cash<>0) then raise exception 'Reconcile cash before closing this stop'; end if;
    if p_cash>0 then
      perform public.verify_order_payment(p_order_id,jsonb_build_object('status','Delivered',
        'actual_cash_collected_cents',p_cash,'actual_delivered_qty',p_delivered,'proof_photo_path',p_proof));
    else
      update public.orders set status='Delivered',actual_delivered_qty=p_delivered,proof_photo_path=p_proof,
        completed_at=now(),updated_at=now() where id=p_order_id;
    end if;
    update public.trip_stops set stop_status='delivered',actual_delivered_qty=p_delivered,
      actual_empties_collected=target.actual_empties_collected,actual_cash_collected_cents=p_cash,
      proof_photo_path=p_proof,remarks=coalesce(p_note,''),completed_at=now(),updated_at=now()
      where id=stop.id;
  else
    if nullif(trim(p_note),'') is null then raise exception 'Enter the reason for the unsuccessful visit'; end if;
    update public.orders set status='Ready',staff_task_kind=null,assigned_employee_id=null,assigned_staff='Unassigned',
      updated_at=now() where id=p_order_id;
    update public.trip_stops set stop_status='failed',remarks=p_note,completed_at=now(),updated_at=now()
      where id=stop.id;
  end if;
  insert into public.audit_logs(actor_id,actor_name,actor_role,category,entity_type,entity_id,action,details)
  values(actor,employee.full_name,employee.role,'Operations','order',p_order_id,'delivery_'||p_result,
    jsonb_build_object('trip_id',stop.trip_id,'stop_id',stop.id,'cash_cents',p_cash,'note',p_note));
  answer := jsonb_build_object('order_id',p_order_id,'stop_id',stop.id,'status',p_result);
  update aquabest_internal.command_results set result=answer
    where actor_id=actor and operation='delivery_outcome' and request_key=p_key;
  return answer;
end $$;

drop policy if exists storage_delivery_proofs_read on storage.objects;
drop policy if exists storage_delivery_proofs_write on storage.objects;
drop policy if exists storage_delivery_proofs_update on storage.objects;
create policy storage_delivery_proofs_read on storage.objects for select to authenticated using (
  bucket_id='delivery-proofs' and (public.aquabest_role() in ('manager','owner') or
   (public.aquabest_role()='staff' and split_part(name,'/',1)='proofs' and split_part(name,'/',2)=(select auth.uid())::text))
);
create policy storage_delivery_proofs_write on storage.objects for insert to authenticated with check (
  bucket_id='delivery-proofs' and public.aquabest_role()='staff' and split_part(name,'/',1)='proofs'
  and split_part(name,'/',2)=(select auth.uid())::text
);

revoke all on function public.record_delivery_outcome_v2(text,text,text,integer,integer,text,text)
  from public,anon,authenticated;
grant execute on function public.record_delivery_outcome_v2(text,text,text,integer,integer,text,text) to authenticated;
commit;
