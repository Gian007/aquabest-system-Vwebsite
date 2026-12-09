begin;

-- ============================================================================
-- 1. PROFILE PICTURES (PFP) SYNC ACROSS ALL VIEWS (TEAM + CUSTOMERS)
-- ============================================================================

create or replace function public.list_team_profile_avatars()
returns table(auth_user_id uuid, avatar_path text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(public.aquabest_role(), '') not in ('staff', 'manager', 'owner') then
    return;
  end if;

  return query
    select e.auth_user_id, p.avatar_path
    from public.employees e
    join public.account_preferences p on p.auth_user_id = e.auth_user_id
    where e.status = 'active'
      and e.auth_user_id is not null
      and p.avatar_path is not null;
end;
$$;

create or replace function public.list_customer_profile_avatars()
returns table(auth_user_id uuid, avatar_path text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(public.aquabest_role(), '') not in ('staff', 'manager', 'owner') then
    return;
  end if;

  return query
    select c.auth_user_id, p.avatar_path
    from public.customers c
    join public.account_preferences p on p.auth_user_id = c.auth_user_id
    where c.active = true
      and c.auth_user_id is not null
      and p.avatar_path is not null;
end;
$$;

create or replace function public.can_view_team_profile_avatar(p_object_name text)
returns boolean
language sql stable security definer set search_path = '' as $$
  select public.aquabest_role() in ('staff', 'manager', 'owner')
    and (
      exists (
        select 1
        from public.employees e
        where e.auth_user_id::text = split_part(p_object_name, '/', 1)
          and e.status = 'active'
      )
      or exists (
        select 1
        from public.customers c
        where c.auth_user_id::text = split_part(p_object_name, '/', 1)
          and c.active = true
      )
    );
$$;

revoke all on function public.list_team_profile_avatars(), public.list_customer_profile_avatars(), public.can_view_team_profile_avatar(text) from public, anon;
grant execute on function public.list_team_profile_avatars(), public.list_customer_profile_avatars(), public.can_view_team_profile_avatar(text) to authenticated;

-- ============================================================================
-- 2. PAYMENT VERIFICATION: AUTO-ADVANCE PENDING ONLINE ORDERS TO CONFIRMED
--    SO VERIFIED ONLINE PAYMENTS PROCEED IMMEDIATELY TO PROCESSING
-- ============================================================================

create or replace function public.verify_order_payment(p_order_id text, p_change jsonb default '{}')
returns public.orders language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  operator public.employees%rowtype;
  saved public.orders%rowtype;
  receipt public.payments%rowtype;
  cash integer := nullif(p_change->>'actual_cash_collected_cents', '')::integer;
  next_status text := p_change->>'status';
  delivered integer := nullif(p_change->>'actual_delivered_qty', '')::integer;
  empties integer := nullif(p_change->>'actual_empties_collected', '')::integer;
  effective_status text;
begin
  select * into operator from public.employees where auth_user_id = actor and status = 'active'
    and role in ('staff', 'manager', 'owner') for share;
  if not found then raise exception 'Active employee required' using errcode = '42501'; end if;
  if jsonb_typeof(p_change) is distinct from 'object'
    or p_change - array['status','actual_cash_collected_cents','actual_delivered_qty','actual_empties_collected','proof_photo_path','notes','expected_reference'] <> '{}'::jsonb then
    raise exception 'Unsupported payment verification fields';
  end if;

  select * into strict saved from public.orders where id = p_order_id for update;
  if saved.status = 'Cancelled' then raise exception 'Cancelled orders require a financial correction'; end if;
  if next_status is not null and next_status <> saved.status
    and not (saved.status = 'Out for Delivery' and next_status = 'Delivered')
    and not (saved.status = 'Pending Confirmation' and next_status = 'Confirmed')
    and not (saved.status = 'Ready' and saved.service in ('Drop-off for Later Pickup','Pickup') and next_status in ('Picked Up','Completed')) then
    raise exception 'This fulfillment transition cannot confirm payment';
  end if;

  if operator.role = 'staff' and (saved.assigned_employee_id is distinct from operator.id or saved.payment_method <> 'cash'
      or saved.status not in ('Out for Delivery','Delivered','Ready','Picked Up','Completed')
      or cash is distinct from saved.total_cents) then
    raise exception 'Staff can record exact cash only for their assigned fulfillment' using errcode = '42501';
  end if;
  if cash is not null and (saved.payment_method <> 'cash' or cash <> saved.total_cents) then
    raise exception 'Collected cash must match the order total';
  end if;
  if delivered < 0 or empties < 0 then raise exception 'Quantities must not be negative'; end if;

  select * into strict receipt from public.payments where order_id = saved.id for update;
  if receipt.amount_cents <> saved.total_cents or receipt.payment_method <> saved.payment_method
    or receipt.status in ('Rejected','Refunded') then
    raise exception 'Payment record needs reconciliation';
  end if;
  if saved.payment_method <> 'cash' then
    if p_change - array['expected_reference','status'] <> '{}'::jsonb then
      raise exception 'Digital payment verification cannot change fulfillment quantities';
    end if;
    if nullif(btrim(receipt.reference_number), '') is null then
      raise exception 'Record a payment reference before approval';
    end if;
    if p_change->>'expected_reference' is distinct from receipt.reference_number
      or saved.payment_reference is distinct from receipt.reference_number then
      raise exception 'Payment reference changed or needs reconciliation. Refresh and review it again.';
    end if;
    if receipt.status <> 'Pending Verification' or saved.payment_status <> 'Pending Verification' then
      if receipt.status = 'Paid' and saved.payment_status = 'Paid' and (next_status is null or next_status = saved.status) then
        return saved;
      end if;
      raise exception 'Payment is no longer pending verification';
    end if;
  end if;
  if receipt.status = 'Paid' and saved.payment_status = 'Paid'
    and (next_status is null or next_status = saved.status) then return saved; end if;

  -- Confirming an online digital payment advances Pending Confirmation directly to Confirmed for processing
  effective_status := coalesce(
    next_status,
    case when saved.payment_method <> 'cash' and saved.status = 'Pending Confirmation' then 'Confirmed' else saved.status end
  );

  update public.payments set status = 'Paid', verified_by = coalesce(verified_by, actor), verified_at = coalesce(verified_at, now())
    where id = receipt.id;
  update public.orders set payment_status = 'Paid', status = effective_status,
    actual_cash_collected_cents = coalesce(cash, actual_cash_collected_cents),
    actual_delivered_qty = coalesce(delivered, actual_delivered_qty),
    actual_empties_collected = coalesce(empties, actual_empties_collected),
    proof_photo_path = coalesce(nullif(p_change->>'proof_photo_path', ''), proof_photo_path),
    notes = coalesce(p_change->>'notes', notes),
    updated_at = now(),
    completed_at = case when effective_status in ('Delivered','Picked Up','Completed') then coalesce(completed_at, now()) else completed_at end
    where id = saved.id returning * into saved;
  insert into public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
    values(actor, operator.full_name, operator.role, 'Sales', 'order', saved.id, 'payment_verified',
      jsonb_build_object('payment_id', receipt.id, 'amount_cents', receipt.amount_cents, 'method', receipt.payment_method, 'next_status', effective_status));
  return saved;
end $$;

revoke all on function public.verify_order_payment(text, jsonb) from public, anon, authenticated;
grant execute on function public.verify_order_payment(text, jsonb) to authenticated;

-- ============================================================================
-- 3. UNIQUE BOTTLE ID CYCLE, DURATION & CHANGE BOTTLE WORKFLOW
-- ============================================================================

alter table public.orders
  add column if not exists assigned_bottle_ids jsonb not null default '[]'::jsonb,
  add column if not exists bottle_changes jsonb not null default '[]'::jsonb;

alter table public.bottle_units
  add column if not exists cycle_count integer not null default 1 check (cycle_count >= 0),
  add column if not exists issued_at timestamptz,
  add column if not exists last_change_reason text not null default '';

alter table public.bottle_unit_events
  add column if not exists order_id text,
  add column if not exists note text not null default '';

drop policy if exists bottle_ops_read_units on public.bottle_units;
create policy bottle_ops_read_units on public.bottle_units for select to authenticated using (
  public.aquabest_role() in ('staff', 'manager', 'owner')
  or exists(select 1 from public.customers c where c.id = holder_id and c.active and c.auth_user_id = (select auth.uid()))
);

drop policy if exists bottle_ops_read_history on public.bottle_unit_events;
create policy bottle_ops_read_history on public.bottle_unit_events for select to authenticated using (
  public.aquabest_role() in ('staff', 'manager', 'owner')
  or exists(select 1 from public.customers c where c.id = holder_id and c.active and c.auth_user_id = (select auth.uid()))
);

create or replace function public.replace_order_bottle_unit(
  p_order_id text,
  p_old_bottle_id text,
  p_new_bottle_id text,
  p_reason text,
  p_old_next_state text default 'Lost'
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  operator public.employees%rowtype;
  ord public.orders%rowtype;
  clean_old text := nullif(btrim(coalesce(p_old_bottle_id, '')), '');
  clean_new text := upper(btrim(coalesce(p_new_bottle_id, '')));
  clean_reason text := btrim(coalesce(p_reason, ''));
  safe_old_state text := case when p_old_next_state in ('Lost', 'Damaged', 'For Refill', 'Available') then p_old_next_state else 'For Refill' end;
  current_ids text[];
  next_ids text[];
  change_entry jsonb;
begin
  select * into operator from public.employees where auth_user_id = actor and status = 'active'
    and role in ('staff', 'manager', 'owner') for share;
  if not found then raise exception 'Active employee required' using errcode = '42501'; end if;
  if clean_new = '' or length(clean_new) > 80 then raise exception 'Enter a valid replacement Bottle ID'; end if;
  if clean_reason = '' or length(clean_reason) > 300 then raise exception 'Enter a clear reason for changing the bottle'; end if;

  select * into strict ord from public.orders where id = p_order_id for update;
  if ord.status = 'Cancelled' then raise exception 'Cannot change bottles on a cancelled order'; end if;

  select coalesce(array_agg(val), array[]::text[]) into current_ids
    from jsonb_array_elements_text(coalesce(ord.assigned_bottle_ids, '[]'::jsonb)) as val;

  if clean_old is not null and clean_old = any(current_ids) then
    select array_agg(case when x = clean_old then clean_new else x end) into next_ids from unnest(current_ids) x;
  else
    next_ids := array_append(array_remove(current_ids, clean_new), clean_new);
  end if;

  change_entry := jsonb_build_object(
    'oldBottleId', coalesce(clean_old, 'Auto-pick'),
    'newBottleId', clean_new,
    'oldNextState', safe_old_state,
    'reason', clean_reason,
    'actorName', operator.full_name,
    'changedAt', now()
  );

  update public.orders
    set assigned_bottle_ids = to_jsonb(coalesce(next_ids, array[clean_new])),
        bottle_changes = jsonb_build_array(change_entry) || coalesce(bottle_changes, '[]'::jsonb),
        updated_at = now()
    where id = ord.id;

  if clean_old is not null then
    update public.bottle_units
      set state = safe_old_state,
          last_change_reason = clean_reason,
          updated_at = now()
      where id = clean_old;
    if found then
      insert into public.bottle_unit_events(unit_id, order_id, prior_state, state, holder_id, actor_id, note)
        values(clean_old, ord.id, 'Assigned', safe_old_state, ord.customer_id, actor, 'Replaced with ' || clean_new || ': ' || clean_reason);
    end if;
  end if;

  update public.bottle_units
    set state = case when ord.customer_id is not null then 'With Customer' else 'For Refill' end,
        holder_id = coalesce(ord.customer_id, holder_id),
        holder_name = case when ord.customer_name <> '' then ord.customer_name else holder_name end,
        cycle_count = coalesce(cycle_count, 0) + 1,
        issued_at = now(),
        updated_at = now()
    where id = clean_new;
  if found then
    insert into public.bottle_unit_events(unit_id, order_id, prior_state, state, holder_id, actor_id, note)
      values(clean_new, ord.id, 'Available', case when ord.customer_id is not null then 'With Customer' else 'For Refill' end, ord.customer_id, actor, 'Replacement bottle assigned: ' || clean_reason);
  end if;

  insert into public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
    values(actor, operator.full_name, operator.role, 'Inventory', 'order', ord.id, 'bottle_changed', change_entry);

  return jsonb_build_object('order_id', ord.id, 'assigned_bottle_ids', to_jsonb(coalesce(next_ids, array[clean_new])), 'change', change_entry);
end $$;

revoke all on function public.replace_order_bottle_unit(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.replace_order_bottle_unit(text, text, text, text, text) to authenticated;

-- ============================================================================
-- 4. STAFF ORDER CANCELLATION DURING DELIVERY FLOW
-- ============================================================================

create or replace function public.cancel_delivery_order_as_staff(
  p_order_id text,
  p_reason text default 'Customer unavailable / No receiver',
  p_note text default ''
)
returns public.orders language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  operator public.employees%rowtype;
  saved public.orders%rowtype;
  reason text := btrim(coalesce(p_reason, ''));
  note text := btrim(coalesce(p_note, ''));
begin
  select * into operator from public.employees where auth_user_id = actor and status = 'active'
    and role in ('staff', 'manager', 'owner') for share;
  if not found then raise exception 'Active employee required' using errcode = '42501'; end if;
  if length(reason) not between 1 and 160 or length(note) > 500 then
    raise exception 'Enter a cancellation reason and short note';
  end if;

  select * into strict saved from public.orders where id = p_order_id for update;
  if saved.status = 'Cancelled' then return saved; end if;
  if saved.status in ('Delivered', 'Picked Up', 'Completed') then
    raise exception 'Completed orders cannot be cancelled';
  end if;
  if saved.payment_status = 'Paid' then
    raise exception 'Paid orders require an Owner refund/cancellation review';
  end if;
  if operator.role = 'staff' and saved.assigned_employee_id is not null and saved.assigned_employee_id is distinct from operator.id then
    raise exception 'Only the assigned delivery staff or a supervisor can cancel this order' using errcode = '42501';
  end if;

  update public.trip_stops
    set stop_status = 'failed',
        remarks = case when note <> '' then reason || ' — ' || note else reason end,
        completed_at = coalesce(completed_at, now()),
        updated_at = now()
    where order_id = saved.id and stop_status not in ('delivered', 'failed');

  update public.refill_tasks
    set task_status = 'cancelled', updated_at = now()
    where order_id = saved.id and task_status not in ('completed', 'cancelled');

  if saved.ownership = 'lent' then
    update public.lent_assets
      set status = 'Available', customer_id = null, customer_name = '', gallon_label = '', updated_at = now()
      where notes = 'Order ' || saved.id and status = 'For Refill' and asset_type = 'Store-Owned Gallon';
  end if;

  update public.orders
    set status = 'Cancelled',
        cancel_reason = reason,
        cancelled_by = operator.full_name,
        cancelled_at = now(),
        actual_cash_collected_cents = 0,
        notes = case
          when note <> '' then coalesce(nullif(notes, '') || ' | ', '') || 'Cancelled by ' || operator.full_name || ' (' || reason || '): ' || note
          else coalesce(nullif(notes, '') || ' | ', '') || 'Cancelled by ' || operator.full_name || ' (' || reason || ')'
        end,
        updated_at = now()
    where id = saved.id returning * into saved;

  insert into public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
    values(actor, operator.full_name, operator.role, 'Operations', 'order', saved.id, 'delivery_cancelled_by_staff',
      jsonb_build_object('reason', reason, 'note', note));

  return saved;
end $$;

revoke all on function public.cancel_delivery_order_as_staff(text, text, text) from public, anon, authenticated;
grant execute on function public.cancel_delivery_order_as_staff(text, text, text) to authenticated;

-- ============================================================================
-- 5. AUTO-CANCELLATION FOR UNFULFILLED / PENDING ORDERS PAST 8:00 PM MANILA
-- ============================================================================

create or replace function public.auto_cancel_overdue_orders_past_8pm()
returns setof text language plpgsql security definer set search_path = '' as $$
declare
  manila_now timestamp := (now() at time zone 'Asia/Manila');
  manila_today date := manila_now::date;
  past_8pm boolean := extract(hour from manila_now) >= 20;
  ord record;
  cutoff_reason text := 'Not processed past 8:00 PM station cutoff';
begin
  if auth.uid() is null then return; end if;

  for ord in
    select o.*
    from public.orders o
    where o.status in ('Pending Confirmation', 'Confirmed', 'Preparing')
      and not (o.source = 'Walk-in' and o.service = 'Walk-in')
      and o.payment_status <> 'Paid'
      and o.payment_status <> 'Refunded'
      and (
        coalesce(o.preferred_delivery_date, o.business_date) < manila_today
        or (past_8pm and coalesce(o.preferred_delivery_date, o.business_date) = manila_today)
      )
    for update skip locked
  loop
    update public.refill_tasks
      set task_status = 'cancelled', updated_at = now()
      where order_id = ord.id and task_status not in ('completed', 'cancelled');

    if ord.ownership = 'lent' then
      update public.lent_assets
        set status = 'Available', customer_id = null, customer_name = '', gallon_label = '', updated_at = now()
        where notes = 'Order ' || ord.id and status = 'For Refill' and asset_type = 'Store-Owned Gallon';
    end if;

    update public.orders
      set status = 'Cancelled',
          cancel_reason = cutoff_reason,
          cancelled_by = 'System Auto-Cancel (8:00 PM Cutoff)',
          cancelled_at = now(),
          notes = coalesce(nullif(notes, '') || ' | ', '') || 'Auto-cancelled: ' || cutoff_reason,
          updated_at = now()
      where id = ord.id;

    insert into public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
      values(auth.uid(), 'System Auto-Cancel (8:00 PM Cutoff)', 'system', 'Operations', 'order', ord.id, 'order_auto_cancelled_8pm',
        jsonb_build_object('reason', cutoff_reason, 'scheduled_date', coalesce(ord.preferred_delivery_date, ord.business_date)));

    return next ord.id;
  end loop;
end $$;

revoke all on function public.auto_cancel_overdue_orders_past_8pm() from public, anon, authenticated;
grant execute on function public.auto_cancel_overdue_orders_past_8pm() to authenticated;

notify pgrst, 'reload schema';
commit;
