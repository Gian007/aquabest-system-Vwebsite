begin;

-- ============================================================================
-- 1. DECOUPLED PHYSICAL CONTAINER COLUMNS + STOCK ORIGIN + CONDITION / LIFESPAN
-- ============================================================================

alter table public.bottle_units
  add column if not exists container_type text not null default '5gal_round',
  add column if not exists stock_origin text not null default 'second_hand'
    check (stock_origin in ('new', 'second_hand')),
  add column if not exists condition text not null default 'Good'
    check (condition in ('Good', 'Fair', 'Needs Check', 'Damaged')),
  add column if not exists acquired_year integer
    check (acquired_year is null or acquired_year between 2015 and 2100),
  add column if not exists lifespan_years integer not null default 3
    check (lifespan_years between 1 and 15),
  add column if not exists cycle_count integer not null default 1
    check (cycle_count >= 0),
  add column if not exists issued_at timestamptz,
  add column if not exists last_change_reason text not null default '';

alter table public.inventory_movements
  add column if not exists container_type text,
  add column if not exists stock_origin text
    check (stock_origin is null or stock_origin in ('new', 'second_hand')),
  add column if not exists bottle_condition text
    check (bottle_condition is null or bottle_condition in ('Good', 'Fair', 'Needs Check', 'Damaged')),
  add column if not exists acquired_year integer
    check (acquired_year is null or acquired_year between 2015 and 2100),
  add column if not exists cycle_count integer
    check (cycle_count is null or cycle_count >= 0),
  add column if not exists lifespan_years integer
    check (lifespan_years is null or lifespan_years between 1 and 15);

-- Backfill physical container_type from existing product_id/label without losing water-type product FKs
update public.bottle_units
  set container_type = case
    when lower(coalesce(product_id, '') || ' ' || coalesce(label, '')) like '%slim%' then '5gal_slim'
    when lower(coalesce(product_id, '') || ' ' || coalesce(label, '')) like '%commercial%'
      or lower(coalesce(product_id, '') || ' ' || coalesce(label, '')) like '%ayala%' then '5gal_commercial'
    when lower(coalesce(product_id, '') || ' ' || coalesce(label, '')) like '%1l%' then '1l_bottle'
    when lower(coalesce(product_id, '') || ' ' || coalesce(label, '')) like '%500ml%' then '500ml_bottle'
    when lower(coalesce(product_id, '') || ' ' || coalesce(label, '')) like '%350ml%' then '350ml_bottle'
    else '5gal_round'
  end
where container_type is null or container_type = '5gal_round';

create index if not exists bottle_units_borrow_priority_idx
  on public.bottle_units (container_type, stock_origin, condition, state, cycle_count)
  where state in ('Available', 'Returned');

-- ============================================================================
-- 2. REGISTER BOTTLE UNIT V3 (DECOUPLED CONTAINER + ORIGIN + CONDITION + LIFESPAN)
-- ============================================================================

create or replace function public.register_bottle_unit_v3(
  p_id uuid,
  p_product text,
  p_container_type text default '5gal_round',
  p_state text default 'Available',
  p_holder text default '',
  p_rack text default 'Station Rack',
  p_stock_origin text default 'second_hand',
  p_condition text default 'Good',
  p_acquired_year integer default null,
  p_lifespan_years integer default 3,
  p_cycle_count integer default 0
)
returns public.bottle_units language plpgsql security definer set search_path = '' as $$
declare
  employee public.employees%rowtype;
  customer public.customers%rowtype;
  product public.products%rowtype;
  saved public.bottle_units%rowtype;
  bottle_id text := 'AB-BTL-' || p_id::text;
  holder text := trim(coalesce(p_holder, ''));
  clean_origin text := case when lower(coalesce(p_stock_origin, '')) = 'new' then 'new' else 'second_hand' end;
  clean_condition text := case
    when p_condition in ('Good', 'Fair', 'Needs Check', 'Damaged') then p_condition
    else 'Good'
  end;
  clean_container text := coalesce(nullif(trim(p_container_type), ''), '5gal_round');
  container_label text := case clean_container
    when '5gal_slim' then '5-Gallon Slim Container'
    when '5gal_commercial' then '5-Gallon Commercial Container'
    when '1l_bottle' then '1 Liter Bottle'
    when '500ml_bottle' then '500 ml Bottle'
    when '350ml_bottle' then '350 ml Bottle'
    else '5-Gallon Round Container'
  end;
  clean_year integer := coalesce(p_acquired_year, extract(year from (now() at time zone 'Asia/Manila'))::integer);
  clean_lifespan integer := greatest(1, least(15, coalesce(p_lifespan_years, 3)));
  clean_cycles integer := greatest(0, coalesce(p_cycle_count, 0));
