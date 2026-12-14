begin;

create or replace function aquabest_internal.register_bottle_ids_at_loan_handoff()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  loan record;
  unit_id text;
  prior_state text;
  existing_count integer;
  bottle_ids text[] := array[]::text[];
  order_status text;
  loan_state text;
  fulfilled boolean;
begin
  if new.customer_id is null or new.ownership <> 'lent' then
    return null;
  end if;
  if tg_op = 'UPDATE' then
    if old.status is not distinct from new.status
      or new.status not in ('Delivered', 'Picked Up', 'Completed', 'Cancelled') then return null; end if;
  end if;

  select status into order_status from public.orders where id = new.id for update;
  if not found then return null; end if;
  fulfilled := order_status in ('Delivered', 'Picked Up', 'Completed');
  loan_state := case when fulfilled then 'With Customer' else 'For Refill' end;

  if order_status = 'Cancelled' then
    for unit_id in
      select u.id from public.bottle_units u
      where u.state = 'For Refill' and exists (
        select 1 from public.bottle_unit_events e
        where e.id = (select max(latest.id) from public.bottle_unit_events latest where latest.unit_id = u.id)
          and e.order_id = new.id and e.state = 'For Refill'
      )
      order by u.id for update
    loop
      update public.bottle_units u
      set state = 'Available', holder_id = null, holder_name = '', updated_at = now()
      where u.id = unit_id;
      insert into public.bottle_unit_events (unit_id, order_id, prior_state, state, holder_id, actor_id, note)
      values (unit_id, new.id, 'For Refill', 'Available', new.customer_id, auth.uid(), 'Reservation released after cancellation');
    end loop;
    return null;
  end if;

  for loan in
    with lines as (
      select p.id as product_id, i.quantity,
        case
          when lower(concat_ws(' ', p.id, p.name, p.container_type)) ~ 'ayala|commercial' then '5gal_commercial'
          when lower(concat_ws(' ', p.id, p.name, p.container_type)) like '%slim%' then '5gal_slim'
          else '5gal_round'
        end as container_type
      from public.order_items i
      join public.products p on p.id = i.product_id
      where i.order_id = new.id and i.ownership = 'lent'
        and lower(p.size_label) ~ '^5[ -]*(gal(lon)?s?)$'
    )
    select container_type, min(product_id) as product_id, sum(quantity)::integer as quantity
    from lines group by container_type order by container_type
  loop
    existing_count := 0;
    for unit_id, prior_state in
      select u.id, u.state from public.bottle_units u
      where (u.state = 'For Refill' or (u.state = 'With Customer' and u.holder_id = new.customer_id))
        and u.container_type = loan.container_type
        and exists (
          select 1 from public.bottle_unit_events e
          where e.id = (select max(latest.id) from public.bottle_unit_events latest where latest.unit_id = u.id)
            and e.order_id = new.id and e.state = u.state
        )
      order by u.id limit loan.quantity
      for update
    loop
      if fulfilled and prior_state = 'For Refill' then
        update public.bottle_units u
        set state = 'With Customer', holder_id = new.customer_id, holder_name = new.customer_name,
            cycle_count = u.cycle_count + 1, issued_at = now(), updated_at = now()
        where u.id = unit_id;
        insert into public.bottle_unit_events (unit_id, order_id, prior_state, state, holder_id, actor_id, note)
        values (unit_id, new.id, prior_state, loan_state, new.customer_id, auth.uid(), 'Issued to customer');
      end if;
      bottle_ids := array_append(bottle_ids, unit_id);
      existing_count := existing_count + 1;
    end loop;

    for slot in 1..(loan.quantity - existing_count) loop
      select u.id, u.state into unit_id, prior_state
      from public.bottle_units u
      where u.container_type = loan.container_type and u.state in ('Available', 'Returned')
        and u.condition in ('Good', 'Fair')
      order by (u.stock_origin = 'second_hand') desc, (u.condition = 'Good') desc, u.cycle_count, u.id
      limit 1 for update skip locked;

      if found then
        update public.bottle_units u
        set state = loan_state, holder_id = case when fulfilled then new.customer_id end,
            holder_name = case when fulfilled then new.customer_name else '' end,
            cycle_count = u.cycle_count + case when fulfilled then 1 else 0 end,
            issued_at = case when fulfilled then now() end, updated_at = now()
        where u.id = unit_id;
      else
        prior_state := 'New Stock Pool';
        insert into public.bottle_units (
          product_id, container_type, label, stock_origin, condition, cycle_count,
          state, holder_id, holder_name, issued_at
        ) values (
          loan.product_id, loan.container_type, '5-Gallon Container', 'new', 'Good', case when fulfilled then 1 else 0 end,
          loan_state, case when fulfilled then new.customer_id end,
          case when fulfilled then new.customer_name else '' end, case when fulfilled then now() end
        ) returning id into unit_id;
      end if;

      insert into public.bottle_unit_events (unit_id, order_id, prior_state, state, holder_id, actor_id, note)
      values (unit_id, new.id, prior_state, loan_state, new.customer_id, auth.uid(),
        case when fulfilled then 'Issued to customer' else 'Reserved for borrowed-bottle order' end);
      bottle_ids := array_append(bottle_ids, unit_id);
    end loop;
  end loop;

  if cardinality(bottle_ids) > 0 then
    update public.orders set assigned_bottle_ids = to_jsonb(bottle_ids) where id = new.id;
  end if;
  return null;
end;
$$;

revoke all on function aquabest_internal.register_bottle_ids_at_loan_handoff() from public, anon, authenticated;

drop trigger if exists orders_register_bottle_ids_at_loan_handoff on public.orders;
-- Counter orders are completed before their order items are inserted.
create constraint trigger orders_register_bottle_ids_at_loan_handoff
after insert or update of status on public.orders
deferrable initially deferred
for each row execute function aquabest_internal.register_bottle_ids_at_loan_handoff();

commit;
