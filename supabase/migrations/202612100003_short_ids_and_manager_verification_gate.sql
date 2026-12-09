begin;

-- ============================================================================
-- 1. HIGH-VALUE & ANTI-SPAM MANAGER VERIFICATION COLUMNS ON PUBLIC.ORDERS
-- ============================================================================

alter table public.orders
  add column if not exists requires_manager_verification boolean not null default false,
  add column if not exists manager_verification_status text not null default 'none'
    check (manager_verification_status in ('none', 'pending', 'approved', 'rejected')),
  add column if not exists manager_verification_reasons jsonb not null default '[]'::jsonb,
  add column if not exists manager_verified_by text not null default '',
  add column if not exists manager_verified_at timestamptz,
  add column if not exists manager_verification_note text not null default '';

create index if not exists orders_pending_manager_verification_idx
  on public.orders (manager_verification_status, created_at desc)
  where manager_verification_status = 'pending';

-- ============================================================================
-- 2. DEFAULT BUSINESS_SETTINGS ROW + EXTEND save_owner_station_settings
-- ============================================================================

insert into public.business_settings(setting_key, setting_value, updated_by_name)
values(
  'order_verification_rules',
  jsonb_build_object(
    'enabled', true,
    'high_value_threshold_php', 350,
    'max_items_per_order', 10,
    'rapid_order_window_minutes', 10,
    'rapid_order_max_count', 2
  ),
  'System Default'
)
on conflict(setting_key) do nothing;

create or replace function public.save_owner_station_settings(p_key text, p_value jsonb)
returns public.business_settings language plpgsql security definer set search_path = '' as $$
declare
  owner_account public.employees%rowtype;
  saved public.business_settings%rowtype;
  pin jsonb;
  active_tariff aquabest_internal.delivery_tariffs%rowtype;
  max_distance numeric;
  free_distance numeric;
  price integer;
  basis text;
  threshold_php integer;
  max_items integer;
  window_mins integer;
  rapid_max integer;
begin
  select * into owner_account from public.employees
    where auth_user_id = auth.uid() and role = 'owner' and status = 'active' for share;
  if not found then raise exception 'An active Owner account is required' using errcode = '42501'; end if;
  if p_key is null
      or p_key not in ('operating_schedule', 'station_location', 'delivery_fee_config', 'order_verification_rules')
      or jsonb_typeof(p_value) is distinct from 'object' then
    raise exception 'Invalid station settings';
  end if;

  perform pg_advisory_xact_lock(2801549);

  if p_key = 'operating_schedule' then
    if coalesce(jsonb_typeof(p_value->'openDays'), '') <> 'array' or jsonb_array_length(p_value->'openDays') < 1
      or nullif(p_value->>'openTime', '') is null or nullif(p_value->>'closeTime', '') is null
      or (p_value->>'openTime')::time >= (p_value->>'closeTime')::time
      or exists(select 1 from jsonb_array_elements_text(p_value->'openDays') d where d !~ '^[0-6]$') then
      raise exception 'Enter operating days and valid opening and closing times';
    end if;
  elsif p_key = 'station_location' then
    if p_value->>'latitude' is null or p_value->>'longitude' is null
      or (p_value->>'latitude')::numeric not between -90 and 90
      or (p_value->>'longitude')::numeric not between -180 and 180 then
      raise exception 'Choose a valid station pin';
    end if;
    select * into active_tariff from aquabest_internal.delivery_tariffs
      where starts_at <= now() order by starts_at desc limit 1;
    if found then
      insert into aquabest_internal.delivery_tariffs(starts_at, station_lat, station_lon, free_km, max_km, mode, rate_cents, approved_by)
      values(clock_timestamp(), (p_value->>'latitude')::numeric, (p_value->>'longitude')::numeric,
        active_tariff.free_km, active_tariff.max_km, active_tariff.mode, active_tariff.rate_cents, auth.uid());
    end if;
  elsif p_key = 'delivery_fee_config' then
    select setting_value into pin from public.business_settings where setting_key = 'station_location';
    if pin->>'latitude' is null or pin->>'longitude' is null then
      raise exception 'Save the station pin before publishing a tariff';
    end if;
    max_distance := (p_value->>'max_service_radius_km')::numeric;
    free_distance := (p_value->>'free_delivery_radius_km')::numeric;
    basis := case when p_value->>'delivery_fee_enabled' = 'false' then 'free' else p_value->>'delivery_fee_mode' end;
    price := case basis
      when 'free' then 0
      when 'flat' then (100 * (p_value->>'delivery_flat_fee')::numeric)::integer
      when 'per_km' then (100 * (p_value->>'delivery_rate_per_km')::numeric)::integer
    end;
    if max_distance is null or free_distance is null or max_distance not between free_distance and 100
      or free_distance < 0 or basis is null or basis not in ('free', 'flat', 'per_km')
      or price is null or price not between 0 and 100000 then
      raise exception 'Enter approved coverage, free radius and rate';
    end if;
    insert into aquabest_internal.delivery_tariffs(starts_at, station_lat, station_lon, free_km, max_km, mode, rate_cents, approved_by)
    values(clock_timestamp(), (pin->>'latitude')::numeric, (pin->>'longitude')::numeric,
      free_distance, max_distance, basis, price, auth.uid());
  else
    -- order_verification_rules
    threshold_php := coalesce((p_value->>'high_value_threshold_php')::integer, 350);
    max_items := coalesce((p_value->>'max_items_per_order')::integer, 10);
    window_mins := coalesce((p_value->>'rapid_order_window_minutes')::integer, 10);
    rapid_max := coalesce((p_value->>'rapid_order_max_count')::integer, 2);
    if threshold_php not between 50 and 100000
      or max_items not between 2 and 200
      or window_mins not between 1 and 180
      or rapid_max not between 1 and 20 then
      raise exception 'Enter valid high-value and anti-spam verification thresholds';
    end if;
  end if;

  insert into public.business_settings(setting_key, setting_value, updated_by, updated_by_name, updated_at)
  values(p_key, p_value, auth.uid(), owner_account.full_name, now())
    on conflict(setting_key) do update set
      setting_value = excluded.setting_value,
      updated_by = excluded.updated_by,
      updated_by_name = excluded.updated_by_name,
      updated_at = excluded.updated_at
    returning * into saved;

  insert into public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
  values(auth.uid(), owner_account.full_name, 'owner', 'Settings', 'business_settings', p_key,
    'station_settings_saved', jsonb_build_object('setting', p_key, 'value', p_value));

  return saved;
