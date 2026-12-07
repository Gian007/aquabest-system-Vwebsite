// Shared Admin -> Manager Unfinished End-of-Day Rollover Alert Service
// Provides non-spamming "Notify Manager to Queue" actions with cross-tab localStorage sync,
// Supabase audit_logs persistence (so Admin & Manager sync across devices), and optional Edge Function hook.

import { supabase, supabaseConfigured } from './supabaseClient.js';

export const ROLLOVER_ALERTS_STORAGE_KEY = 'aquabest-rollover-queue-alerts-v1';
export const ROLLOVER_ALERTS_EVENT = 'aquabest:rolloverAlertsUpdated';

function getStorage(customStorage) {
  if (customStorage !== undefined) return customStorage;
  return typeof window !== 'undefined' ? window.localStorage : null;
}

function readAlerts(customStorage) {
  const storage = getStorage(customStorage);
  if (!storage || typeof storage.getItem !== 'function') return [];
  try {
    const raw = storage.getItem(ROLLOVER_ALERTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeAlerts(list, customStorage) {
  const storage = getStorage(customStorage);
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(ROLLOVER_ALERTS_STORAGE_KEY, JSON.stringify(list));
    } catch {
      // Ignore storage quota errors
    }
  }
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent(ROLLOVER_ALERTS_EVENT));
    } catch {
      // Non-browser environment
    }
  }
}

export function loadRolloverAlerts({ storage } = {}) {
  return readAlerts(storage);
}

export function getRolloverAlertForOrder(alerts = [], orderRef = '') {
  const key = String(orderRef || '').trim().toLowerCase();
  if (!key) return null;
  return (Array.isArray(alerts) ? alerts : []).find(
    (a) =>
      String(a.orderRef || a.orderId || '').trim().toLowerCase() === key &&
      a.alertStatus !== 'dismissed'
  ) || null;
}

export async function fetchRolloverAlerts({ storage } = {}) {
  const local = readAlerts(storage);
  if (!supabaseConfigured || !supabase) return local;
  try {
    const { data, error } = await supabase
      .from('audit_logs')
      .select('id, action, entity_id, description, actor_name, details, created_at')
      .in('action', ['admin_notify_manager_rollover', 'manager_queued_rollover'])
      .order('created_at', { ascending: false })
      .limit(120);
    if (error || !Array.isArray(data) || !data.length) return local;

    const byRef = new Map();
    for (const item of local) {
      const k = String(item.orderRef || item.orderId || '').trim().toLowerCase();
      if (k) byRef.set(k, item);
    }

    // Apply audit events oldest-to-newest so latest state wins
    const chronological = [...data].reverse();
    for (const row of chronological) {
      const meta = row.details && typeof row.details === 'object' ? row.details : {};
      const ref = String(meta.orderRef || row.entity_id || '').trim();
      if (!ref) continue;
      const key = ref.toLowerCase();

      if (row.action === 'admin_notify_manager_rollover') {
        const existing = byRef.get(key);
        const existingTs = Date.parse(existing?.notifiedAt || 0) || 0;
        const rowTs = Date.parse(row.created_at || 0) || 0;
        if (!existing || rowTs >= existingTs) {
          byRef.set(key, {
            id: existing?.id || `ROLL-${ref}`,
            orderId: meta.orderId || ref,
            orderRef: ref,
            customer: meta.customer || existing?.customer || 'Station Customer',
            gallonLabel: meta.gallonLabel || existing?.gallonLabel || '',
            service: meta.service || existing?.service || 'Delivery',
            status: meta.status || existing?.status || 'Unfinished',
            orderDate: meta.orderDate || existing?.orderDate || '',
            daysOverdue: Number(meta.daysOverdue) || 0,
            note: meta.note || row.description || '',
            actorName: row.actor_name || 'Owner / Admin',
            targetRole: 'manager',
            alertStatus: existing?.alertStatus === 'queued' && (Date.parse(existing?.queuedAt || 0) || 0) >= rowTs
              ? 'queued'
              : 'notified_pending_queue',
            notifiedAt: row.created_at || new Date().toISOString(),
            acknowledgedAt: existing?.acknowledgedAt || null,
            acknowledgedBy: existing?.acknowledgedBy || '',
            queuedAt: existing?.queuedAt || null
          });
        }
      } else if (row.action === 'manager_queued_rollover') {
        const existing = byRef.get(key);
        if (existing) {
          byRef.set(key, {
            ...existing,
            alertStatus: 'queued',
            acknowledgedAt: row.created_at || new Date().toISOString(),
            acknowledgedBy: row.actor_name || 'Manager',
            queuedAt: row.created_at || new Date().toISOString()
          });
        }
      }
    }

    const merged = [...byRef.values()].sort(
      (a, b) => Date.parse(b.notifiedAt || 0) - Date.parse(a.notifiedAt || 0)
    );
    writeAlerts(merged, storage);
    return merged;
  } catch {
    return local;
  }
}

