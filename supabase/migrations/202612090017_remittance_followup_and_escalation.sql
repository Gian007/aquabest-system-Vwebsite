begin;

alter table public.cash_remittances
  drop constraint if exists cash_remittances_status_check,
  add constraint cash_remittances_status_check
    check (status in ('Pending','Verified','Discrepancy','Correction Requested','Rejected','Escalated')),
  add column owner_review_required boolean not null default false,
  add column followup_note text not null default '';

create function public.record_remittance_followup(p_id uuid,p_expected_status text,p_action text,p_reason text)
returns public.cash_remittances language plpgsql security definer set search_path='' as $$
declare
  operator public.employees%rowtype;
  saved public.cash_remittances%rowtype;
  trimmed_reason text := btrim(coalesce(p_reason,''));
  previous_status text;
  next_status text;
begin
  select * into operator from public.employees where auth_user_id=auth.uid()
    and status='active' and role in ('staff','manager','owner') for share;
  if not found then raise exception 'Active employee required' using errcode='42501'; end if;
  if length(trimmed_reason) not between 1 and 500 then raise exception 'Enter a reason up to 500 characters'; end if;
  select * into saved from public.cash_remittances where id=p_id and submitted_by is not null
    and trip_id is not null and (operator.role<>'staff' or submitted_by=auth.uid()) for update;
  if not found then raise exception 'This handover is unavailable' using errcode='42501'; end if;
  if saved.status is distinct from p_expected_status then raise exception 'Handover changed. Reload before responding'; end if;
  if saved.status='Verified' then raise exception 'Verified handovers require a separate financial adjustment'; end if;
  previous_status:=saved.status;

  if operator.role='staff' then
    case p_action
      when 'report' then
        if saved.status not in ('Pending','Discrepancy','Escalated') then raise exception 'Respond using the correction action'; end if;
        next_status:=case when saved.owner_review_required then 'Escalated' else 'Discrepancy' end;
      when 'respond' then
        if saved.status not in ('Correction Requested','Rejected') then raise exception 'No correction has been requested'; end if;
        next_status:=case when saved.owner_review_required then 'Escalated' else 'Pending' end;
      else raise exception 'Staff may submit a discrepancy or correction response' using errcode='42501';
    end case;
  else
    if saved.submitted_by=auth.uid() then raise exception 'Independent review of a shared handover is required' using errcode='42501'; end if;
    if saved.owner_review_required and operator.role<>'owner' and p_action<>'findings' then
      raise exception 'Only the Owner can decide an escalated handover' using errcode='42501';
    end if;
    case p_action
      when 'findings' then next_status:=saved.status;
      when 'request_correction' then next_status:='Correction Requested';
      when 'reject' then next_status:='Rejected';
      when 'escalate' then
        if saved.status<>'Discrepancy' then raise exception 'Record the discrepancy before escalating'; end if;
        next_status:='Escalated';
      else raise exception 'Choose an authorized handover review';
    end case;
  end if;

  if saved.followup_note=trimmed_reason and saved.status=next_status and exists (
    select 1 from public.audit_logs where entity_type='remittance' and entity_id=saved.id::text
      and action='handover_'||p_action and actor_id=auth.uid() and details->>'reason'=trimmed_reason
      and details->>'status'=next_status
  ) then return saved; end if;
  update public.cash_remittances set status=next_status,followup_note=trimmed_reason,
    owner_review_required=owner_review_required or next_status='Escalated'
    where id=p_id returning * into saved;
  insert into public.audit_logs(actor_id,actor_name,actor_role,category,entity_type,entity_id,action,details)
    values(auth.uid(),operator.full_name,operator.role,'Cash','remittance',saved.id::text,'handover_'||p_action,
      jsonb_build_object('reason',trimmed_reason,'previous_status',previous_status,'status',next_status,
        'original_amount_cents',saved.staff_declared_cash_cents,'resulting_amount_cents',saved.remitted_cash_cents));
  return saved;
end $$;
revoke all on function public.record_remittance_followup(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.record_remittance_followup(uuid,text,text,text) to authenticated;

create or replace function public.review_order_remittance_v2(p_id uuid,p_counted integer,p_note text,p_disputed boolean default false)
returns public.cash_remittances language plpgsql security definer set search_path='' as $$
declare
  employee public.employees%rowtype;
  saved public.cash_remittances%rowtype;
  expected bigint;
  decision text;
  note_value text := trim(coalesce(p_note,''));
begin
  select * into employee from public.employees where auth_user_id=auth.uid() and status='active'
    and role in ('manager','owner') for share;
  if not found then raise exception 'Active supervisor required' using errcode='42501'; end if;
  select * into strict saved from public.cash_remittances where id=p_id for update;
  if saved.submitted_by is null or saved.submitted_by=auth.uid() or saved.trip_id is null then
    raise exception 'Independent review of a shared handover is required';
  end if;
  if saved.status in ('Rejected','Correction Requested') then
    raise exception 'This handover needs a new staff response before counting';
  end if;
  if saved.owner_review_required and employee.role<>'owner' then
    raise exception 'This handover requires independent Owner review' using errcode='42501';
  end if;
  if p_counted is null or p_counted<0 or length(note_value)>500 then raise exception 'Enter physically counted cash'; end if;
  select sum(amount_cents) into expected from public.remittance_payments where remittance_id=p_id;
  if expected is null or expected<>saved.expected_cash_cents then raise exception 'Linked receipt needs reconciliation'; end if;
  decision := case when p_disputed or p_counted<>expected or p_counted<>saved.staff_declared_cash_cents
    then 'Discrepancy' else 'Verified' end;
  if decision='Discrepancy' and note_value='' then raise exception 'Explain the discrepancy'; end if;
  if saved.status=decision and saved.verified_by=auth.uid() and saved.remitted_cash_cents=p_counted and saved.review_note=note_value then
    return saved;
  end if;
  if saved.status='Verified' then raise exception 'Verified handovers require a separate correction'; end if;
  update public.cash_remittances set remitted_cash_cents=p_counted,status=decision,verified_by=auth.uid(),
    reviewer_name=employee.full_name,verified_at=now(),review_note=note_value,
    owner_review_required=case when decision='Verified' then false else owner_review_required end
    where id=p_id returning * into saved;
  insert into public.audit_logs(actor_id,actor_name,actor_role,category,entity_type,entity_id,action,details)
    values(auth.uid(),employee.full_name,employee.role,'Cash','remittance',saved.id::text,'handover_reviewed',
      jsonb_build_object('status',decision,'variance_cents',saved.variance_cents,'reason',note_value,
        'original_amount_cents',saved.staff_declared_cash_cents,'resulting_amount_cents',saved.remitted_cash_cents));
  return saved;
end $$;

commit;
