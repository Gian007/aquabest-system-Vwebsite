// Persistent Offline Outbox & Connectivity Auto-Merge Engine (Phase H Hardened)
// Operational Rules:
//   - Offline Shared Queues: Read-only (no Claim / double-claim prevention)
//   - Offline My Tasks: Completion support bound strictly to authenticated employee identity
//   - Cross-Account Isolation: Events record ownerAuthUserId + ownerEmployeeId; flush NEVER replays
//     financial or inventory mutations under a different employee's session.
//   - Concurrent-Tab Safety: Uses localStorage lease lock + in-memory guard to prevent duplicate flush.
//   - Logout Safety: clearOfflineOutboxForUser removes pending queued items cleanly when requested.

import { checkSupabaseReachable, supabaseConfigured } from './supabaseClient.js';

export const OFFLINE_OUTBOX_KEY = 'aquabest-offline-outbox-v1';
const OFFLINE_FLUSH_LOCK_KEY = 'aquabest-offline-outbox-lock-v1';
const FLUSH_LOCK_TTL_MS = 20000;

let inMemoryFlushInProgress = false;

export function makeClientEventId(prefix = 'ev', entityId = '') {
  const safeEntity = String(entityId || 'task').replace(/[^a-zA-Z0-9_-]/g, '');
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${safeEntity}-${Date.now()}-${rand}`;
}

function getStorage(customStorage) {
  if (customStorage !== undefined) return customStorage;
  return typeof window !== 'undefined' ? window.localStorage : null;
}

export function readOfflineOutbox({ storage } = {}) {
  const store = getStorage(storage);
  if (!store || typeof store.getItem !== 'function') return [];
  try {
    const raw = store.getItem(OFFLINE_OUTBOX_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeOfflineOutbox(items, { storage } = {}) {
  const store = getStorage(storage);
  if (!store || typeof store.setItem !== 'function') return [];
  try {
    store.setItem(OFFLINE_OUTBOX_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
  return items;
}

function matchesOwnerContext(item, ownerContext = {}) {
  const reqAuthId = String(ownerContext?.authUserId || '').trim();
  const reqEmpId = String(ownerContext?.employeeId || '').trim();
  const itemAuthId = String(item?.ownerAuthUserId || '').trim();
  const itemEmpId = String(item?.ownerEmployeeId || '').trim();

  // If caller provides an authenticated identity, NEVER replay events owned by another account
  if (reqAuthId) {
    if (itemAuthId && itemAuthId !== reqAuthId) return false;
    if (!itemAuthId && reqEmpId && itemEmpId && itemEmpId !== reqEmpId) return false;
  } else if (reqEmpId) {
    if (itemEmpId && itemEmpId !== reqEmpId) return false;
  }
  return true;
}

export function enqueueOfflineTaskEvent(event, { storage } = {}) {
  const current = readOfflineOutbox({ storage });
  const clientEventId = event.client_event_id || makeClientEventId(event.type || 'task', event.orderId);
  if (current.some((e) => e.client_event_id === clientEventId)) {
    return current;
  }
  const record = {
    ...event,
    client_event_id: clientEventId,
    ownerAuthUserId: String(event.ownerAuthUserId || event.authUserId || '').trim(),
    ownerEmployeeId: String(event.ownerEmployeeId || event.employeeId || '').trim(),
    queuedAt: event.queuedAt || new Date().toISOString(),
    syncStatus: 'pending',
    attempts: 0,
    lastError: ''
  };
  const next = [...current, record];
  writeOfflineOutbox(next, { storage });
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('aquabest-outbox-updated', { detail: { count: next.length } }));
  }
  return next;
}

export function getPendingOutboxCount(ownerContext = {}, { storage } = {}) {
  return readOfflineOutbox({ storage }).filter(
    (item) => item.syncStatus !== 'synced' && matchesOwnerContext(item, ownerContext)
  ).length;
}

export function clearOfflineOutboxOnLogout({ authUserId = '', employeeId = '', clearAll = false, storage } = {}) {
  const current = readOfflineOutbox({ storage });
  if (!current.length) return [];
  const next = clearAll
    ? []
    : current.filter((item) => !matchesOwnerContext(item, { authUserId, employeeId }));
  writeOfflineOutbox(next, { storage });
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('aquabest-outbox-updated', { detail: { count: next.length } }));
  }
  return next;
}

function acquireTabLock(storage) {
  const store = getStorage(storage);
  if (!store || typeof store.getItem !== 'function' || typeof store.setItem !== 'function') {
    return 'local-lock';
  }
  const now = Date.now();
  try {
    const raw = store.getItem(OFFLINE_FLUSH_LOCK_KEY);
    if (raw) {
      const existing = JSON.parse(raw);
      if (existing && Number(existing.expiresAt) > now) {
        return null;
      }
    }
    const token = `lock-${now}-${Math.random().toString(36).slice(2, 8)}`;
    store.setItem(OFFLINE_FLUSH_LOCK_KEY, JSON.stringify({ token, expiresAt: now + FLUSH_LOCK_TTL_MS }));
    return token;
  } catch {
    return 'local-lock';
  }
}

function releaseTabLock(token, storage) {
  const store = getStorage(storage);
  if (!store || typeof store.getItem !== 'function' || typeof store.removeItem !== 'function') return;
  try {
    const raw = store.getItem(OFFLINE_FLUSH_LOCK_KEY);
    if (!raw) return;
    const existing = JSON.parse(raw);
    if (!existing || existing.token === token) {
      store.removeItem(OFFLINE_FLUSH_LOCK_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export async function flushOfflineOutbox(syncHandler, ownerContext = {}) {
  const storage = ownerContext?.storage;
  const queue = readOfflineOutbox({ storage });
  const pending = queue.filter((item) => item.syncStatus !== 'synced');
  if (!pending.length) {
    return { syncedCount: 0, failedCount: 0, skippedForeignCount: 0, remaining: 0 };
  }

  if (inMemoryFlushInProgress) {
    return { syncedCount: 0, failedCount: 0, skippedForeignCount: 0, remaining: pending.length, locked: true };
  }

  const lockToken = acquireTabLock(storage);
  if (!lockToken) {
    return { syncedCount: 0, failedCount: 0, skippedForeignCount: 0, remaining: pending.length, locked: true };
  }

  inMemoryFlushInProgress = true;
  let syncedCount = 0;
  let failedCount = 0;
  let skippedForeignCount = 0;
  const remaining = [];

  try {
    const latestQueue = readOfflineOutbox({ storage });
    for (const item of latestQueue) {
      if (item.syncStatus === 'synced') continue;

      // Cross-account protection: never replay another employee's financial/inventory mutation!
      if (!matchesOwnerContext(item, ownerContext)) {
        skippedForeignCount += 1;
        remaining.push(item);
        continue;
      }

      // If an unowned legacy item exists and a logged-in user tries to flush a financial/delivery mutation,
      // require explicit ownerAuthUserId match rather than replaying blindly under a new account.
      const isSensitive = ['delivery_complete', 'delivery_cancel'].includes(item.type);
      if (isSensitive && ownerContext?.authUserId && !item.ownerAuthUserId) {
        skippedForeignCount += 1;
        remaining.push({
          ...item,
          lastError: 'Held: original staff identity missing — reconfirm manually under your account.'
        });
        continue;
      }

      try {
        await syncHandler(item);
        syncedCount += 1;
      } catch (err) {
        failedCount += 1;
        remaining.push({
          ...item,
          attempts: (Number(item.attempts) || 0) + 1,
          lastError: err?.message || 'Sync error'
        });
      }
    }

    writeOfflineOutbox(remaining, { storage });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('aquabest-outbox-updated', {
          detail: { count: remaining.length, syncedCount, failedCount, skippedForeignCount }
        })
      );
    }
    return { syncedCount, failedCount, skippedForeignCount, remaining: remaining.length };
  } finally {
    inMemoryFlushInProgress = false;
    releaseTabLock(lockToken, storage);
  }
}

export async function detectEffectiveOnlineStatus() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { online: false, supabaseReachable: false };
  }
  if (!supabaseConfigured) {
    return { online: true, supabaseReachable: false };
  }
  const reachable = await checkSupabaseReachable();
  return { online: reachable, supabaseReachable: reachable };
}