begin
  select * into employee from public.employees
    where auth_user_id = auth.uid() and status = 'active' and role in ('manager', 'owner') for share;
  if not found then raise exception 'Active supervisor required' using errcode = '42501'; end if;
  if p_id is null or length(coalesce(p_rack, '')) > 100 then raise exception 'Invalid bottle registration'; end if;
  if holder <> '' then
    select * into strict customer from public.customers
      where active and lower(trim(concat_ws(' ', first_name, last_name, suffix))) = lower(holder);
  end if;
  if p_state = 'With Customer' and customer.id is null then
    raise exception 'Select a registered customer first';
  end if;
  select * into strict product from public.products where id = p_product and active;

  insert into public.bottle_units(
    id, product_id, container_type, label, stock_origin, condition,
    acquired_year, lifespan_years, cycle_count, state, holder_id, holder_name,
    rack_label, unit_cost_cents, issued_at
  )
  values(
    bottle_id, product.id, clean_container, container_label, clean_origin, clean_condition,
    clean_year, clean_lifespan, clean_cycles, p_state, customer.id, holder,
    coalesce(nullif(trim(p_rack), ''), 'Station Rack'),
    (select c.unit_cost_cents from aquabest_internal.product_costs c
      where c.product_id = product.id and c.ownership = 'sold' and c.starts_at <= now()
      order by starts_at desc limit 1),
    case when p_state = 'With Customer' then now() else null end
  )
  on conflict(id) do nothing returning * into saved;

  if not found then
    select * into strict saved from public.bottle_units where id = bottle_id;
    return saved;
  end if;

  insert into public.bottle_unit_events(unit_id, state, holder_id, actor_id, note)
    values(
      saved.id, saved.state, saved.holder_id, auth.uid(),
      'Registered (' || case when clean_origin = 'second_hand' then 'Second-Hand' else 'New' end
        || ', ' || clean_condition || ', Yr ' || clean_year || ', ' || clean_cycles || ' cycles)'
    );

  insert into public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
    values(
      auth.uid(), employee.full_name, employee.role, 'Inventory', 'bottle_unit', saved.id, 'bottle_unit_registered',
      jsonb_build_object(
        'container_type', clean_container, 'stock_origin', clean_origin,
        'condition', clean_condition, 'acquired_year', clean_year,
        'lifespan_years', clean_lifespan, 'cycle_count', clean_cycles
      )
    );

  return saved;
end $$;

-- ============================================================================
-- 3. UPDATE BOTTLE CONDITION RPC (SUPERVISOR / STAFF SAFE PATH)
-- ============================================================================

create or replace function public.update_bottle_condition(p_id text, p_condition text)
returns public.bottle_units language plpgsql security definer set search_path = '' as $$
declare
  employee public.employees%rowtype;
  previous public.bottle_units%rowtype;
  saved public.bottle_units%rowtype;
