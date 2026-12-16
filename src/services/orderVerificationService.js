// High-Value (> ₱300 / ₱400) & Anti-Spam Order Manager Verification Service
// Persists Admin rules in Supabase `public.business_settings` (`setting_key = 'order_verification_rules'`)
// with safe localStorage caching and audit_logs recording for approve/reject decisions.

import { supabase, supabaseConfigured } from './supabaseClient.js';
import { recordAuditEvent } from './auditLogService.js';
import { formatShortOrderId } from '../utils/shortIds.js';
import { isDigitalPaymentMethod } from './paymentConfigService.js';

export const ORDER_VERIFICATION_SETTINGS_KEY = 'order_verification_rules';
export const ORDER_VERIFICATION_STORAGE_KEY = 'aquabest-order-verification-rules-v1';
export const ORDER_VERIFICATION_REVIEWS_KEY = 'aquabest-order-verification-reviews-v1';
export const ORDER_VERIFICATION_EVENT = 'aquabest:orderVerificationUpdated';

export const MANAGER_VERIFICATION_STATUS_LABEL = 'Pending Manager Verification';

export const DEFAULT_VERIFICATION_RULES = Object.freeze({
  enabled: true,
  high_value_threshold_php: 300,
  max_items_per_order: 10,
  rapid_order_window_minutes: 10,
  rapid_order_max_count: 2
});

function getStorage(customStorage) {
  if (customStorage !== undefined) return customStorage;
  return typeof window !== 'undefined' ? window.localStorage : null;
}

function emitVerificationUpdated(detail = {}) {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(ORDER_VERIFICATION_EVENT, { detail }));
  } catch {
    // Non-browser environment
  }
}

export function normalizeVerificationRules(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const enabled = src.enabled !== undefined ? Boolean(src.enabled) : DEFAULT_VERIFICATION_RULES.enabled;
  const rawThreshold = Number(src.high_value_threshold_php ?? src.highValueThresholdPhp ?? DEFAULT_VERIFICATION_RULES.high_value_threshold_php);
  const threshold = Number.isFinite(rawThreshold) && rawThreshold >= 50
    ? Math.min(100000, Math.round(rawThreshold))
    : DEFAULT_VERIFICATION_RULES.high_value_threshold_php;

  const rawMaxItems = Number(src.max_items_per_order ?? src.maxItemsPerOrder ?? DEFAULT_VERIFICATION_RULES.max_items_per_order);
  const maxItems = Number.isFinite(rawMaxItems) && rawMaxItems >= 2
    ? Math.min(200, Math.floor(rawMaxItems))
    : DEFAULT_VERIFICATION_RULES.max_items_per_order;

  const rawWindow = Number(src.rapid_order_window_minutes ?? src.rapidOrderWindowMinutes ?? DEFAULT_VERIFICATION_RULES.rapid_order_window_minutes);
  const windowMins = Number.isFinite(rawWindow) && rawWindow >= 1
    ? Math.min(180, Math.floor(rawWindow))
    : DEFAULT_VERIFICATION_RULES.rapid_order_window_minutes;

  const rawMaxOrders = Number(src.rapid_order_max_count ?? src.rapidOrderMaxCount ?? DEFAULT_VERIFICATION_RULES.rapid_order_max_count);
  const maxRecentOrders = Number.isFinite(rawMaxOrders) && rawMaxOrders >= 1
    ? Math.min(20, Math.floor(rawMaxOrders))
    : DEFAULT_VERIFICATION_RULES.rapid_order_max_count;

  return {
    enabled,
    high_value_threshold_php: threshold,
    max_items_per_order: maxItems,
    rapid_order_window_minutes: windowMins,
    rapid_order_max_count: maxRecentOrders
  };
}

export function loadLocalVerificationRules({ storage } = {}) {
  const store = getStorage(storage);
  if (!store || typeof store.getItem !== 'function') return { ...DEFAULT_VERIFICATION_RULES };
  try {
    const raw = store.getItem(ORDER_VERIFICATION_STORAGE_KEY);
    return raw ? normalizeVerificationRules(JSON.parse(raw)) : { ...DEFAULT_VERIFICATION_RULES };
  } catch {
    return { ...DEFAULT_VERIFICATION_RULES };
  }
}

