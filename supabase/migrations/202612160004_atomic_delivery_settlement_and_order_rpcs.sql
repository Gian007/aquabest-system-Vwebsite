-- Forward Migration (PREPARED ONLY — NOT APPLIED TO PRODUCTION)
-- Execution Order: After 202612160003_payment_integrity_rbac_and_gates.sql
-- Purpose (Phase 1 Section 7.5 / Phase 2 / Phase 4 / Phase 5 / Phase 6 / Phase 8):
--   1. Replace unsafe auto-Paid triggers from 202612100004:
--      Completing a delivery or pickup MUST NEVER silently fabricate a received payment.
--      Instead, block completion if payment_status is not settled ('Paid' or 'Refunded'),
--      while preserving lent bottle custody synchronization on completion.
--   2. Fix record_delivery_outcome_v2 (resolves reported Confirm Delivered failure):
--      - Correctly settles prepaid ('Paid' -> 0 cash), partially paid ('Partially Paid' -> exact remaining cash),
--        and Cash COD ('Unpaid' -> exact remaining cash) atomically in one transaction.
--      - Blocks unverified electronic payments from being completed.
--      - Handles assigned Out for Delivery orders gracefully even when a trip_stops row was not pre-created.
--      - Preserves proof-of-delivery storage verification, bottle counts, failed-delivery preservation, and idempotency.
--   3. Upgrade submit_order_remittance_v2 so staff can remit exact cash collected for BOTH full Cash COD
--      orders AND Partially Paid electronic orders whose remaining balance was settled in cash at delivery.
--   4. Upgrade record_order_v2 (called by place_customer_order and POS):
--      - Enforces mandatory validated electronic payment references and rejects reused verified refs.
--      - Rejects unconfigured digital payment channels (missing both account number and QR image).
--      - Enforces strict Admin ('owner') POS block and Staff/Manager can_pos permission.
--      - Server-validates Rush Orders (availability, manager pause, rush fee calculation).
--      - Server-validates Down Payment policy (payment_option, down_payment_required_cents, remaining_balance_cents).
--      - Server-validates Custom Own-Bottle Refill items (own-bottle only, min/max capacity, per-liter rate,
--        immutable snapshot, NEVER deducts station bottle stock or creates lent_assets).

BEGIN;

-- 1. Replace unsafe auto-Paid trigger (202612100004) with strict payment settlement guard
CREATE OR REPLACE FUNCTION public.enforce_paid_on_delivery_completion()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.status IN ('Delivered', 'Picked Up', 'Completed') THEN
    IF coalesce(NEW.payment_status, 'Unpaid') NOT IN ('Paid', 'Refunded') THEN
      RAISE EXCEPTION 'Order payment must be verified or settled before marking order % as %. Automatic payment fabrication is disabled.',
        NEW.id, NEW.status;
    END IF;
    NEW.completed_at := coalesce(NEW.completed_at, now());
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_orders_enforce_paid_on_delivery ON public.orders;
CREATE TRIGGER trg_orders_enforce_paid_on_delivery
  BEFORE INSERT OR UPDATE OF status, payment_status ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_paid_on_delivery_completion();

-- Preserve lent bottle custody sync ONLY — never blindly force public.payments.status = 'Paid'
CREATE OR REPLACE FUNCTION public.sync_payments_and_lent_on_delivery_after()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.status IN ('Delivered', 'Picked Up', 'Completed') AND NEW.ownership = 'lent' THEN
    UPDATE public.lent_assets
    SET status = 'With Customer',
        updated_at = now()
    WHERE notes = 'Order ' || NEW.id
      AND status = 'For Refill'
      AND asset_type = 'Store-Owned Gallon';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_orders_sync_payments_and_lent_after ON public.orders;
CREATE TRIGGER trg_orders_sync_payments_and_lent_after
  AFTER INSERT OR UPDATE OF status ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_payments_and_lent_on_delivery_after();

