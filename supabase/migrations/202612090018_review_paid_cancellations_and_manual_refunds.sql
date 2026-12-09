begin;

create table public.order_financial_reviews (
  id uuid primary key default gen_random_uuid(),
  order_id text not null references public.orders(id),
  payment_id uuid not null references public.payments(id),
  kind text not null check(kind in ('refund','paid_cancellation','adjustment')),
  status text not null default 'Pending' check(status in ('Pending','Recorded','Declined')),
  requested_by uuid not null references auth.users(id),
  request_reason text not null,
  requested_at timestamptz not null default now(),
  original_amount_cents integer not null check(original_amount_cents>=0),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  decision_reason text,
  manual_reference text,
  fulfillment_state text,
  credit_cents integer check(credit_cents>=0),
  resulting_amount_cents integer check(resulting_amount_cents>=0)
);
create unique index order_financial_reviews_pending on public.order_financial_reviews(order_id,kind) where status='Pending';
create index order_financial_reviews_payment on public.order_financial_reviews(payment_id);
create index order_financial_reviews_requester on public.order_financial_reviews(requested_by,requested_at desc);

alter table public.order_financial_reviews enable row level security;
revoke all on public.order_financial_reviews from public,anon,authenticated;
grant select on public.order_financial_reviews to authenticated;
create policy order_financial_reviews_visible on public.order_financial_reviews for select to authenticated using (
  requested_by=(select auth.uid()) or (select public.aquabest_role()) in ('owner','manager')
);

create function public.request_order_financial_review(p_order_id text,p_kind text,p_reason text)
returns public.order_financial_reviews language plpgsql security definer set search_path='' as $$
declare
  profile jsonb := public.get_my_account_profile();
  target public.orders%rowtype;
  receipt public.payments%rowtype;
  saved public.order_financial_reviews%rowtype;
  reason text := btrim(coalesce(p_reason,''));
begin
  if profile->>'email_verified' is distinct from 'true' or profile->>'role' not in ('customer','manager','owner') then
    raise exception 'An eligible AquaBest account is required' using errcode='42501';
  end if;
  if p_kind is null or p_kind not in ('refund','paid_cancellation','adjustment') or length(reason) not between 1 and 500 then
    raise exception 'Choose a review type and enter a reason';
  end if;
  if profile->>'role'='customer' and p_kind='adjustment' then raise exception 'Station supervisor required' using errcode='42501'; end if;
  select * into target from public.orders where id=p_order_id and
    (profile->>'role'<>'customer' or (source='Online' and customer_id=(profile->>'account_id')::uuid)) for update;
  if not found then raise exception 'This order is unavailable' using errcode='42501'; end if;
  if target.payment_status<>'Paid' or (target.status='Cancelled' and p_kind='paid_cancellation') then
    raise exception 'A recorded payment is required for this review';
  end if;
  select * into strict receipt from public.payments where order_id=target.id for update;
  if receipt.status<>'Paid' or receipt.amount_cents<>target.total_cents then raise exception 'Payment needs reconciliation'; end if;

  select * into saved from public.order_financial_reviews where order_id=target.id and kind=p_kind and status='Pending';
  if found then
    if saved.requested_by=auth.uid() then return saved; end if;
    raise exception 'This order already has a pending review';
  end if;
  insert into public.order_financial_reviews(order_id,payment_id,kind,requested_by,request_reason,original_amount_cents)
    values(target.id,receipt.id,p_kind,auth.uid(),reason,receipt.amount_cents) returning * into saved;
  insert into public.audit_logs(actor_id,actor_name,actor_role,category,entity_type,entity_id,action,details)
    values(auth.uid(),profile->>'name',profile->>'role','Sales','order',target.id,'financial_review_requested',
      jsonb_build_object('reason',reason,'kind',p_kind,'review_id',saved.id,
        'original_amount_cents',receipt.amount_cents,'resulting_amount_cents',receipt.amount_cents));
  return saved;
end $$;

create function public.decide_order_financial_review(p_id uuid,p_record boolean,p_credit_cents integer,p_reason text,p_manual_reference text default '')
returns public.order_financial_reviews language plpgsql security definer set search_path='' as $$
declare
  operator public.employees%rowtype;
  target public.orders%rowtype;
  receipt public.payments%rowtype;
  saved public.order_financial_reviews%rowtype;
  reason text := btrim(coalesce(p_reason,''));
  manual_ref text := btrim(coalesce(p_manual_reference,''));
  previous_credit integer;
  remaining integer;
  prior_fulfillment text;
