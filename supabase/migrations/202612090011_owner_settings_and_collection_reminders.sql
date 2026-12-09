begin;

create function public.save_owner_station_settings(p_key text,p_value jsonb)
returns public.business_settings language plpgsql security definer set search_path='' as $$
declare
  owner_account public.employees%rowtype;
  saved public.business_settings%rowtype;
  pin jsonb;
  active_tariff aquabest_internal.delivery_tariffs%rowtype;
  max_distance numeric;
  free_distance numeric;
  price integer;
  basis text;
begin
  select * into owner_account from public.employees where auth_user_id=auth.uid() and role='owner' and status='active' for share;
  if not found then raise exception 'An active Owner account is required' using errcode='42501'; end if;
  if p_key is null or p_key not in ('operating_schedule','station_location','delivery_fee_config') or jsonb_typeof(p_value) is distinct from 'object' then
    raise exception 'Invalid station settings';
  end if;
  -- Serialize the station pin and fee edits even before either settings row exists.
  perform pg_advisory_xact_lock(2801549);
  if p_key='operating_schedule' then
    if coalesce(jsonb_typeof(p_value->'openDays'),'')<>'array' or jsonb_array_length(p_value->'openDays')<1
      or nullif(p_value->>'openTime','') is null or nullif(p_value->>'closeTime','') is null
      or (p_value->>'openTime')::time >= (p_value->>'closeTime')::time
      or exists(select 1 from jsonb_array_elements_text(p_value->'openDays') d where d !~ '^[0-6]$') then
      raise exception 'Enter operating days and valid opening and closing times';
    end if;
  elsif p_key='station_location' then
    if p_value->>'latitude' is null or p_value->>'longitude' is null
      or (p_value->>'latitude')::numeric not between -90 and 90 or (p_value->>'longitude')::numeric not between -180 and 180 then
      raise exception 'Choose a valid station pin';
    end if;
    select * into active_tariff from aquabest_internal.delivery_tariffs where starts_at<=now() order by starts_at desc limit 1;
    if found then
      insert into aquabest_internal.delivery_tariffs(starts_at,station_lat,station_lon,free_km,max_km,mode,rate_cents,approved_by)
      values(clock_timestamp(),(p_value->>'latitude')::numeric,(p_value->>'longitude')::numeric,
        active_tariff.free_km,active_tariff.max_km,active_tariff.mode,active_tariff.rate_cents,auth.uid());
    end if;
  else
    select setting_value into pin from public.business_settings where setting_key='station_location';
    if pin->>'latitude' is null or pin->>'longitude' is null then raise exception 'Save the station pin before publishing a tariff'; end if;
    max_distance := (p_value->>'max_service_radius_km')::numeric;
    free_distance := (p_value->>'free_delivery_radius_km')::numeric;
    basis := case when p_value->>'delivery_fee_enabled'='false' then 'free' else p_value->>'delivery_fee_mode' end;
    price := case basis when 'free' then 0 when 'flat' then (100*(p_value->>'delivery_flat_fee')::numeric)::integer
      when 'per_km' then (100*(p_value->>'delivery_rate_per_km')::numeric)::integer end;
    if max_distance is null or free_distance is null or max_distance not between free_distance and 100
      or free_distance < 0 or basis is null or basis not in ('free','flat','per_km') or price is null or price not between 0 and 100000 then
      raise exception 'Enter approved coverage, free radius and rate';
    end if;
    insert into aquabest_internal.delivery_tariffs(starts_at,station_lat,station_lon,free_km,max_km,mode,rate_cents,approved_by)
    values(clock_timestamp(),(pin->>'latitude')::numeric,(pin->>'longitude')::numeric,free_distance,max_distance,basis,price,auth.uid());
  end if;
  insert into public.business_settings(setting_key,setting_value,updated_by,updated_by_name,updated_at)
  values(p_key,p_value,auth.uid(),owner_account.full_name,now())
    on conflict(setting_key) do update set setting_value=excluded.setting_value,updated_by=excluded.updated_by,
      updated_by_name=excluded.updated_by_name,updated_at=excluded.updated_at returning * into saved;
  insert into public.audit_logs(actor_id,actor_name,actor_role,category,entity_type,entity_id,action,details)
  values(auth.uid(),owner_account.full_name,'owner','Settings','business_settings',p_key,'station_settings_saved',jsonb_build_object('setting',p_key));
  return saved;
end $$;
revoke all on function public.save_owner_station_settings(text,jsonb) from public,anon,authenticated;
grant execute on function public.save_owner_station_settings(text,jsonb) to authenticated;