begin
  select * into employee from public.employees
    where auth_user_id = auth.uid() and status = 'active' and role in ('staff', 'manager', 'owner') for share;
  if not found then raise exception 'Active employee required' using errcode = '42501'; end if;
  if p_condition not in ('Good', 'Fair', 'Needs Check', 'Damaged') then
    raise exception 'Unsupported bottle condition';
  end if;

  select * into strict previous from public.bottle_units where id = p_id for update;
  update public.bottle_units
    set condition = p_condition,
        state = case when p_condition = 'Damaged' and state = 'Available' then 'Damaged' else state end,
        updated_at = now()
    where id = p_id
    returning * into saved;

  insert into public.bottle_unit_events(unit_id, prior_state, state, holder_id, actor_id, note)
    values(saved.id, previous.state, saved.state, saved.holder_id, auth.uid(),
      'Condition updated: ' || coalesce(previous.condition, 'Good') || ' -> ' || p_condition);

  insert into public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
    values(auth.uid(), employee.full_name, employee.role, 'Inventory', 'bottle_unit', saved.id, 'bottle_condition_updated',
      jsonb_build_object('before', previous.condition, 'after', p_condition));

  return saved;
end $$;

-- ============================================================================
-- 4. STOCK MOVEMENT V3: NEW (DEFERRED IDs) VS. SECOND-HAND (CONDITION & LIFESPAN)
-- ============================================================================

