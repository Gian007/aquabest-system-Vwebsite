begin;

-- ============================================================================
-- 1. ENFORCE PAID PAYMENT + LENT BOTTLE CUSTODY SYNC ON DELIVERY / COMPLETION
--    No order can end up Delivered, Picked Up, or Completed while still Unpaid,
--    even when a Manager or Admin updates order status directly.
-- ============================================================================

create or replace function public.enforce_paid_on_delivery_completion()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('Delivered', 'Picked Up', 'Completed') then
    new.completed_at := coalesce(new.completed_at, now());
    if coalesce(new.payment_status, 'Unpaid') not in ('Paid', 'Refunded') then
      new.payment_status := 'Paid';
      if new.payment_method = 'cash' and coalesce(new.actual_cash_collected_cents, 0) <= 0 then
        new.actual_cash_collected_cents := new.total_cents;
      end if;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_orders_enforce_paid_on_delivery on public.orders;
create trigger trg_orders_enforce_paid_on_delivery
  before insert or update of status, payment_status on public.orders
  for each row
  execute function public.enforce_paid_on_delivery_completion();

create or replace function public.sync_payments_and_lent_on_delivery_after()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('Delivered', 'Picked Up', 'Completed') then
    if new.payment_status = 'Paid' then
      update public.payments
        set status = 'Paid',
            verified_by = coalesce(verified_by, auth.uid()),
            verified_at = coalesce(verified_at, now())
        where order_id = new.id
          and status not in ('Paid', 'Refunded', 'Rejected');
    end if;

    if new.ownership = 'lent' then
      update public.lent_assets
        set status = 'With Customer',
            updated_at = now()
        where notes = 'Order ' || new.id
          and status = 'For Refill'
          and asset_type = 'Store-Owned Gallon';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_orders_sync_payments_and_lent_after on public.orders;
create trigger trg_orders_sync_payments_and_lent_after
  after insert or update of status, payment_status on public.orders
  for each row
  execute function public.sync_payments_and_lent_on_delivery_after();

-- ============================================================================
-- 2. BACKFILL EXISTING DELIVERED / COMPLETED ORDERS THAT WERE LEFT UNPAID
--    AND SYNC THEIR PAYMENTS & LENT_ASSETS FOR ACCURATE EOD & CUSTOMER BALANCES
-- ============================================================================

update public.orders
  set payment_status = 'Paid',
      actual_cash_collected_cents = case
        when payment_method = 'cash' and coalesce(actual_cash_collected_cents, 0) <= 0 then total_cents
        else actual_cash_collected_cents
      end,
      completed_at = coalesce(completed_at, updated_at, now()),
      updated_at = now()
where status in ('Delivered', 'Picked Up', 'Completed')
  and coalesce(payment_status, 'Unpaid') not in ('Paid', 'Refunded');

update public.payments p
  set status = 'Paid',
      verified_at = coalesce(p.verified_at, o.completed_at, now())
from public.orders o
where p.order_id = o.id
  and o.status in ('Delivered', 'Picked Up', 'Completed')
  and o.payment_status = 'Paid'
  and p.status not in ('Paid', 'Refunded', 'Rejected');

update public.lent_assets l
  set status = 'With Customer',
      updated_at = now()
from public.orders o
where l.notes = 'Order ' || o.id
  and o.status in ('Delivered', 'Picked Up', 'Completed')
  and o.ownership = 'lent'
  and l.status = 'For Refill'
  and l.asset_type = 'Store-Owned Gallon';

notify pgrst, 'reload schema';
commit;
