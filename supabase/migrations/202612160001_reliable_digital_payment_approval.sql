begin;

-- Let managers and monitoring-only Admins verify an electronic payment against
-- the exact customer reference they reviewed. The verified amount is always the
-- order total; callers do not submit an editable amount. Admins cannot collect cash.
create or replace function public.verify_order_payment(p_order_id text, p_change jsonb default '{}')
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  operator public.employees%rowtype;
  saved public.orders%rowtype;
  receipt public.payments%rowtype;
  cash integer := nullif(p_change->>'actual_cash_collected_cents', '')::integer;
  next_status text := p_change->>'status';
  delivered integer := nullif(p_change->>'actual_delivered_qty', '')::integer;
  empties integer := nullif(p_change->>'actual_empties_collected', '')::integer;
  can_verify_digital boolean := false;
begin
  select * into operator
  from public.employees
  where auth_user_id = actor and status = 'active' and role in ('staff', 'manager', 'owner')
  for share;

  if not found then
    raise exception 'Active employee required' using errcode = '42501';
  end if;

  can_verify_digital := operator.role in ('manager', 'owner');

  if jsonb_typeof(p_change) is distinct from 'object'
     or p_change - array['status','actual_cash_collected_cents','actual_delivered_qty','actual_empties_collected','proof_photo_path','notes','expected_reference'] <> '{}'::jsonb then
    raise exception 'Unsupported payment verification fields';
  end if;

  select * into strict saved from public.orders where id = p_order_id for update;
  if saved.status = 'Cancelled' then
    raise exception 'Cancelled orders require a financial correction';
  end if;
  if operator.role = 'owner' and (saved.payment_method = 'cash' or p_change - array['expected_reference'] <> '{}'::jsonb) then
    raise exception 'Admin accounts may approve electronic payments only. Use a Manager or assigned Staff account for operational changes.'
      using errcode = '42501';
  end if;

  if next_status is not null and next_status <> saved.status
     and not (saved.status = 'Out for Delivery' and next_status = 'Delivered')
     and not (saved.status = 'Ready' and saved.service in ('Drop-off for Later Pickup', 'Pickup') and next_status in ('Picked Up', 'Completed')) then
    raise exception 'This fulfillment transition cannot confirm payment';
  end if;

  if saved.payment_method <> 'cash' and not can_verify_digital then
    raise exception 'Manual electronic payment verification requires can_verify_payment permission.' using errcode = '42501';
  end if;

  if operator.role = 'staff' and saved.payment_method = 'cash' and (
       saved.assigned_employee_id is distinct from operator.id
       or saved.status not in ('Out for Delivery', 'Delivered', 'Ready', 'Picked Up', 'Completed')
       or cash is distinct from greatest(0, saved.total_cents - coalesce(saved.amount_paid_cents, 0))
     ) then
    raise exception 'Staff can record exact remaining cash only for their assigned fulfillment' using errcode = '42501';
  end if;

  if delivered < 0 or empties < 0 then
    raise exception 'Quantities must not be negative';
  end if;

  select * into strict receipt from public.payments where order_id = saved.id for update;
  if receipt.status in ('Rejected', 'Refunded') then
    raise exception 'Payment record needs reconciliation';
  end if;

  if saved.payment_method <> 'cash' then
    if nullif(trim(receipt.reference_number), '') is null
       or p_change->>'expected_reference' is distinct from receipt.reference_number
       or saved.payment_reference is distinct from receipt.reference_number then
      raise exception 'Payment reference changed or is missing. Refresh the order and review the current reference.';
    end if;
    if receipt.status = 'Paid' and saved.payment_status = 'Paid'
       and (next_status is null or next_status = saved.status) then
      return saved;
    end if;
    if receipt.status <> 'Pending Verification' or saved.payment_status <> 'Pending Verification' then
      raise exception 'Payment is no longer pending verification';
    end if;
  elsif p_change ? 'expected_reference' then
    raise exception 'Cash payment verification cannot include an electronic reference';
  end if;

  if receipt.status = 'Paid' and saved.payment_status = 'Paid'
     and (next_status is null or next_status = saved.status) then
    return saved;
  end if;

  update public.payments
  set status = 'Paid', verified_by = coalesce(verified_by, actor), verified_at = coalesce(verified_at, now())
  where id = receipt.id;

  update public.orders
  set payment_status = 'Paid',
      amount_paid_cents = saved.total_cents,
      remaining_balance_cents = 0,
      status = coalesce(next_status, case when saved.status = 'Pending Confirmation' then 'Confirmed' else saved.status end),
      actual_cash_collected_cents = coalesce(cash, actual_cash_collected_cents),
      actual_delivered_qty = coalesce(delivered, actual_delivered_qty),
      actual_empties_collected = coalesce(empties, actual_empties_collected),
      proof_photo_path = coalesce(nullif(p_change->>'proof_photo_path', ''), proof_photo_path),
      notes = coalesce(p_change->>'notes', notes),
      updated_at = now(),
      completed_at = case
        when next_status in ('Delivered', 'Picked Up', 'Completed') then coalesce(completed_at, now())
        else completed_at
      end
  where id = saved.id
  returning * into saved;

  insert into public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
  values (
    actor, operator.full_name, operator.role, 'Sales', 'order', saved.id, 'payment_verified',
    jsonb_build_object('payment_id', receipt.id, 'amount_cents', saved.total_cents, 'method', receipt.payment_method)
  );

  return saved;
end;
$$;

revoke all on function public.verify_order_payment(text, jsonb) from public, anon, authenticated;
grant execute on function public.verify_order_payment(text, jsonb) to authenticated;

commit;