create or replace function public.record_stock_movement_v3(
  p_key text,
  p_product text,
  p_type text,
  p_quantity integer,
  p_reason text,
  p_container_type text default null,
  p_stock_origin text default null,
  p_bottle_condition text default null,
  p_acquired_year integer default null,
  p_cycle_count integer default null,
  p_lifespan_years integer default null,
  p_rack_label text default 'Station Rack'
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  employee public.employees%rowtype;
  previous aquabest_internal.command_results%rowtype;
  req jsonb := jsonb_build_array(
    p_product, p_type, p_quantity, p_reason, p_container_type,
    p_stock_origin, p_bottle_condition, p_acquired_year, p_cycle_count, p_lifespan_years
  );
  answer jsonb;
  movement public.inventory_movements%rowtype;
  current_quantity integer;
  change integer;
  clean_origin text := case
    when lower(coalesce(p_stock_origin, '')) = 'new' then 'new'
    when lower(coalesce(p_stock_origin, '')) = 'second_hand' then 'second_hand'
    else null
  end;
  clean_condition text := case
    when p_bottle_condition in ('Good', 'Fair', 'Needs Check', 'Damaged') then p_bottle_condition
    when clean_origin = 'second_hand' then 'Good'
    else null
  end;
  clean_container text := coalesce(nullif(trim(p_container_type), ''), '5gal_round');
  container_label text := case clean_container
    when '5gal_slim' then '5-Gallon Slim Container'
    when '5gal_commercial' then '5-Gallon Commercial Container'
    when '1l_bottle' then '1 Liter Bottle'
    when '500ml_bottle' then '500 ml Bottle'
    when '350ml_bottle' then '350 ml Bottle'
    else '5-Gallon Round Container'
  end;
  clean_year integer := coalesce(p_acquired_year, extract(year from (now() at time zone 'Asia/Manila'))::integer - 1);
  clean_cycles integer := greatest(0, coalesce(p_cycle_count, 0));
  clean_lifespan integer := greatest(1, least(15, coalesce(p_lifespan_years, 3)));
  initial_unit_state text;
  unit_cost integer;
  created_ids text[] := array[]::text[];
  new_unit_id text;
  idx integer;
begin
  select * into employee from public.employees where auth_user_id = actor and status = 'active'
    and role in ('manager', 'owner') for share;
  if not found then raise exception 'Active supervisor required' using errcode = '42501'; end if;
  if p_key is null or length(trim(p_key)) not between 1 and 128 or p_type is null or p_type not in ('IN', 'OUT', 'ADJUST')
      or p_quantity is null or p_quantity < 0 or (p_type <> 'ADJUST' and p_quantity = 0) or nullif(trim(p_reason), '') is null then
    raise exception 'Enter a valid stock quantity and reason';
  end if;

  insert into aquabest_internal.command_results(actor_id, operation, request_key, request)
    values(actor, 'stock_movement_v3', p_key, req) on conflict do nothing;
  select * into strict previous from aquabest_internal.command_results
    where actor_id = actor and operation = 'stock_movement_v3' and request_key = p_key for update;
  if previous.request is distinct from req then raise exception 'Stock request key already used with different details'; end if;
  if previous.result is not null then return previous.result; end if;

  select quantity into current_quantity from public.inventory where id = p_product for update;
  if not found then raise exception 'Stock item is unavailable'; end if;
  change := case p_type when 'ADJUST' then p_quantity - current_quantity when 'OUT' then -p_quantity else p_quantity end;
  if current_quantity::bigint + change not between 0 and 2147483647 then
    raise exception 'Insufficient stock or invalid balance';
  end if;

  if change <> 0 then
    update public.inventory set quantity = current_quantity + change, updated_at = now() where id = p_product;
    insert into public.inventory_movements(
      id, product_id, container_type, stock_origin, bottle_condition, acquired_year,
      cycle_count, lifespan_years, movement_type, quantity, reason, automatic, recorded_by, business_date
    )
    values(
      gen_random_uuid()::text, p_product, clean_container, clean_origin, clean_condition,
      case when clean_origin = 'second_hand' then clean_year else null end,
      case when clean_origin = 'second_hand' then clean_cycles else null end,
      case when clean_origin = 'second_hand' then clean_lifespan else null end,
      case when change > 0 then 'IN' else 'OUT' end, abs(change), trim(p_reason), false, actor,
      (now() at time zone 'Asia/Manila')::date
    ) returning * into movement;
  end if;

  -- Register serialized bottle_units ONLY for reusable Second-Hand IN stock;
  -- Untouched NEW stock stays pooled without premature Bottle IDs until issued.
  if change > 0 and clean_origin = 'second_hand' and clean_container in ('5gal_round', '5gal_slim', '5gal_commercial') then
    initial_unit_state := case
      when clean_condition = 'Damaged' then 'Damaged'
      when clean_condition = 'Needs Check' then 'For Refill'
      else 'Available'
    end;
    select c.unit_cost_cents into unit_cost from aquabest_internal.product_costs c
      where c.product_id = p_product and c.ownership = 'sold' and c.starts_at <= now()
      order by c.starts_at desc limit 1;

    for idx in 1..least(change, 50) loop
      new_unit_id := 'AB-BTL-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
      insert into public.bottle_units(
        id, product_id, container_type, label, stock_origin, condition,
        acquired_year, lifespan_years, cycle_count, state, rack_label, unit_cost_cents
      )
      values(
        new_unit_id, p_product, clean_container, container_label, 'second_hand', clean_condition,
        clean_year, clean_lifespan, clean_cycles, initial_unit_state,
        coalesce(nullif(trim(p_rack_label), ''), 'Station Rack'), unit_cost
      );
      insert into public.bottle_unit_events(unit_id, state, actor_id, note)
        values(new_unit_id, initial_unit_state, actor,
          'Second-Hand stock-in (' || clean_condition || ', Yr ' || clean_year || ', ' || clean_cycles || ' cycles): ' || trim(p_reason));
      created_ids := array_append(created_ids, new_unit_id);
    end loop;
  end if;

  insert into public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
    values(
      actor, employee.full_name, employee.role, 'Inventory', 'product', p_product, 'stock_movement_recorded',
      jsonb_build_object(
        'before', current_quantity, 'after', current_quantity + change, 'type', p_type,
        'container_type', clean_container, 'stock_origin', clean_origin,
        'bottle_condition', clean_condition, 'acquired_year', clean_year,
        'cycle_count', clean_cycles, 'lifespan_years', clean_lifespan,
        'created_bottle_ids', to_jsonb(created_ids), 'reason', trim(p_reason)
      )
    );

  answer := jsonb_build_object(
    'movement', case when change <> 0 then to_jsonb(movement) end,
    'quantity', current_quantity + change,
    'created_bottle_ids', to_jsonb(created_ids)
  );
  update aquabest_internal.command_results set result = answer
    where actor_id = actor and operation = 'stock_movement_v3' and request_key = p_key;
  return answer;
end $$;

-- ============================================================================
-- 5. BORROW ALLOCATION RPC: PRIORITIZE SECOND-HAND (GOOD -> FAIR) BEFORE NEW
-- ============================================================================

create or replace function public.allocate_borrow_bottle_units(
  p_order_id text,
  p_container_type text default '5gal_round',
  p_qty integer default 1
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  ord public.orders%rowtype;
  clean_container text := coalesce(nullif(trim(p_container_type), ''), '5gal_round');
  fallback_product text := case clean_container
    when '5gal_slim' then 'purified_slim5'
    when '5gal_commercial' then 'ayala_commercial5'
    else 'purified_round5'
  end;
  container_label text := case clean_container
    when '5gal_slim' then '5-Gallon Slim Container'
    when '5gal_commercial' then '5-Gallon Commercial Container'
    else '5-Gallon Round Container'
  end;
  picked_ids text[] := array[]::text[];
  candidate public.bottle_units%rowtype;
  needed integer := greatest(1, least(50, coalesce(p_qty, 1)));
  remaining integer;
  new_id text;
  idx integer;
begin
  if actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into strict ord from public.orders where id = p_order_id for update;
  if ord.ownership <> 'lent' then
    return jsonb_build_object('order_id', ord.id, 'assigned_bottle_ids', coalesce(ord.assigned_bottle_ids, '[]'::jsonb));
  end if;

  -- Priority 1: Existing / Second-Hand containers in Good -> Fair condition (fewest cycles first)
  for candidate in
    select * from public.bottle_units
    where state in ('Available', 'Returned')
      and condition in ('Good', 'Fair')
      and container_type in (clean_container, '5gal_round', '5gal_slim', '5gal_commercial')
    order by
      case when stock_origin = 'second_hand' then 0 else 1 end asc,
      case when condition = 'Good' then 0 else 1 end asc,
      case when container_type = clean_container then 0 else 1 end asc,
      coalesce(cycle_count, 0) asc,
      id asc
    limit needed
    for update skip locked
  loop
    update public.bottle_units
      set state = case when ord.customer_id is not null then 'With Customer' else 'For Refill' end,
          holder_id = coalesce(ord.customer_id, holder_id),
          holder_name = case when ord.customer_name <> '' then ord.customer_name else holder_name end,
          cycle_count = coalesce(cycle_count, 0) + 1,
          issued_at = now(),
          updated_at = now()
      where id = candidate.id;

    insert into public.bottle_unit_events(unit_id, order_id, prior_state, state, holder_id, actor_id, note)
      values(candidate.id, ord.id, candidate.state,
        case when ord.customer_id is not null then 'With Customer' else 'For Refill' end,
        ord.customer_id, actor,
        'Allocated (' || candidate.stock_origin || ', ' || candidate.condition || ') for ' || ord.id);

    picked_ids := array_append(picked_ids, candidate.id);
  end loop;

  -- Priority 2: Only if no eligible Second-Hand containers remain, activate fresh IDs from New Stock on issuance
  remaining := needed - coalesce(array_length(picked_ids, 1), 0);
  if remaining > 0 then
    for idx in 1..remaining loop
      new_id := 'AB-BTL-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
      insert into public.bottle_units(
        id, product_id, container_type, label, stock_origin, condition,
        acquired_year, lifespan_years, cycle_count, state, holder_id, holder_name,
        rack_label, issued_at
      )
      values(
        new_id, fallback_product, clean_container, container_label, 'new', 'Good',
        extract(year from (now() at time zone 'Asia/Manila'))::integer, 3, 1,
        case when ord.customer_id is not null then 'With Customer' else 'For Refill' end,
        ord.customer_id, coalesce(ord.customer_name, ''), 'Activated from New Stock', now()
      );
      insert into public.bottle_unit_events(unit_id, order_id, prior_state, state, holder_id, actor_id, note)
        values(new_id, ord.id, 'New Stock Pool',
          case when ord.customer_id is not null then 'With Customer' else 'For Refill' end,
          ord.customer_id, actor, 'Activated fresh Unique Bottle ID from New Stock on issuance');
      picked_ids := array_append(picked_ids, new_id);
    end loop;
  end if;

  update public.orders
    set assigned_bottle_ids = to_jsonb(picked_ids),
        updated_at = now()
    where id = ord.id;

  return jsonb_build_object('order_id', ord.id, 'assigned_bottle_ids', to_jsonb(picked_ids));
end $$;

-- ============================================================================
-- 6. UPGRADE replace_order_bottle_unit TO TRACK CONDITION + NEW-STOCK ACTIVATION
-- ============================================================================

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
  old_next_condition text := case
    when safe_old_state = 'Damaged' or lower(clean_reason) like '%damage%' or lower(clean_reason) like '%crack%' then 'Damaged'
    when lower(clean_reason) like '%unsuitable%' or lower(clean_reason) like '%needs check%' or lower(clean_reason) like '%seal%' or lower(clean_reason) like '%cap%' then 'Needs Check'
    else null
  end;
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
    'oldNextCondition', old_next_condition,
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
          condition = coalesce(old_next_condition, condition),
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
      values(clean_new, ord.id, 'Available', case when ord.customer_id is not null then 'With Customer' else 'For Refill' end,
        ord.customer_id, actor, 'Replacement bottle assigned: ' || clean_reason);
  else
    -- If replacement ID was freshly activated from untouched New Stock, create its bottle_units record on issuance
    insert into public.bottle_units(
      id, product_id, container_type, label, stock_origin, condition,
      acquired_year, lifespan_years, cycle_count, state, holder_id, holder_name,
      rack_label, issued_at
    )
    values(
      clean_new, 'purified_round5', '5gal_round', '5-Gallon Round Container', 'new', 'Good',
      extract(year from (now() at time zone 'Asia/Manila'))::integer, 3, 1,
      case when ord.customer_id is not null then 'With Customer' else 'For Refill' end,
      ord.customer_id, coalesce(ord.customer_name, ''), 'Activated from New Stock', now()
    )
    on conflict(id) do nothing;
    insert into public.bottle_unit_events(unit_id, order_id, prior_state, state, holder_id, actor_id, note)
      values(clean_new, ord.id, 'New Stock Pool', case when ord.customer_id is not null then 'With Customer' else 'For Refill' end,
        ord.customer_id, actor, 'Activated fresh replacement ID from New Stock: ' || clean_reason);
  end if;

  insert into public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
    values(actor, operator.full_name, operator.role, 'Inventory', 'order', ord.id, 'bottle_changed', change_entry);

  return jsonb_build_object('order_id', ord.id, 'assigned_bottle_ids', to_jsonb(coalesce(next_ids, array[clean_new])), 'change', change_entry);
end $$;

revoke all on function
  public.register_bottle_unit_v3(uuid, text, text, text, text, text, text, text, integer, integer, integer),
  public.update_bottle_condition(text, text),
  public.record_stock_movement_v3(text, text, text, integer, text, text, text, text, integer, integer, integer, text),
  public.allocate_borrow_bottle_units(text, text, integer),
  public.replace_order_bottle_unit(text, text, text, text, text)
from public, anon, authenticated;

grant execute on function
  public.register_bottle_unit_v3(uuid, text, text, text, text, text, text, text, integer, integer, integer),
  public.update_bottle_condition(text, text),
  public.record_stock_movement_v3(text, text, text, integer, text, text, text, text, integer, integer, integer, text),
  public.allocate_borrow_bottle_units(text, text, integer),
  public.replace_order_bottle_unit(text, text, text, text, text)
to authenticated;

notify pgrst, 'reload schema';
commit;