-- 2. Fix record_delivery_outcome_v2 (atomic delivery settlement for Prepaid, Partially Paid, and Cash COD)
CREATE OR REPLACE FUNCTION public.record_delivery_outcome_v2(
  p_key text,
  p_order_id text,
  p_result text,
  p_delivered integer,
  p_cash integer,
  p_proof text,
  p_note text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
  employee public.employees%rowtype;
  target public.orders%rowtype;
  stop public.trip_stops%rowtype;
  has_stop boolean := false;
  previous aquabest_internal.command_results%rowtype;
  request jsonb := jsonb_build_array(p_order_id, p_result, p_delivered, p_cash, p_proof, p_note);
  answer jsonb;
  expected bigint;
  expected_cash integer := 0;
  method_key text;
BEGIN
  SELECT * INTO employee
  FROM public.employees
  WHERE auth_user_id = actor AND status = 'active' AND role IN ('staff', 'manager')
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active assigned employee account required' USING ERRCODE = '42501';
  END IF;

  IF coalesce(length(p_key), 0) NOT BETWEEN 1 AND 128
     OR p_result IS NULL
     OR p_result NOT IN ('delivered', 'failed')
     OR length(coalesce(p_note, '')) > 1500 THEN
    RAISE EXCEPTION 'Invalid delivery outcome';
  END IF;

  INSERT INTO aquabest_internal.command_results(actor_id, operation, request_key, request)
  VALUES (actor, 'delivery_outcome', p_key, request)
  ON CONFLICT DO NOTHING;

  SELECT * INTO STRICT previous
  FROM aquabest_internal.command_results
  WHERE actor_id = actor AND operation = 'delivery_outcome' AND request_key = p_key
  FOR UPDATE;

  IF previous.request IS DISTINCT FROM request THEN
    RAISE EXCEPTION 'Delivery request key already used with different details';
  END IF;
  IF previous.result IS NOT NULL THEN
    RETURN previous.result;
  END IF;

  SELECT * INTO STRICT target FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF target.status <> 'Out for Delivery'
     OR (employee.role = 'staff' AND target.assigned_employee_id IS DISTINCT FROM employee.id) THEN
    RAISE EXCEPTION 'Delivery is no longer assigned to your active trip' USING ERRCODE = '42501';
  END IF;

  -- Locate active trip stop if present (do NOT crash if order was dispatched directly without a trip_stops row)
  SELECT s.* INTO stop
  FROM public.trip_stops s
  JOIN public.delivery_trips t ON t.id = s.trip_id
  WHERE s.order_id = p_order_id
    AND s.stop_status = 'out_for_delivery'
    AND (t.assigned_employee_id = employee.id OR employee.role = 'manager')
  ORDER BY s.created_at DESC
  LIMIT 1
  FOR UPDATE OF s;
  has_stop := FOUND;

  IF p_result = 'delivered' THEN
    method_key := lower(btrim(coalesce(target.payment_method, 'cash')));

    -- Block unverified electronic orders from completing delivery
    IF NOT aquabest_internal.is_order_payment_eligible(target) THEN
      RAISE EXCEPTION 'Electronic payment must be verified before confirming delivery for order %.', p_order_id;
    END IF;

    SELECT sum(quantity) INTO expected FROM public.order_items WHERE order_id = p_order_id;
    IF expected IS NULL OR p_delivered IS DISTINCT FROM expected::integer THEN
      RAISE EXCEPTION 'Reconcile the delivery count (expected %, received %)', coalesce(expected, 0), coalesce(p_delivered, 0);
    END IF;

    IF p_proof IS NULL OR p_proof NOT LIKE 'proofs/' || actor::text || '/%' THEN
      RAISE EXCEPTION 'Upload the assigned delivery proof';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'delivery-proofs' AND o.name = p_proof
    ) THEN
      RAISE EXCEPTION 'Proof upload has not been acknowledged';
    END IF;

    -- Compute exact expected cash balance to collect on delivery
    IF target.payment_status = 'Paid' THEN
      expected_cash := 0;
    ELSIF target.payment_status = 'Partially Paid' THEN
      expected_cash := greatest(0, target.total_cents - coalesce(target.amount_paid_cents, 0));
    ELSIF method_key = 'cash' THEN
      expected_cash := greatest(0, target.total_cents - coalesce(target.amount_paid_cents, 0));
    ELSE
      RAISE EXCEPTION 'Electronic payment is not verified. Delivery cannot be completed.';
    END IF;

    IF p_cash IS NULL OR p_cash <> expected_cash THEN
      RAISE EXCEPTION 'Reconcile cash before closing this stop (expected % cents, submitted % cents).',
        expected_cash, coalesce(p_cash, -1);
    END IF;

    -- Atomically settle remaining balance (if expected_cash > 0) and mark Delivered
    IF expected_cash > 0 THEN
      UPDATE public.payments
      SET status = 'Paid',
          verified_by = coalesce(verified_by, actor),
          verified_at = coalesce(verified_at, now())
      WHERE order_id = p_order_id
        AND status NOT IN ('Paid', 'Refunded', 'Rejected');

      UPDATE public.orders
      SET status = 'Delivered',
          payment_status = 'Paid',
          amount_paid_cents = target.total_cents,
          remaining_balance_cents = 0,
          actual_delivered_qty = p_delivered,
          actual_cash_collected_cents = p_cash,
          proof_photo_path = p_proof,
          notes = CASE WHEN nullif(btrim(coalesce(p_note, '')), '') IS NOT NULL THEN p_note ELSE notes END,
          completed_at = now(),
          updated_at = now()
      WHERE id = p_order_id;
    ELSE
      -- Fully prepaid order: zero cash collected, no remittance generated
      UPDATE public.orders
      SET status = 'Delivered',
          actual_delivered_qty = p_delivered,
          actual_cash_collected_cents = 0,
          proof_photo_path = p_proof,
          notes = CASE WHEN nullif(btrim(coalesce(p_note, '')), '') IS NOT NULL THEN p_note ELSE notes END,
          completed_at = now(),
          updated_at = now()
      WHERE id = p_order_id;
    END IF;

    IF has_stop THEN
      UPDATE public.trip_stops
      SET stop_status = 'delivered',
          actual_delivered_qty = p_delivered,
          actual_empties_collected = target.actual_empties_collected,
          actual_cash_collected_cents = p_cash,
          proof_photo_path = p_proof,
          remarks = coalesce(p_note, ''),
          completed_at = now(),
          updated_at = now()
      WHERE id = stop.id;
    END IF;
  ELSE
    -- Failed delivery: record reason, preserve payment information and bottle custody, do NOT auto-cancel
    IF nullif(btrim(p_note), '') IS NULL THEN
      RAISE EXCEPTION 'Enter the reason for the unsuccessful visit';
    END IF;
    UPDATE public.orders
    SET status = 'Ready',
        staff_task_kind = NULL,
        assigned_employee_id = NULL,
        assigned_staff = 'Unassigned',
        updated_at = now()
    WHERE id = p_order_id;

    IF has_stop THEN
      UPDATE public.trip_stops
      SET stop_status = 'failed',
          remarks = p_note,
          completed_at = now(),
          updated_at = now()
      WHERE id = stop.id;
    END IF;
  END IF;

  INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
  VALUES (
    actor, employee.full_name, employee.role, 'Operations', 'order', p_order_id,
    'delivery_' || p_result,
    jsonb_build_object(
      'trip_id', CASE WHEN has_stop THEN stop.trip_id ELSE NULL END,
      'stop_id', CASE WHEN has_stop THEN stop.id ELSE NULL END,
      'cash_cents', coalesce(p_cash, 0),
      'expected_cash_cents', expected_cash,
      'note', coalesce(p_note, '')
    )
  );

  answer := jsonb_build_object(
    'order_id', p_order_id,
    'stop_id', CASE WHEN has_stop THEN stop.id ELSE NULL END,
    'status', p_result,
    'cash_collected_cents', coalesce(p_cash, 0)
  );

  UPDATE aquabest_internal.command_results
  SET result = answer
  WHERE actor_id = actor AND operation = 'delivery_outcome' AND request_key = p_key;

  RETURN answer;
