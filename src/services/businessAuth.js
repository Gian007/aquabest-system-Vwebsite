// Business portal authentication is backed by Supabase Auth and public.employees.
// Roles are trusted only when an active employee row is linked to the Auth user.
import { formatSupabaseError, supabase, supabaseConfigured } from './supabaseClient.js';

const ALLOWED_ROLES = new Set(['owner', 'manager', 'staff']);

function toBusinessSession(user, employee) {
  if (!user?.id || !employee || employee.status !== 'active') return null;
  const role = String(employee.role || '').trim().toLowerCase();
  if (!ALLOWED_ROLES.has(role)) return null;
  return {
    role,
    username: user.email || employee.email || '',
    label: employee.full_name || user.email || 'AquaBest employee',
    authMode: 'supabase',
    userId: user.id,
    employeeId: employee.id,
    mustChangePassword: user.app_metadata?.must_change_password === true
  };
}

async function resolveEmployeeSession(user) {
  if (!user?.id || !supabase) return null;
  const { data: employee, error } = await supabase
    .from('employees')
    .select('id, auth_user_id, full_name, email, role, status')
    .eq('auth_user_id', user.id)
    .maybeSingle();

  if (error) {
    await supabase.auth.signOut().catch(() => {});
    throw new Error(formatSupabaseError(error, 'employees'));
  }
  const session = toBusinessSession(user, employee);
  if (!session) {
    await supabase.auth.signOut().catch(() => {});
    throw new Error('This Supabase account is not linked to an active AquaBest employee. Ask the owner to set up your employee record.');
  }
  return session;
}

function sanitizeBusinessLoginError(error) {
  const msg = String(error?.message || '').toLowerCase();
  const status = Number(error?.status || error?.statusCode || 0);
  if (
    status === 400 ||
    msg.includes('invalid login') ||
    msg.includes('invalid credentials') ||
    msg.includes('email not confirmed') ||
    msg.includes('user not found')
  ) {
    return 'Invalid email or password';
  }
  if (status === 429 || msg.includes('rate limit')) {
    return 'Too many sign-in attempts. Please wait a minute and try again.';
  }
  if (msg.includes('failed to fetch') || msg.includes('network')) {
    return 'Unable to reach AquaBest server. Check your internet connection and try again.';
  }
  return 'Invalid email or password';
}

export async function loginBusinessAccount(email, password) {
  if (!supabaseConfigured || !supabase) {
    throw new Error('Business sign-in is unavailable because Supabase is not configured.');
  }
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail.includes('@')) throw new Error('Enter your employee email address.');

  const { data, error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
  if (error) throw new Error(sanitizeBusinessLoginError(error));
  try {
    return await resolveEmployeeSession(data.user);
  } catch (err) {
    await supabase.auth.signOut().catch(() => {});
    throw err;
  }
}

export async function requestBusinessPasswordReset(email) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Enter a valid employee email address.');
  }
  if (!supabaseConfigured || !supabase) {
    throw new Error('Password recovery email is unavailable because Supabase is not configured.');
  }
  const redirectTo =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname || '/'}?view=business&recovery=1`
      : undefined;
  const { error } = await supabase.auth.resetPasswordForEmail(
    cleanEmail,
    redirectTo ? { redirectTo } : undefined
  );
  if (error) {
    const status = Number(error?.status || error?.statusCode || 0);
    if (status === 429 || /rate limit/i.test(String(error?.message || ''))) {
      throw new Error('Too many reset requests. Please wait a minute before trying again.');
    }
    throw new Error('Could not send password reset email right now. Please try again or contact your Admin.');
  }
  return { sent: true, email: cleanEmail };
}

export async function completeBusinessPasswordRecovery(password) {
  if (!supabaseConfigured || !supabase) {
    throw new Error('Password recovery is unavailable because Supabase is not configured.');
  }
  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    throw new Error(error?.message || 'Could not update your password. Request a fresh reset link and try again.');
  }
  return { requiresSignIn: false };
}

export async function getBusinessSession() {
  if (!supabaseConfigured || !supabase) return null;
  const { data, error } = await supabase.auth.getSession();
  if (error) throw new Error(formatSupabaseError(error, 'business-auth'));
  if (!data.session?.user) return null;
  return resolveEmployeeSession(data.session.user);
}

// Non-destructive role check for root `/` redirects: never signs out customer sessions.
export async function peekBusinessSession() {
  if (!supabaseConfigured || !supabase) return null;
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error || !data.session?.user?.id) return null;
    const { data: employee, error: empErr } = await supabase
      .from('employees')
      .select('id, auth_user_id, full_name, email, role, status')
      .eq('auth_user_id', data.session.user.id)
      .maybeSingle();
    if (empErr || !employee) return null;
    return toBusinessSession(data.session.user, employee);
  } catch {
    return null;
  }
}

export async function logoutBusinessAccount() {
  if (supabaseConfigured && supabase) {
    const { error } = await supabase.auth.signOut();
    if (error) throw new Error(formatSupabaseError(error, 'business-auth'));
  }
}

export async function changeEmployeePassword(password) {
  if (!supabaseConfigured || !supabase) throw new Error('Password changes are unavailable because Supabase is not configured.');
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw new Error(formatSupabaseError(sessionError, 'business-auth'));
  const email = sessionData.session?.user?.email;
  if (!email) throw new Error('Your sign-in session expired. Sign in again and retry the password change.');

  const { data, error: functionError } = await supabase.functions.invoke('complete-employee-password-change', { body: { password } });
  if (functionError) throw new Error(formatSupabaseError(functionError, 'complete-employee-password-change'));
  if (data?.error) throw new Error(data.error);

  // The admin password update can invalidate the existing refresh token.
  // Replace that session with a fresh sign-in using the password just saved.
  await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
  const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
  if (signInError) {
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
    return { requiresSignIn: true };
  }
  return { requiresSignIn: false };
}
