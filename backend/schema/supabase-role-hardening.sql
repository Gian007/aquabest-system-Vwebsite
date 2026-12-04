-- Apply this migration to an existing AquaBest Supabase project.
-- Staff access must come from the protected employees table. Auth user_metadata
-- is editable by the signed-in user and must never grant an employee role.

CREATE OR REPLACE FUNCTION public.aquabest_role()
RETURNS TEXT
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (
      SELECT e.role
      FROM public.employees AS e
      WHERE e.auth_user_id = auth.uid()
        AND e.status = 'active'
      LIMIT 1
    ),
    'customer'
  );
$$;

REVOKE ALL ON FUNCTION public.aquabest_role() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.aquabest_role() TO authenticated, anon;

-- Supabase combines permissive policies with OR. Remove legacy policies from
-- customer-facing tables so an older broad policy cannot override these rules.
DO $$
DECLARE
  policy_row RECORD;
BEGIN
  FOR policy_row IN
    SELECT tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('customers', 'customer_addresses', 'orders', 'order_items', 'payments')
  LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', policy_row.policyname, policy_row.tablename);
  END LOOP;
END $$;

CREATE POLICY customers_self_or_ops ON public.customers
  FOR ALL TO authenticated
  USING (auth_user_id = auth.uid() OR public.aquabest_role() IN ('staff', 'manager', 'owner'))
  WITH CHECK (auth_user_id = auth.uid() OR public.aquabest_role() IN ('staff', 'manager', 'owner'));

CREATE POLICY customer_addresses_self_or_ops ON public.customer_addresses
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.customers c
      WHERE c.id = customer_id AND c.auth_user_id = auth.uid()
    )
    OR public.aquabest_role() IN ('staff', 'manager', 'owner')
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.customers c
      WHERE c.id = customer_id AND c.auth_user_id = auth.uid()
    )
    OR public.aquabest_role() IN ('staff', 'manager', 'owner')
  );

CREATE POLICY orders_customer_or_ops ON public.orders
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.customers c
      WHERE c.id = customer_id AND c.auth_user_id = auth.uid()
    )
    OR public.aquabest_role() IN ('staff', 'manager', 'owner')
  );

CREATE POLICY orders_insert_auth ON public.orders
  FOR INSERT TO authenticated
  WITH CHECK (
    public.aquabest_role() IN ('staff', 'manager', 'owner')
    OR EXISTS (
      SELECT 1 FROM public.customers c
      WHERE c.id = customer_id AND c.auth_user_id = auth.uid()
    )
  );

CREATE POLICY orders_update_ops ON public.orders
  FOR UPDATE TO authenticated
  USING (public.aquabest_role() IN ('staff', 'manager', 'owner'))
  WITH CHECK (public.aquabest_role() IN ('staff', 'manager', 'owner'));

CREATE POLICY order_items_access ON public.order_items
  FOR ALL TO authenticated
  USING (
    public.aquabest_role() IN ('staff', 'manager', 'owner')
    OR EXISTS (
      SELECT 1
      FROM public.orders o
      JOIN public.customers c ON c.id = o.customer_id
      WHERE o.id = order_id AND c.auth_user_id = auth.uid()
    )
  )
  WITH CHECK (
    public.aquabest_role() IN ('staff', 'manager', 'owner')
    OR EXISTS (
      SELECT 1
      FROM public.orders o
      JOIN public.customers c ON c.id = o.customer_id
      WHERE o.id = order_id AND c.auth_user_id = auth.uid()
    )
  );

CREATE POLICY payments_select_access ON public.payments
  FOR SELECT TO authenticated
  USING (
    public.aquabest_role() IN ('staff', 'manager', 'owner')
    OR EXISTS (
      SELECT 1
      FROM public.orders o
      JOIN public.customers c ON c.id = o.customer_id
      WHERE o.id = order_id AND c.auth_user_id = auth.uid()
    )
  );

CREATE POLICY payments_insert_access ON public.payments
  FOR INSERT TO authenticated
  WITH CHECK (
    public.aquabest_role() IN ('staff', 'manager', 'owner')
    OR EXISTS (
      SELECT 1
      FROM public.orders o
      JOIN public.customers c ON c.id = o.customer_id
      WHERE o.id = order_id AND c.auth_user_id = auth.uid()
    )
  );

CREATE POLICY payments_update_ops ON public.payments
  FOR UPDATE TO authenticated
  USING (public.aquabest_role() IN ('staff', 'manager', 'owner'))
  WITH CHECK (public.aquabest_role() IN ('staff', 'manager', 'owner'));
