begin;

create schema if not exists aquabest_internal;
revoke all on schema aquabest_internal from public, anon, authenticated;

alter table public.order_items
  add column if not exists unit_cost_snapshot_cents integer check (unit_cost_snapshot_cents >= 0),
  add column if not exists product_name_snapshot text;
alter table public.orders
  add column if not exists fee_rule_snapshot jsonb,
  add column if not exists delivery_distance_km numeric,
  add column if not exists delivery_fee_breakdown text,
  add column if not exists preferred_delivery_date date,
  add column if not exists redelivery_of_order_id text;

-- Explicitly configured and versioned by an authorized operator. No default tariff or cost is seeded.
create table aquabest_internal.delivery_tariffs (
  id bigint generated always as identity primary key,
  starts_at timestamptz not null unique,
  station_lat numeric not null check (station_lat between -90 and 90),
  station_lon numeric not null check (station_lon between -180 and 180),
  free_km numeric not null check (free_km between 0 and 100),
  max_km numeric not null check (max_km between free_km and 100),
  mode text not null check (mode in ('free','flat','per_km')),
  rate_cents integer not null check (rate_cents between 0 and 100000),
  approved_by uuid not null references auth.users(id)
);
create table aquabest_internal.product_costs (
  product_id text not null references public.products(id),
  ownership text not null check (ownership in ('own','lent','sold')),
  starts_at timestamptz not null,
  unit_cost_cents integer not null check (unit_cost_cents >= 0),
  recorded_by uuid not null references auth.users(id),
  primary key(product_id, ownership, starts_at)
);
create table aquabest_internal.command_results (
  actor_id uuid not null references auth.users(id),
  operation text not null,
  request_key text not null,
  request jsonb not null,
  result jsonb,
  primary key(actor_id,operation,request_key)
);
revoke all on all tables in schema aquabest_internal from public,anon,authenticated;

create function aquabest_internal.quote_delivery(p_service text,p_lat numeric,p_lon numeric)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  tariff aquabest_internal.delivery_tariffs%rowtype;
  km numeric;
  fee integer;
begin
  if p_service in ('Walk-in','Drop-off for Later Pickup','Pickup') then
    return jsonb_build_object('fee_cents',0,'basis','counter_or_pickup');
  end if;
  if p_service is null or p_service not in ('Delivery','Drop-off for Delivery','Collect & Return (Same Bottles)') then
    raise exception 'Select an eligible fulfillment service' using errcode='22023';
  end if;
  if p_lat is null or p_lon is null or p_lat not between -90 and 90 or p_lon not between -180 and 180 then
    raise exception 'Confirm your delivery pin first' using errcode='22023';
  end if;
  select * into tariff from aquabest_internal.delivery_tariffs where starts_at<=now() order by starts_at desc limit 1;
  if not found then raise exception 'Delivery quoting is awaiting approved settings'; end if;
  km := 12742 * asin(sqrt(least(1::double precision,
    power(sin(radians((p_lat-tariff.station_lat)::double precision)/2),2)
    + cos(radians(tariff.station_lat::double precision))*cos(radians(p_lat::double precision))
    * power(sin(radians((p_lon-tariff.station_lon)::double precision)/2),2))));
  if km > tariff.max_km then raise exception 'Location is outside the approved delivery area'; end if;
  fee := case when km <= tariff.free_km or tariff.mode='free' then 0
              when tariff.mode='flat' then tariff.rate_cents
              else ceil(km-tariff.free_km)::integer * tariff.rate_cents end;
  return jsonb_build_object('version',tariff.id,'distance_km',round(km,3),'fee_cents',fee,'basis',tariff.mode);
end $$;
revoke all on function aquabest_internal.quote_delivery(text,numeric,numeric) from public,anon,authenticated;

create function public.quote_order_delivery(p_service text,p_lat numeric,p_lon numeric)
returns jsonb language plpgsql security definer stable set search_path='' as $$
begin
  if auth.uid() is null then raise exception 'Sign in to get a quote' using errcode='42501'; end if;
  return aquabest_internal.quote_delivery(p_service,p_lat,p_lon);
