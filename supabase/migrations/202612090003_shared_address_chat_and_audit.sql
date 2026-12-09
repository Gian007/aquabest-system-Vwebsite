begin;

alter table public.customer_addresses
  add column if not exists latitude double precision,
  add column if not exists longitude double precision,
  add column if not exists location_type text not null default 'other',
  add column if not exists tower text default '',
  add column if not exists floor_no text default '',
  add column if not exists unit_no text default '',
  add column if not exists business_name text default '',
  add column if not exists building_area text default '',
  add column if not exists delivery_instructions text default '';

create function public.save_default_customer_address(p_address jsonb)
returns public.customer_addresses language plpgsql security definer set search_path='' as $$
declare
  customer public.customers%rowtype;
  saved public.customer_addresses%rowtype;
  address_type text := coalesce(nullif(p_address->>'locationType',''),'other');
  lat double precision := nullif(p_address->>'latitude','')::double precision;
  lon double precision := nullif(p_address->>'longitude','')::double precision;
  street_value text := trim(coalesce(p_address->>'street',''));
  barangay_value text := trim(coalesce(p_address->>'barangay',''));
begin
  select * into customer from public.customers where auth_user_id=auth.uid() and active
    and exists(select 1 from auth.users u where u.id=auth.uid() and u.email_confirmed_at is not null) for update;
  if not found then raise exception 'Verified customer required' using errcode='42501'; end if;
  if jsonb_typeof(p_address) is distinct from 'object' or address_type not in ('milan','ayala','other')
    or length(street_value) not between 1 and 150 or length(barangay_value) not between 1 and 80
    or (lat is null)<>(lon is null) or (lat is not null and (lat not between -90 and 90 or lon not between -180 and 180))
    or (address_type='milan' and nullif(trim(p_address->>'tower'),'') is null)
    or (address_type in ('milan','ayala') and nullif(trim(p_address->>'unitNo'),'') is null)
    or length(coalesce(p_address->>'deliveryInstructions',''))>120 then
      raise exception 'Enter a valid address and delivery pin';
  end if;
  select * into saved from public.customer_addresses where customer_id=customer.id and is_default
    order by created_at,id limit 1 for update;
  if not found then
    insert into public.customer_addresses(customer_id,label,street,barangay,is_default)
      values(customer.id,'Home',street_value,barangay_value,true) returning * into saved;
  end if;
  update public.customer_addresses set is_default=false
    where customer_id=customer.id and is_default and id<>saved.id;
  update public.customer_addresses set street=street_value,barangay=barangay_value,
    city=coalesce(nullif(trim(p_address->>'city'),''),'Quezon City'),
    landmark=coalesce(p_address->>'landmark',''),gallon_label=coalesce(p_address->>'gallonLabel',''),
    latitude=lat,longitude=lon,location_type=address_type,tower=coalesce(p_address->>'tower',''),
    floor_no=coalesce(p_address->>'floorNo',''),unit_no=coalesce(p_address->>'unitNo',''),
    business_name=coalesce(p_address->>'businessName',''),building_area=coalesce(p_address->>'buildingArea',''),
    delivery_instructions=coalesce(p_address->>'deliveryInstructions','')
    where id=saved.id returning * into saved;
  update public.customers set gallon_label=saved.gallon_label,updated_at=now() where id=customer.id;
  return saved;
end $$;

create table if not exists public.order_messages (
  id uuid primary key default gen_random_uuid(),
  order_id text not null references public.orders(id) on delete cascade,
  sender_role text not null,
  sender_name text not null,
  sender_auth_user_id uuid references auth.users(id) on delete set null,
  message text not null,
  preset_key text default '',
  requested_date date,
  created_at timestamptz not null default now()
);
create index if not exists idx_order_messages_order_id on public.order_messages(order_id,created_at);
alter table public.order_messages enable row level security;
revoke insert,update,delete on public.order_messages from public,anon,authenticated;
grant select on public.order_messages to authenticated;
drop policy if exists order_messages_insert_participants on public.order_messages;
drop policy if exists order_messages_read_participants on public.order_messages;
create policy order_messages_read_participants on public.order_messages for select to authenticated using (
  exists(select 1 from public.orders o where o.id=order_messages.order_id and (
    public.aquabest_role() in ('manager','owner')
    or exists(select 1 from public.customers c where c.id=o.customer_id and c.auth_user_id=(select auth.uid()) and c.active)
    or exists(select 1 from public.employees e where e.id=o.assigned_employee_id and e.auth_user_id=(select auth.uid())
      and e.status='active' and e.role='staff')
  ))
);

create function public.send_order_message_v2(p_id uuid,p_order text,p_message text,p_preset text default '',p_requested date default null)
returns public.order_messages language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  employee public.employees%rowtype;
  customer public.customers%rowtype;
  target public.orders%rowtype;
  saved public.order_messages%rowtype;
  text_value text := trim(coalesce(p_message,''));
begin
  if actor is null or p_id is null or length(text_value) not between 1 and 2000
      or length(coalesce(p_preset,''))>80 then raise exception 'Enter a valid order message'; end if;
  select * into strict target from public.orders where id=p_order for share;
  select * into employee from public.employees where auth_user_id=actor and status='active' for share;
  select * into customer from public.customers where auth_user_id=actor and id=target.customer_id and active for share;
  if customer.id is null and (employee.id is null or
      (employee.role not in ('manager','owner') and target.assigned_employee_id is distinct from employee.id)) then
    raise exception 'Only order participants may send messages' using errcode='42501';
  end if;
  insert into public.order_messages(id,order_id,sender_role,sender_name,sender_auth_user_id,message,preset_key,requested_date)
  values(p_id,target.id,case when customer.id is not null then 'customer' else employee.role end,
    case when customer.id is not null then target.customer_name else employee.full_name end,actor,text_value,
    coalesce(p_preset,''),p_requested) on conflict(id) do nothing;
  select * into strict saved from public.order_messages where id=p_id and sender_auth_user_id=actor and order_id=target.id;
  if saved.message<>text_value or saved.preset_key is distinct from coalesce(p_preset,'')
    or saved.requested_date is distinct from p_requested then raise exception 'Message request key already used'; end if;
  return saved;
end $$;

create function aquabest_internal.attribute_audit_write()
returns trigger language plpgsql security definer set search_path='' as $$
declare employee public.employees%rowtype;
begin
  if auth.uid() is null then return new; end if;
  select * into employee from public.employees where auth_user_id=auth.uid() and status='active';
  new.actor_id := auth.uid();
  new.actor_role := coalesce(employee.role,'customer');
  if employee.id is not null then new.actor_name := employee.full_name; end if;
  return new;
end $$;
revoke all on function aquabest_internal.attribute_audit_write() from public,anon,authenticated;
create trigger derive_audit_actor before insert on public.audit_logs
  for each row execute function aquabest_internal.attribute_audit_write();

revoke all on function public.save_default_customer_address(jsonb),public.send_order_message_v2(uuid,text,text,text,date)
  from public,anon,authenticated;
grant execute on function public.save_default_customer_address(jsonb),public.send_order_message_v2(uuid,text,text,text,date) to authenticated;

commit;
