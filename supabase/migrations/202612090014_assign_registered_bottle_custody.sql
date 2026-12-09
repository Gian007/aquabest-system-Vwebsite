begin;

create function public.assign_bottle_unit(p_id text,p_expected text,p_customer_id uuid)
returns public.bottle_units language plpgsql security definer set search_path='' as $$
declare
  employee public.employees%rowtype;
  holder public.customers%rowtype;
  previous public.bottle_units%rowtype;
  saved public.bottle_units%rowtype;
begin
  select * into employee from public.employees where auth_user_id=auth.uid()
    and status='active' and role in ('manager','owner') for share;
  if not found then raise exception 'Active supervisor required' using errcode='42501'; end if;
  select * into holder from public.customers where id=p_customer_id and active for share;
  if not found then raise exception 'Select an active customer'; end if;
  select * into strict previous from public.bottle_units where id=p_id for update;
  if previous.state='With Customer' and previous.holder_id=holder.id then return previous; end if;
  if previous.state is distinct from p_expected then raise exception 'Bottle state changed. Refresh before retrying'; end if;
  if previous.state not in ('Available','For Refill')
    or (previous.holder_id is not null and previous.holder_id<>holder.id) then
    raise exception 'Return and clear the previous custody before assigning this bottle';
  end if;
  update public.bottle_units set state='With Customer',holder_id=holder.id,
    holder_name=btrim(concat_ws(' ',holder.first_name,holder.last_name,holder.suffix)),updated_at=now()
    where id=previous.id returning * into saved;
  insert into public.bottle_unit_events(unit_id,prior_state,state,holder_id,actor_id)
    values(saved.id,previous.state,saved.state,holder.id,auth.uid());
  return saved;
end $$;
revoke all on function public.assign_bottle_unit(text,text,uuid) from public,anon,authenticated;
grant execute on function public.assign_bottle_unit(text,text,uuid) to authenticated;

-- Order reservations and cancellations own the aggregate loan records.
-- Manual physical custody goes through the serialized registry and its history.
revoke insert,update on public.lent_assets from public,anon,authenticated;

-- Move order-generated loan rows only when a guarded pickup or delivery
-- confirms the handoff. Generic supervisor status edits cannot imply custody.
create function aquabest_internal.record_order_bottle_handoff()
returns trigger language plpgsql set search_path='' as $$
begin
  if current_user in ('anon','authenticated') or new.ownership<>'lent' then return new; end if;
  if (old.status='Out for Delivery' and new.status='Delivered'
      and coalesce(new.actual_delivered_qty,0)>0 and coalesce(new.proof_photo_path,'')<>'')
    or (old.status='Ready' and new.status='Picked Up' and new.service in ('Pickup','Drop-off for Later Pickup')
      and new.assigned_employee_id is not null) then
    update public.lent_assets set status='With Customer', updated_at=now()
      where notes='Order '||new.id and asset_type='Store-Owned Gallon' and status='For Refill'
        and customer_id is not distinct from new.customer_id;
  end if;
  return new;
end $$;
revoke all on function aquabest_internal.record_order_bottle_handoff() from public,anon,authenticated;
create trigger orders_record_bottle_handoff after update of status on public.orders
  for each row execute function aquabest_internal.record_order_bottle_handoff();

commit;
