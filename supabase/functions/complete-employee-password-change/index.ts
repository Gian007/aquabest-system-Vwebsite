import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-api-version',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

const json = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, 'Content-Type': 'application/json' }
});

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return json(405, { error: 'Use POST to finish the password change.' });

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const authorization = request.headers.get('Authorization');
  if (!supabaseUrl || !anonKey || !serviceRoleKey) return json(500, { error: 'The password-change function is missing Supabase server secrets.' });
  if (!authorization) return json(401, { error: 'Sign in again to finish changing your password.' });

  const caller = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: authorization } }
  });
  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });

  try {
    const input = await request.json().catch(() => ({}));
    const password = typeof input.password === 'string' ? input.password : '';
    if (password.length < 12) return json(400, { error: 'Choose a new password with at least 12 characters.' });

    const { data, error } = await caller.auth.getUser();
    if (error || !data.user) return json(401, { error: 'Your sign-in session is invalid. Sign in again.' });
    if (data.user.app_metadata?.must_change_password !== true) {
      return json(409, { error: 'This account is not waiting for its first-login password change.' });
    }
    const { data: employee, error: employeeError } = await admin
      .from('employees')
      .select('id, status')
      .eq('auth_user_id', data.user.id)
      .maybeSingle();
    if (employeeError) throw employeeError;
    if (!employee || employee.status !== 'active') return json(403, { error: 'This account is not linked to an active employee.' });

    const { error: updateError } = await admin.auth.admin.updateUserById(data.user.id, {
      password,
      app_metadata: { ...(data.user.app_metadata || {}), must_change_password: false }
    });
    if (updateError) throw updateError;
    return json(200, { ok: true });
  } catch (error) {
    console.error('complete-employee-password-change failed:', error?.message || error);
    return json(500, { error: error?.message || 'Could not finish the password change.' });
  }
});
