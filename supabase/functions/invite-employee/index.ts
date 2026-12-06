import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-api-version',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' }
  });

async function findAuthUserByEmail(admin: ReturnType<typeof createClient>, email: string) {
  for (let page = 1; page <= 100; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const users = data.users || [];
    const match = users.find((user) => user.email?.toLowerCase() === email);
    if (match) return match;
    if (users.length < 1000) return null;
  }
  throw new Error('Too many Auth users to search safely. Contact the Supabase administrator.');
}

function temporaryPassword() {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  const random = btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  return `Ab7!${random}`;
}

function escapeHtml(value: string) {
  const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return value.replace(/[&<>"']/g, (character) => entities[character] || character);
}

async function sendTemporaryPasswordEmail(input: { email: string; firstName: string; password: string; isReset?: boolean }) {
  const apiKey = Deno.env.get('BREVO_API_KEY');
  const senderEmail = Deno.env.get('BREVO_SENDER_EMAIL');
  if (!apiKey || !senderEmail) throw new Error('Email delivery is not configured. Set BREVO_API_KEY and BREVO_SENDER_EMAIL as Edge Function secrets.');

  const firstName = escapeHtml(input.firstName);
  const password = escapeHtml(input.password);
  const siteUrl = Deno.env.get('SITE_URL') || '';
  const signInUrl = siteUrl ? escapeHtml(siteUrl) : '';
  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': apiKey, 'Content-Type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      sender: { email: senderEmail, name: Deno.env.get('BREVO_SENDER_NAME') || 'AquaBest' },
      to: [{ email: input.email, name: input.firstName }],
      subject: input.isReset ? 'Your new temporary AquaBest password' : 'Your temporary AquaBest employee password',
      textContent: `Hello ${input.firstName},\n\n${input.isReset ? 'Your AquaBest employee password was reset by an administrator.' : 'Your AquaBest employee account is ready.'}\nTemporary password: ${input.password}\n\nSign in${siteUrl ? ` here: ${siteUrl}` : ' to the AquaBest Business Portal'}. You must create a new password immediately after your next sign-in. Do not share this temporary password.\n\nIf you were not expecting this ${input.isReset ? 'reset' : 'account'}, contact your AquaBest administrator.`,
      htmlContent: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#172b4d"><h2 style="color:#183a7a">${input.isReset ? 'Your AquaBest password was reset' : `Welcome to AquaBest, ${firstName}`}</h2><p>${input.isReset ? 'An administrator reset your employee password. Use this new temporary password to sign in:' : 'Your employee account is ready. Use this temporary password to sign in:'}</p><p style="background:#f1f5fb;border:1px solid #d8e2f0;border-radius:8px;padding:16px;font-size:20px;letter-spacing:1px"><strong>${password}</strong></p><p><strong>You must change this password immediately after your next sign-in.</strong> The workspace will stay locked until you set a new password.</p>${signInUrl ? `<p><a href="${signInUrl}" style="display:inline-block;background:#2168dc;color:white;padding:12px 20px;border-radius:8px;text-decoration:none">Open AquaBest Business Portal</a></p>` : ''}<p>Keep your password private. If you were not expecting this ${input.isReset ? 'reset' : 'account'}, contact your AquaBest administrator.</p></div>`
    })
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(`Brevo email send failed (HTTP ${response.status}): ${body.message || body.code || 'check the Brevo API key and verified sender.'}`);
  }
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return json(405, { error: 'Use POST to invite an employee.' });

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const authorization = request.headers.get('Authorization');
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return json(500, { error: 'The invite-employee function is missing Supabase server secrets.' });
  }
  if (!authorization) return json(401, { error: 'Sign in as an AquaBest owner first.' });

  const callerClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: authorization } }
  });
  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });

  try {
    const { data: authData, error: authError } = await callerClient.auth.getUser();
    if (authError || !authData.user) return json(401, { error: 'Your sign-in session is invalid. Sign in again.' });

    const { data: requester, error: requesterError } = await admin
      .from('employees')
      .select('role, status')
      .eq('auth_user_id', authData.user.id)
      .maybeSingle();
    if (requesterError) throw requesterError;
    if (requester?.role !== 'owner' || requester?.status !== 'active') {
      return json(403, { error: 'Only an active AquaBest owner can invite employees.' });
    }

    const input = await request.json().catch(() => ({}));
    if (input.action === 'reset_password') {
      const employeeId = String(input.employeeId || '').trim();
      const resetEmail = String(input.email || '').trim().toLowerCase();
      if (!employeeId || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(resetEmail)) {
        return json(400, { error: 'Enter the employee record and its email address.' });
      }
      const { data: employee, error: employeeLookupError } = await admin
        .from('employees')
        .select('id, auth_user_id, email, first_name, full_name, role, status, active')
        .eq('id', employeeId)
        .maybeSingle();
      if (employeeLookupError) throw employeeLookupError;
      if (!employee) return json(404, { error: 'Employee record was not found.' });
      if (String(employee.email || '').trim().toLowerCase() !== resetEmail) {
        return json(400, { error: 'The email must match the selected employee account.' });
      }
      if (employee.status !== 'active' || employee.active === false) {
        return json(409, { error: 'Reactivate this employee account before resetting its password.' });
      }
      if (employee.role === 'owner') return json(403, { error: 'Use the account recovery flow to reset an owner password.' });
      if (!employee.auth_user_id) return json(409, { error: 'This employee record is not linked to a Supabase Auth user.' });

      const { data: targetResult, error: targetError } = await admin.auth.admin.getUserById(employee.auth_user_id);
      if (targetError) throw targetError;
      const targetUser = targetResult.user;
      if (!targetUser || targetUser.email?.toLowerCase() !== resetEmail) {
        return json(409, { error: 'The employee Auth account does not match this email. Ask an administrator to review the account link.' });
      }

      const password = temporaryPassword();
      const { error: passwordError } = await admin.auth.admin.updateUserById(targetUser.id, {
        password,
        app_metadata: { ...(targetUser.app_metadata || {}), must_change_password: true }
      });
      if (passwordError) throw passwordError;
      try {
        const firstName = employee.first_name || String(employee.full_name || '').trim().split(/\s+/)[0] || 'AquaBest employee';
        await sendTemporaryPasswordEmail({ email: resetEmail, firstName, password, isReset: true });
      } catch (error) {
        console.error('Employee password reset email failed:', error?.message || error);
        return json(502, { error: 'The password was reset, but the email could not be delivered. Check Brevo configuration/logs, then send a new temporary password.' });
      }
      return json(200, { success: true, email: resetEmail });
    }

    const firstName = String(input.firstName || '').trim().replace(/\s+/g, ' ');
    const lastName = String(input.lastName || '').trim().replace(/\s+/g, ' ');
    const fullName = [firstName, lastName].filter(Boolean).join(' ');
    const email = String(input.email || '').trim().toLowerCase();
    const phoneInput = String(input.phone || '').trim();
    const phoneDigits = phoneInput.replace(/[\s()-]/g, '');
    const phone = /^09\d{9}$/.test(phoneDigits)
      ? phoneDigits
      : /^\+639\d{9}$/.test(phoneDigits)
        ? `0${phoneDigits.slice(3)}`
        : /^639\d{9}$/.test(phoneDigits)
          ? `0${phoneDigits.slice(2)}`
          : '';
    const role = String(input.role || '').trim().toLowerCase();
    if (!firstName || !lastName || fullName.length > 120) return json(400, { error: 'Enter the employee’s first and last name.' });
    if (!phone) return json(400, { error: 'Enter a valid Philippine mobile number (09XXXXXXXXX or +639XXXXXXXXX).' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json(400, { error: 'Enter a valid employee email address.' });
    if (phone.length > 32) return json(400, { error: 'The phone number is too long.' });
    if (!['owner', 'manager', 'staff'].includes(role)) return json(400, { error: 'Choose Owner / Admin, Manager, or Staff / Operations.' });

    const { data: existingByEmail, error: emailLookupError } = await admin
      .from('employees')
      .select('id, auth_user_id, employee_code')
      .ilike('email', email)
      .maybeSingle();
    if (emailLookupError) throw emailLookupError;
    let targetUser = await findAuthUserByEmail(admin, email);
    if (existingByEmail?.auth_user_id && existingByEmail.auth_user_id !== targetUser?.id) {
      return json(409, { error: 'That email is linked to a different employee login. Ask the owner to review the existing record.' });
    }

    let invitedNow = false;
    let tempPassword = '';
    if (!targetUser) {
      if (existingByEmail?.auth_user_id) {
        return json(409, { error: 'This employee record points to an Auth account that cannot be found. Resolve the employee link before inviting again.' });
      }
      tempPassword = temporaryPassword();
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email,
        password: tempPassword,
        email_confirm: true,
        user_metadata: { full_name: fullName, first_name: firstName, last_name: lastName, role },
        app_metadata: { must_change_password: true }
      });
      if (createError) throw createError;
      targetUser = created.user;
      invitedNow = true;
    }
    if (!targetUser?.id) throw new Error('Supabase did not return an Auth user for this invitation.');

    const { data: existingByAuth, error: authLookupError } = await admin
      .from('employees')
      .select('id, employee_code')
      .eq('auth_user_id', targetUser.id)
      .maybeSingle();
    if (authLookupError) throw authLookupError;

    const employeeCode = existingByAuth?.employee_code || existingByEmail?.employee_code ||
      `EMP-${crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase()}`;
    const employeeFields = {
      auth_user_id: targetUser.id,
      employee_code: employeeCode,
      full_name: fullName,
      first_name: firstName,
      last_name: lastName,
      email,
      phone: phone || null,
      role,
      primary_role: role,
      status: 'active',
      active: true,
      updated_at: new Date().toISOString()
    };
    const employeeQuery = existingByAuth
      ? admin.from('employees').update(employeeFields).eq('id', existingByAuth.id)
      : existingByEmail
        ? admin.from('employees').update(employeeFields).eq('id', existingByEmail.id)
        : admin.from('employees').insert(employeeFields);
    const { data: employee, error: employeeError } = await employeeQuery
      .select('id, employee_code, auth_user_id, full_name, email, phone, role, status, active')
      .single();
    if (employeeError) {
      if (invitedNow) await admin.auth.admin.deleteUser(targetUser.id).catch(() => {});
      throw employeeError;
    }

    if (invitedNow) {
      try {
        await sendTemporaryPasswordEmail({ email, firstName, password: tempPassword });
      } catch (error) {
        if (existingByEmail) {
          await admin.from('employees').update({ auth_user_id: null, updated_at: new Date().toISOString() }).eq('id', employee.id);
        } else {
          await admin.from('employees').delete().eq('id', employee.id);
        }
        await admin.auth.admin.deleteUser(targetUser.id).catch(() => {});
        throw error;
      }
    }

    return json(200, { employee, invited: invitedNow, emailSent: invitedNow });
  } catch (error) {
    console.error('invite-employee failed:', error?.message || error);
    return json(500, { error: error?.message || 'Could not create the employee account.' });
  }
});