-- In-app publication and recipient access are one committed event. External channels remain separate.
create function public.publish_collection_reminder(p_customer uuid,p_product text,p_qty integer,p_subject text,p_body text)
returns public.bottle_collection_tasks language plpgsql security definer set search_path='' as $$
declare
  supervisor public.employees%rowtype;
  customer public.customers%rowtype;
  saved public.bottle_collection_tasks%rowtype;
  name_value text;
begin
  select * into supervisor from public.employees where auth_user_id=auth.uid() and role in ('owner','manager') and status='active' for share;
  if not found then raise exception 'Active supervisor required' using errcode='42501'; end if;
  select * into customer from public.customers where id=p_customer and active and auth_user_id is not null for update;
  if not found then raise exception 'A linked customer account is required for portal reminders'; end if;
  if p_qty is null or p_qty<=0 or coalesce(length(trim(p_subject)),0) not between 1 and 160
    or coalesce(length(trim(p_body)),0) not between 1 and 1200 then raise exception 'Enter complete reminder information'; end if;
  select * into saved from public.bottle_collection_tasks where customer_id=customer.id and product_id=p_product
    and status in ('Reminder Sent','Customer Confirmed','Queued','In Progress','Partial Return')
    order by created_at desc limit 1 for update;
  if found then
    if saved.status='Reminder Sent' and saved.reminder_subject=p_subject and saved.reminder_message=p_body and saved.expected_qty=p_qty then
      return saved;
    end if;
    raise exception 'There is already an active collection request for this customer and product';
  end if;
  name_value := coalesce(nullif(trim(concat_ws(' ',customer.first_name,customer.last_name,customer.suffix)),''),'Customer');
  insert into public.bottle_collection_tasks(id,customer_id,customer_name,gallon_label,product_id,expected_qty,remaining_qty,
    reminder_subject,reminder_message,reminder_sent_at,reminder_sent_by,reminder_channel,reminder_status,status,created_by)
  values('REM-'||gen_random_uuid()::text,customer.id,name_value,coalesce(customer.gallon_label,''),p_product,p_qty,p_qty,
    p_subject,p_body,now(),supervisor.full_name,'in_app','sent','Reminder Sent',supervisor.full_name)
  returning * into saved;
  insert into public.audit_logs(actor_id,actor_name,actor_role,category,entity_type,entity_id,action,details)
    values(auth.uid(),supervisor.full_name,supervisor.role,'Operations','bottle_collection',saved.id,'reminder_published',
      jsonb_build_object('channel','in_app','expected_qty',p_qty));
  return saved;
end $$;

create function public.respond_collection_reminder(p_id text,p_reply text,p_window text,p_queue boolean default false)
returns public.bottle_collection_tasks language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  supervisor public.employees%rowtype;
  saved public.bottle_collection_tasks%rowtype;
  recipient boolean;
  actor_name text;
begin
  select * into supervisor from public.employees where auth_user_id=actor and role in ('manager','owner') and status='active';
  select * into strict saved from public.bottle_collection_tasks where id=p_id for update;
  select exists(select 1 from public.customers where id=saved.customer_id and auth_user_id=actor and active) into recipient;
  if actor is null or (supervisor.id is null and (not recipient or p_queue)) then
    raise exception 'Only the recipient or station supervisor may update this reminder' using errcode='42501';
  end if;
  actor_name := coalesce(supervisor.full_name,saved.customer_name);
  if p_queue then
    if saved.status='Queued' then return saved; end if;
    if saved.status <> 'Customer Confirmed' then raise exception 'Record the customer confirmation first'; end if;
    update public.bottle_collection_tasks set status='Queued',reminder_status='queued',updated_at=now()
      where id=saved.id returning * into saved;
  else
    if saved.status='Customer Confirmed' then return saved; end if;
    if saved.status <> 'Reminder Sent' or length(coalesce(p_reply,''))>500 or length(coalesce(p_window,''))>120 then
      raise exception 'This reminder is not awaiting confirmation';
    end if;
    update public.bottle_collection_tasks set status='Customer Confirmed',reminder_status='confirmed',
      customer_confirmed_at=now(),customer_confirmed_by=actor_name,customer_reply_note=coalesce(p_reply,''),
      preferred_pickup_window=coalesce(p_window,''),updated_at=now() where id=saved.id returning * into saved;
  end if;
  insert into public.audit_logs(actor_id,actor_name,actor_role,category,entity_type,entity_id,action,details)
    values(actor,actor_name,coalesce(supervisor.role,'customer'),'Operations','bottle_collection',saved.id,
      case when p_queue then 'collection_queued' else 'collection_confirmed' end,'{}');
  return saved;
