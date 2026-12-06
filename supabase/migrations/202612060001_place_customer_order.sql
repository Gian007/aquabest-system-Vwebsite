-- Customer online orders are persisted atomically with payment and any
-- store-owned stock effects. The function is callable by authenticated users,
-- but only for the customer profile linked to auth.uid().
CREATE OR REPLACE FUNCTION public.place_customer_order(
  p_order JSONB,
  p_items JSONB,
  p_payment JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_customer public.customers%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_existing public.orders%ROWTYPE;
  v_existing_items JSONB;
  v_item JSONB;
  v_product_id TEXT;
  v_quantity INTEGER;
  v_unit_price_cents INTEGER;
  v_refill_price_cents INTEGER;
  v_purchase_price_cents INTEGER;
  v_ownership TEXT;
  v_arrangement TEXT;
  v_payment_method TEXT;
  v_payment_status TEXT;
  v_order_id TEXT;
  v_order_event_id TEXT;
  v_payment_event_id TEXT;
  v_customer_name TEXT;
  v_subtotal_cents BIGINT := 0;
  v_delivery_fee_cents INTEGER := 0;
  v_total_cents BIGINT := 0;
  v_total_quantity INTEGER := 0;
  v_canonical_items JSONB := '[]'::JSONB;
  v_seen_products TEXT[] := ARRAY[]::TEXT[];
  v_lent_asset_id TEXT;
  v_stock_updated INTEGER;
  v_business_date DATE;
  v_reference TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in to place an order.' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_order) <> 'object' OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'The order or order items are invalid.' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_payment) <> 'object' THEN
    RAISE EXCEPTION 'The payment details are invalid.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_customer
  FROM public.customers
  WHERE auth_user_id = auth.uid() AND active = TRUE
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No active customer profile is linked to this account.' USING ERRCODE = '42501';
  END IF;

  v_order_id := NULLIF(BTRIM(p_order->>'id'), '');
  v_order_event_id := NULLIF(BTRIM(p_order->>'client_event_id'), '');
  IF v_order_id IS NULL OR length(v_order_id) > 80 THEN
    RAISE EXCEPTION 'The order ID is invalid.' USING ERRCODE = '22023';
  END IF;
  IF p_order->>'source' IS DISTINCT FROM 'Online' THEN
    RAISE EXCEPTION 'This endpoint is only for customer online orders.' USING ERRCODE = '42501';
  END IF;
  IF NULLIF(p_order->>'customer_id', '') IS NOT NULL AND (p_order->>'customer_id')::UUID <> v_customer.id THEN
    RAISE EXCEPTION 'The order customer does not match the signed-in account.' USING ERRCODE = '42501';
  END IF;

  IF v_order_event_id IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.orders
    WHERE client_event_id = v_order_event_id AND customer_id = v_customer.id;
    IF FOUND THEN
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'product_id', oi.product_id,
        'quantity', oi.quantity,
        'unit_price_cents', oi.unit_price_cents,
        'line_total_cents', oi.line_total_cents
      )), '[]'::JSONB)
      INTO v_existing_items
      FROM public.order_items oi
      WHERE oi.order_id = v_existing.id;
      RETURN jsonb_build_object('order', to_jsonb(v_existing), 'items', v_existing_items, 'duplicate', TRUE);
    END IF;
  END IF;

  v_ownership := LOWER(COALESCE(NULLIF(p_order->>'ownership', ''), 'own'));
  IF v_ownership NOT IN ('own', 'lent', 'sold') THEN
    RAISE EXCEPTION 'The container ownership selection is invalid.' USING ERRCODE = '22023';
  END IF;
  v_arrangement := CASE v_ownership
    WHEN 'sold' THEN 'purchase'
    WHEN 'lent' THEN 'returnable'
    ELSE 'refill'
  END;

  v_payment_method := LOWER(COALESCE(NULLIF(p_payment->>'payment_method', ''), p_order->>'payment_method', 'cash'));
  IF v_payment_method NOT IN ('cash', 'gcash', 'bpi', 'bdo') THEN
    RAISE EXCEPTION 'The payment method is not supported.' USING ERRCODE = '22023';
  END IF;
  v_payment_status := CASE WHEN v_payment_method = 'cash' THEN 'Unpaid' ELSE 'Pending Verification' END;
  v_payment_event_id := NULLIF(BTRIM(p_payment->>'client_event_id'), '');
  v_reference := COALESCE(NULLIF(BTRIM(p_payment->>'reference_number'), ''), NULLIF(BTRIM(p_order->>'payment_reference'), ''), '');
  v_business_date := COALESCE(NULLIF(p_order->>'business_date', '')::DATE, CURRENT_DATE);
  v_delivery_fee_cents := GREATEST(0, COALESCE(NULLIF(p_order->>'delivery_fee_cents', '')::INTEGER, 0));
  v_customer_name := COALESCE(
    NULLIF(BTRIM(CONCAT_WS(' ', NULLIF(BTRIM(v_customer.first_name), ''), NULLIF(BTRIM(v_customer.last_name), ''), NULLIF(BTRIM(v_customer.suffix), ''))), ''),
    NULLIF(BTRIM(v_customer.email), ''),
    'Customer'
  );

  -- Recalculate item prices from the live catalog instead of trusting browser values.
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) AS item(value) LOOP
    v_product_id := NULLIF(BTRIM(v_item->>'product_id'), '');
    v_quantity := COALESCE(NULLIF(v_item->>'quantity', '')::INTEGER, 0);
    IF v_product_id IS NULL OR v_quantity <= 0 THEN
      RAISE EXCEPTION 'Each order item needs a valid product and positive quantity.' USING ERRCODE = '22023';
    END IF;
    IF v_product_id = ANY(v_seen_products) THEN
      RAISE EXCEPTION 'Each product may only appear once in the order item list.' USING ERRCODE = '22023';
    END IF;
    v_seen_products := array_append(v_seen_products, v_product_id);

    SELECT refill_price_cents, purchase_price_cents
    INTO v_refill_price_cents, v_purchase_price_cents
    FROM public.products
    WHERE id = v_product_id AND active = TRUE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Product % is unavailable. Refresh the catalog and try again.', v_product_id USING ERRCODE = '22023';
    END IF;

    v_unit_price_cents := CASE WHEN v_ownership = 'sold' THEN v_purchase_price_cents ELSE v_refill_price_cents END;
    v_subtotal_cents := v_subtotal_cents + (v_unit_price_cents::BIGINT * v_quantity);
    v_total_quantity := v_total_quantity + v_quantity;
    v_canonical_items := v_canonical_items || jsonb_build_array(jsonb_build_object(
      'product_id', v_product_id,
      'quantity', v_quantity,
      'unit_price_cents', v_unit_price_cents,
      'line_total_cents', v_unit_price_cents::BIGINT * v_quantity
    ));
  END LOOP;

  v_total_cents := v_subtotal_cents + v_delivery_fee_cents;
  IF v_subtotal_cents > 2147483647 OR v_total_cents > 2147483647 THEN
    RAISE EXCEPTION 'The order total is too large.' USING ERRCODE = '22003';
  END IF;

  INSERT INTO public.orders (
    id, order_number, customer_id, customer_name, customer_phone, delivery_address,
    latitude, longitude, gallon_label, source, service, ownership, arrangement,
    status, payment_method, payment_status, payment_reference,
    payment_account_snapshot, subtotal_cents, delivery_fee_cents, total_cents,
    assigned_staff, notes, client_event_id, business_date, created_at, updated_at, completed_at
  ) VALUES (
    v_order_id,
    COALESCE(NULLIF(BTRIM(p_order->>'order_number'), ''), v_order_id),
    v_customer.id,
    v_customer_name,
    COALESCE(NULLIF(BTRIM(v_customer.phone), ''), NULLIF(BTRIM(p_order->>'customer_phone'), ''), ''),
    COALESCE(NULLIF(BTRIM(p_order->>'delivery_address'), ''), ''),
    NULLIF(p_order->>'latitude', '')::DOUBLE PRECISION,
    NULLIF(p_order->>'longitude', '')::DOUBLE PRECISION,
    COALESCE(NULLIF(BTRIM(p_order->>'gallon_label'), ''), ''),
    'Online',
    COALESCE(NULLIF(BTRIM(p_order->>'service'), ''), 'Delivery'),
    v_ownership,
    v_arrangement,
    'Pending Confirmation',
    v_payment_method,
    v_payment_status,
    v_reference,
    COALESCE(p_order->'payment_account_snapshot', '{}'::JSONB),
    v_subtotal_cents::INTEGER,
    v_delivery_fee_cents,
    v_total_cents::INTEGER,
    'Unassigned',
    COALESCE(p_order->>'notes', ''),
    v_order_event_id,
    v_business_date,
    NOW(),
    NOW(),
    NULL
  ) RETURNING * INTO v_order;

  FOR v_item IN SELECT value FROM jsonb_array_elements(v_canonical_items) AS item(value) LOOP
    v_product_id := v_item->>'product_id';
    v_quantity := (v_item->>'quantity')::INTEGER;
    v_unit_price_cents := (v_item->>'unit_price_cents')::INTEGER;
    INSERT INTO public.order_items (
      order_id, product_id, quantity, unit_price_cents, line_total_cents, ownership, arrangement
    ) VALUES (
      v_order_id, v_product_id, v_quantity, v_unit_price_cents,
      (v_item->>'line_total_cents')::INTEGER, v_ownership, v_arrangement
    );

    IF v_ownership IN ('lent', 'sold') THEN
      UPDATE public.inventory
      SET quantity = GREATEST(0, quantity - v_quantity), updated_at = NOW()
      WHERE id = v_product_id;
      GET DIAGNOSTICS v_stock_updated = ROW_COUNT;

      INSERT INTO public.inventory_movements (
        id, product_id, movement_type, quantity, reason, order_id,
        automatic, recorded_by, business_date
      ) VALUES (
        v_order_id || '-' || v_product_id,
        v_product_id,
        'OUT',
        v_quantity,
        CASE WHEN v_ownership = 'lent' THEN 'Store-owned lent container issued' ELSE 'Store-owned new container sold' END,
        v_order_id,
        TRUE,
        auth.uid(),
        v_business_date
      );
    END IF;
  END LOOP;

  INSERT INTO public.payments (
    order_id, payment_method, amount_cents, status, reference_number,
    account_name_snapshot, account_number_snapshot, client_event_id
  ) VALUES (
    v_order_id,
    v_payment_method,
    v_total_cents::INTEGER,
    v_payment_status,
    v_reference,
    COALESCE(p_payment->>'account_name_snapshot', ''),
    COALESCE(p_payment->>'account_number_snapshot', ''),
    v_payment_event_id
  );

  IF v_ownership = 'lent' THEN
    v_lent_asset_id := 'GAL-' || LEFT(REPLACE(public.gen_random_uuid()::TEXT, '-', ''), 12);
    INSERT INTO public.lent_assets (
      id, asset_type, model, customer_id, customer_name, gallon_label,
      quantity, status, notes, updated_at
    ) VALUES (
      v_lent_asset_id,
      'Store-Owned Gallon',
      '5-Gallon Container (Lent)',
      v_customer.id,
      v_customer_name,
      COALESCE(NULLIF(BTRIM(p_order->>'gallon_label'), ''), v_customer_name),
      v_total_quantity,
      'With Customer',
      'Issued via order ' || v_order_id,
      NOW()
    );
  END IF;

  RETURN jsonb_build_object('order', to_jsonb(v_order), 'items', v_canonical_items, 'duplicate', FALSE);
END;
$function$;

REVOKE ALL ON FUNCTION public.place_customer_order(JSONB, JSONB, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.place_customer_order(JSONB, JSONB, JSONB) TO authenticated;
