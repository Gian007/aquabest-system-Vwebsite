begin;

create or replace function public.verify_order_payment(p_order_id text,p_change jsonb default '{}')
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
    or p_change - array['status','actual_cash_collected_cents','actual_delivered_qty','actual_empties_collected','proof_photo_path','notes','expected_reference'] <> '{}'::jsonb then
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
  if saved.payment_method<>'cash' then
    if p_change - 'expected_reference' <> '{}'::jsonb then
      raise exception 'Digital payment verification cannot change fulfillment';
    end if;
    if nullif(btrim(receipt.reference_number),'') is null then
      raise exception 'Record a payment reference before approval';
    end if;
    if p_change->>'expected_reference' is distinct from receipt.reference_number
      or saved.payment_reference is distinct from receipt.reference_number then
      raise exception 'Payment reference changed or needs reconciliation. Refresh and review it again.';
    end if;
    if receipt.status<>'Pending Verification' or saved.payment_status<>'Pending Verification' then
      if receipt.status='Paid' and saved.payment_status='Paid' and (next_status is null or next_status=saved.status) then
        return saved;
      end if;
      raise exception 'Payment is no longer pending verification';
    end if;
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

-- Customers may correct the reference while it awaits review. The verification lock
-- order is the same in both commands. Neither command can approve a stale reference.
create function public.submit_order_payment_reference(p_order_id text, p_reference text)
returns public.orders language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  customer public.customers%rowtype;
  saved public.orders%rowtype;
  receipt public.payments%rowtype;
  reference text := btrim(coalesce(p_reference,''));
begin
  if char_length(reference) not between 1 and 200 or reference ~ '[[:cntrl:]]' then
    raise exception 'Enter a payment reference of 1 to 200 characters without line breaks';
  end if;
  select * into customer from public.customers c where c.auth_user_id=actor and c.active
    and exists (select 1 from auth.users u where u.id=actor and u.email_confirmed_at is not null)
    for share;
  if not found then raise exception 'Active verified customer required' using errcode='42501'; end if;
  select * into saved from public.orders where id=p_order_id and customer_id=customer.id and source='Online' for update;
  if not found then raise exception 'This order is unavailable' using errcode='42501'; end if;
  if saved.status='Cancelled' or saved.payment_status<>'Pending Verification' or saved.payment_method not in ('gcash','bpi','bdo') then
    raise exception 'Only an active order awaiting digital payment verification can accept a reference';
  end if;
  select * into strict receipt from public.payments where order_id=saved.id for update;
  if receipt.status<>'Pending Verification' or receipt.payment_method<>saved.payment_method or receipt.amount_cents<>saved.total_cents then
    raise exception 'Payment record needs reconciliation';
  end if;
  if saved.payment_reference=reference and receipt.reference_number=reference then return saved; end if;

  update public.payments set reference_number=reference where id=receipt.id;
  update public.orders set payment_reference=reference, updated_at=now() where id=saved.id returning * into saved;
  insert into public.audit_logs(actor_id,actor_name,actor_role,category,entity_type,entity_id,action,details)
    values(actor,btrim(concat_ws(' ',customer.first_name,customer.last_name)),'customer','Sales','order',saved.id,
      'payment_reference_submitted',jsonb_build_object('payment_id',receipt.id,'method',receipt.payment_method));
  return saved;
end $$;
revoke all on function public.submit_order_payment_reference(text,text) from public,anon,authenticated;
grant execute on function public.submit_order_payment_reference(text,text) to authenticated;

-- Dispensers are outside the approved application scope. Restrictive policies apply
-- even when an older permissive policy is present. Preserve existing records.
alter table public.lent_assets enable row level security;
create policy lent_assets_no_dispenser_insert on public.lent_assets as restrictive for insert to authenticated
  with check (asset_type not ilike '%dispenser%' and id not ilike 'disp-%');
create policy lent_assets_no_dispenser_update on public.lent_assets as restrictive for update to authenticated
  using (asset_type not ilike '%dispenser%' and id not ilike 'disp-%')
  with check (asset_type not ilike '%dispenser%' and id not ilike 'disp-%');

commit;