export function saveLocalVerificationRules(rules, { storage } = {}) {
  const normalized = normalizeVerificationRules(rules);
  const store = getStorage(storage);
  if (store && typeof store.setItem === 'function') {
    try {
      store.setItem(ORDER_VERIFICATION_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore storage quota errors
    }
  }
  emitVerificationUpdated({ source: 'rules', rules: normalized });
  return normalized;
}

export async function loadVerificationRules({ storage } = {}) {
  const local = loadLocalVerificationRules({ storage });
  if (!supabaseConfigured || !supabase) return local;
  try {
    const { data, error } = await supabase
      .from('business_settings')
      .select('setting_value')
      .eq('setting_key', ORDER_VERIFICATION_SETTINGS_KEY)
      .maybeSingle();
    if (error || !data?.setting_value) return local;
    const normalized = normalizeVerificationRules(data.setting_value);
    saveLocalVerificationRules(normalized, { storage });
    return normalized;
  } catch {
    return local;
  }
}

export async function saveVerificationRules(rules, { actorName = 'Owner / Super Admin', storage } = {}) {
  const normalized = saveLocalVerificationRules(rules, { storage });
  let persistedToSupabase = false;
  if (supabaseConfigured && supabase) {
    const { error } = await supabase.rpc('save_owner_station_settings', {
      p_key: ORDER_VERIFICATION_SETTINGS_KEY,
      p_value: normalized
    });
    if (!error) {
      persistedToSupabase = true;
    } else {
      // Keep local save working smoothly even before migration is deployed
      const missingSupport = /Invalid station settings|save_owner_station_settings/i.test(String(error.message || ''));
      if (!missingSupport) throw new Error(error.message || 'Could not save order verification settings.');
    }
  }
  await recordAuditEvent?.({
    category: 'Settings',
    action: 'order_verification_rules_saved',
    entityType: 'business_settings',
    entityId: ORDER_VERIFICATION_SETTINGS_KEY,
    actorName,
    actorRole: 'owner',
    description: `Updated order verification gate: ${normalized.enabled ? `High-value > ₱${normalized.high_value_threshold_php}, max ${normalized.max_items_per_order} items, ${normalized.rapid_order_max_count}+ orders / ${normalized.rapid_order_window_minutes}m` : 'Disabled'}`,
    details: normalized
  }).catch(() => {});
  return { rules: normalized, persistedToSupabase };
}

function readLocalReviewMap(storage) {
  const store = getStorage(storage);
  if (!store || typeof store.getItem !== 'function') return {};
  try {
    const parsed = JSON.parse(store.getItem(ORDER_VERIFICATION_REVIEWS_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalReviewMap(map, storage) {
  const store = getStorage(storage);
  if (store && typeof store.setItem === 'function') {
    try {
      store.setItem(ORDER_VERIFICATION_REVIEWS_KEY, JSON.stringify(map));
    } catch {
      // Ignore quota errors
    }
  }
  emitVerificationUpdated({ source: 'reviews' });
}

export function saveLocalOrderVerificationDecision(orderId, decisionRecord, { storage } = {}) {
  if (!orderId) return;
  const map = readLocalReviewMap(storage);
  map[orderId] = {
    ...decisionRecord,
    updatedAt: new Date().toISOString()
  };
  writeLocalReviewMap(map, storage);
}

// Evaluate whether a new order draft triggers High-Value or Anti-Spam Manager Verification.
export function evaluateOrderVerificationGate(
  orderDraft,
  recentOrders = [],
  rules = loadLocalVerificationRules(),
  now = new Date()
) {
  const cfg = normalizeVerificationRules(rules);
  if (!cfg.enabled || !orderDraft || typeof orderDraft !== 'object') {
    return { requiresVerification: false, flagType: null, reasons: [], summary: '' };
  }

  // Instant walk-in counter sales are verified in-person by station staff
  const src = String(orderDraft.source || 'Online').trim();
  const svc = String(orderDraft.service || '').trim();
  if (src === 'Walk-in' && (!svc || svc === 'Walk-in')) {
    return { requiresVerification: false, flagType: null, reasons: [], summary: '' };
  }

  const items = Array.isArray(orderDraft.items) ? orderDraft.items : [];
  const totalQty = items.reduce((sum, it) => sum + Math.max(0, Number(it.quantity) || 0), 0) || Number(orderDraft.quantity) || 0;
  const totalAmount = Number(orderDraft.totalAmount ?? orderDraft.amount ?? 0) || 0;

  const reasons = [];
  let isHighValue = false;
  let isSpam = false;

  if (totalAmount >= cfg.high_value_threshold_php) {
    isHighValue = true;
    reasons.push(`High-value order (₱${totalAmount.toLocaleString('en-PH')} meets or exceeds ₱${cfg.high_value_threshold_php.toLocaleString('en-PH')} threshold)`);
  }

  const paymentMethod = orderDraft.paymentMethod || orderDraft.payment_method || 'cash';
  if (totalAmount < cfg.high_value_threshold_php && !isDigitalPaymentMethod(paymentMethod)) {
    isHighValue = true;
    reasons.push('Cash / COD orders require manager or admin confirmation');
  }

  if (totalQty > cfg.max_items_per_order) {
    isSpam = true;
    reasons.push(`High container quantity (${totalQty} containers exceeds ${cfg.max_items_per_order}-item auto-approve limit)`);
  }

  const nowMs = now instanceof Date ? now.getTime() : Date.parse(now) || Date.now();
  const windowMs = cfg.rapid_order_window_minutes * 60 * 1000;
  const draftCustomerId = String(orderDraft.customerId || orderDraft.customer_id || '').trim().toLowerCase();
  const draftPhone = String(orderDraft.phone || '').replace(/\D/g, '');
  const draftName = String(orderDraft.customer || '').trim().toLowerCase();

  const recentSameCustomer = (Array.isArray(recentOrders) ? recentOrders : []).filter((prev) => {
    if (!prev || typeof prev !== 'object') return false;
    if (prev.status === 'Cancelled' || prev.stage === 'failed') return false;
    const prevTs = Date.parse(prev.created_at || prev.createdAtISO || prev.createdAt || '');
    if (!Number.isFinite(prevTs)) return false;
    if (nowMs - prevTs < 0 || nowMs - prevTs > windowMs) return false;

    const prevCustId = String(prev.customerId || prev.customer_id || '').trim().toLowerCase();
    const prevPhone = String(prev.phone || '').replace(/\D/g, '');
    const prevName = String(prev.customer || '').trim().toLowerCase();

    if (draftCustomerId && prevCustId && draftCustomerId === prevCustId) return true;
    if (draftPhone && prevPhone && draftPhone.slice(-10) === prevPhone.slice(-10)) return true;
    if (draftName && prevName && draftName === prevName) return true;
    return false;
  });

  if (recentSameCustomer.length >= cfg.rapid_order_max_count) {
    isSpam = true;
    reasons.push(`Rapid repeated submissions (${recentSameCustomer.length + 1} orders within ${cfg.rapid_order_window_minutes} mins)`);
  }

  const flagType = isHighValue && isSpam
    ? 'high_value_and_spam'
    : isHighValue
      ? 'high_value'
      : isSpam
        ? 'anti_spam'
        : null;

  return {
    requiresVerification: reasons.length > 0,
    flagType,
    reasons,
    summary: reasons.join('; ')
  };
}

export function buildVerificationNoteTag(reasons = []) {
  const clean = (Array.isArray(reasons) ? reasons : [reasons])
    .map((r) => String(r || '').trim())
    .filter(Boolean);
  if (!clean.length) return '';
  return `[Manager Verification Required: ${clean.join('; ')}]`;
}

export function extractVerificationReasons(order, { storage } = {}) {
  if (!order || typeof order !== 'object') return [];
  const fromField = Array.isArray(order.managerVerificationReasons)
    ? order.managerVerificationReasons
    : Array.isArray(order.manager_verification_reasons)
      ? order.manager_verification_reasons
      : [];
  if (fromField.length) return fromField.map((r) => String(r || '').trim()).filter(Boolean);

  const localMap = readLocalReviewMap(storage);
  const localRec = localMap[order.id];
  if (Array.isArray(localRec?.reasons) && localRec.reasons.length) return localRec.reasons;

  const notes = String(order.notes || '');
  const match = notes.match(/\[Manager Verification Required:\s*([^\]]+)\]/i);
  if (match && match[1]) {
    return match[1].split(';').map((s) => s.trim()).filter(Boolean);
  }
  return [];
}

export function getOrderVerificationStatus(order, { storage } = {}) {
  if (!order || typeof order !== 'object') return 'none';
  const rawStatus = String(order.status || '').trim();
  const rawStage = String(order.stage || '').trim();
  if (['Delivered', 'Picked Up', 'Completed', 'Cancelled'].includes(rawStatus) || ['delivered', 'picked', 'walkin_completed'].includes(rawStage)) {
    const explicitDone = String(order.managerVerificationStatus || order.manager_verification_status || '').toLowerCase();
    return explicitDone === 'rejected' ? 'rejected' : explicitDone === 'approved' ? 'approved' : 'none';
  }

  // 1. Authoritative database decision ALWAYS takes precedence over localStorage or historical note tags
  const dbStatus = String(order.managerVerificationStatus || order.manager_verification_status || '').trim().toLowerCase();
  if (dbStatus === 'approved' || dbStatus === 'rejected') {
    return dbStatus;
  }
  if (dbStatus === 'pending') {
    return 'pending';
  }
  if (rawStatus === MANAGER_VERIFICATION_STATUS_LABEL) return 'pending';

  // 2. Fallback to local review cache ONLY when database column is absent/none (e.g., demo mode or pre-migration DB)
  const localMap = readLocalReviewMap(storage);
  const localRec = localMap[order.id];
  if (localRec?.status === 'approved' || localRec?.status === 'rejected') {
    return localRec.status;
  }

  // 3. Legacy note-tag fallback when neither DB column nor local decision exists
  const notes = String(order.notes || '');
  if (/\[(?:Manager|Order) Verification Approved/i.test(notes)) return 'approved';
  if (/\[(?:Manager|Order) Verification Rejected/i.test(notes)) return 'rejected';
  if (/\[Manager Verification Required:/i.test(notes) || localRec?.status === 'pending') {
    if (['Preparing', 'Ready', 'Out for Delivery'].includes(rawStatus)) return 'approved';
    return 'pending';
  }
  return 'none';
}

export function isOrderPendingManagerVerification(order, { storage } = {}) {
  return getOrderVerificationStatus(order, { storage }) === 'pending';
}

export async function reviewFlaggedOrderVerification({
  order,
  decision,
  reason = '',
  actorName = 'Manager',
  actorRole = 'manager',
  isDemo = false,
  updateOrderFn = null,
  storage
}) {
  if (!order?.id) throw new Error('Order record is required.');
  const rawDecision = String(decision || '').toLowerCase();
  const cleanDecision = rawDecision === 'reject' ? 'reject' : rawDecision === 'escalate' ? 'escalate' : 'approve';
  const cleanReason = String(reason || '').trim();
  if ((cleanDecision === 'reject' || cleanDecision === 'escalate') && !cleanReason) {
    throw new Error(
      cleanDecision === 'escalate'
        ? 'Enter a reason before escalating this order to a Manager.'
        : 'Enter a reason before rejecting this flagged order.'
    );
  }

  const shortRef = formatShortOrderId(order.orderNumber || order.id);
  const nowIso = new Date().toISOString();
  const nextStatus =
    cleanDecision === 'approve'
      ? (order.status === 'Pending Confirmation' ? 'Confirmed' : order.status || 'Confirmed')
      : cleanDecision === 'reject'
        ? 'Cancelled'
        : (order.status || 'Pending Confirmation');
  const nextVerificationStatus =
    cleanDecision === 'approve' ? 'approved' : cleanDecision === 'reject' ? 'rejected' : 'pending';
  const tag =
    cleanDecision === 'approve'
      ? `[Order Verification Approved by ${actorName}${cleanReason ? `: ${cleanReason}` : ''}]`
      : cleanDecision === 'escalate'
        ? `[Escalated to Manager by ${actorName}: ${cleanReason}]`
        : `[Order Verification Rejected by ${actorName}: ${cleanReason}]`;
  const mergedNotes = [String(order.notes || '').trim(), tag].filter(Boolean).join(' | ');

  let updatedOrder = null;
  let synced = false;

  if (!isDemo && supabaseConfigured && supabase) {
    const rpcRes = await supabase.rpc('review_flagged_order_verification', {
      p_order_id: order.id,
      p_decision: cleanDecision,
      p_reason: cleanReason
    });
    if (!rpcRes.error && rpcRes.data) {
      synced = true;
      updatedOrder = rpcRes.data;
    } else if (rpcRes.error) {
      const missingRpc = rpcRes.error.code === 'PGRST202' || /review_flagged_order_verification/i.test(String(rpcRes.error.message || ''));
      if (!missingRpc) {
        throw new Error(rpcRes.error.message || 'Could not save verification review.');
      }
    }
  }

  if (!synced && typeof updateOrderFn === 'function') {
    const patch =
      cleanDecision === 'approve'
        ? {
            status: nextStatus,
            managerVerificationStatus: 'approved',
            managerVerifiedBy: actorName,
            managerVerifiedAt: nowIso,
            managerVerificationNote: cleanReason,
            notes: mergedNotes
          }
        : cleanDecision === 'escalate'
          ? {
              managerVerificationStatus: 'pending',
              verificationEscalatedAt: nowIso,
              verificationEscalationNote: cleanReason,
              notes: mergedNotes
            }
          : {
              status: 'Cancelled',
              managerVerificationStatus: 'rejected',
              managerVerifiedBy: actorName,
              managerVerifiedAt: nowIso,
              managerVerificationNote: cleanReason,
              cancelReason: `Rejected during Order Verification: ${cleanReason}`,
              cancelledBy: actorName,
              cancelledAt: nowIso,
              actualCashCollected: 0,
              notes: mergedNotes
            };
    const res = await updateOrderFn(order.id, patch);
    updatedOrder = res?.order || { ...order, ...patch };
    synced = true;
  }

  saveLocalOrderVerificationDecision(
    order.id,
    {
      status: nextVerificationStatus,
      reason: cleanReason,
      actorName,
      actorRole,
      reviewedAt: nowIso
    },
    { storage }
  );

  await recordAuditEvent?.({
    category: 'Operations',
    action:
      cleanDecision === 'approve'
        ? 'manager_verification_approved'
        : cleanDecision === 'escalate'
          ? 'order_verification_escalated'
          : 'manager_verification_rejected',
    entityType: 'order',
    entityId: order.id,
    actorName,
    actorRole,
    description:
      cleanDecision === 'approve'
        ? `Approved flagged order ${shortRef} for operations${cleanReason ? ` (${cleanReason})` : ''}`
        : cleanDecision === 'escalate'
          ? `Escalated flagged order ${shortRef} to Manager (${cleanReason})`
          : `Rejected flagged order ${shortRef} (${cleanReason})`,
    details: {
      orderRef: shortRef,
      decision: cleanDecision,
      reason: cleanReason,
      nextStatus,
      reasons: extractVerificationReasons(order, { storage })
    }
  }).catch(() => {});

  return {
    decision: cleanDecision,
    nextStatus,
    nextVerificationStatus,
    order: updatedOrder,
    synced
  };
}
