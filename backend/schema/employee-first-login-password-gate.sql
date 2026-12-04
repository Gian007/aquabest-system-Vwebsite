-- Employees created with a temporary password can authenticate only to change it.
-- The flag is stored in app_metadata, which clients cannot change themselves.
CREATE OR REPLACE FUNCTION public.aquabest_role()
RETURNS TEXT
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN COALESCE(auth.jwt() -> 'app_metadata' ->> 'must_change_password', 'false') = 'true'
      THEN 'password_change_required'
    ELSE COALESCE(
      (
        SELECT e.role
        FROM public.employees AS e
        WHERE e.auth_user_id = auth.uid()
          AND e.status = 'active'
        LIMIT 1
      ),
      'customer'
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.aquabest_role() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.aquabest_role() TO authenticated, anon;