end $$;

-- Preserves the existing order-level ownership selection and supports all item lines in one transaction.
-- Stock deducted at placement remains an allocated quantity until fulfillment or an authorized release.
create function public.record_order_v2(p_order jsonb,p_items jsonb,p_payment jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  employee public.employees%rowtype;
  customer public.customers%rowtype;
  saved public.orders%rowtype;
  payment_config public.payment_configs%rowtype;
  product public.products%rowtype;
  previous aquabest_internal.command_results%rowtype;
  src text := p_order->>'source';
  service_type text := p_order->>'service';
  ownership_type text := p_order->>'ownership';
  arrangement_type text;
  method text := p_payment->>'payment_method';
  ref text := trim(coalesce(p_payment->>'reference_number',''));
  key text := trim(coalesce(p_order->>'client_event_id',''));
  requested_id text := trim(coalesce(p_order->>'id',''));
  request jsonb;
  quote jsonb;
  items jsonb := '[]';
  answer jsonb;
  item jsonb;
  qty integer;
  unit_price integer;
  unit_cost integer;
  line_total integer;
  subtotal bigint := 0;
  fee integer;
  total integer;
  counter_sale boolean;
  order_status text;
  pay_status text;
  day date := (now() at time zone 'Asia/Manila')::date;
  lat numeric := nullif(p_order->>'latitude','')::numeric;
  lon numeric := nullif(p_order->>'longitude','')::numeric;
begin
  if actor is null then raise exception 'Sign in before saving an order' using errcode='42501'; end if;
  if jsonb_typeof(p_order) is distinct from 'object' or jsonb_typeof(p_payment) is distinct from 'object'
      or jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Invalid order payload' using errcode='22023';
  end if;
  if jsonb_array_length(p_items) not between 1 and 100 or length(key) not between 1 and 128
      or length(requested_id) not between 1 and 80 then raise exception 'Invalid line count or order identifier'; end if;
  if ownership_type is null or ownership_type not in ('own','lent','sold') then raise exception 'Invalid ownership'; end if;
  arrangement_type := case ownership_type when 'sold' then 'purchase' when 'lent' then 'returnable' else 'refill' end;
  if src='Online' then
    select * into customer from public.customers
      where auth_user_id=actor and active and exists (select 1 from auth.users u where u.id=actor and u.email_confirmed_at is not null) for share;
    if not found or (p_order ? 'customer_id' and nullif(p_order->>'customer_id','')::uuid is distinct from customer.id) then
      raise exception 'Verified customer required' using errcode='42501';
    end if;
    if service_type is null or service_type not in ('Delivery','Collect & Return (Same Bottles)','Drop-off for Later Pickup','Pickup') then
      raise exception 'Invalid online fulfillment service';
    end if;
  elsif src in ('Walk-in','Messenger','Phone') then
    select * into employee from public.employees where auth_user_id=actor and status='active'
      and role in ('staff','manager','owner') for share;
    if not found then raise exception 'Active employee required' using errcode='42501'; end if;
    if nullif(p_order->>'customer_id','') is not null then
      select * into strict customer from public.customers where id=(p_order->>'customer_id')::uuid and active;
    end if;
    if src<>'Walk-in' and service_type='Walk-in' then raise exception 'External orders require a fulfillment service'; end if;
  else
    raise exception 'Invalid order channel';
  end if;
  counter_sale := src='Walk-in' and service_type='Walk-in';
  order_status := case when counter_sale then 'Completed' when src='Walk-in' then 'Confirmed' else 'Pending Confirmation' end;
  pay_status := case when method <> 'cash' then 'Pending Verification'
    when counter_sale and coalesce(p_order->>'payment_status','Paid')='Paid' then 'Paid' else 'Unpaid' end;
  if method is null or method not in ('cash','gcash','bpi','bdo') then raise exception 'Invalid payment method'; end if;
  if length(ref)>200 then raise exception 'Payment reference is too long'; end if;

  request := jsonb_build_object('order',p_order - array['created_at','updated_at','completed_at','business_date'],
    'items',p_items,'payment',p_payment - 'client_event_id');
  insert into aquabest_internal.command_results(actor_id,operation,request_key,request)
    values(actor,'record_order',key,request) on conflict do nothing;
  select * into strict previous from aquabest_internal.command_results
    where actor_id=actor and operation='record_order' and request_key=key for update;
  if previous.request is distinct from request then raise exception 'Order request key already used with different details'; end if;
  if previous.result is not null then return previous.result; end if;

  select * into payment_config from public.payment_configs where method_id=method and enabled for share;
  if not found then raise exception 'This payment method is unavailable'; end if;
  quote := aquabest_internal.quote_delivery(service_type,lat,lon);
  fee := (quote->>'fee_cents')::integer;
  if coalesce((p_order->>'delivery_fee_cents')::integer,0) <> fee then
    raise exception 'Delivery quote has changed. Confirm the current total before saving';
  end if;
  if service_type in ('Delivery','Drop-off for Delivery','Collect & Return (Same Bottles)')
      and nullif(trim(p_order->>'delivery_address'),'') is null then raise exception 'Enter a delivery address'; end if;

  if exists (select 1 from jsonb_array_elements(p_items) x group by x->>'product_id' having count(*)>1) then
    raise exception 'Combine duplicate products into a single line';
  end if;
  -- Walk products in the same order in every transaction before updating their stock rows.
  for item in select value from jsonb_array_elements(p_items) order by value->>'product_id' loop
    qty := (item->>'quantity')::integer;
    if qty is null or qty <= 0 then raise exception 'Each item requires a positive whole quantity'; end if;
    select * into product from public.products where id=item->>'product_id' and active for share;
    if not found then raise exception 'An item is unavailable'; end if;
    unit_price := case ownership_type when 'sold' then product.purchase_price_cents else product.refill_price_cents end;
    select c.unit_cost_cents into unit_cost from aquabest_internal.product_costs c
      where c.product_id=product.id and c.ownership=ownership_type and c.starts_at<=now() order by c.starts_at desc limit 1;
    line_total := (unit_price::bigint * qty)::integer;
    subtotal := subtotal + line_total;
    if ownership_type in ('lent','sold') then
      update public.inventory set quantity=quantity-qty,updated_at=now()
        where id=product.id and quantity>=qty;
      if not found then raise exception 'Insufficient stock for %', product.name; end if;
    end if;
    items := items || jsonb_build_array(jsonb_build_object(
      'product_id',product.id,'quantity',qty,'unit_price_cents',unit_price,'line_total_cents',line_total,
      'unit_cost_snapshot_cents',unit_cost,'product_name_snapshot',product.name,'ownership',ownership_type,'arrangement',arrangement_type));
  end loop;
  total := (subtotal + fee)::integer;
  if (p_order->>'total_cents')::integer is distinct from total then
    raise exception 'Order price has changed. Review the current catalog and total';
  end if;
  insert into public.orders(id,order_number,client_event_id,customer_id,customer_name,customer_phone,
    delivery_address,latitude,longitude,gallon_label,source,service,ownership,arrangement,status,assigned_staff,
    assigned_employee_id,payment_method,payment_status,payment_reference,payment_account_snapshot,subtotal_cents,
    delivery_fee_cents,delivery_distance_km,delivery_fee_breakdown,fee_rule_snapshot,total_cents,notes,preferred_delivery_date,redelivery_of_order_id,business_date,completed_at)
  values(requested_id,requested_id,key,customer.id,coalesce(nullif(trim(concat_ws(' ',customer.first_name,customer.last_name)), ''),
    case when src<>'Online' then nullif(trim(p_order->>'customer_name'),'') end,'Walk-in Customer'),
    coalesce(nullif(p_order->>'customer_phone',''),customer.phone,''),coalesce(p_order->>'delivery_address',''),
    lat,lon,coalesce(p_order->>'gallon_label',''),src,service_type,ownership_type,arrangement_type,order_status,
    case when counter_sale then employee.full_name else 'Unassigned' end,case when counter_sale then employee.id end,
    method,pay_status,ref,jsonb_build_object('accountName',payment_config.account_name,'accountNumber',payment_config.account_number),
    subtotal::integer,fee,(quote->>'distance_km')::numeric,quote->>'basis',quote,total,coalesce(p_order->>'notes',''),
    nullif(p_order->>'preferred_delivery_date','')::date,
    case when src<>'Online' then nullif(p_order->>'redelivery_of_order_id','') end,
    day,case when counter_sale then now() end) returning * into saved;

  for item in select value from jsonb_array_elements(items) loop
    insert into public.order_items(order_id,product_id,quantity,unit_price_cents,line_total_cents,ownership,arrangement,
      unit_cost_snapshot_cents,product_name_snapshot)
    values(saved.id,item->>'product_id',(item->>'quantity')::integer,(item->>'unit_price_cents')::integer,
      (item->>'line_total_cents')::integer,ownership_type,arrangement_type,(item->>'unit_cost_snapshot_cents')::integer,
      item->>'product_name_snapshot');
    if ownership_type in ('lent','sold') then
      insert into public.inventory_movements(id,product_id,movement_type,quantity,reason,order_id,automatic,recorded_by,business_date)
      values(gen_random_uuid()::text,item->>'product_id','OUT',(item->>'quantity')::integer,
        case when counter_sale then 'Counter sale' else 'Stock allocated to order' end,saved.id,true,actor,day);
    end if;
    if ownership_type='lent' then
      insert into public.lent_assets(id,asset_type,model,customer_id,customer_name,gallon_label,quantity,status,notes)
      values('GAL-'||gen_random_uuid()::text,'Store-Owned Gallon',item->>'product_name_snapshot',customer.id,saved.customer_name,
        saved.gallon_label,(item->>'quantity')::integer,case when counter_sale then 'With Customer' else 'For Refill' end,
        'Order '||saved.id);
    end if;
  end loop;
  insert into public.payments(order_id,payment_method,amount_cents,status,reference_number,account_name_snapshot,
    account_number_snapshot,verified_by,verified_at,client_event_id)
  values(saved.id,method,total,pay_status,ref,payment_config.account_name,payment_config.account_number,
    case when pay_status='Paid' then actor end,case when pay_status='Paid' then now() end,'payment:'||saved.id);
  insert into public.audit_logs(actor_id,actor_name,actor_role,category,entity_type,entity_id,action,details)
  values(actor,coalesce(employee.full_name,saved.customer_name),coalesce(employee.role,'customer'),'Sales','order',saved.id,
    'order_recorded',jsonb_build_object('status',order_status,'total_cents',total));
  if src='Online' then
    select jsonb_agg(value - 'unit_cost_snapshot_cents' order by ordinality) into items
      from jsonb_array_elements(items) with ordinality;
  end if;
  answer := jsonb_build_object('order',to_jsonb(saved),'items',items);
  update aquabest_internal.command_results set result=answer
    where actor_id=actor and operation='record_order' and request_key=key;
  return answer;
end $$;

-- Existing online clients take the same guarded path during the transition.
create or replace function public.place_customer_order(p_order jsonb,p_items jsonb,p_payment jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if p_order->>'source' is distinct from 'Online' then raise exception 'Online order required' using errcode='42501'; end if;
  return public.record_order_v2(p_order,p_items,p_payment);
end $$;

create function public.record_stock_movement_v2(p_key text,p_product text,p_type text,p_quantity integer,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  employee public.employees%rowtype;
  previous aquabest_internal.command_results%rowtype;
  req jsonb := jsonb_build_array(p_product,p_type,p_quantity,p_reason);
  answer jsonb;
  movement public.inventory_movements%rowtype;
  current_quantity integer;
  change integer;
begin
  select * into employee from public.employees where auth_user_id=actor and status='active'
    and role in ('manager','owner') for share;
  if not found then raise exception 'Active supervisor required' using errcode='42501'; end if;
  if p_key is null or length(trim(p_key)) not between 1 and 128 or p_type is null or p_type not in ('IN','OUT','ADJUST')
      or p_quantity is null or p_quantity<0 or (p_type<>'ADJUST' and p_quantity=0) or nullif(trim(p_reason),'') is null then
    raise exception 'Enter a valid stock quantity and reason';
  end if;
  insert into aquabest_internal.command_results(actor_id,operation,request_key,request)
    values(actor,'stock_movement',p_key,req) on conflict do nothing;
  select * into strict previous from aquabest_internal.command_results
    where actor_id=actor and operation='stock_movement' and request_key=p_key for update;
  if previous.request is distinct from req then raise exception 'Stock request key already used with different details'; end if;
  if previous.result is not null then return previous.result; end if;
  select quantity into current_quantity from public.inventory where id=p_product for update;
  if not found then raise exception 'Stock item is unavailable'; end if;
  change := case p_type when 'ADJUST' then p_quantity-current_quantity when 'OUT' then -p_quantity else p_quantity end;
  if current_quantity::bigint+change not between 0 and 2147483647 then raise exception 'Insufficient stock or invalid balance'; end if;
  if change<>0 then
    update public.inventory set quantity=current_quantity+change,updated_at=now() where id=p_product;
    insert into public.inventory_movements(id,product_id,movement_type,quantity,reason,automatic,recorded_by,business_date)
    values(gen_random_uuid()::text,p_product,case when change>0 then 'IN' else 'OUT' end,abs(change),trim(p_reason),false,actor,
      (now() at time zone 'Asia/Manila')::date) returning * into movement;
  end if;
  insert into public.audit_logs(actor_id,actor_name,actor_role,category,entity_type,entity_id,action,details)
  values(actor,employee.full_name,employee.role,'Inventory','product',p_product,'stock_movement_recorded',
    jsonb_build_object('before',current_quantity,'after',current_quantity+change,'type',p_type,'reason',trim(p_reason)));
  answer := jsonb_build_object('movement',case when change<>0 then to_jsonb(movement) end,'quantity',current_quantity+change);
  update aquabest_internal.command_results set result=answer
    where actor_id=actor and operation='stock_movement' and request_key=p_key;
  return answer;
end $$;

revoke all on function public.quote_order_delivery(text,numeric,numeric), public.record_order_v2(jsonb,jsonb,jsonb),
  public.place_customer_order(jsonb,jsonb,jsonb), public.record_stock_movement_v2(text,text,text,integer,text) from public,anon,authenticated;
grant execute on function public.quote_order_delivery(text,numeric,numeric), public.record_order_v2(jsonb,jsonb,jsonb),
  public.place_customer_order(jsonb,jsonb,jsonb), public.record_stock_movement_v2(text,text,text,integer,text) to authenticated;

-- No legacy app route needs to mutate historical items directly.
drop policy if exists order_items_access on public.order_items;
drop policy if exists order_items_read_participants on public.order_items;
create policy order_items_read_participants on public.order_items for select to authenticated
  using (public.aquabest_role() in ('staff','manager','owner') or exists (
    select 1 from public.orders o join public.customers c on c.id=o.customer_id
    where o.id=order_items.order_id and c.auth_user_id=(select auth.uid())
  ));
drop policy if exists orders_insert_auth on public.orders;
drop policy if exists orders_customer_cancel_early on public.orders;
drop policy if exists payments_insert_access on public.payments;
revoke insert,update,delete on public.order_items from anon,authenticated;
revoke insert,delete on public.orders,public.payments from anon,authenticated;
revoke insert,update,delete on public.inventory,public.inventory_movements from anon,authenticated;

commit;
