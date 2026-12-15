// Official Supabase BaaS client for AquaBest (React 19 + Vite 8 Web App).
// Supports both Supabase publishable keys (sb_publishable_...) and legacy anon JWT keys (eyJ...).
// Requires VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to load shared application data.

import { createClient } from '@supabase/supabase-js';

const env = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {};
export const supabaseUrl = String(env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
export const supabaseAnonKey = String(
  env.VITE_SUPABASE_ANON_KEY || env.VITE_SUPABASE_PUBLISHABLE_KEY || ''
).trim();

export const supabaseKeyType = supabaseAnonKey.startsWith('sb_publishable_')
  ? 'publishable'
  : supabaseAnonKey.startsWith('eyJ')
    ? 'legacy_jwt'
    : supabaseAnonKey
      ? 'custom'
      : 'missing';

export const supabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase = supabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: 'aquabest-supabase-auth-session-v1'
      }
    })
  : null;

export function formatSupabaseError(error, context = '') {
  if (!error) return 'Something went wrong while saving station data. Please try again.';
  const rawMessage = error.message || error.error_description || error.error || String(error);
  logBackendError(error, context);
  return userFacingBackendMessage(error, rawMessage);
}

export function formatUserFacingSupabaseError(error, context = '') {
  if (!error) return 'The station could not complete this request. Please try again.';
  const raw = typeof error === 'string' ? error : (error.message || error.error_description || String(error));
  if (typeof error === 'object') logBackendError(error, context);
  else if (typeof console !== 'undefined' && typeof console.error === 'function') {
    console.error(`[AquaBest:${context || 'backend'}]`, raw);
  }
  return userFacingBackendMessage(error, raw);
}

function logBackendError(error, context = '') {
  if (typeof console === 'undefined' || typeof console.error !== 'function') return;
  console.error(`[AquaBest:${context || 'backend'}] Backend request failed`, {
    code: error?.code || error?.error_code || '',
    status: error?.status || error?.statusCode || '',
    message: error?.message || error?.error_description || error?.error || String(error),
    details: error?.details || '',
    hint: error?.hint || ''
  });
}

function userFacingBackendMessage(error, rawMessage = '') {
  const raw = String(rawMessage || '');
  const code = typeof error === 'object' && error ? (error.code || error.error_code || '') : '';
  const authCode = String(code || '').toLowerCase();
  if (authCode === 'invalid_credentials' || /invalid login credentials/i.test(raw)) {
    return 'The email or password is incorrect. Check your details and try again.';
  }
  if (authCode === 'email_not_confirmed' || /email not confirmed/i.test(raw)) {
    return 'Verify your email address before signing in.';
  }
  if (/every order must be ready and assigned to your employee account before dispatch/i.test(raw)) {
    return 'Some selected orders are not ready for dispatch or are not assigned to your account. Refresh the task list and check their status and assignment.';
  }
  if (code === '42501' || /row-level security|permission denied/i.test(raw)) {
    return 'You do not have access to complete this action. Check that the task is assigned to you, then refresh and try again.';
  }
  if (code === 'PGRST205' || code === '42703' || /schema cache|column .* does not exist|relation .* does not exist/i.test(raw)) {
    return 'Station records could not be loaded because a system update is needed. Please contact the station administrator.';
  }
  if (code === '23514' || /check constraint/i.test(raw)) {
    return 'Some information does not meet the requirements. Review the details and try again.';
  }
  if (/failed to fetch|network|timeout|abort/i.test(raw)) {
    return 'Could not reach the station. Check your internet connection and try again.';
  }
  const technicalError = Boolean(code)
    || /supabase|postgrest|postgres|sqlstate|row-level security|edge function|\bHTTP\s*\d{3}\b|\[(?:[a-z_]+)\]\s*\[(?:\d{4,5}|HTTP\s*\d+)/i.test(raw)
    || /^[A-Z0-9]{5}\s*:/i.test(raw)
    || /database error|schema cache|violates .* constraint|violates row-level|new row violates|relation .* does not exist|function .* does not exist|could not find the function|SQLSTATE|^ERROR:\s*\d{5}/i.test(raw);
  if (technicalError) {
    return 'The station could not complete this request. Please try again. If it continues, contact a manager.';
  }
  return raw || 'The station could not complete this request. Please try again. If it continues, contact a manager.';
}

export async function checkSupabaseReachable(timeoutMs = 4500) {
  if (!supabaseConfigured) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  if (typeof fetch !== 'function') return false;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(`${supabaseUrl}/auth/v1/settings`, {
      headers: { apikey: supabaseAnonKey },
      signal: controller?.signal
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function testSupabaseConnection() {
  if (!supabaseConfigured || !supabase) {
    return {
      ok: false,
      authOk: false,
      schemaReady: false,
      keyType: supabaseKeyType,
      message: 'Shared station data is not configured on this device. Contact the system administrator.'
    };
  }
  try {
    const res = await fetch(`${supabaseUrl}/auth/v1/settings`, {
      headers: { apikey: supabaseAnonKey }
    });
    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      if (typeof console !== 'undefined' && typeof console.error === 'function') {
        console.error('[AquaBest:station-connectivity] Authentication probe failed', {
          status: res.status,
          response: bodyText
        });
      }
      return {
        ok: false,
        authOk: false,
        schemaReady: false,
        keyType: supabaseKeyType,
        httpStatus: res.status,
        message: 'Station sign-in is temporarily unavailable. Please try again later or contact the system administrator.'
      };
    }
    const settings = await res.json().catch(() => ({}));

    const probeTables = ['products', 'payment_configs', 'orders', 'inventory', 'expenses', 'lent_assets'];
    const checks = await Promise.all(
      probeTables.map(async (table) => {
        const { error, status } = await supabase.from(table).select('*', { head: true, count: 'exact' });
        return {
          table,
          status,
          ok: !error,
          code: error?.code || '',
          error: error ? formatSupabaseError(error, table) : ''
        };
      })
    );

    const missingTables = checks.filter((c) => c.code === 'PGRST205').map((c) => c.table);
    const permissionIssues = checks.filter((c) => c.code === '42501').map((c) => c.table);
    const schemaReady = missingTables.length === 0 && checks.every((c) => c.ok || c.code === '42501');

    let message = 'Station server connected and ready.';
    if (missingTables.length > 0) {
      message = 'Station records are not fully set up yet. Contact the system administrator.';
    } else if (permissionIssues.length > 0) {
      message = 'Some station records require an authorized account. Sign in again and retry.';
    }

    return {
      ok: true,
      authOk: true,
      schemaReady,
      keyType: supabaseKeyType,
      httpStatus: res.status,
      message,
      phoneLoginEnabled: Boolean(settings?.external?.phone),
      emailLoginEnabled: Boolean(settings?.external?.email),
      missingTables,
      tableChecks: checks
    };
  } catch (err) {
    if (typeof console !== 'undefined' && typeof console.error === 'function') {
      console.error('[AquaBest:station-connectivity] Connection probe failed', err);
    }
    return {
      ok: false,
      authOk: false,
      schemaReady: false,
      keyType: supabaseKeyType,
      message: 'Could not reach the station server. Check your internet connection and try again.'
    };
  }
}
