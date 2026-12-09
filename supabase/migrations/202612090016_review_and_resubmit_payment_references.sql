begin;

alter table public.orders
  add column payment_reference_review text check (payment_reference_review in ('needs_correction','rejected')),
  add column payment_reference_review_reason text;

-- A rejected reference stays associated with its receipt. The customer sees
-- the reason and only a changed reference brings the receipt back to review.
create function public.review_order_payment_reference(p_order_id text,p_expected_reference text,p_decision text,p_reason text)
returns public.orders language plpgsql security definer set search_path='' as $$
declare
  reviewer public.employees%rowtype;
  target public.orders%rowtype;
  receipt public.payments%rowtype;
  reason text := btrim(coalesce(p_reason,''));
begin
  select * into reviewer from public.employees where auth_user_id=auth.uid()
    and status='active' and role in ('manager','owner') for share;
  if not found then raise exception 'Active supervisor required' using errcode='42501'; end if;
  if p_decision not in ('needs_correction','rejected') or p_decision is null or length(reason) not between 1 and 500 then
    raise exception 'Choose a decision and enter a reason up to 500 characters';
  end if;
  select * into strict target from public.orders where id=p_order_id for update;
  if target.status='Cancelled' or target.payment_status<>'Pending Verification' or target.payment_method='cash' then
    raise exception 'This order no longer has a digital reference awaiting review';
  end if;
  if p_decision='needs_correction' and (target.source<>'Online' or target.customer_id is null) then
    raise exception 'Only a linked online order can be returned to the customer';
  end if;
  select * into strict receipt from public.payments where order_id=target.id for update;
  if nullif(btrim(receipt.reference_number),'') is null or receipt.reference_number is distinct from p_expected_reference
    or target.payment_reference is distinct from receipt.reference_number then
    raise exception 'Payment reference changed or is missing. Reload the order';
  end if;
  if receipt.status='Rejected' and target.payment_reference_review=p_decision
    and target.payment_reference_review_reason=reason then return target; end if;
  if receipt.status<>'Pending Verification' or receipt.amount_cents<>target.total_cents
    or receipt.payment_method<>target.payment_method then raise exception 'Payment needs reconciliation'; end if;

  update public.payments set status='Rejected' where id=receipt.id;
  update public.orders set payment_reference_review=p_decision,payment_reference_review_reason=reason,updated_at=now()
    where id=target.id returning * into target;
  insert into public.audit_logs(actor_id,actor_name,actor_role,category,entity_type,entity_id,action,details)
    values(auth.uid(),reviewer.full_name,reviewer.role,'Sales','order',target.id,'payment_reference_'||p_decision,
      jsonb_build_object('reason',reason,'payment_id',receipt.id,
        'original_amount_cents',receipt.amount_cents,'resulting_amount_cents',receipt.amount_cents));
  return target;
end $$;
revoke all on function public.review_order_payment_reference(text,text,text,text) from public,anon,authenticated;
grant execute on function public.review_order_payment_reference(text,text,text,text) to authenticated;

create or replace function public.submit_order_payment_reference(p_order_id text, p_reference text)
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
  if not (receipt.status='Pending Verification' or
     (receipt.status='Rejected' and saved.payment_reference_review in ('needs_correction','rejected')))
    or receipt.payment_method<>saved.payment_method or receipt.amount_cents<>saved.total_cents then
    raise exception 'Payment record needs reconciliation';
  end if;
  if saved.payment_reference=reference and receipt.reference_number=reference then
    if saved.payment_reference_review is not null then raise exception 'Enter a corrected payment reference'; end if;
    return saved;
  end if;

  update public.payments set status='Pending Verification',reference_number=reference where id=receipt.id;
  update public.orders set payment_reference=reference,payment_reference_review=null,payment_reference_review_reason=null,updated_at=now() where id=saved.id returning * into saved;
  insert into public.audit_logs(actor_id,actor_name,actor_role,category,entity_type,entity_id,action,details)
    values(actor,btrim(concat_ws(' ',customer.first_name,customer.last_name)),'customer','Sales','order',saved.id,
      'payment_reference_submitted',jsonb_build_object('payment_id',receipt.id,'method',receipt.payment_method,
        'original_amount_cents',receipt.amount_cents,'resulting_amount_cents',receipt.amount_cents));
  return saved;
end $$;
revoke all on function public.submit_order_payment_reference(text,text) from public,anon,authenticated;
grant execute on function public.submit_order_payment_reference(text,text) to authenticated;

commit;
