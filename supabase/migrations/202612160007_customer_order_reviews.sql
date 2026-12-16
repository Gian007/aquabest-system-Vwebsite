-- Forward Migration (PREPARED ONLY — NOT APPLIED TO PRODUCTION)
-- Execution Order: After 202612160006_automated_grouped_cash_remittance.sql
-- Purpose (PART 7 — Customer Star Ratings & Feedback):
--   1. Create a SEPARATE public.customer_order_reviews table (DOES NOT repurpose public.delivery_reviews,
--      which remains strictly for management operational delivery verification).
--   2. Enforce:
--      - One review per order (UNIQUE on order_id).
--      - Ratings strictly 1..5 for delivery_rating, water_quality_rating, staff_service_rating.
--      - Comment length capped at 1000 characters.
--      - Restrictive RLS (customers read own reviews only; Manager & Owner read analytics without leaking private customer PII).
--   3. Provide public.submit_customer_order_review(...) SECURITY DEFINER RPC:
--      - Verifies authenticated customer owns the order.
--      - Requires order status IN ('Delivered', 'Picked Up', 'Completed') — rejects Cancelled, Failed, or in-progress orders.
--      - Prevents duplicate review submission cleanly.
--      - Preserves assigned_employee_id and service_type snapshot for analytics filtering.

BEGIN;

CREATE TABLE IF NOT EXISTS public.customer_order_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id TEXT NOT NULL UNIQUE REFERENCES public.orders(id),
  customer_id UUID NOT NULL REFERENCES public.customers(id),
  assigned_employee_id UUID REFERENCES public.employees(id),
  assigned_staff_name TEXT NOT NULL DEFAULT '',
  service_type TEXT NOT NULL DEFAULT 'Delivery',
  delivery_rating SMALLINT NOT NULL CHECK (delivery_rating BETWEEN 1 AND 5),
  water_quality_rating SMALLINT NOT NULL CHECK (water_quality_rating BETWEEN 1 AND 5),
  staff_service_rating SMALLINT NOT NULL CHECK (staff_service_rating BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '' CHECK (char_length(comment) <= 1000),
  business_date DATE NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Manila')::date,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_customer_order_reviews_created_at
  ON public.customer_order_reviews (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_customer_order_reviews_customer_id
  ON public.customer_order_reviews (customer_id);

CREATE INDEX IF NOT EXISTS idx_customer_order_reviews_employee_id
  ON public.customer_order_reviews (assigned_employee_id)
  WHERE assigned_employee_id IS NOT NULL;

ALTER TABLE public.customer_order_reviews ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS customer_order_reviews_read_own ON public.customer_order_reviews;
CREATE POLICY customer_order_reviews_read_own ON public.customer_order_reviews
  FOR SELECT TO authenticated
  USING (
    public.aquabest_role() IN ('manager', 'owner')
    OR customer_id IN (
      SELECT c.id FROM public.customers c WHERE c.auth_user_id = (SELECT auth.uid()) AND c.active
    )
  );

-- All writes go strictly through the validated SECURITY DEFINER RPC below
REVOKE INSERT, UPDATE, DELETE ON public.customer_order_reviews FROM public, anon, authenticated;
GRANT SELECT ON public.customer_order_reviews TO authenticated;

CREATE OR REPLACE FUNCTION public.submit_customer_order_review(
  p_order_id TEXT,
  p_delivery_rating INTEGER,
  p_water_quality_rating INTEGER,
  p_staff_service_rating INTEGER,
  p_comment TEXT DEFAULT ''
)
RETURNS public.customer_order_reviews
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor UUID := auth.uid();
  customer public.customers%rowtype;
  ord public.orders%rowtype;
  saved public.customer_order_reviews%rowtype;
  clean_comment TEXT := btrim(coalesce(p_comment, ''));
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Sign in to submit your order feedback.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO customer
  FROM public.customers c
  WHERE c.auth_user_id = actor AND c.active
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active customer account required to submit a review.' USING ERRCODE = '42501';
  END IF;

  IF p_delivery_rating IS NULL OR p_delivery_rating NOT BETWEEN 1 AND 5
     OR p_water_quality_rating IS NULL OR p_water_quality_rating NOT BETWEEN 1 AND 5
     OR p_staff_service_rating IS NULL OR p_staff_service_rating NOT BETWEEN 1 AND 5 THEN
    RAISE EXCEPTION 'Select a 1 to 5 star rating for Delivery Service, Water Quality, and Staff Service.';
  END IF;

  IF char_length(clean_comment) > 1000 OR clean_comment ~ E'[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]' THEN
    RAISE EXCEPTION 'Feedback comments must be 1,000 characters or fewer and must not contain invalid control characters.';
  END IF;

  SELECT * INTO ord
  FROM public.orders
  WHERE id = p_order_id AND customer_id = customer.id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'You can only review your own AquaBest orders.' USING ERRCODE = '42501';
  END IF;

  IF ord.status NOT IN ('Delivered', 'Picked Up', 'Completed') THEN
    RAISE EXCEPTION 'Feedback is available only after your order is delivered or picked up.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.customer_order_reviews WHERE order_id = ord.id) THEN
    RAISE EXCEPTION 'Feedback has already been submitted for this order.';
  END IF;

  INSERT INTO public.customer_order_reviews(
    order_id,
    customer_id,
    assigned_employee_id,
    assigned_staff_name,
    service_type,
    delivery_rating,
    water_quality_rating,
    staff_service_rating,
    comment,
    business_date
  )
  VALUES (
    ord.id,
    customer.id,
    ord.assigned_employee_id,
    coalesce(nullif(btrim(ord.assigned_staff), ''), 'Station Team'),
    coalesce(nullif(btrim(ord.service), ''), 'Delivery'),
    p_delivery_rating::smallint,
    p_water_quality_rating::smallint,
    p_staff_service_rating::smallint,
    clean_comment,
    (now() AT TIME ZONE 'Asia/Manila')::date
  )
  RETURNING * INTO saved;

  INSERT INTO public.audit_logs(actor_id, actor_name, actor_role, category, entity_type, entity_id, action, details)
  VALUES (
    actor,
    btrim(concat_ws(' ', customer.first_name, customer.last_name)),
    'customer',
    'Feedback',
    'order',
    ord.id,
    'customer_review_submitted',
    jsonb_build_object(
      'review_id', saved.id,
      'delivery_rating', saved.delivery_rating,
      'water_quality_rating', saved.water_quality_rating,
      'staff_service_rating', saved.staff_service_rating
    )
  );

  RETURN saved;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_customer_order_review(TEXT, INTEGER, INTEGER, INTEGER, TEXT) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_customer_order_review(TEXT, INTEGER, INTEGER, INTEGER, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;

