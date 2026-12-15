begin;

alter table public.orders
  add column if not exists cancellation_request_status text not null default '',
  add column if not exists customer_cancel_reason text not null default '',
  add column if not exists customer_cancel_note text not null default '',
  add column if not exists customer_cancel_requested_at timestamptz,
  add column if not exists customer_cancel_reviewed_by text not null default '',
  add column if not exists customer_cancel_reviewed_at timestamptz,
  add column if not exists customer_cancel_review_note text not null default '';

do $$ begin
  alter table public.orders add constraint orders_cancellation_request_status_check
    check (cancellation_request_status in ('', 'Pending', 'Approved', 'Rejected'));
exception when duplicate_object then null;
end $$;

create index if not exists idx_orders_pending_customer_cancellation
  on public.orders(cancellation_request_status, customer_cancel_requested_at desc)
  where cancellation_request_status = 'Pending';

-- Persist customer-chat alerts so staff do not need to be online at the exact
-- moment a customer sends the message.
create table if not exists public.staff_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_auth_user_id uuid not null references auth.users(id) on delete cascade,
  order_id text not null references public.orders(id) on delete cascade,
  message_id uuid not null references public.order_messages(id) on delete cascade,
  notification_type text not null default 'customer_message',
  title text not null,
  body text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  unique (recipient_auth_user_id, message_id)
);
create index if not exists idx_staff_notifications_recipient_time
  on public.staff_notifications(recipient_auth_user_id, created_at desc);
alter table public.staff_notifications enable row level security;
revoke all on public.staff_notifications from public, anon, authenticated;
grant select on public.staff_notifications to authenticated;
drop policy if exists staff_notifications_read_own on public.staff_notifications;
create policy staff_notifications_read_own on public.staff_notifications
  for select to authenticated using (recipient_auth_user_id = (select auth.uid()));

create or replace function public.list_my_staff_notifications()
returns setof public.staff_notifications
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.employees e where e.auth_user_id = auth.uid()
    and e.status = 'active' and e.role in ('staff', 'manager', 'owner')) then
    raise exception 'Active employee account required' using errcode = '42501';
  end if;
  return query select n.* from public.staff_notifications n
    where n.recipient_auth_user_id = auth.uid()
    order by n.created_at desc limit 60;
end $$;

create or replace function public.mark_my_staff_notifications_read(p_ids uuid[])
returns integer language plpgsql security definer set search_path = '' as $$
declare updated_count integer;
begin
  if not exists (select 1 from public.employees e where e.auth_user_id = auth.uid()
    and e.status = 'active' and e.role in ('staff', 'manager', 'owner')) then
    raise exception 'Active employee account required' using errcode = '42501';
  end if;
  update public.staff_notifications set read_at = coalesce(read_at, now())
    where id = any(coalesce(p_ids, array[]::uuid[]))
      and recipient_auth_user_id = auth.uid();
  get diagnostics updated_count = row_count;
  return updated_count;
end $$;

create or replace function aquabest_internal.notify_customer_order_message()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  target public.orders%rowtype;
  recipient uuid;
  notice_title text;
begin
  if new.sender_role <> 'customer' then return new; end if;
  select * into target from public.orders where id = new.order_id;
  if not found then return new; end if;
  notice_title := 'Customer message - ' || coalesce(nullif(target.customer_name, ''), 'Customer') || ' · ' || target.id;

  if target.assigned_employee_id is not null then
    select e.auth_user_id into recipient from public.employees e
      where e.id = target.assigned_employee_id and e.status = 'active' and e.role = 'staff';
  end if;

  if recipient is not null then
    insert into public.staff_notifications(recipient_auth_user_id, order_id, message_id, title, body)
      values(recipient, target.id, new.id, notice_title, left(new.message, 500))
      on conflict (recipient_auth_user_id, message_id) do nothing;
  else
    -- Unassigned conversations are routed to station supervisors.
    insert into public.staff_notifications(recipient_auth_user_id, order_id, message_id, title, body)
      select e.auth_user_id, target.id, new.id, notice_title, left(new.message, 500)
      from public.employees e where e.status = 'active' and e.role in ('manager', 'owner')
        and e.auth_user_id is not null
      on conflict (recipient_auth_user_id, message_id) do nothing;
  end if;
  return new;
end $$;

drop trigger if exists order_messages_notify_staff on public.order_messages;
create trigger order_messages_notify_staff after insert on public.order_messages
  for each row execute function aquabest_internal.notify_customer_order_message();

revoke all on function public.list_my_staff_notifications() from public, anon;
revoke all on function public.mark_my_staff_notifications_read(uuid[]) from public, anon;
revoke all on function aquabest_internal.notify_customer_order_message() from public, anon, authenticated;
grant execute on function public.list_my_staff_notifications() to authenticated;
grant execute on function public.mark_my_staff_notifications_read(uuid[]) to authenticated;