end $$;

drop policy if exists bottle_collection_tasks_ops on public.bottle_collection_tasks;
create policy collection_portal_read on public.bottle_collection_tasks for select to authenticated using (
  public.aquabest_role() in ('manager','owner') or
  exists(select 1 from public.customers c where c.id=bottle_collection_tasks.customer_id and c.active and c.auth_user_id=(select auth.uid()))
);
revoke insert,update,delete on public.bottle_collection_tasks from anon,authenticated;
grant select on public.bottle_collection_tasks to authenticated;
revoke all on function public.publish_collection_reminder(uuid,text,integer,text,text),
  public.respond_collection_reminder(text,text,text,boolean) from public,anon,authenticated;
grant execute on function public.publish_collection_reminder(uuid,text,integer,text,text),
  public.respond_collection_reminder(text,text,text,boolean) to authenticated;

create or replace function public.verify_bottle_collection_return(
  p_task_id text,p_returned_qty integer,p_shortage_note text default '',
  p_event_id text default null,p_verified_by text default 'Manager'
) returns public.bottle_collection_tasks
language plpgsql security definer set search_path='' as $$
declare
  supervisor public.employees%rowtype;
  saved public.bottle_collection_tasks%rowtype;
  attempt aquabest_internal.command_results%rowtype;
  args jsonb := jsonb_build_array(p_task_id,p_returned_qty,p_shortage_note);
begin
  select * into supervisor from public.employees where auth_user_id=auth.uid() and role in ('owner','manager') and status='active' for share;
  if not found then raise exception 'Active supervisor required' using errcode='42501'; end if;
  if coalesce(length(p_event_id),0) not between 1 and 110 or p_returned_qty is null or p_returned_qty<0
    or length(coalesce(p_shortage_note,''))>500 then raise exception 'Enter a valid return count and reason'; end if;
  insert into aquabest_internal.command_results(actor_id,operation,request_key,request)
    values(auth.uid(),'bottle_return',p_event_id,args) on conflict do nothing;
  select * into strict attempt from aquabest_internal.command_results
    where actor_id=auth.uid() and operation='bottle_return' and request_key=p_event_id for update;
  if attempt.request is distinct from args then raise exception 'Return request already used'; end if;
  if attempt.result is not null then return jsonb_populate_record(null::public.bottle_collection_tasks,attempt.result); end if;
  select * into strict saved from public.bottle_collection_tasks where id=p_task_id for update;
  if saved.return_history @> jsonb_build_array(jsonb_build_object('eventId',p_event_id)) then
    raise exception 'This return was already recorded by another reviewer';
  end if;
  if saved.status not in ('Queued','In Progress','Partial Return') or p_returned_qty>saved.remaining_qty then
    raise exception 'Return exceeds the outstanding collection or the collection is closed';
  end if;
  if p_returned_qty>0 then
    perform public.record_stock_movement_v2('bottle-return:'||p_event_id,saved.product_id,'IN',
      p_returned_qty,'Verified return '||saved.id);
  end if;
  update public.bottle_collection_tasks set returned_qty=returned_qty+p_returned_qty,
    remaining_qty=remaining_qty-p_returned_qty,status=case when remaining_qty=p_returned_qty then 'Completed' else 'Partial Return' end,
    shortage_note=coalesce(nullif(trim(p_shortage_note),''),shortage_note),
    stock_in_event_id=p_event_id,verified_by=supervisor.full_name,verified_at=now(),updated_at=now(),
    return_history=return_history||jsonb_build_array(jsonb_build_object('eventId',p_event_id,'returnedQty',p_returned_qty,
      'remainingAfter',remaining_qty-p_returned_qty,'shortageNote',p_shortage_note,'verifiedBy',supervisor.full_name,'verifiedAt',now()))
    where id=saved.id returning * into saved;
  insert into public.audit_logs(actor_id,actor_name,actor_role,category,entity_type,entity_id,action,details)
    values(auth.uid(),supervisor.full_name,supervisor.role,'Operations','bottle_collection',saved.id,'bottle_return_verified',
      jsonb_build_object('returned_qty',p_returned_qty,'remaining_qty',saved.remaining_qty));
  update aquabest_internal.command_results set result=to_jsonb(saved)
    where actor_id=auth.uid() and operation='bottle_return' and request_key=p_event_id;
  return saved;
end $$;
revoke all on function public.verify_bottle_collection_return(text,integer,text,text,text) from public,anon,authenticated;
grant execute on function public.verify_bottle_collection_return(text,integer,text,text,text) to authenticated;

commit;
