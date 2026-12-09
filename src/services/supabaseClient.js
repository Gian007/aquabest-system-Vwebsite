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
  if (!error) return context ? `${context}: Unknown Supabase error.` : 'Unknown Supabase error.';
  const code = error.code || error.error_code || '';
  const status = error.status || error.statusCode || '';
  const rawMessage = error.message || error.error_description || error.error || String(error);
  const details = error.details ? ` (${error.details})` : '';
  const hint = error.hint ? ` Hint: ${error.hint}` : '';
  const prefix = context ? `[${context}] ` : '';
  const codeTag = [status ? `HTTP ${status}` : '', code].filter(Boolean).join(' / ');
  const tagPart = codeTag ? `[${codeTag}] ` : '';

  if (code === 'PGRST205') {
    return `${prefix}${tagPart}${rawMessage} — Run backend/schema/supabase-aquabest-setup.sql in Supabase SQL Editor to create missing tables.`;
  }
  if (code === '42703') {
    return `${prefix}${tagPart}${rawMessage} — Run backend/schema/supabase-aquabest-setup.sql in Supabase SQL Editor to add missing columns.`;
  }
  if (code === '42501') {
    return `${prefix}${tagPart}${rawMessage} — Blocked by Supabase RLS or table permissions (sign in with an authorized Supabase account or verify SQL RLS policies).`;
  }
  if (code === '23514') {
    return `${prefix}${tagPart}${rawMessage}${details} — Database check constraint mismatch.`;
  }

  return `${prefix}${tagPart}${rawMessage}${details}${hint}`;
}

export function formatUserFacingSupabaseError(error, context = '') {
  if (!error) return 'Something went wrong while communicating with the station server. Please retry.';
  const raw = typeof error === 'string' ? error : (error.message || error.error_description || String(error));
  const code = typeof error === 'object' ? (error.code || error.error_code || '') : '';
  if (typeof console !== 'undefined' && typeof console.warn === 'function') {
    console.warn(`[AquaBest:${context || 'supabase'}]`, code || 'ERR', raw.slice(0, 240));
  }
  if (code === '42501' || /row-level security|permission denied/i.test(raw)) {
    return 'Your account does not have permission for this action, or your session has expired. Sign in again and retry.';
  }
  if (code === 'PGRST205' || code === '42703' || /does not exist|schema cache/i.test(raw)) {
    return 'Some station records could not sync because a server schema update is pending. Contact the station administrator.';
  }
  if (code === '23514' || /check constraint/i.test(raw)) {
    return 'The submitted values did not match station validation rules. Review your entry and try again.';
  }
  if (/failed to fetch|network|timeout|abort/i.test(raw)) {
    return 'Could not reach the station server. Check your internet connection and retry.';
  }
  return 'Could not complete this request right now. Please refresh and try again.';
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
      message: 'Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY in .env. Shared data is unavailable until Supabase is configured.'
    };
  }
  try {
    const res = await fetch(`${supabaseUrl}/auth/v1/settings`, {
      headers: { apikey: supabaseAnonKey }
    });
    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      return {
        ok: false,
        authOk: false,
        schemaReady: false,
        keyType: supabaseKeyType,
        httpStatus: res.status,
        message: `Supabase Auth answered HTTP ${res.status}${bodyText ? `: ${bodyText.slice(0, 180)}` : ''}. Verify VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.`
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

    let message = 'Connected to Supabase BaaS (Auth + schema ready).';
    if (missingTables.length > 0) {
      message = `Supabase Auth is reachable (HTTP 200), but ${missingTables.length} required table(s) are missing (${missingTables.join(', ')}). Run backend/schema/supabase-aquabest-setup.sql in Supabase SQL Editor.`;
    } else if (permissionIssues.length > 0) {
      message = `Supabase Auth is reachable (HTTP 200), and schema exists; ${permissionIssues.join(', ')} require an authenticated session via RLS.`;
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
    return {
      ok: false,
      authOk: false,
      schemaReady: false,
      keyType: supabaseKeyType,
      message: `Could not reach Supabase: ${err?.message || 'network error'}`
    };
  }
}
