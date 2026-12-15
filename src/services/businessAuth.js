import { authFeedback, isAccountExistenceResponse } from './authFeedback.js';
// Business portal authentication is backed by Supabase Auth and public.employees.
// Roles are trusted only when an active employee row is linked to the Auth user.
// Local demo mode (`vite --mode demo` with `VITE_DATA_MODE=demo` and empty Supabase env)
// provides strictly isolated synthetic sessions for local UI review only.
import { formatSupabaseError, supabase, supabaseConfigured } from './supabaseClient.js';

const ALLOWED_ROLES = new Set(['owner', 'manager', 'staff']);
const DEMO_BUSINESS_SESSION_KEY = 'aquabest-demo-business-session-v1';

export function isDemoBusinessMode() {
  const env = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {};
  return !supabaseConfigured && env.MODE === 'demo' && env.VITE_DATA_MODE === 'demo';
}

export const DEMO_BUSINESS_ACCOUNTS = Object.freeze([
  {
    role: 'owner',
    roleLabel: 'Admin',
    email: 'demo.admin@aquabest.local',
    password: 'Demo1234!',
    label: 'Elena Reyes',
    phone: '+639171000001',
    userId: 'demo-owner-001',
    employeeId: 'emp-demo-owner'
  },
  {
    role: 'manager',
    roleLabel: 'Manager',
    email: 'demo.manager@aquabest.local',
    password: 'Demo1234!',
    label: 'Marco Santos',
    phone: '+639171000002',
    userId: 'demo-manager-001',
    employeeId: 'emp-demo-manager'
  },
  {
    role: 'staff',
    roleLabel: 'Staff',
    email: 'demo.staff@aquabest.local',
    password: 'Demo1234!',
    label: 'Carlo Mendoza',
    phone: '+639171000003',
    userId: 'demo-staff-001',
    employeeId: 'emp-demo-staff'
  }
]);

function readDemoSession() {
  if (!isDemoBusinessMode() || typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(DEMO_BUSINESS_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.userId || !ALLOWED_ROLES.has(parsed.role)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeDemoSession(session) {
  if (typeof window === 'undefined') return;
  try {
    if (!session) window.sessionStorage.removeItem(DEMO_BUSINESS_SESSION_KEY);
    else window.sessionStorage.setItem(DEMO_BUSINESS_SESSION_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage errors
  }
}

export function updateDemoBusinessSession(patch = {}) {
  const current = readDemoSession();
  if (!current) return null;
  const next = {
    ...current,
    ...(patch.label ? { label: String(patch.label).trim() } : {}),
    ...(patch.phone !== undefined ? { phone: patch.phone } : {})
  };
  writeDemoSession(next);
  return next;
}

export function loginDemoBusinessRole(roleOrEmail) {
  if (!isDemoBusinessMode()) {
    throw new Error('Demo sign-in is only available in local demo mode.');
  }
  const needle = String(roleOrEmail || '').trim().toLowerCase();
  const match = DEMO_BUSINESS_ACCOUNTS.find(
    (entry) => entry.role === needle || entry.email === needle
  );
  if (!match) throw new Error('Invalid demo business role.');
  const session = {
    role: match.role,
    username: match.email,
    label: match.label,
    phone: match.phone,
    authMode: 'demo',
    userId: match.userId,
    employeeId: match.employeeId,
    mustChangePassword: false
  };
  writeDemoSession(session);
  return session;
}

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
    throw new Error('Could not load your employee profile. Check your connection and try again.');
  }
  const session = toBusinessSession(user, employee);
  if (!session) {
    await supabase.auth.signOut().catch(() => {});
    throw new Error('This account is not linked to an active AquaBest employee. Ask the owner to set up your employee record.');
  }
  return session;
}

export async function loginBusinessAccount(email, password) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (isDemoBusinessMode()) {
    if (!cleanEmail.includes('@')) throw new Error('Enter your employee email address.');
    const match = DEMO_BUSINESS_ACCOUNTS.find(
      (entry) => entry.email === cleanEmail && entry.password === password
    );
    if (!match) throw new Error('Invalid email or password');
    return loginDemoBusinessRole(match.role);
  }
  if (!supabaseConfigured || !supabase) {
    throw new Error('Employee sign-in is temporarily unavailable. Contact the system administrator.');
  }
  if (!cleanEmail.includes('@')) throw new Error('Enter your employee email address.');

  const { data, error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
  if (error) throw new Error(authFeedback(error));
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
  if (isDemoBusinessMode()) {
    return { sent: true, email: cleanEmail, mode: 'demo' };
  }
  if (!supabaseConfigured || !supabase) {
    throw new Error('Password recovery is temporarily unavailable. Contact the system administrator.');
  }
  const redirectTo =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname || '/'}?view=business&recovery=1`
      : undefined;
  const { error } = await supabase.auth.resetPasswordForEmail(
    cleanEmail,
    redirectTo ? { redirectTo } : undefined
  );
  if (error && !isAccountExistenceResponse(error)) throw new Error(authFeedback(error, 'recovery'));
  return { sent: true, email: cleanEmail };
}

export async function completeBusinessPasswordRecovery(password) {
  if (!supabaseConfigured || !supabase) {
    throw new Error('Password recovery is temporarily unavailable. Contact the system administrator.');
  }
  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    throw new Error(authFeedback(error, 'reset'));
  }
  await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
  return { requiresSignIn: true };
}

export async function getBusinessSession() {
  if (isDemoBusinessMode()) return readDemoSession();
  if (!supabaseConfigured || !supabase) return null;
  const { data, error } = await supabase.auth.getSession();
  if (error) throw new Error(formatSupabaseError(error, 'business-auth'));
  if (!data.session?.user) return null;
  return resolveEmployeeSession(data.session.user);
}

// Non-destructive role check for root `/` redirects: never signs out customer sessions.
export async function peekBusinessSession() {
  if (isDemoBusinessMode()) return readDemoSession();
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
  writeDemoSession(null);
  if (supabaseConfigured && supabase) {
    const { error } = await supabase.auth.signOut();
    if (error) throw new Error(formatSupabaseError(error, 'business-auth'));
  }
}

export async function changeEmployeePassword(password) {
  if (!supabaseConfigured || !supabase) throw new Error('Password changes are temporarily unavailable. Contact the system administrator.');
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw new Error(formatSupabaseError(sessionError, 'business-auth'));
  const email = sessionData.session?.user?.email;
  if (!email) throw new Error('Your sign-in session expired. Sign in again and retry the password change.');

  const { data, error: functionError } = await supabase.functions.invoke('complete-employee-password-change', { body: { password } });
  if (functionError) throw new Error(authFeedback(functionError, 'reset'));
  if (data?.error) throw new Error('Could not change your password. Sign in again and retry.');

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