end $$;

-- ============================================================================
-- 3. MANAGER / ADMIN APPROVE & REJECT RPC FOR FLAGGED HIGH-VALUE / SPAM ORDERS
-- ============================================================================

create or replace function public.review_flagged_order_verification(
  p_order_id text,
  p_decision text,
  p_reason text default ''
)
returns public.orders language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  operator public.employees%rowtype;
  saved public.orders%rowtype;
  clean_decision text := lower(btrim(coalesce(p_decision, '')));
  clean_reason text := btrim(coalesce(p_reason, ''));
  tag text;
begin
  select * into operator from public.employees
    where auth_user_id = actor and status = 'active' and role in ('manager', 'owner') for share;
  if not found then raise exception 'Active Manager or Owner account required' using errcode = '42501'; end if;

  if clean_decision not in ('approve', 'reject') then
    raise exception 'Decision must be approve or reject';
  end if;
  if clean_decision = 'reject' and (clean_reason = '' or length(clean_reason) > 300) then
    raise exception 'Enter a rejection reason (1–300 characters)';
  end if;

  select * into strict saved from public.orders where id = p_order_id for update;
  if saved.status in ('Delivered', 'Picked Up', 'Completed') then
    raise exception 'Completed orders cannot be modified by verification review';
  end if;

  if clean_decision = 'approve' then
    tag := '[Manager Verification Approved by ' || operator.full_name
      || case when clean_reason <> '' then ': ' || clean_reason else '' end || ']';
    update public.orders
      set requires_manager_verification = true,
          manager_verification_status = 'approved',
          manager_verified_by = operator.full_name,
          manager_verified_at = now(),
          manager_verification_note = clean_reason,
          status = case when status = 'Pending Confirmation' then 'Confirmed' else status end,
          notes = coalesce(nullif(notes, '') || ' | ', '') || tag,
          updated_at = now()
      where id = saved.id
      returning * into saved;

    insert into public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
      values(actor, operator.full_name, operator.role, 'Operations', 'order', saved.id, 'manager_verification_approved',
        jsonb_build_object('note', clean_reason, 'next_status', saved.status));
  else
    tag := '[Manager Verification Rejected by ' || operator.full_name || ': ' || clean_reason || ']';
    if saved.ownership = 'lent' then
      update public.lent_assets
        set status = 'Available', customer_id = null, customer_name = '', gallon_label = '', updated_at = now()
        where notes = 'Order ' || saved.id and status = 'For Refill' and asset_type = 'Store-Owned Gallon';
    end if;

    update public.orders
      set requires_manager_verification = true,
          manager_verification_status = 'rejected',
          manager_verified_by = operator.full_name,
          manager_verified_at = now(),
          manager_verification_note = clean_reason,
          status = 'Cancelled',
          cancel_reason = 'Rejected during Manager Verification: ' || clean_reason,
          cancelled_by = operator.full_name,
          cancelled_at = now(),
          actual_cash_collected_cents = 0,
          notes = coalesce(nullif(notes, '') || ' | ', '') || tag,
          updated_at = now()
      where id = saved.id
      returning * into saved;

    insert into public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
      values(actor, operator.full_name, operator.role, 'Operations', 'order', saved.id, 'manager_verification_rejected',
        jsonb_build_object('reason', clean_reason, 'next_status', 'Cancelled'));
  end if;

  return saved;
end $$;

-- ============================================================================
-- 4. UNIFORM 6-DIGIT BOTTLE ID HELPER FOR SERVER-GENERATED SERIALIZED UNITS
-- ============================================================================

create or replace function public.generate_short_six_digit_code()
returns text language sql volatile set search_path = '' as $$
  select lpad((100000 + floor(random() * 900000)::integer)::text, 6, '0');
$$;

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
  bottle_id text := 'AB-BTL-' || lpad((100000 + abs(hashtext(coalesce(p_id::text, gen_random_uuid()::text))) % 900000)::text, 6, '0');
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

revoke all on function
  public.save_owner_station_settings(text, jsonb),
  public.review_flagged_order_verification(text, text, text),
  public.generate_short_six_digit_code(),
  public.register_bottle_unit_v3(uuid, text, text, text, text, text, text, text, integer, integer, integer)
from public, anon, authenticated;

grant execute on function
  public.save_owner_station_settings(text, jsonb),
  public.review_flagged_order_verification(text, text, text),
  public.generate_short_six_digit_code(),
  public.register_bottle_unit_v3(uuid, text, text, text, text, text, text, text, integer, integer, integer)
to authenticated;

notify pgrst, 'reload schema';
commit;
