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
      .select('id, action, entity_id, actor_name, details, created_at')
      .in('action', [
        'admin_notify_manager_rollover',
        'manager_queued_rollover',
        'task_carried_over',
        'eod_financial_review_hold',
        'order_auto_cancelled_8pm'
      ])
      .order('created_at', { ascending: false })
      .limit(200);
    if (error || !Array.isArray(data) || !data.length) return local;

    const byRef = new Map();
    for (const item of local) {
      const k = `${String(item.orderRef || item.orderId || '').trim().toLowerCase()}::${String(item.businessDate || item.orderDate || '')}`;
      if (item.orderRef || item.orderId) byRef.set(k, item);
    }

    // Apply audit events oldest-to-newest so latest state wins and deduplicates per (orderRef, businessDate)
    const chronological = [...data].reverse();
    for (const row of chronological) {
      const meta = row.details && typeof row.details === 'object' ? row.details : {};
      const ref = String(meta.orderRef || meta.order_ref || meta.order_id || row.entity_id || '').trim();
      if (!ref) continue;
      const bDate = String(meta.business_date || meta.orderDate || String(row.created_at || '').slice(0, 10)).slice(0, 10);
      const key = `${ref.toLowerCase()}::${bDate}`;
      const existing = byRef.get(key);
      const existingTs = Date.parse(existing?.notifiedAt || 0) || 0;
      const rowTs = Date.parse(row.created_at || 0) || 0;

      if (row.action === 'admin_notify_manager_rollover') {
        if (!existing || rowTs >= existingTs) {
          byRef.set(key, {
            id: existing?.id || `ROLL-${ref}-${bDate}`,
            orderId: meta.orderId || ref,
            orderRef: ref,
            businessDate: bDate,
            alertKind: 'admin_flagged',
            customer: meta.customer || existing?.customer || 'Station Customer',
            assignedStaff: meta.assignedStaff || existing?.assignedStaff || '',
            gallonLabel: meta.gallonLabel || existing?.gallonLabel || '',
            service: meta.service || existing?.service || 'Delivery',
            status: meta.status || existing?.status || 'Unfinished',
            orderDate: meta.orderDate || existing?.orderDate || bDate,
            daysOverdue: Number(meta.daysOverdue) || 0,
            note: meta.note || meta.description || '',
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
      } else if (row.action === 'task_carried_over' || row.action === 'eod_financial_review_hold' || row.action === 'order_auto_cancelled_8pm') {
        const alertKind =
          row.action === 'task_carried_over'
            ? 'carried_over'
            : row.action === 'eod_financial_review_hold'
              ? 'financial_review_hold'
              : 'auto_cancelled';
        const staffName = String(meta.assigned_staff || existing?.assignedStaff || '').trim();
        const days = Math.max(1, Number(meta.days_carried_over || meta.daysOverdue || 1));
        const defaultNote =
          alertKind === 'carried_over'
            ? `Carried over (${days}d)${staffName ? ` · Assigned to ${staffName}` : ''}${meta.financial_hold_active ? ' · Financial hold active' : ''}`
            : alertKind === 'financial_review_hold'
              ? `Financial review hold (${meta.payment_status || 'Protected payment'}) · Never auto-cancelled`
              : `Auto-cancelled after 8:00 PM station cutoff (${meta.scheduled_date || bDate})`;

        if (!existing || rowTs >= existingTs) {
          byRef.set(key, {
            id: existing?.id || `EOD-${alertKind}-${ref}-${bDate}`,
            orderId: meta.order_id || ref,
            orderRef: ref,
            businessDate: bDate,
            alertKind,
            customer: meta.customer_name || meta.customer || existing?.customer || 'Station Customer',
            assignedStaff: staffName,
            gallonLabel: meta.gallon_label || existing?.gallonLabel || '',
            service: meta.service || existing?.service || 'Delivery',
            status: meta.status || (alertKind === 'auto_cancelled' ? 'Cancelled' : 'Carried Over'),
            paymentStatus: meta.payment_status || existing?.paymentStatus || '',
            orderDate: meta.scheduled_date || existing?.orderDate || bDate,
            daysOverdue: alertKind === 'auto_cancelled' ? 0 : days,
            note: defaultNote,
            actorName: row.actor_name || 'System EOD Rollover',
            targetRole: 'manager',
            alertStatus:
              alertKind === 'auto_cancelled'
                ? 'acknowledged'
                : existing?.alertStatus === 'queued' && (Date.parse(existing?.queuedAt || 0) || 0) >= rowTs
                  ? 'queued'
                  : 'notified_pending_queue',
            notifiedAt: row.created_at || new Date().toISOString(),
            acknowledgedAt: existing?.acknowledgedAt || null,
            acknowledgedBy: existing?.acknowledgedBy || '',
            queuedAt: existing?.queuedAt || null
          });
        }
      } else if (row.action === 'manager_queued_rollover') {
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