-- Customer cancellation now creates a request. Order status and fulfillment records
-- remain untouched until an active staff member or manager reviews it.
create or replace function public.cancel_my_order(
  p_order_id text,
  p_reason text default 'Changed mind / Ordered by mistake',
  p_note text default ''
)
returns public.orders language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  customer public.customers%rowtype;
  saved public.orders%rowtype;
  reason text := btrim(coalesce(p_reason, ''));
  note text := btrim(coalesce(p_note, ''));
begin
  select * into customer from public.customers
  where auth_user_id = actor and active
    and exists (select 1 from auth.users u where u.id = actor and u.email_confirmed_at is not null)
  for share;
  if not found then raise exception 'Verified customer required' using errcode = '42501'; end if;
  if length(reason) not between 1 and 160 or length(note) > 500 then
    raise exception 'Enter a cancellation reason and short note';
  end if;

  select * into saved from public.orders
  where id = p_order_id and customer_id = customer.id and source = 'Online'
  for update;
  if not found then raise exception 'Order not found' using errcode = '42501'; end if;
  if saved.status = 'Cancelled' then return saved; end if;
  if saved.cancellation_request_status = 'Pending' then return saved; end if;
  if saved.status not in ('Pending Confirmation', 'Confirmed')
    or coalesce(saved.actual_empties_collected, 0) > 0
    or coalesce(saved.actual_delivered_qty, 0) > 0
    or coalesce(saved.actual_cash_collected_cents, 0) > 0
    or saved.assigned_employee_id is not null
    or exists (select 1 from public.refill_tasks where order_id = saved.id and task_status not in ('pending', 'cancelled'))
    or exists (select 1 from public.trip_stops where order_id = saved.id) then
    raise exception 'Order is already in progress. Contact the station to review the cancellation';
  end if;
  if saved.payment_method <> 'cash' or saved.payment_status <> 'Unpaid'
    or exists (select 1 from public.payments p where p.order_id = saved.id
      and (p.payment_method <> 'cash' or p.status <> 'Unpaid')) then
    raise exception 'Payment needs station review before requesting cancellation';
  end if;

  update public.orders set
    cancellation_request_status = 'Pending',
    customer_cancel_reason = reason,
    customer_cancel_note = note,
    customer_cancel_requested_at = now(),
    customer_cancel_reviewed_by = '',
    customer_cancel_reviewed_at = null,
    customer_cancel_review_note = '',
    updated_at = now()
  where id = saved.id returning * into saved;
  insert into public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
    values (actor, saved.customer_name, 'customer', 'Operations', 'order', saved.id, 'customer_cancellation_requested',
      jsonb_build_object('reason', reason, 'note', note));
  return saved;
end $$;

create or replace function public.review_customer_order_cancellation(
  p_order_id text,
  p_decision text,
  p_note text default ''
)
returns public.orders language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  operator public.employees%rowtype;
  saved public.orders%rowtype;
  note text := btrim(coalesce(p_note, ''));
begin
  select * into operator from public.employees
  where auth_user_id = actor and status = 'active' and role in ('staff', 'manager', 'owner')
  for share;
  if not found then raise exception 'Active staff or manager account required' using errcode = '42501'; end if;
  if p_decision not in ('approve', 'reject') or length(note) > 500 then
    raise exception 'Choose approve or decline and enter a note of 500 characters or less';
  end if;

  select * into saved from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if saved.cancellation_request_status <> 'Pending' then
    raise exception 'This order has no pending customer cancellation request';
  end if;

  if p_decision = 'approve' then
    -- Reuse the guarded fulfillment cancellation command for inventory, task, trip,
    -- and audit cleanup. Staff/manager authorization is checked again by that RPC.
    select * into saved from public.cancel_delivery_order_as_staff(
      saved.id,
      saved.customer_cancel_reason,
      concat_ws(' · ', nullif(saved.customer_cancel_note, ''), nullif(note, ''), 'Customer cancellation request approved')
    );
  end if;

  update public.orders set
    cancellation_request_status = case when p_decision = 'approve' then 'Approved' else 'Rejected' end,
    customer_cancel_reviewed_by = operator.full_name,
    customer_cancel_reviewed_at = now(),
    customer_cancel_review_note = note,
    updated_at = now()
  where id = saved.id returning * into saved;

  insert into public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
    values (actor, operator.full_name, operator.role, 'Operations', 'order', saved.id,
      case when p_decision = 'approve' then 'customer_cancellation_approved' else 'customer_cancellation_rejected' end,
      jsonb_build_object('customer_reason', saved.customer_cancel_reason, 'note', note));
  return saved;
end $$;

revoke all on function public.cancel_my_order(text, text, text) from public, anon;
revoke all on function public.review_customer_order_cancellation(text, text, text) from public, anon;
grant execute on function public.cancel_my_order(text, text, text) to authenticated;
grant execute on function public.review_customer_order_cancellation(text, text, text) to authenticated;

commit;
