begin;

create function aquabest_internal.cancel_unpaid_order(p_order_id text,p_reason text,p_note text,p_supervisor boolean)
returns public.orders language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  saved public.orders%rowtype;
  customer public.customers%rowtype;
  operator public.employees%rowtype;
  actor_role text := 'customer';
  actor_label text := 'Customer';
  line record;
  reason text := trim(coalesce(p_reason,''));
begin
  if p_supervisor then
    select * into operator from public.employees where auth_user_id=actor and status='active'
      and role in ('manager','owner') for share;
    if not found then raise exception 'Active supervisor required' using errcode='42501'; end if;
    actor_role := operator.role;
    actor_label := case when operator.role='owner' then 'Owner / Admin' else 'Manager' end;
  else
    select * into customer from public.customers where auth_user_id=actor and active
      and exists (select 1 from auth.users u where u.id=actor and u.email_confirmed_at is not null) for share;
    if not found then raise exception 'Verified customer required' using errcode='42501'; end if;
  end if;
  if length(reason) not between 1 and 160 or length(coalesce(p_note,''))>500 then
    raise exception 'Enter a cancellation reason and short note';
  end if;

  select * into saved from public.orders where id=p_order_id and
    (p_supervisor or (customer_id=customer.id and source='Online')) for update;
  if not found then raise exception 'Order not found' using errcode='42501'; end if;
  if saved.status='Cancelled' and (p_supervisor or saved.cancelled_by='Customer') then return saved; end if;
  if saved.status not in ('Pending Confirmation','Confirmed') or coalesce(saved.actual_empties_collected,0)>0
      or coalesce(saved.actual_delivered_qty,0)>0 or coalesce(saved.actual_cash_collected_cents,0)>0
      or saved.assigned_employee_id is not null
      or exists(select 1 from public.refill_tasks where order_id=saved.id and task_status not in ('pending','cancelled'))
      or exists(select 1 from public.trip_stops where order_id=saved.id) then
    raise exception 'Order is already in progress. Review the physical fulfillment before cancelling';
  end if;
  perform 1 from public.payments p where p.order_id=saved.id order by p.id for update;
  if saved.payment_method<>'cash' or saved.payment_status<>'Unpaid'
      or exists(select 1 from public.payments p where p.order_id=saved.id and
        (p.payment_method<>'cash' or p.status<>'Unpaid')) then
    raise exception 'Payment needs review. Contact the station';
  end if;

  if saved.ownership in ('lent','sold') then
    -- Restore only allocations from the guarded writer whose provenance is known.
    if not exists(select 1 from aquabest_internal.command_results r where (p_supervisor or r.actor_id=actor)
      and r.operation='record_order' and r.request_key=saved.client_event_id and r.result->'order'->>'id'=saved.id) then
      raise exception 'This order needs a station review before cancelling';
    end if;
    for line in select m.product_id,sum(m.quantity)::integer as quantity from public.inventory_movements m
      where m.order_id=saved.id and m.movement_type='OUT' and m.automatic and m.reason='Stock allocated to order'
      group by m.product_id order by m.product_id loop
      update public.inventory set quantity=quantity+line.quantity,updated_at=now() where id=line.product_id;
      if not found then raise exception 'Inventory record needs review'; end if;
      insert into public.inventory_movements(id,product_id,movement_type,quantity,reason,order_id,automatic,recorded_by,business_date)
      values(gen_random_uuid()::text,line.product_id,'IN',line.quantity,'Order cancelled before fulfillment',
        saved.id,true,actor,(now() at time zone 'Asia/Manila')::date);
    end loop;
    if saved.ownership='lent' then
      update public.lent_assets set status='Available',customer_id=null,customer_name='',gallon_label='',updated_at=now()
        where notes='Order '||saved.id and status='For Refill' and asset_type='Store-Owned Gallon';
    end if;
  end if;
  update public.refill_tasks set task_status='cancelled',updated_at=now()
    where order_id=saved.id and task_status='pending';
  update public.orders set status='Cancelled',cancel_reason=reason,cancelled_by=actor_label,cancelled_at=now(),updated_at=now()
    where id=saved.id returning * into saved;
  insert into public.audit_logs(actor_id,actor_name,actor_role,category,entity_type,entity_id,action,details)
    values(actor,case when p_supervisor then operator.full_name else saved.customer_name end,actor_role,'Operations','order',saved.id,'order_cancelled',
      jsonb_build_object('reason',reason,'note',trim(coalesce(p_note,''))));
  return saved;
end $$;

create or replace function public.cancel_my_order(p_order_id text,p_reason text default 'Changed mind / Ordered by mistake',p_note text default '')
returns public.orders language sql security definer set search_path='' as $$
  select aquabest_internal.cancel_unpaid_order(p_order_id,p_reason,p_note,false);
$$;
create function public.cancel_unpaid_order_as_supervisor(p_order_id text,p_reason text,p_note text default '')
returns public.orders language sql security definer set search_path='' as $$
  select aquabest_internal.cancel_unpaid_order(p_order_id,p_reason,p_note,true);
$$;

-- The regular orders UPDATE path may still save operational fields. Cancellation
-- itself must always reconcile the payment, inventory allocation and task state.
create function aquabest_internal.guard_order_cancellation()
returns trigger language plpgsql set search_path='' as $$
begin
  if current_user in ('anon','authenticated') and old.status is distinct from new.status
    and (old.status='Cancelled' or new.status='Cancelled') then
    raise exception 'Use the authorized order cancellation command' using errcode='42501';
  end if;
  return new;
end $$;
create trigger orders_guard_cancellation before update of status on public.orders
  for each row execute function aquabest_internal.guard_order_cancellation();

revoke all on function aquabest_internal.cancel_unpaid_order(text,text,text,boolean),
  aquabest_internal.guard_order_cancellation(),public.cancel_unpaid_order_as_supervisor(text,text,text)
  from public,anon,authenticated;
grant execute on function public.cancel_unpaid_order_as_supervisor(text,text,text) to authenticated;

commit;
