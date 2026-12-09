begin;

create function public.verify_order_payment(p_order_id text,p_change jsonb default '{}')
returns public.orders language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  operator public.employees%rowtype;
  saved public.orders%rowtype;
  receipt public.payments%rowtype;
  cash integer := nullif(p_change->>'actual_cash_collected_cents','')::integer;
  next_status text := p_change->>'status';
  delivered integer := nullif(p_change->>'actual_delivered_qty','')::integer;
  empties integer := nullif(p_change->>'actual_empties_collected','')::integer;
begin
  select * into operator from public.employees where auth_user_id=actor and status='active'
    and role in ('staff','manager','owner') for share;
  if not found then raise exception 'Active employee required' using errcode='42501'; end if;
  if jsonb_typeof(p_change) is distinct from 'object'
    or p_change - array['status','actual_cash_collected_cents','actual_delivered_qty','actual_empties_collected','proof_photo_path','notes'] <> '{}'::jsonb then
    raise exception 'Unsupported payment verification fields';
  end if;

  select * into strict saved from public.orders where id=p_order_id for update;
  if saved.status='Cancelled' then raise exception 'Cancelled orders require a financial correction'; end if;
  if next_status is not null and next_status<>saved.status
    and not (saved.status='Out for Delivery' and next_status='Delivered')
    and not (saved.status='Ready' and saved.service in ('Drop-off for Later Pickup','Pickup') and next_status in ('Picked Up','Completed')) then
    raise exception 'This fulfillment transition cannot confirm payment';
  end if;

  if operator.role='staff' and (saved.assigned_employee_id is distinct from operator.id or saved.payment_method<>'cash'
      or saved.status not in ('Out for Delivery','Delivered','Ready','Picked Up','Completed')
      or cash is distinct from saved.total_cents) then
    raise exception 'Staff can record exact cash only for their assigned fulfillment' using errcode='42501';
  end if;
  if cash is not null and (saved.payment_method<>'cash' or cash<>saved.total_cents) then
    raise exception 'Collected cash must match the order total';
  end if;
  if delivered<0 or empties<0 then raise exception 'Quantities must not be negative'; end if;

  select * into strict receipt from public.payments where order_id=saved.id for update;
  if receipt.amount_cents<>saved.total_cents or receipt.payment_method<>saved.payment_method
    or receipt.status in ('Rejected','Refunded') then
    raise exception 'Payment record needs reconciliation';
  end if;
  if saved.payment_method<>'cash' and nullif(trim(receipt.reference_number),'') is null then
    raise exception 'Record a verified payment reference before approval';
  end if;
  if receipt.status='Paid' and saved.payment_status='Paid'
    and (next_status is null or next_status=saved.status) then return saved; end if;

  update public.payments set status='Paid',verified_by=coalesce(verified_by,actor),verified_at=coalesce(verified_at,now())
    where id=receipt.id;
  update public.orders set payment_status='Paid',status=coalesce(next_status,status),
    actual_cash_collected_cents=coalesce(cash,actual_cash_collected_cents),
    actual_delivered_qty=coalesce(delivered,actual_delivered_qty),actual_empties_collected=coalesce(empties,actual_empties_collected),
    proof_photo_path=coalesce(nullif(p_change->>'proof_photo_path',''),proof_photo_path),
    notes=coalesce(p_change->>'notes',notes),updated_at=now(),
    completed_at=case when next_status in ('Delivered','Picked Up','Completed') then coalesce(completed_at,now()) else completed_at end
    where id=saved.id returning * into saved;
  insert into public.audit_logs(actor_id,actor_name,actor_role,category,entity_type,entity_id,action,details)
    values(actor,operator.full_name,operator.role,'Sales','order',saved.id,'payment_verified',
      jsonb_build_object('payment_id',receipt.id,'amount_cents',receipt.amount_cents,'method',receipt.payment_method));
  return saved;
end $$;
revoke all on function public.verify_order_payment(text,jsonb) from public,anon,authenticated;
grant execute on function public.verify_order_payment(text,jsonb) to authenticated;

-- Operational fields remain available to the existing adapters during phased transition.
alter table public.orders
  add column if not exists process_steps text[] not null default '{}',
  add column if not exists reschedule_requested_date date;
revoke update on public.orders,public.payments from anon,authenticated;
grant update(status,updated_at,completed_at,assigned_staff,notes,proof_photo_path,
  actual_delivered_qty,actual_empties_collected,actual_cash_collected_cents,cancel_reason,cancelled_by,
  cancelled_at,process_steps,preferred_delivery_date,reschedule_requested_date,redelivery_of_order_id)
  on public.orders to authenticated;

commit;
