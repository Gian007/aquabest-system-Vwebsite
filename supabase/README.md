# Supabase deployment notes

## Employee account invitations

Employee accounts are created by the `invite-employee` Edge Function. It checks the caller’s signed-in Supabase user against `public.employees` and allows only active owners to invite. For a new employee it creates a strong random temporary password, sends it through Brevo, and marks the Auth user's server-controlled `app_metadata.must_change_password` flag. The employee's business workspace remains locked until the employee chooses a new password. The temporary password is never returned to the browser or written to logs.

Deploy the function and configure its redirect URL:

```sh
npx supabase functions deploy invite-employee --remote=xehofylbcgftqbprfkzn
npx supabase functions deploy complete-employee-password-change --remote=xehofylbcgftqbprfkzn
```

In Supabase Dashboard → Edge Functions → Secrets, set `BREVO_API_KEY`, `BREVO_SENDER_EMAIL` (a verified Brevo sender), `BREVO_SENDER_NAME` (optional), and `SITE_URL` (the business portal URL, including `?view=business`). Supabase supplies `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` to deployed functions. Keep every key in server-side secrets only; never add one to a `VITE_` variable or commit it. The SMTP key configured for Supabase Auth is not necessarily a Brevo API key.

The temporary-password message is an HTML and plain-text template in the `invite-employee` function. Before deploying, apply `backend/schema/employee-first-login-password-gate.sql` in the Supabase SQL Editor so RLS role checks block employee operations while a first password change is required. The app's mandatory reset page calls `complete-employee-password-change`, which clears the trusted metadata flag after the password is changed.

## Database

Run `backend/schema/supabase-aquabest-setup.sql` in the Supabase SQL Editor before using employee invitations and the shared Products & Services catalog. It adds the employee name fields and the product description/image/availability fields required by the app, alongside the tables and RLS policies.

Before deploying the frontend's customer-order change, also run `supabase/migrations/202612060001_place_customer_order.sql` in the SQL Editor. It creates the authenticated `place_customer_order` RPC. The RPC verifies that the signed-in customer owns the order, recalculates item prices from the active catalog, and writes the order, items, payment, and any borrowed/sold stock movement in one transaction. Do not grant customers direct write access to `inventory` or `inventory_movements`.

## Browser environment

Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` for the frontend build. Only the public anon/publishable key belongs in browser code. The app shows an unavailable/error state if Supabase cannot be reached; it must not substitute seeded business records.