begin
  select * into operator from public.employees where auth_user_id=auth.uid() and status='active' and role='owner' for share;
  if not found then raise exception 'Only the active Owner can record this financial decision' using errcode='42501'; end if;
  if p_record is null or length(reason) not between 1 and 500 or length(manual_ref)>200 then raise exception 'Enter the decision reason'; end if;
  select * into strict saved from public.order_financial_reviews where id=p_id;
  select * into strict target from public.orders where id=saved.order_id for update;
  select * into strict receipt from public.payments where id=saved.payment_id for update;
  select * into strict saved from public.order_financial_reviews where id=p_id for update;
  if saved.status<>'Pending' then
    if saved.reviewed_by=auth.uid() and saved.decision_reason=reason
      and saved.manual_reference=manual_ref and saved.credit_cents=coalesce(p_credit_cents,0)
      and (saved.status='Recorded')=p_record then return saved; end if;
    raise exception 'This decision has already been recorded';
  end if;
  select coalesce(sum(credit_cents),0)::integer into previous_credit from public.order_financial_reviews
    where payment_id=receipt.id and status='Recorded';
  remaining:=receipt.amount_cents-previous_credit;
  prior_fulfillment:=target.status;
  if p_record then
    if receipt.status<>'Paid' or receipt.amount_cents<>saved.original_amount_cents
      or p_credit_cents is null or p_credit_cents not between 0 and remaining
      or (p_credit_cents=0 and saved.kind<>'paid_cancellation')
      or (p_credit_cents>0 and manual_ref='') then
      raise exception 'Enter the actual adjustment and its manual receipt or reference';
    end if;
    if saved.kind='paid_cancellation' then
      if target.status='Cancelled' then raise exception 'The order is already cancelled'; end if;
      if target.status in ('Preparing','Ready','Out for Delivery')
        or exists(select 1 from public.trip_stops where order_id=target.id and stop_status in ('pending','out_for_delivery'))
        or exists(select 1 from public.refill_tasks where order_id=target.id and task_status in ('claimed','refilling')) then
        raise exception 'Finish reconciling active fulfillment before cancelling';
      end if;
      update public.refill_tasks set task_status='cancelled' where order_id=target.id and task_status='pending';
      update public.orders set status='Cancelled',cancel_reason=reason,cancelled_by='Owner / Admin',
        cancelled_at=now(),updated_at=now(),
        payment_status=case when remaining-p_credit_cents=0 then 'Refunded' else payment_status end
        where id=target.id;
    elsif remaining-p_credit_cents=0 then
      update public.orders set payment_status='Refunded',updated_at=now() where id=target.id;
    end if;
  end if;

  update public.order_financial_reviews set status=case when p_record then 'Recorded' else 'Declined' end,
    reviewed_by=auth.uid(),reviewed_at=now(),decision_reason=reason,manual_reference=manual_ref,
    fulfillment_state=prior_fulfillment,credit_cents=case when p_record then p_credit_cents else 0 end,
    resulting_amount_cents=remaining-case when p_record then p_credit_cents else 0 end
    where id=p_id returning * into saved;
  insert into public.audit_logs(actor_id,actor_name,actor_role,category,entity_type,entity_id,action,details)
    values(auth.uid(),operator.full_name,operator.role,'Sales','order',target.id,'financial_review_'||lower(saved.status),
      jsonb_build_object('reason',reason,'kind',saved.kind,'review_id',saved.id,'fulfillment_state',prior_fulfillment,
        'original_amount_cents',remaining,'resulting_amount_cents',saved.resulting_amount_cents,'credit_cents',saved.credit_cents));
  return saved;
end $$;

revoke all on function public.request_order_financial_review(text,text,text),
  public.decide_order_financial_review(uuid,boolean,integer,text,text) from public,anon,authenticated;
grant execute on function public.request_order_financial_review(text,text,text),
  public.decide_order_financial_review(uuid,boolean,integer,text,text) to authenticated;

create function public.report_recorded_order_credits(p_start date default null,p_end date default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  result jsonb;
begin
  if public.aquabest_role() not in ('owner','manager') then raise exception 'Active supervisor required' using errcode='42501'; end if;
  select jsonb_build_object('total_cents',coalesce(sum(credit_cents),0),'decisions',count(*)) into result
    from public.order_financial_reviews
    where status='Recorded' and credit_cents>0
      and (p_start is null or reviewed_at>=p_start::timestamp at time zone 'Asia/Manila')
      and (p_end is null or reviewed_at<(p_end+1)::timestamp at time zone 'Asia/Manila');
  return result;
end $$;
revoke all on function public.report_recorded_order_credits(date,date) from public,anon,authenticated;
grant execute on function public.report_recorded_order_credits(date,date) to authenticated;

commit;
