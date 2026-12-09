begin;

create table public.bottle_units (
  id text primary key default ('AB-BTL-'||gen_random_uuid()::text),
  product_id text not null references public.products(id),
  label text not null,
  state text not null check (state in ('Available','With Customer','Returned','For Refill','Damaged','Lost','Sold')),
  holder_id uuid references public.customers(id),
  holder_name text not null default '',
  rack_label text not null default '',
  unit_cost_cents integer check (unit_cost_cents>=0),
  updated_at timestamptz not null default now(),
  check (state <> 'With Customer' or holder_id is not null)
);
create index bottle_units_holder on public.bottle_units(holder_id) where holder_id is not null;
create table public.bottle_unit_events (
  id bigint generated always as identity primary key,
  unit_id text not null references public.bottle_units(id),
  prior_state text,
  state text not null,
  holder_id uuid references public.customers(id),
  actor_id uuid not null references auth.users(id),
  happened_at timestamptz not null default now()
);
create index bottle_unit_event_history on public.bottle_unit_events(unit_id,id);
alter table public.bottle_units enable row level security;
alter table public.bottle_unit_events enable row level security;
revoke all on public.bottle_units,public.bottle_unit_events from public,anon,authenticated;
grant select on public.bottle_units,public.bottle_unit_events to authenticated;
create policy bottle_ops_read_units on public.bottle_units for select to authenticated using (
  public.aquabest_role() in ('manager','owner') or
  exists(select 1 from public.customers c where c.id=holder_id and c.active and c.auth_user_id=(select auth.uid()))
);
create policy bottle_ops_read_history on public.bottle_unit_events for select to authenticated using (
  public.aquabest_role() in ('manager','owner') or
  exists(select 1 from public.customers c where c.id=holder_id and c.active and c.auth_user_id=(select auth.uid()))
);

-- Registers an already-counted physical bottle. Inventory quantity changes use the stock/order commands.
create function public.register_bottle_unit_v2(p_id uuid,p_product text,p_state text,p_holder text,p_rack text)
returns public.bottle_units language plpgsql security definer set search_path='' as $$
declare
  employee public.employees%rowtype;
  customer public.customers%rowtype;
  product public.products%rowtype;
  saved public.bottle_units%rowtype;
  bottle_id text := 'AB-BTL-'||p_id::text;
  holder text := trim(coalesce(p_holder,''));
begin
  select * into employee from public.employees where auth_user_id=auth.uid() and status='active' and role in ('manager','owner') for share;
  if not found then raise exception 'Active supervisor required' using errcode='42501'; end if;
  if p_id is null or length(coalesce(p_rack,''))>100 then raise exception 'Invalid bottle registration'; end if;
  if holder<>'' then
    select * into strict customer from public.customers where active and lower(trim(concat_ws(' ',first_name,last_name,suffix)))=lower(holder);
  end if;
  if p_state='With Customer' and customer.id is null then raise exception 'Select a registered customer first'; end if;
  select * into strict product from public.products where id=p_product and active;
  insert into public.bottle_units(id,product_id,label,state,holder_id,holder_name,rack_label,unit_cost_cents)
    values(bottle_id,product.id,product.name,p_state,customer.id,holder,trim(coalesce(p_rack,'')),
      (select c.unit_cost_cents from aquabest_internal.product_costs c where c.product_id=product.id
        and c.ownership='sold' and c.starts_at<=now() order by starts_at desc limit 1))
    on conflict(id) do nothing returning * into saved;
  if not found then
    select * into strict saved from public.bottle_units where id=bottle_id;
    if saved.product_id<>p_product or saved.state<>p_state or saved.holder_id is distinct from customer.id or
        saved.rack_label<>trim(coalesce(p_rack,'')) then raise exception 'Bottle registration key already used'; end if;
    return saved;
  end if;
  insert into public.bottle_unit_events(unit_id,state,holder_id,actor_id)
    values(saved.id,saved.state,saved.holder_id,auth.uid());
  return saved;
end $$;

create function public.update_bottle_unit_v2(p_id text,p_expected text,p_state text)
returns public.bottle_units language plpgsql security definer set search_path='' as $$
declare
  employee public.employees%rowtype;
  previous public.bottle_units%rowtype;
  saved public.bottle_units%rowtype;
begin
  select * into employee from public.employees where auth_user_id=auth.uid() and status='active' and role in ('manager','owner') for share;
  if not found then raise exception 'Active supervisor required' using errcode='42501'; end if;
  select * into strict previous from public.bottle_units where id=p_id for update;
  if previous.state=p_state then return previous; end if;
  if previous.state is distinct from p_expected then raise exception 'Bottle status changed. Refresh before retrying'; end if;
  if not coalesce(case previous.state
    when 'Available' then p_state in ('For Refill','Damaged','Lost','Sold','With Customer')
    when 'With Customer' then p_state in ('Returned','Damaged','Lost','Sold')
    when 'Returned' then p_state in ('For Refill','Damaged','Available')
    when 'For Refill' then p_state in ('Available','Damaged','With Customer')
    when 'Damaged' then p_state in ('For Refill','Lost')
    else false end,false) then raise exception 'This custody transition requires a separate correction'; end if;
  if p_state='With Customer' and previous.holder_id is null then raise exception 'Assign this bottle to an identified customer first'; end if;
  update public.bottle_units set state=p_state,updated_at=now(),
    holder_id=case when p_state in ('Available','Sold') then null else holder_id end,
    holder_name=case when p_state in ('Available','Sold') then '' else holder_name end
    where id=p_id returning * into saved;
  insert into public.bottle_unit_events(unit_id,prior_state,state,holder_id,actor_id)
    values(saved.id,previous.state,saved.state,coalesce(saved.holder_id,previous.holder_id),auth.uid());
  return saved;
end $$;

revoke all on function public.register_bottle_unit_v2(uuid,text,text,text,text),public.update_bottle_unit_v2(text,text,text) from public,anon,authenticated;
grant execute on function public.register_bottle_unit_v2(uuid,text,text,text,text),public.update_bottle_unit_v2(text,text,text) to authenticated;

commit;
