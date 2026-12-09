begin;

alter table public.cash_remittances
  add column if not exists order_id text references public.orders(id),
  add column if not exists submitted_by uuid references auth.users(id),
  add column if not exists staff_declared_cash_cents integer check (staff_declared_cash_cents>=0),
  add column if not exists review_note text not null default '',
  add column if not exists reviewer_name text;
create unique index cash_remittance_one_per_order on public.cash_remittances(order_id) where order_id is not null;
create table public.remittance_payments (
  payment_id uuid primary key references public.payments(id),
  remittance_id uuid not null references public.cash_remittances(id),
  amount_cents integer not null check(amount_cents>0)
);
alter table public.cash_remittances enable row level security;
alter table public.remittance_payments enable row level security;

create function public.submit_order_remittance_v2(p_order_id text)
returns public.cash_remittances language plpgsql security definer set search_path='' as $$
declare
  employee public.employees%rowtype;
  target public.orders%rowtype;
  receipt public.payments%rowtype;
  manifest record;
  saved public.cash_remittances%rowtype;
begin
  select * into employee from public.employees where auth_user_id=auth.uid() and status='active' and role='staff' for share;
  if not found then raise exception 'Active staff account required' using errcode='42501'; end if;
  select * into strict target from public.orders where id=p_order_id for update;
  select * into saved from public.cash_remittances where order_id=p_order_id;
  if found then
    if saved.submitted_by is distinct from auth.uid() then raise exception 'Another staff member submitted this handover'; end if;
    return saved;
  end if;
  if target.status<>'Delivered' or target.payment_method<>'cash' or target.payment_status<>'Paid'
    or target.assigned_employee_id is distinct from employee.id or coalesce(target.actual_cash_collected_cents,0)<=0 then
    raise exception 'Only your recorded cash delivery can be submitted';
  end if;
  select s.trip_id,s.actual_cash_collected_cents into strict manifest
    from public.trip_stops s join public.delivery_trips t on t.id=s.trip_id
    where s.order_id=p_order_id and s.stop_status='delivered' and t.assigned_employee_id=employee.id
    for update of s;
  select * into strict receipt from public.payments where order_id=p_order_id for update;
  if receipt.payment_method<>'cash' or receipt.status<>'Paid' or
    receipt.amount_cents<>target.total_cents or manifest.actual_cash_collected_cents is distinct from target.actual_cash_collected_cents then
    raise exception 'Cash receipt and trip stop need reconciliation';
  end if;
  insert into public.cash_remittances(order_id,trip_id,employee_id,staff_name,submitted_by,expected_cash_cents,
      staff_declared_cash_cents,status,business_date)
    values(p_order_id,manifest.trip_id,employee.id,employee.full_name,auth.uid(),receipt.amount_cents,
      manifest.actual_cash_collected_cents,'Pending',(now() at time zone 'Asia/Manila')::date) returning * into saved;
  insert into public.remittance_payments(payment_id,remittance_id,amount_cents) values(receipt.id,saved.id,receipt.amount_cents);
  insert into public.audit_logs(actor_id,actor_name,actor_role,category,entity_type,entity_id,action,details)
    values(auth.uid(),employee.full_name,employee.role,'Cash','remittance',saved.id::text,'handover_submitted',
      jsonb_build_object('order_id',p_order_id,'trip_id',manifest.trip_id,'declared_cents',saved.staff_declared_cash_cents));
  return saved;
end $$;

create function public.review_order_remittance_v2(p_id uuid,p_counted integer,p_note text,p_disputed boolean default false)
returns public.cash_remittances language plpgsql security definer set search_path='' as $$
declare
  employee public.employees%rowtype;
  saved public.cash_remittances%rowtype;
  expected bigint;
  decision text;
  note_value text := trim(coalesce(p_note,''));
begin
  select * into employee from public.employees where auth_user_id=auth.uid() and status='active'
    and role in ('manager','owner') for share;
  if not found then raise exception 'Active supervisor required' using errcode='42501'; end if;
  select * into strict saved from public.cash_remittances where id=p_id for update;
  if saved.submitted_by is null or saved.submitted_by=auth.uid() or saved.trip_id is null then
    raise exception 'Independent review of a shared handover is required';
  end if;
  if p_counted is null or p_counted<0 or length(note_value)>500 then raise exception 'Enter physically counted cash'; end if;
  select sum(amount_cents) into expected from public.remittance_payments where remittance_id=p_id;
  if expected is null or expected<>saved.expected_cash_cents then raise exception 'Linked receipt needs reconciliation'; end if;
  decision := case when p_disputed or p_counted<>expected or p_counted<>saved.staff_declared_cash_cents
    then 'Discrepancy' else 'Verified' end;
  if decision='Discrepancy' and note_value='' then raise exception 'Explain the discrepancy'; end if;
  if saved.status=decision and saved.verified_by=auth.uid() and saved.remitted_cash_cents=p_counted and saved.review_note=note_value then
    return saved;
  end if;
  if saved.status='Verified' then raise exception 'Verified handovers require a separate correction'; end if;
  update public.cash_remittances set remitted_cash_cents=p_counted,status=decision,verified_by=auth.uid(),
    reviewer_name=employee.full_name,verified_at=now(),review_note=note_value
    where id=p_id returning * into saved;
  insert into public.audit_logs(actor_id,actor_name,actor_role,category,entity_type,entity_id,action,details)
    values(auth.uid(),employee.full_name,employee.role,'Cash','remittance',saved.id::text,'handover_reviewed',
      jsonb_build_object('status',decision,'variance_cents',saved.variance_cents,'note',note_value));
  return saved;
end $$;

drop policy if exists cash_remittances_ops on public.cash_remittances;
create policy read_cash_remittances on public.cash_remittances for select to authenticated using (
  public.aquabest_role() in ('owner','manager') or
    (public.aquabest_role()='staff' and submitted_by=(select auth.uid()))
);
revoke all on public.remittance_payments from public,anon,authenticated;
revoke insert,update,delete on public.cash_remittances from public,anon,authenticated;
grant select on public.cash_remittances to authenticated;
revoke all on function public.submit_order_remittance_v2(text),public.review_order_remittance_v2(uuid,integer,text,boolean)
  from public,anon,authenticated;
grant execute on function public.submit_order_remittance_v2(text),public.review_order_remittance_v2(uuid,integer,text,boolean)
  to authenticated;
commit;