END;
$$;

REVOKE ALL ON FUNCTION public.record_delivery_outcome_v2(text, text, text, integer, integer, text, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_delivery_outcome_v2(text, text, text, integer, integer, text, text) TO authenticated;

-- 3. Upgrade submit_order_remittance_v2 to support BOTH full Cash COD AND Partially Paid remaining-cash remittances
CREATE OR REPLACE FUNCTION public.submit_order_remittance_v2(p_order_id text)
RETURNS public.cash_remittances
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  employee public.employees%rowtype;
  target public.orders%rowtype;
  receipt public.payments%rowtype;
  manifest record;
  has_manifest boolean := false;
  saved public.cash_remittances%rowtype;
  expected_cash integer := 0;
BEGIN
  SELECT * INTO employee
  FROM public.employees
  WHERE auth_user_id = auth.uid() AND status = 'active' AND role = 'staff'
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active staff account required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO STRICT target FROM public.orders WHERE id = p_order_id FOR UPDATE;

  SELECT * INTO saved FROM public.cash_remittances WHERE order_id = p_order_id;
  IF FOUND THEN
    IF saved.submitted_by IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'Another staff member submitted this handover';
    END IF;
    RETURN saved;
  END IF;

  expected_cash := coalesce(target.actual_cash_collected_cents, 0);
  IF target.status <> 'Delivered'
     OR target.payment_status <> 'Paid'
     OR target.assigned_employee_id IS DISTINCT FROM employee.id
     OR expected_cash <= 0 THEN
    RAISE EXCEPTION 'Only your delivered order with collected cash can be submitted for remittance';
  END IF;

  SELECT s.trip_id, s.actual_cash_collected_cents INTO manifest
  FROM public.trip_stops s
  JOIN public.delivery_trips t ON t.id = s.trip_id
  WHERE s.order_id = p_order_id AND s.stop_status = 'delivered' AND t.assigned_employee_id = employee.id
  ORDER BY s.completed_at DESC
  LIMIT 1
  FOR UPDATE OF s;
  has_manifest := FOUND;

  IF has_manifest AND manifest.actual_cash_collected_cents IS DISTINCT FROM expected_cash THEN
    RAISE EXCEPTION 'Cash collected on trip stop does not match order cash record';
  END IF;

  SELECT * INTO STRICT receipt FROM public.payments WHERE order_id = p_order_id FOR UPDATE;
  IF receipt.status <> 'Paid' THEN
    RAISE EXCEPTION 'Linked payment record needs reconciliation before cash remittance';
  END IF;

  INSERT INTO public.cash_remittances(
    order_id, trip_id, employee_id, staff_name, submitted_by,
    expected_cash_cents, staff_declared_cash_cents, status, business_date
  )
  VALUES (
    p_order_id,
    CASE WHEN has_manifest THEN manifest.trip_id ELSE NULL END,
    employee.id, employee.full_name, auth.uid(),
    expected_cash, expected_cash, 'Pending',
    (now() AT TIME ZONE 'Asia/Manila')::date
  )
  RETURNING * INTO saved;

  INSERT INTO public.remittance_payments(payment_id, remittance_id, amount_cents)
  VALUES (receipt.id, saved.id, expected_cash);

  INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
  VALUES (
    auth.uid(), employee.full_name, employee.role, 'Cash', 'remittance', saved.id::text,
    'handover_submitted',
    jsonb_build_object(
      'order_id', p_order_id,
      'trip_id', CASE WHEN has_manifest THEN manifest.trip_id ELSE NULL END,
      'declared_cents', expected_cash
    )
  );

  RETURN saved;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_order_remittance_v2(text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_order_remittance_v2(text) TO authenticated;

-- 4. Upgrade record_order_v2 (used by place_customer_order and POS):
--    - Enforces mandatory validated digital payment reference & rejects duplicate verified refs
--    - Rejects unconfigured digital payment channels
--    - Blocks Admin ('owner') from POS and checks Staff/Manager can_pos
--    - Server-validates Rush Orders, Down Payment policy, and Custom Own-Bottle Refills
CREATE OR REPLACE FUNCTION public.record_order_v2(p_order jsonb, p_items jsonb, p_payment jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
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
  method text := lower(btrim(coalesce(p_payment->>'payment_method', '')));
  ref text := regexp_replace(btrim(coalesce(p_payment->>'reference_number', '')), '\s+', '', 'g');
  key text := btrim(coalesce(p_order->>'client_event_id', ''));
  requested_id text := btrim(coalesce(p_order->>'id', ''));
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
  fee integer := 0;
  rush_requested boolean := coalesce((p_order->>'is_rush')::boolean, false);
  rush_fee_cents integer := 0;
  rush_fee_percent numeric(5,2) := 0;
  fee_cfg jsonb := '{}'::jsonb;
  dp_cfg jsonb := '{}'::jsonb;
  custom_cfg jsonb := '{}'::jsonb;
  payment_option text := coalesce(nullif(btrim(p_order->>'payment_option'), ''), 'full_online');
  dp_percent numeric(5,2) := 0;
  dp_required_cents integer := 0;
  total integer;
  counter_sale boolean;
  is_delivery_service boolean;
  order_status text;
  pay_status text;
  payment_row_amount integer;
  day date := (now() AT TIME ZONE 'Asia/Manila')::date;
  lat numeric := nullif(p_order->>'latitude', '')::numeric;
  lon numeric := nullif(p_order->>'longitude', '')::numeric;
  is_custom_item boolean;
  custom_cap numeric(6,2);
  custom_water_type text;
  custom_rate_php numeric;
  custom_rate_cents integer;
  min_cap numeric;
  max_cap numeric;
  custom_product_id text;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Sign in before saving an order' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(p_order) IS DISTINCT FROM 'object' OR jsonb_typeof(p_payment) IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid order payload' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 100 OR length(key) NOT BETWEEN 1 AND 128
     OR length(requested_id) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'Invalid line count or order identifier';
  END IF;
  IF ownership_type IS NULL OR ownership_type NOT IN ('own', 'lent', 'sold') THEN
    RAISE EXCEPTION 'Invalid ownership';
  END IF;
  arrangement_type := CASE ownership_type WHEN 'sold' THEN 'purchase' WHEN 'lent' THEN 'returnable' ELSE 'refill' END;
  is_delivery_service := service_type IN ('Delivery', 'Drop-off for Delivery', 'Collect & Return (Same Bottles)');

  IF src = 'Online' THEN
    SELECT * INTO customer
    FROM public.customers
    WHERE auth_user_id = actor AND active
      AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = actor AND u.email_confirmed_at IS NOT NULL)
    FOR SHARE;
    IF NOT FOUND OR (p_order ? 'customer_id' AND nullif(p_order->>'customer_id', '')::uuid IS DISTINCT FROM customer.id) THEN
      RAISE EXCEPTION 'Verified customer required' USING ERRCODE = '42501';
    END IF;
    IF service_type IS NULL OR service_type NOT IN ('Delivery', 'Collect & Return (Same Bottles)', 'Drop-off for Later Pickup', 'Pickup') THEN
      RAISE EXCEPTION 'Invalid online fulfillment service';
    END IF;
  ELSIF src IN ('Walk-in', 'Messenger', 'Phone') THEN
    SELECT * INTO employee
    FROM public.employees
    WHERE auth_user_id = actor AND status = 'active' AND role IN ('staff', 'manager', 'owner')
    FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Active employee required' USING ERRCODE = '42501'; END IF;
    IF employee.role = 'owner' THEN
      RAISE EXCEPTION 'Admin accounts are monitoring-only and cannot operate POS. Use a separate Staff or authorized Manager account.'
        USING ERRCODE = '42501';
    END IF;
    IF NOT coalesce((employee.permissions->>'can_pos')::boolean, employee.role = 'staff') THEN
      RAISE EXCEPTION 'POS permission (can_pos) is required to record station orders.' USING ERRCODE = '42501';
    END IF;
    IF nullif(p_order->>'customer_id', '') IS NOT NULL THEN
      SELECT * INTO STRICT customer FROM public.customers WHERE id = (p_order->>'customer_id')::uuid AND active;
    END IF;
    IF src <> 'Walk-in' AND service_type = 'Walk-in' THEN
      RAISE EXCEPTION 'External orders require a fulfillment service';
    END IF;
  ELSE
    RAISE EXCEPTION 'Invalid order channel';
  END IF;

  IF method IS NULL OR method NOT IN ('cash', 'gcash', 'bpi', 'bdo') THEN
    RAISE EXCEPTION 'Invalid payment method';
  END IF;

  -- Enforce mandatory validated electronic payment reference and prevent duplicate reuse
  IF method <> 'cash' THEN
    IF NOT aquabest_internal.is_valid_digital_reference(method, ref) THEN
      RAISE EXCEPTION 'Enter a valid % payment reference number before submitting your order.', upper(method);
    END IF;
    IF aquabest_internal.is_verified_reference_reused(method, ref, NULL) THEN
      RAISE EXCEPTION 'This % payment reference has already been verified on another order.', upper(method);
    END IF;
  END IF;

  counter_sale := src = 'Walk-in' AND service_type = 'Walk-in';
  order_status := CASE WHEN counter_sale THEN 'Completed' WHEN src = 'Walk-in' THEN 'Confirmed' ELSE 'Pending Confirmation' END;
  pay_status := CASE
    WHEN method <> 'cash' THEN 'Pending Verification'
    WHEN counter_sale AND coalesce(p_order->>'payment_status', 'Paid') = 'Paid' THEN 'Paid'
    ELSE 'Unpaid'
  END;

  request := jsonb_build_object(
    'order', p_order - ARRAY['created_at', 'updated_at', 'completed_at', 'business_date'],
    'items', p_items,
    'payment', p_payment - 'client_event_id'
  );
  INSERT INTO aquabest_internal.command_results(actor_id, operation, request_key, request)
  VALUES (actor, 'record_order', key, request)
  ON CONFLICT DO NOTHING;

  SELECT * INTO STRICT previous
  FROM aquabest_internal.command_results
  WHERE actor_id = actor AND operation = 'record_order' AND request_key = key
  FOR UPDATE;
  IF previous.request IS DISTINCT FROM request THEN
    RAISE EXCEPTION 'Order request key already used with different details';
  END IF;
  IF previous.result IS NOT NULL THEN
    RETURN previous.result;
  END IF;

  SELECT * INTO payment_config FROM public.payment_configs WHERE method_id = method AND enabled FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This payment method is currently unavailable';
  END IF;
  IF method <> 'cash'
     AND nullif(btrim(coalesce(payment_config.account_number, '')), '') IS NULL
     AND nullif(btrim(coalesce(payment_config.qr_image_url, '')), '') IS NULL THEN
    RAISE EXCEPTION 'This electronic payment method is not configured by Admin yet. Please choose another available method.';
  END IF;

  quote := aquabest_internal.quote_delivery(service_type, lat, lon);
  fee := (quote->>'fee_cents')::integer;
  IF coalesce((p_order->>'delivery_fee_cents')::integer, 0) <> fee THEN
    RAISE EXCEPTION 'Delivery quote has changed. Confirm the current total before saving';
  END IF;
  IF is_delivery_service AND nullif(btrim(p_order->>'delivery_address'), '') IS NULL THEN
    RAISE EXCEPTION 'Enter a delivery address';
  END IF;

  -- Load business policy settings once per transaction
  SELECT coalesce(setting_value, '{}'::jsonb) INTO fee_cfg FROM public.business_settings WHERE setting_key = 'delivery_fee_config';
  SELECT coalesce(setting_value, '{}'::jsonb) INTO dp_cfg FROM public.business_settings WHERE setting_key = 'down_payment_policy';
  SELECT coalesce(setting_value, '{}'::jsonb) INTO custom_cfg FROM public.business_settings WHERE setting_key = 'custom_refill_config';

  -- Reject duplicate standard product lines (custom refill lines may have distinct capacities)
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_items) x
    WHERE NOT coalesce((x->>'is_custom_refill')::boolean, false)
    GROUP BY x->>'product_id'
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Combine duplicate products into a single line';
  END IF;

  -- Walk products in deterministic order before updating stock rows
  FOR item IN SELECT value FROM jsonb_array_elements(p_items) ORDER BY value->>'product_id', coalesce(value->>'custom_capacity_liters', '') LOOP
    qty := (item->>'quantity')::integer;
    IF qty IS NULL OR qty <= 0 THEN
      RAISE EXCEPTION 'Each item requires a positive whole quantity';
    END IF;
    is_custom_item := coalesce((item->>'is_custom_refill')::boolean, false);

    IF is_custom_item THEN
      IF ownership_type <> 'own' THEN
        RAISE EXCEPTION 'Custom water capacity is available exclusively for customer-owned containers (Own Bottle / Refill Only).';
      END IF;
      IF NOT coalesce((custom_cfg->>'enabled')::boolean, false) THEN
        RAISE EXCEPTION 'Custom-size water refills are currently disabled by station Admin.';
      END IF;
      custom_cap := nullif(item->>'custom_capacity_liters', '')::numeric;
      min_cap := coalesce((custom_cfg->>'minCapacityLiters')::numeric, 1);
      max_cap := coalesce((custom_cfg->>'maxCapacityLiters')::numeric, 25);
      IF custom_cap IS NULL OR custom_cap <= 0 OR custom_cap < min_cap OR custom_cap > max_cap THEN
        RAISE EXCEPTION 'Custom capacity must be between % and % liters.', min_cap, max_cap;
      END IF;
      custom_water_type := nullif(btrim(coalesce(item->>'water_type_snapshot', item->>'waterType', '')), '');
      custom_rate_php := nullif(btrim(coalesce((custom_cfg->'pricePerLiterByWaterType'->>custom_water_type), '')), '')::numeric;
      IF custom_water_type IS NULL OR custom_rate_php IS NULL OR custom_rate_php <= 0 THEN
        RAISE EXCEPTION 'No approved per-liter price is configured for %.', coalesce(custom_water_type, 'this water type');
      END IF;
      custom_rate_cents := round(custom_rate_php * 100)::integer;
      unit_price := round(custom_cap * custom_rate_cents)::integer;
      line_total := round(custom_cap * custom_rate_cents * qty)::integer;
      subtotal := subtotal + line_total;

      -- Associate to an active water product for FK compatibility without deducting bottle inventory
      SELECT p.id INTO custom_product_id
      FROM public.products p
      WHERE p.active AND lower(p.name) LIKE '%' || lower(split_part(custom_water_type, ' ', 1)) || '%'
      ORDER BY p.id
      LIMIT 1;
      IF custom_product_id IS NULL THEN
        SELECT p.id INTO custom_product_id FROM public.products p WHERE p.active ORDER BY p.id LIMIT 1;
      END IF;

      items := items || jsonb_build_array(jsonb_build_object(
        'product_id', coalesce(nullif(item->>'product_id', ''), custom_product_id),
        'quantity', qty,
        'unit_price_cents', unit_price,
        'line_total_cents', line_total,
        'unit_cost_snapshot_cents', NULL,
        'product_name_snapshot', custom_water_type || ' — Custom Refill (' || trim(to_char(custom_cap, 'FM999990.##')) || ' L)',
        'ownership', ownership_type,
        'arrangement', arrangement_type,
        'is_custom_refill', true,
        'custom_capacity_liters', custom_cap,
        'total_liters', round(custom_cap * qty, 2),
        'price_per_liter_cents', custom_rate_cents,
        'water_type_snapshot', custom_water_type
      ));
    ELSE
      SELECT * INTO product FROM public.products WHERE id = item->>'product_id' AND active FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'An item is unavailable'; END IF;
      unit_price := CASE ownership_type WHEN 'sold' THEN product.purchase_price_cents ELSE product.refill_price_cents END;
      SELECT c.unit_cost_cents INTO unit_cost
      FROM aquabest_internal.product_costs c
      WHERE c.product_id = product.id AND c.ownership = ownership_type AND c.starts_at <= now()
      ORDER BY c.starts_at DESC LIMIT 1;
      line_total := (unit_price::bigint * qty)::integer;
      subtotal := subtotal + line_total;
      IF ownership_type IN ('lent', 'sold') THEN
        UPDATE public.inventory SET quantity = quantity - qty, updated_at = now()
        WHERE id = product.id AND quantity >= qty;
        IF NOT FOUND THEN RAISE EXCEPTION 'Insufficient stock for %', product.name; END IF;
      END IF;
      items := items || jsonb_build_array(jsonb_build_object(
        'product_id', product.id,
        'quantity', qty,
        'unit_price_cents', unit_price,
        'line_total_cents', line_total,
        'unit_cost_snapshot_cents', unit_cost,
        'product_name_snapshot', product.name,
        'ownership', ownership_type,
        'arrangement', arrangement_type,
        'is_custom_refill', false
      ));
    END IF;
  END LOOP;

  -- Server-authoritative Rush Order fee validation
  IF rush_requested THEN
    IF NOT is_delivery_service THEN
      RAISE EXCEPTION 'Rush priority is only available for delivery orders.';
    END IF;
    IF NOT coalesce((fee_cfg->>'rush_order_enabled')::boolean, false)
       OR coalesce((fee_cfg->>'rush_temporarily_paused')::boolean, false) THEN
      RAISE EXCEPTION 'Rush orders are currently unavailable. Please choose Standard Delivery.';
    END IF;
    IF coalesce(fee_cfg->>'rush_order_fee_mode', 'percent') = 'fixed' THEN
      rush_fee_cents := greatest(0, round(coalesce((fee_cfg->>'rush_order_fee')::numeric, 0) * 100)::integer);
      rush_fee_percent := 0;
    ELSE
      rush_fee_percent := least(100, greatest(0, coalesce((fee_cfg->>'rush_order_percent')::numeric, 10)));
      rush_fee_cents := round((subtotal * rush_fee_percent) / 100.0)::integer;
    END IF;
  END IF;

  total := (subtotal + fee + rush_fee_cents)::integer;
  IF (p_order->>'total_cents')::integer IS DISTINCT FROM total THEN
    RAISE EXCEPTION 'Order price has changed (expected % cents). Review the current total before saving.', total;
  END IF;

  -- Server-authoritative Down Payment validation for Online Delivery orders
  IF src = 'Online' AND is_delivery_service THEN
    IF coalesce((dp_cfg->>'enabled')::boolean, true)
       AND NOT coalesce((dp_cfg->>'allowZeroDownOnlineDelivery')::boolean, false)
       AND method = 'cash' THEN
      RAISE EXCEPTION 'Online delivery requires full electronic payment or the configured electronic down payment.';
    END IF;
    IF payment_option = 'down_payment' AND coalesce((dp_cfg->>'enabled')::boolean, true) THEN
      IF coalesce(dp_cfg->>'mode', 'percent') = 'fixed' THEN
        dp_required_cents := least(total, greatest(0, round(coalesce((dp_cfg->>'value')::numeric, 0) * 100)::integer));
        dp_percent := 0;
      ELSE
        dp_percent := least(100, greatest(0, coalesce((dp_cfg->>'value')::numeric, 30)));
        dp_required_cents := least(total, round((total * dp_percent) / 100.0)::integer);
      END IF;
    ELSE
      payment_option := 'full_online';
      dp_percent := 0;
      dp_required_cents := 0;
    END IF;
  ELSIF src = 'Online' THEN
    payment_option := CASE WHEN method = 'cash' THEN 'pay_on_pickup' ELSE 'full_online' END;
  ELSE
    payment_option := CASE WHEN pay_status = 'Paid' THEN 'pos_standard' ELSE 'pos_balance' END;
  END IF;

  payment_row_amount := CASE
    WHEN payment_option = 'down_payment' AND dp_required_cents > 0 THEN dp_required_cents
    ELSE total
  END;

  INSERT INTO public.orders(
    id, order_number, client_event_id, customer_id, customer_name, customer_phone,
    delivery_address, latitude, longitude, gallon_label, source, service, ownership, arrangement,
    status, assigned_staff, assigned_employee_id, payment_method, payment_status, payment_reference,
    payment_account_snapshot, subtotal_cents, delivery_fee_cents, delivery_distance_km,
    delivery_fee_breakdown, fee_rule_snapshot, is_rush, rush_fee_cents, rush_fee_percent,
    payment_option, down_payment_percent, down_payment_required_cents, amount_paid_cents,
    remaining_balance_cents, total_cents, notes, preferred_delivery_date, redelivery_of_order_id,
    business_date, completed_at
  )
  VALUES (
    requested_id, requested_id, key, customer.id,
    coalesce(nullif(btrim(concat_ws(' ', customer.first_name, customer.last_name)), ''),
      CASE WHEN src <> 'Online' THEN nullif(btrim(p_order->>'customer_name'), '') END, 'Walk-in Customer'),
    coalesce(nullif(p_order->>'customer_phone', ''), customer.phone, ''),
    coalesce(p_order->>'delivery_address', ''),
    lat, lon, coalesce(p_order->>'gallon_label', ''), src, service_type, ownership_type, arrangement_type,
    order_status,
    CASE WHEN counter_sale THEN employee.full_name ELSE 'Unassigned' END,
    CASE WHEN counter_sale THEN employee.id END,
    method, pay_status, ref,
    jsonb_build_object('accountName', payment_config.account_name, 'accountNumber', payment_config.account_number),
    subtotal::integer, fee, (quote->>'distance_km')::numeric, quote->>'basis', quote,
    rush_requested, rush_fee_cents, rush_fee_percent,
    payment_option, dp_percent, dp_required_cents,
    CASE WHEN pay_status = 'Paid' THEN total ELSE 0 END,
    CASE WHEN pay_status = 'Paid' THEN 0 ELSE total END,
    total, coalesce(p_order->>'notes', ''),
    nullif(p_order->>'preferred_delivery_date', '')::date,
    CASE WHEN src <> 'Online' THEN nullif(p_order->>'redelivery_of_order_id', '') END,
    day,
    CASE WHEN counter_sale THEN now() END
  )
  RETURNING * INTO saved;

  FOR item IN SELECT value FROM jsonb_array_elements(items) LOOP
    INSERT INTO public.order_items(
      order_id, product_id, quantity, unit_price_cents, line_total_cents, ownership, arrangement,
      unit_cost_snapshot_cents, product_name_snapshot, is_custom_refill, custom_capacity_liters,
      total_liters, price_per_liter_cents, water_type_snapshot
    )
    VALUES (
      saved.id, item->>'product_id', (item->>'quantity')::integer, (item->>'unit_price_cents')::integer,
      (item->>'line_total_cents')::integer, ownership_type, arrangement_type,
      (item->>'unit_cost_snapshot_cents')::integer, item->>'product_name_snapshot',
      coalesce((item->>'is_custom_refill')::boolean, false),
      nullif(item->>'custom_capacity_liters', '')::numeric,
      nullif(item->>'total_liters', '')::numeric,
      nullif(item->>'price_per_liter_cents', '')::integer,
      nullif(item->>'water_type_snapshot', '')
    );

    IF NOT coalesce((item->>'is_custom_refill')::boolean, false) THEN
      IF ownership_type IN ('lent', 'sold') THEN
        INSERT INTO public.inventory_movements(id, product_id, movement_type, quantity, reason, order_id, automatic, recorded_by, business_date)
        VALUES (
          gen_random_uuid()::text, item->>'product_id', 'OUT', (item->>'quantity')::integer,
          CASE WHEN counter_sale THEN 'Counter sale' ELSE 'Stock allocated to order' END,
          saved.id, true, actor, day
        );
      END IF;
      IF ownership_type = 'lent' THEN
        INSERT INTO public.lent_assets(id, asset_type, model, customer_id, customer_name, gallon_label, quantity, status, notes)
        VALUES (
          'GAL-' || gen_random_uuid()::text, 'Store-Owned Gallon', item->>'product_name_snapshot',
          customer.id, saved.customer_name, saved.gallon_label, (item->>'quantity')::integer,
          CASE WHEN counter_sale THEN 'With Customer' ELSE 'For Refill' END,
          'Order ' || saved.id
        );
      END IF;
    END IF;
  END LOOP;

  INSERT INTO public.payments(
    order_id, payment_method, amount_cents, status, reference_number,
    account_name_snapshot, account_number_snapshot, verified_by, verified_at, client_event_id
  )
  VALUES (
    saved.id, method, payment_row_amount, pay_status, ref,
    payment_config.account_name, payment_config.account_number,
    CASE WHEN pay_status = 'Paid' THEN actor END,
    CASE WHEN pay_status = 'Paid' THEN now() END,
    'payment:' || saved.id
  );

  INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
  VALUES (
    actor, coalesce(employee.full_name, saved.customer_name), coalesce(employee.role, 'customer'),
    'Sales', 'order', saved.id, 'order_recorded',
    jsonb_build_object(
      'status', order_status,
      'total_cents', total,
      'is_rush', rush_requested,
      'payment_option', payment_option,
      'down_payment_required_cents', dp_required_cents
    )
  );

  IF src = 'Online' THEN
    SELECT jsonb_agg(value - 'unit_cost_snapshot_cents' ORDER BY ordinality) INTO items
    FROM jsonb_array_elements(items) WITH ORDINALITY;
  END IF;

  answer := jsonb_build_object('order', to_jsonb(saved), 'items', items);
  UPDATE aquabest_internal.command_results
  SET result = answer
  WHERE actor_id = actor AND operation = 'record_order' AND request_key = key;

  RETURN answer;
END;
$$;

REVOKE ALL ON FUNCTION public.record_order_v2(jsonb, jsonb, jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_order_v2(jsonb, jsonb, jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
