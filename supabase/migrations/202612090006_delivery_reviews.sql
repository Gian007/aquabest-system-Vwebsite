begin;

create table public.delivery_reviews (
  order_id text primary key references public.orders(id) on delete restrict,
  result text not null check (result in ('verified','action_required','resolved')),
  issue_type text not null default '',
  next_action text not null default '',
  note text not null default '',
  reviewer_id uuid not null references auth.users(id),
  reviewer_name text not null,
  reviewed_at timestamptz not null default now()
);
alter table public.delivery_reviews enable row level security;
revoke all on public.delivery_reviews from public,anon,authenticated;
grant select on public.delivery_reviews to authenticated;
create policy supervisor_reads_delivery_reviews on public.delivery_reviews for select to authenticated
  using (public.aquabest_role() in ('manager','owner'));

create function public.review_delivery_v2(p_order_id text,p_result text,p_issue text,p_action text,p_note text)
returns public.delivery_reviews language plpgsql security definer set search_path='' as $$
declare
  reviewer public.employees%rowtype;
  target public.orders%rowtype;
  previous public.delivery_reviews%rowtype;
  saved public.delivery_reviews%rowtype;
  expected bigint;
begin
  select * into reviewer from public.employees where auth_user_id=auth.uid() and status='active' and role in ('manager','owner') for share;
  if not found then raise exception 'Active supervisor required' using errcode='42501'; end if;
  if p_result is null or p_result not in ('verified','action_required','resolved') or length(coalesce(p_note,''))>1000
    or length(coalesce(p_issue,''))>120 or length(coalesce(p_action,''))>120 then raise exception 'Invalid review'; end if;
  select * into strict target from public.orders where id=p_order_id for update;
  if target.service='Walk-in' then raise exception 'This order does not have delivery or pickup evidence'; end if;
  select * into previous from public.delivery_reviews where order_id=p_order_id for update;
  if previous.result=p_result and previous.issue_type=coalesce(p_issue,'') and previous.next_action=coalesce(p_action,'')
    and previous.note=coalesce(p_note,'') and previous.reviewer_id=auth.uid() then return previous; end if;
  if p_result='action_required' and (nullif(trim(p_issue),'') is null or nullif(trim(p_action),'') is null) then
    raise exception 'Select an issue and next action';
  end if;
  if p_result='resolved' and (previous.result is distinct from 'action_required' or nullif(trim(p_note),'') is null) then
    raise exception 'An open issue and a resolution note are required';
  end if;
  if p_result='verified' then
    if previous.result='action_required' then raise exception 'Resolve the open issue first'; end if;
    select sum(quantity) into expected from public.order_items where order_id=p_order_id;
    if target.status='Delivered' then
      if expected is null or target.actual_delivered_qty is distinct from expected::integer then
        raise exception 'Delivery quantity has not been reconciled';
      end if;
    elsif target.status in ('Picked Up','Completed') and target.service in ('Pickup','Drop-off for Later Pickup') then
      null;
    elsif target.service='Collect & Return (Same Bottles)' and target.status in ('Confirmed','Preparing','Ready') and
      expected is not null and target.actual_empties_collected=expected then
      null;
    else
      raise exception 'No eligible completed fulfillment or collection to verify';
    end if;
  end if;
  insert into public.delivery_reviews(order_id,result,issue_type,next_action,note,reviewer_id,reviewer_name)
    values(p_order_id,p_result,coalesce(p_issue,''),coalesce(p_action,''),coalesce(p_note,''),auth.uid(),reviewer.full_name)
    on conflict(order_id) do update set result=excluded.result,issue_type=excluded.issue_type,next_action=excluded.next_action,
    note=excluded.note,reviewer_id=excluded.reviewer_id,reviewer_name=excluded.reviewer_name,reviewed_at=now() returning * into saved;
  insert into public.audit_logs(actor_id,actor_name,actor_role,category,entity_type,entity_id,action,details)
  values(auth.uid(),reviewer.full_name,reviewer.role,'Operations','order',target.id,'delivery_review_recorded',
    jsonb_build_object('result',p_result,'issue',saved.issue_type,'next_action',saved.next_action,'note',saved.note));
  return saved;
end $$;
revoke all on function public.review_delivery_v2(text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.review_delivery_v2(text,text,text,text,text) to authenticated;
commit;
