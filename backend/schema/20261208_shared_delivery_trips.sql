-- Persist staff delivery trips and stop associations in Supabase.
-- Apply after supabase-aquabest-setup.sql.

CREATE INDEX IF NOT EXISTS idx_delivery_trips_employee_started
  ON public.delivery_trips (assigned_employee_id, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_trip_stops_trip_sequence
  ON public.trip_stops (trip_id, stop_sequence);

CREATE OR REPLACE FUNCTION public.dispatch_delivery_orders(p_order_ids TEXT[])
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_employee_id UUID;
  v_employee_name TEXT;
  v_role TEXT;
  v_order_ids TEXT[];
  v_order_count INTEGER;
  v_ready_order_count INTEGER;
  v_trip public.delivery_trips%ROWTYPE;
  v_expected_bottles INTEGER;
  v_first_sequence INTEGER;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in with an active AquaBest employee account.' USING ERRCODE = '42501';
  END IF;

  SELECT e.id, e.full_name, e.role
    INTO v_employee_id, v_employee_name, v_role
    FROM public.employees e
   WHERE e.auth_user_id = auth.uid() AND e.status = 'active'
   LIMIT 1;

  IF v_employee_id IS NULL OR v_role NOT IN ('staff', 'manager', 'owner') THEN
    RAISE EXCEPTION 'An active AquaBest employee account is required to dispatch a trip.' USING ERRCODE = '42501';
  END IF;

  SELECT array_agg(clean.order_id ORDER BY clean.order_id)
    INTO v_order_ids
    FROM (
      SELECT DISTINCT trim(input.order_id) AS order_id
        FROM unnest(coalesce(p_order_ids, ARRAY[]::TEXT[])) AS input(order_id)
       WHERE trim(input.order_id) <> ''
    ) AS clean;

  IF coalesce(array_length(v_order_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Select at least one delivery order for this trip.' USING ERRCODE = '22023';
  END IF;

  SELECT count(*)::INTEGER INTO v_order_count
    FROM public.orders o
   WHERE o.id = ANY(v_order_ids);

  IF v_order_count <> array_length(v_order_ids, 1) THEN
    RAISE EXCEPTION 'One or more selected delivery orders no longer exist.' USING ERRCODE = 'P0002';
  END IF;

  SELECT count(*)::INTEGER INTO v_ready_order_count
    FROM public.orders o
   WHERE o.id = ANY(v_order_ids)
     AND o.status = 'Ready'
     AND lower(trim(coalesce(o.assigned_staff, ''))) IN (
       lower(trim(coalesce(v_employee_name, ''))),
       lower(trim(coalesce(auth.jwt() ->> 'email', '')))
     );

  IF v_ready_order_count <> array_length(v_order_ids, 1) THEN
    RAISE EXCEPTION 'Every order must be Ready and assigned to your employee account before dispatch.' USING ERRCODE = '42501';
  END IF;

  -- Serialize dispatches by employee so concurrent clicks/tabs reuse one active trip.
  PERFORM pg_advisory_xact_lock(hashtextextended(auth.uid()::TEXT, 0));

  SELECT t.* INTO v_trip
    FROM public.delivery_trips t
   WHERE t.assigned_employee_id = v_employee_id
     AND t.trip_status IN ('Active', 'Out for Delivery')
   ORDER BY t.started_at DESC
   LIMIT 1
   FOR UPDATE;

  IF v_trip.id IS NULL THEN
    INSERT INTO public.delivery_trips (
      id, assigned_employee_id, assigned_staff_name, trip_status,
      expected_bottles, bottles_loaded, empties_collected,
      collected_cash_cents, remittance_status
    ) VALUES (
      'TRIP-' || replace(gen_random_uuid()::TEXT, '-', ''),
      v_employee_id, coalesce(nullif(trim(v_employee_name), ''), 'AquaBest Staff'), 'Active',
      0, 0, 0, 0, 'Pending'
    )
    RETURNING * INTO v_trip;
  END IF;

  SELECT coalesce(max(ts.stop_sequence), 0)::INTEGER + 1
    INTO v_first_sequence
    FROM public.trip_stops ts
   WHERE ts.trip_id = v_trip.id;

  INSERT INTO public.trip_stops (trip_id, order_id, stop_sequence, stop_status)
  SELECT v_trip.id, requested.order_id, v_first_sequence + requested.ordinality - 1, 'pending'
    FROM unnest(v_order_ids) WITH ORDINALITY AS requested(order_id, ordinality)
   WHERE NOT EXISTS (
     SELECT 1 FROM public.trip_stops existing
      WHERE existing.trip_id = v_trip.id AND existing.order_id = requested.order_id
   );

  UPDATE public.trip_stops
     SET stop_status = 'out_for_delivery', updated_at = now()
   WHERE trip_id = v_trip.id AND order_id = ANY(v_order_ids)
     AND stop_status = 'pending';

  -- Persist dispatch and employee ownership in the same transaction as the trip.
  UPDATE public.orders
     SET status = 'Out for Delivery',
         assigned_employee_id = v_employee_id,
         updated_at = now()
   WHERE id = ANY(v_order_ids);

  SELECT coalesce(sum(oi.quantity), 0)::INTEGER
    INTO v_expected_bottles
    FROM public.trip_stops ts
    JOIN public.order_items oi ON oi.order_id = ts.order_id
   WHERE ts.trip_id = v_trip.id;

  UPDATE public.delivery_trips
     SET expected_bottles = v_expected_bottles,
         updated_at = now()
   WHERE id = v_trip.id
   RETURNING * INTO v_trip;

  RETURN to_jsonb(v_trip) || jsonb_build_object(
    'order_ids', coalesce((
      SELECT jsonb_agg(ts.order_id ORDER BY ts.stop_sequence)
        FROM public.trip_stops ts WHERE ts.trip_id = v_trip.id
    ), '[]'::JSONB)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.close_delivery_trip(p_trip_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_employee_id UUID;
  v_role TEXT;
  v_trip public.delivery_trips%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in with an active AquaBest employee account.' USING ERRCODE = '42501';
  END IF;

  SELECT e.id, e.role
    INTO v_employee_id, v_role
    FROM public.employees e
   WHERE e.auth_user_id = auth.uid() AND e.status = 'active'
   LIMIT 1;

  IF v_employee_id IS NULL OR v_role NOT IN ('staff', 'manager', 'owner') THEN
    RAISE EXCEPTION 'An active AquaBest employee account is required to close a trip.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.delivery_trips t
     SET trip_status = 'Completed', completed_at = now(), updated_at = now()
   WHERE t.id = p_trip_id
     AND t.trip_status IN ('Active', 'Out for Delivery')
     AND (t.assigned_employee_id = v_employee_id OR v_role IN ('manager', 'owner'))
     AND NOT EXISTS (
       SELECT 1 FROM public.trip_stops ts
        WHERE ts.trip_id = t.id
          AND ts.stop_status IN ('pending', 'out_for_delivery')
     )
   RETURNING t.* INTO v_trip;

  IF v_trip.id IS NULL THEN
    RAISE EXCEPTION 'Trip not found, already closed, or not assigned to your account.' USING ERRCODE = '42501';
  END IF;

  RETURN to_jsonb(v_trip) || jsonb_build_object(
    'order_ids', coalesce((
      SELECT jsonb_agg(ts.order_id ORDER BY ts.stop_sequence)
        FROM public.trip_stops ts WHERE ts.trip_id = v_trip.id
    ), '[]'::JSONB)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.dispatch_delivery_orders(TEXT[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.close_delivery_trip(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dispatch_delivery_orders(TEXT[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.close_delivery_trip(TEXT) TO authenticated;