export async function notifyManagerToQueue(
  {
    orderId,
    orderRef,
    customer = 'Station Customer',
    gallonLabel = '',
    service = 'Delivery',
    status = 'Unfinished',
    orderDate = '',
    daysOverdue = 0,
    note = '',
    actorName = 'Owner / Admin'
  },
  { storage } = {}
) {
  const cleanRef = String(orderRef || orderId || '').trim();
  if (!cleanRef) throw new Error('Order reference is required to notify the Manager.');

  const prev = readAlerts(storage);
  const existing = getRolloverAlertForOrder(prev, cleanRef);
  // Non-spamming guard: if Manager is already notified and pending queue action, reuse existing alert
  if (existing && existing.alertStatus === 'notified_pending_queue') {
    return { alert: existing, alreadyNotified: true };
  }

  const nowIso = new Date().toISOString();
  const cleanNote =
    String(note || '').trim() ||
    `Unfinished end-of-day item (${cleanRef} · ${customer}${daysOverdue > 0 ? ` · ${daysOverdue}d carried over` : ''}) needs to be queued for action.`;

  const alert = {
    id: `ROLL-${cleanRef}-${Date.now().toString(36).slice(-4).toUpperCase()}`,
    orderId: String(orderId || cleanRef),
    orderRef: cleanRef,
    customer: String(customer || 'Station Customer').trim(),
    gallonLabel: String(gallonLabel || '').trim(),
    service: String(service || 'Delivery').trim(),
    status: String(status || 'Unfinished').trim(),
    orderDate: String(orderDate || '').trim(),
    daysOverdue: Math.max(0, Number(daysOverdue) || 0),
    note: cleanNote,
    actorName: String(actorName || 'Owner / Admin').trim(),
    targetRole: 'manager',
    alertStatus: 'notified_pending_queue',
    notifiedAt: nowIso,
    acknowledgedAt: null,
    acknowledgedBy: '',
    queuedAt: null
  };

  if (supabaseConfigured && supabase) {
    try {
      await supabase.from('audit_logs').insert({
        action: 'admin_notify_manager_rollover',
        entity_type: 'order',
        entity_id: cleanRef,
        description: cleanNote,
        actor_name: alert.actorName,
        actor_role: 'owner',
        details: {
          orderId: alert.orderId,
          orderRef: alert.orderRef,
          customer: alert.customer,
          gallonLabel: alert.gallonLabel,
          service: alert.service,
          status: alert.status,
          orderDate: alert.orderDate,
          daysOverdue: alert.daysOverdue,
          targetRole: 'manager',
          alertStatus: 'notified_pending_queue'
        }
      });
    } catch {
      // Keep local alert if offline or audit insert blocked
    }

    try {
      await supabase.functions.invoke('notify-manager-rollover', {
        body: alert
      });
    } catch {
      // Optional Edge Function hook — safe fallback when not deployed
    }
  }

  const key = cleanRef.toLowerCase();
  const next = [
    alert,
    ...prev.filter((a) => String(a.orderRef || a.orderId || '').trim().toLowerCase() !== key)
  ];
  writeAlerts(next, storage);
  return { alert, alreadyNotified: false };
}

export async function acknowledgeRolloverAlert(
  { orderRef, actorName = 'Manager', markQueued = true },
  { storage } = {}
) {
  const cleanRef = String(orderRef || '').trim();
  if (!cleanRef) return null;
  const prev = readAlerts(storage);
  const key = cleanRef.toLowerCase();
  const target = prev.find((a) => String(a.orderRef || a.orderId || '').trim().toLowerCase() === key);
  if (!target) return null;

  const nowIso = new Date().toISOString();
  const updated = {
    ...target,
    alertStatus: markQueued ? 'queued' : 'acknowledged',
    acknowledgedAt: nowIso,
    acknowledgedBy: String(actorName || 'Manager').trim(),
    queuedAt: markQueued ? nowIso : target.queuedAt
  };

  if (supabaseConfigured && supabase) {
    try {
      await supabase.from('audit_logs').insert({
        action: 'manager_queued_rollover',
        entity_type: 'order',
        entity_id: cleanRef,
        description: `Manager queued carried-over order ${cleanRef} (${target.customer}) for action.`,
        actor_name: updated.acknowledgedBy,
        actor_role: 'manager',
        details: {
          orderId: target.orderId,
          orderRef: cleanRef,
          alertStatus: updated.alertStatus
        }
      });
    } catch {
      // Retain local update safely
    }
  }

  const next = prev.map((a) =>
    String(a.orderRef || a.orderId || '').trim().toLowerCase() === key ? updated : a
  );
  writeAlerts(next, storage);
  return updated;
}

export function subscribeRolloverAlerts(onChange) {
  if (typeof window === 'undefined') return () => {};
  const onStorage = (e) => {
    if (!e || e.key === ROLLOVER_ALERTS_STORAGE_KEY) onChange();
  };
  window.addEventListener(ROLLOVER_ALERTS_EVENT, onChange);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(ROLLOVER_ALERTS_EVENT, onChange);
    window.removeEventListener('storage', onStorage);
  };
}
