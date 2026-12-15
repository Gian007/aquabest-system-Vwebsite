// Context-aware Order / Task Status Workflow Helper
// Ensures Orders and Operations Queue show ONLY concise, relevant statuses per service type
// while mapping cleanly back to Supabase `orders.status` CHECK values and staff queue `stage` keys.

import { formatShortOrderId } from './shortIds.js';
import {
  MANAGER_VERIFICATION_STATUS_LABEL,
  isOrderPendingManagerVerification
} from '../services/orderVerificationService.js';
import { computeOrderPaymentSummary } from './paymentBalance.js';

export const WORKFLOW_STEPS = Object.freeze({
  collect_return: Object.freeze([
    'For Pickup',
    'Preparing',
    'Ready for Delivery',
    'Out for Delivery',
    'Delivered'
  ]),
  delivery: Object.freeze([
    'Preparing',
    'Ready for Delivery',
    'Out for Delivery',
    'Delivered'
  ]),
  dropoff_pickup: Object.freeze([
    'Preparing',
    'Ready for Pickup',
    'Picked Up'
  ]),
  walkin: Object.freeze([
    'Completed'
  ])
});

export function getOrderWorkflowType(order) {
  if (!order || typeof order !== 'object') return 'delivery';
  const source = String(order.source || '').trim();
  const service = String(order.service || '').trim();
  const stage = String(order.stage || '').trim();

  if (
    service === 'Walk-in' ||
    stage === 'walkin_completed' ||
    (source === 'Walk-in' && !service)
  ) {
    return 'walkin';
  }
  if (
    service === 'Drop-off for Later Pickup' ||
    service === 'Pickup' ||
    service === 'dropoff-pickup'
  ) {
    return 'dropoff_pickup';
  }
  if (
    Boolean(order.collectionRequired) ||
    service === 'Collect & Return (Same Bottles)' ||
    service === 'pickup-return' ||
    ['collection', 'collectionClaimed', 'collectionTransit'].includes(stage)
  ) {
    return 'collect_return';
  }
  return 'delivery';
}

export function isOrderFlagged(order) {
  if (!order || typeof order !== 'object') return false;
  return (
    order.stage === 'failed' ||
    order.status === 'Cancelled' ||
    order.status === 'Needs Attention' ||
    Boolean(order.issueReason || order.issue)
  );
}

export function getOrderWorkflowSteps(order) {
  const type = getOrderWorkflowType(order);
  return [...(WORKFLOW_STEPS[type] || WORKFLOW_STEPS.delivery)];
}

export function getOrderStatusOptions(order) {
  const steps = getOrderWorkflowSteps(order);
  if (isOrderFlagged(order) && !steps.includes('Needs Attention')) {
    return [...steps, 'Needs Attention'];
  }
  return steps;
}

export function toUnifiedStatus(order) {
  if (!order || typeof order !== 'object') return 'Preparing';
  const type = getOrderWorkflowType(order);
  const stage = String(order.stage || '').trim();
  const status = String(order.status || '').trim();

  if (stage === 'failed' || status === 'Cancelled' || status === 'Needs Attention') {
    return 'Needs Attention';
  }

  if (type === 'walkin') {
    return 'Completed';
  }

  if (type === 'dropoff_pickup') {
    if (stage === 'picked' || status === 'Picked Up' || status === 'Completed') return 'Picked Up';
    if (stage === 'pickup' || stage === 'ready' || status === 'Ready' || status === 'Ready for Pickup') {
      return 'Ready for Pickup';
    }
    return 'Preparing';
  }

  if (type === 'collect_return') {
    if (stage === 'delivered' || status === 'Delivered' || status === 'Completed') return 'Delivered';
    if (stage === 'out' || status === 'Out for Delivery') return 'Out for Delivery';
    if (stage === 'ready' || stage === 'delivery' || status === 'Ready' || status === 'Ready for Delivery') {
      return 'Ready for Delivery';
    }
    if (stage === 'refilling' || status === 'Preparing' || status === 'Refilling') return 'Preparing';
    if (
      ['collection', 'collectionClaimed', 'collectionTransit'].includes(stage) ||
      status === 'For Pickup' ||
      status === 'Pending Confirmation' ||
      (status === 'Confirmed' && !(Number(order.actualEmptiesCollected) > 0))
    ) {
      return 'For Pickup';
    }
    return 'Preparing';
  }

  // Standard Delivery (no pickup step)
  if (stage === 'delivered' || status === 'Delivered' || status === 'Completed') return 'Delivered';
  if (stage === 'out' || status === 'Out for Delivery') return 'Out for Delivery';
  if (stage === 'ready' || stage === 'delivery' || status === 'Ready' || status === 'Ready for Delivery') {
    return 'Ready for Delivery';
  }
  return 'Preparing';
}

export function unifiedStatusToDbStatus(unifiedStatus, workflowType = 'delivery') {
  switch (unifiedStatus) {
    case 'For Pickup':
      return 'Confirmed';
    case 'Preparing':
    case 'Refilling':
      return 'Preparing';
    case 'Ready for Delivery':
    case 'Ready for Pickup':
      return 'Ready';
    case 'Out for Delivery':
      return 'Out for Delivery';
    case 'Delivered':
      return 'Delivered';
    case 'Picked Up':
      return 'Picked Up';
    case 'Completed':
      return 'Completed';
    case 'Needs Attention':
      return 'Cancelled';
    default:
      return workflowType === 'walkin' ? 'Completed' : 'Preparing';
  }
}

export function unifiedStatusToStaffStage(unifiedStatus, workflowType = 'delivery') {
  switch (unifiedStatus) {
    case 'For Pickup':
      return 'collection';
    case 'Preparing':
    case 'Refilling':
      return 'refilling';
    case 'Ready for Delivery':
      return 'ready';
    case 'Ready for Pickup':
      return 'pickup';
    case 'Out for Delivery':
      return 'out';
    case 'Delivered':
      return 'delivered';
    case 'Picked Up':
      return 'picked';
    case 'Completed':
      return 'walkin_completed';
    case 'Needs Attention':
      return 'failed';
    default:
      return workflowType === 'walkin' ? 'walkin_completed' : 'refilling';
  }
}

export function getProgressStepIndex(order, unifiedStatus = null) {
  const steps = getOrderWorkflowSteps(order);
  const current = unifiedStatus || toUnifiedStatus(order);
  const idx = steps.indexOf(current);
  return idx >= 0 ? idx : -1;
}

export function isActiveQueueOrder(order) {
  if (!order || typeof order !== 'object') return false;
  const type = getOrderWorkflowType(order);
  if (type === 'walkin') {
    const status = toUnifiedStatus(order);
    if (status === 'Completed') return false;
  }
  return true;
}

export const CANCEL_DELIVERY_REASONS = Object.freeze([
  'Customer unavailable / No receiver',
  'No one at delivery address',
  'Customer requested cancellation',
  'Wrong or unreachable address',
  'Other reason'
]);

export const CUSTOMER_CANCEL_REASONS = Object.freeze([
  'Changed mind / Ordered by mistake',
  'Wrong quantity or water type',
  'Wrong delivery address or schedule',
  'Will no longer be available at address',
  'Other reason'
]);

export const DEFAULT_CANCEL_REASON = CANCEL_DELIVERY_REASONS[0];

export const HISTORY_PROCESS_FILTERS = Object.freeze([
  'All',
  'Refill',
  'Pickup',
  'Delivery',
  'Walk-in',
  'Cancelled'
]);

// Strict COD amount helper: returns exact remaining balance (₱0 when fully Paid),
// accounting for any verified down payment / partial payment without permitting overpayment.
export function getExactCodAmount(order) {
  if (!order || typeof order !== 'object') return 0;
  const summary = computeOrderPaymentSummary(order);
  if (summary.isFullyPaid) return 0;
  return summary.remainingBalance;
}

export function buildCancellationNote(existingNotes = '', reason = DEFAULT_CANCEL_REASON, detail = '', actor = '') {
  const cleanReason = String(reason || DEFAULT_CANCEL_REASON).trim() || DEFAULT_CANCEL_REASON;
  const cleanDetail = String(detail || '').trim();
  const cleanActor = String(actor || '').trim();
  const actorPart = cleanActor ? ` by ${cleanActor}` : '';
  const tag = cleanDetail
    ? `Cancelled${actorPart} (${cleanReason}): ${cleanDetail}`
    : `Cancelled${actorPart} (${cleanReason})`;
  const prev = String(existingNotes || '').trim();
  return prev ? `${prev} | ${tag}` : tag;
}

export function getOrderRef(order) {
  if (!order || typeof order !== 'object') return '';
  return formatShortOrderId(order.orderNumber || order.order_number || order.id || '');
}

export function isOrderCancelled(order) {
  if (!order || typeof order !== 'object') return false;
  const status = String(order.status || '').trim().toLowerCase();
  const stage = String(order.stage || '').trim().toLowerCase();
  const notes = String(order.notes || '');
  const hasCancelNote = /\bCancelled(?:\s+by\s+[^(:|]+)?\s*(?:\([^)]+\)|:)/i.test(notes);
  return (
    status === 'cancelled' ||
    stage === 'cancelled' ||
    Boolean(order.cancelReason || order.cancelledAt || order.cancelled_at) ||
    hasCancelNote ||
    (stage === 'failed' && Boolean(order.issueReason && /cancel/i.test(String(order.issueReason))))
  );
}

export function getEffectiveOrderStatus(order) {
  if (!order || typeof order !== 'object') return 'Pending Confirmation';
  if (isOrderCancelled(order)) return 'Cancelled';
  const stage = String(order.stage || '').trim();
  if (stage === 'delivered') return 'Delivered';
  if (stage === 'picked') return 'Picked Up';
  if (stage === 'walkin_completed') return 'Completed';
  if (isOrderPendingManagerVerification(order)) return MANAGER_VERIFICATION_STATUS_LABEL;
  return String(order.status || 'Pending Confirmation').trim() || 'Pending Confirmation';
}

export function isOrderFinishedOrCancelled(order) {
  if (!order || typeof order !== 'object') return false;
  if (isOrderCancelled(order)) return true;
  const status = String(order.status || '').trim();
  const stage = String(order.stage || '').trim();
  return (
    ['Delivered', 'Picked Up', 'Completed', 'Cancelled'].includes(status) ||
    ['delivered', 'picked', 'walkin_completed', 'failed'].includes(stage)
  );
}

export function isActiveOperationalOrder(order) {
  if (!order || typeof order !== 'object') return false;
  if (isOrderFinishedOrCancelled(order)) return false;
  const type = getOrderWorkflowType(order);
  if (type === 'walkin') return false;
  return true;
}

export function extractPreferredDeliveryDate(order) {
  if (!order || typeof order !== 'object') return '';
  const explicit = String(
    order.rescheduleRequestedDate ||
      order.reschedule_requested_date ||
      order.preferredDeliveryDate ||
      order.preferred_delivery_date ||
      ''
  ).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(explicit)) return explicit;

  const notes = String(order.notes || '');
  const noteDateMatch = notes.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (noteDateMatch) return noteDateMatch[1];

  const orderDate = String(order.date || order.business_date || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(orderDate)) return orderDate;
  return '';
}

export function isFutureScheduledOrder(order, todayStr = '') {
  if (!order || typeof order !== 'object') return false;
  if (isOrderFinishedOrCancelled(order)) return false;
  const today = todayStr || new Date().toLocaleDateString('en-CA');
  const preferred = extractPreferredDeliveryDate(order);
  return Boolean(preferred && /^\d{4}-\d{2}-\d{2}$/.test(preferred) && preferred > today);
}

export function getCustomerActivityBadge(orders = [], referenceDateStr = '') {
  const validOrders = (Array.isArray(orders) ? orders : []).filter((o) => !isOrderCancelled(o));
  const toLocalDateKey = (raw) => {
    const value = String(raw || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    const timestamp = Date.parse(value);
    if (!Number.isFinite(timestamp)) return '';
    const date = new Date(timestamp);
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };
  const todayKey = toLocalDateKey(referenceDateStr) || toLocalDateKey(new Date().toISOString());
  const lastOrderKey = validOrders.reduce((latest, order) => {
    // Use the newest available date. Some imported orders have an old
    // created_at timestamp while their business date is current.
    const orderKey = [order.created_at, order.createdAt, order.date, order.business_date]
      .map(toLocalDateKey)
      .filter(Boolean)
      .sort()
      .at(-1) || '';
    return orderKey > latest ? orderKey : latest;
  }, '');

  if (!validOrders.length || !lastOrderKey || !todayKey) {
    return { label: 'Inactive — No Orders', shortLabel: 'Inactive', tone: 'inactive', daysSinceLast: null };
  }

  const [todayYear, todayMonth, todayDay] = todayKey.split('-').map(Number);
  const cutoffMonthIndex = todayYear * 12 + todayMonth - 1 - 3;
  const cutoffYear = Math.floor(cutoffMonthIndex / 12);
  const cutoffMonth = cutoffMonthIndex % 12;
  const lastDayOfCutoffMonth = new Date(cutoffYear, cutoffMonth + 1, 0).getDate();
  const cutoffKey = `${cutoffYear}-${String(cutoffMonth + 1).padStart(2, '0')}-${String(Math.min(todayDay, lastDayOfCutoffMonth)).padStart(2, '0')}`;

  const todayMs = Date.parse(`${todayKey}T12:00:00`);
  const lastOrderMs = Date.parse(`${lastOrderKey}T12:00:00`);
  const daysSinceLast = Math.max(0, Math.floor((todayMs - lastOrderMs) / (1000 * 60 * 60 * 24)));
  if (lastOrderKey <= cutoffKey) {
    return { label: 'Inactive — 3+ mos no order', shortLabel: 'Inactive (3+ mos)', tone: 'inactive', daysSinceLast };
  }
  return { label: 'Active', shortLabel: 'Active', tone: 'active', daysSinceLast };
}

export function getStaffInitials(name = '') {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'ST';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function buildDailyRiderTally(orders = [], trips = [], dateStr = '') {
  const targetDate = String(dateStr || '').trim();
  const byRider = new Map();
  const seenOrders = new Set();

  const matchesDate = (raw) => {
    if (!targetDate || targetDate === 'all') return true;
    const str = String(raw || '').trim();
    if (!str) return false;
    if (str.startsWith(targetDate)) return true;
    const parsed = new Date(str);
    if (Number.isNaN(parsed.getTime())) return false;
    return parsed.toLocaleDateString('en-CA') === targetDate;
  };

  const bump = (riderName, orderId, qty = 0) => {
    const cleanRider = String(riderName || '').trim();
    if (!cleanRider || ['Unassigned', 'Station Counter'].includes(cleanRider)) return;
    if (orderId && seenOrders.has(orderId)) return;
    if (orderId) seenOrders.add(orderId);
    const key = cleanRider.toLowerCase();
    if (!byRider.has(key)) {
      byRider.set(key, { name: cleanRider, initials: getStaffInitials(cleanRider), deliveries: 0, gallons: 0 });
    }
    const row = byRider.get(key);
    row.deliveries += 1;
    row.gallons += Number(qty) || 0;
  };

  for (const o of Array.isArray(orders) ? orders : []) {
    if (!o || isOrderCancelled(o)) continue;
    const isDelivered = o.stage === 'delivered' || o.status === 'Delivered';
    if (!isDelivered) continue;
    if (!matchesDate(o.completed_at || o.deliveredAt || o.date || o.created_at || o.createdAt)) continue;
    const rider = o.deliveredBy || o.claimedBy || o.assigned || '';
    const qty = Array.isArray(o.items)
      ? o.items.reduce((s, it) => s + (Number(it.quantity) || 0), 0)
      : Number(o.quantity) || 0;
    bump(rider, o.id, qty);
  }

  for (const t of Array.isArray(trips) ? trips : []) {
    if (!t || t.status !== 'Delivered') continue;
    if (!matchesDate(t.date || t.startedAt)) continue;
    bump(t.driver, t.orderId || t.id, Number(t.quantity) || 0);
  }

  return [...byRider.values()].sort((a, b) => b.deliveries - a.deliveries || a.name.localeCompare(b.name));
}

export function buildPaymentPendingByDate(orders = [], trips = []) {
  const byDate = new Map();
  const bump = (dateKey, kind, amount = 0) => {
    if (!dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return;
    if (!byDate.has(dateKey)) {
      byDate.set(dateKey, { date: dateKey, pendingDigital: 0, pendingCod: 0, pendingAmount: 0, totalPending: 0 });
    }
    const row = byDate.get(dateKey);
    if (kind === 'digital') row.pendingDigital += 1;
    else row.pendingCod += 1;
    row.pendingAmount += Number(amount) || 0;
    row.totalPending = row.pendingDigital + row.pendingCod;
  };

  const seenCodOrderIds = new Set();

  for (const t of Array.isArray(trips) ? trips : []) {
    if (!t) continue;
    const dateKey = String(t.date || String(t.startedAt || '').slice(0, 10)).slice(0, 10);
    if (t.paymentStatus === 'Pending Verification') {
      bump(dateKey, 'digital', t.amount);
    }
    if (t.remittance === 'Awaiting Remittance' && Number(t.collectedCash || 0) > 0) {
      if (t.orderId) seenCodOrderIds.add(t.orderId);
      bump(dateKey, 'cod', t.collectedCash);
    }
  }

  for (const o of Array.isArray(orders) ? orders : []) {
    if (!o || isOrderCancelled(o)) continue;
    const dateKey = String(o.date || o.business_date || String(o.created_at || o.createdAt || '').slice(0, 10)).slice(0, 10);
    if (o.paymentStatus === 'Pending Verification') {
      bump(dateKey, 'digital', o.amount);
    }
    const isUnremittedCodOrder =
      String(o.paymentMethod || 'Cash').toLowerCase() === 'cash' &&
      (o.status === 'Delivered' || o.stage === 'delivered') &&
      o.paymentStatus !== 'Paid' &&
      !seenCodOrderIds.has(o.id);
    if (isUnremittedCodOrder) {
      bump(dateKey, 'cod', o.amount);
    }
  }

  return byDate;
}

export function canCustomerSelfCancel(order) {
  if (!order || typeof order !== 'object') return false;
  const status = String(order.status || '').trim();
  const stage = String(order.stage || '').trim();
  if (isOrderCancelled(order)) return false;

  // Lock once pickup/collection has started, refilling, ready, out for delivery, or finished
  const lockedStages = new Set([
    'collectionClaimed',
    'collectionTransit',
    'refilling',
    'ready',
    'delivery',
    'out',
    'pickup',
    'delivered',
    'picked',
    'walkin_completed',
    'failed'
  ]);
  if (stage && lockedStages.has(stage)) return false;

  if (
    Number(order.actualEmptiesCollected) > 0 ||
    Number(order.collectedQty) > 0 ||
    Boolean(order.collectedAt || order.collectionClaimedAt || order.refillCompletedAt || order.deliveredAt || order.releasedAt)
  ) {
    return false;
  }

  const allowedStatuses = new Set(['', 'Pending', 'Pending Confirmation', 'Confirmed']);
  return allowedStatuses.has(status);
}

export function getCustomerCancelLockReason(order) {
  if (!order || typeof order !== 'object') return '';
  if (isOrderCancelled(order)) return 'This order has already been cancelled.';
  const status = String(order.status || '').trim();
  if (['Delivered', 'Picked Up', 'Completed'].includes(status)) {
    return 'This order is already completed.';
  }
  return 'Order is already in progress — contact station staff or manager for changes.';
}

export function getPaymentStatusBadge(order) {
  const raw = String(order?.paymentStatus || 'Unpaid').trim();
  if (raw === 'Paid') return { label: 'Paid', tone: 'paid', isPaid: true };
  if (raw === 'Pending Verification' && order?.paymentReferenceReview) {
    return { label: order.paymentReferenceReview === 'rejected' ? 'Reference Rejected' : 'Correction Requested', tone: 'pending', isPaid: false };
  }
  if (raw === 'Pending Verification') return { label: 'Pending Verification', tone: 'pending', isPaid: false };
  if (raw === 'Refunded') return { label: 'Refunded', tone: 'neutral', isPaid: false };
  return { label: 'Unpaid', tone: 'unpaid', isPaid: false };
}

export function parseCancellationMeta(order) {
  if (!order || typeof order !== 'object') return null;
  const notes = String(order.notes || '');
  const noteMatch =
    notes.match(/Cancelled(?:\s+by\s+([^(:|]+?))?\s*\(([^)]+)\)(?::\s*([^|]+))?/i) ||
    notes.match(/Cancelled(?:\s+by\s+([^(:|]+?))?\s*:\s*([^|]+)/i);
  const cancelled = isOrderCancelled(order) || Boolean(noteMatch) || order.stage === 'failed';
  if (!cancelled) return null;

  const reason = String(order.cancelReason || (noteMatch?.[2] || '') || order.issueReason || '').trim() || 'Cancelled';
  const actor = String(order.cancelledBy || (noteMatch?.[1] || '') || '').trim();
  const detail = String(noteMatch?.[3] || '').trim();
  const at = String(order.cancelledAt || order.cancelled_at || order.failedAt || order.updated_at || order.updatedAt || '').trim();
  return { reason, actor, detail, at };
}

export function getOrderProcessSteps(order) {
  if (!order || typeof order !== 'object') return [];
  const steps = new Set();
  const type = getOrderWorkflowType(order);
  const stage = String(order.stage || '').trim();
  const status = String(order.status || '').trim();
  const service = String(order.service || '').trim();
  const source = String(order.source || '').trim();

  if (Array.isArray(order.processSteps)) {
    for (const step of order.processSteps) {
      const clean = String(step || '').trim();
      if (clean) steps.add(clean);
    }
  }

  const isWalkIn =
    type === 'walkin' ||
    stage === 'walkin_completed' ||
    (source === 'Walk-in' && (!service || service === 'Walk-in'));

  if (isWalkIn) {
    steps.add('Walk-in');
  } else {
    const didPickup =
      type === 'collect_return' ||
      Boolean(order.collectionRequired) ||
      Boolean(order.collectedAt || order.collectionClaimedAt || Number(order.actualEmptiesCollected) > 0 || Number(order.collectedQty) > 0) ||
      ['collection', 'collectionClaimed', 'collectionTransit'].includes(stage) ||
      service === 'Collect & Return (Same Bottles)' ||
      service === 'pickup-return' ||
      service === 'Drop-off for Later Pickup' ||
      service === 'Pickup' ||
      service === 'dropoff-pickup' ||
      stage === 'picked' ||
      status === 'Picked Up';

    const didRefill =
      Boolean(order.refillCompletedAt || order.refilledBy) ||
      ['refilling', 'ready', 'delivery', 'out', 'delivered', 'pickup', 'picked'].includes(stage) ||
      ['Preparing', 'Refilling', 'Ready', 'Out for Delivery', 'Delivered', 'Picked Up', 'Completed'].includes(status);

    const didDelivery =
      (type === 'delivery' || type === 'collect_return' || service === 'Delivery' || service === 'Drop-off for Delivery' || service === 'delivery') &&
      (Boolean(order.deliveredAt || order.deliveredBy || order.tripId) ||
        ['delivery', 'out', 'delivered'].includes(stage) ||
        ['Out for Delivery', 'Delivered'].includes(status));

    if (didPickup) steps.add('Pickup');
    if (didRefill) steps.add('Refill');
    if (didDelivery) steps.add('Delivery');
  }

  if (isOrderCancelled(order) || stage === 'failed') {
    steps.add('Cancelled');
  }

  const ordered = ['Walk-in', 'Pickup', 'Refill', 'Delivery', 'Cancelled'];
  const result = ordered.filter((key) => steps.has(key));
  for (const extra of steps) {
    if (!result.includes(extra)) result.push(extra);
  }
  return result;
}

export function getOrderProcessSummary(order) {
  const steps = getOrderProcessSteps(order);
  if (!steps.length) return 'Pending';
  if (steps.length === 1 && steps[0] === 'Walk-in') return 'Walk-in Sale';
  if (steps.length === 1 && steps[0] === 'Refill') return 'Refill Only';
  return steps.join(' • ');
}

const STAGE_RANK = {
  waiting: 0,
  collection: 1,
  collectionClaimed: 2,
  collectionTransit: 3,
  pending: 4,
  refilling: 5,
  ready: 6,
  pickup: 6,
  delivery: 7,
  out: 8,
  delivered: 9,
  picked: 9,
  walkin_completed: 9,
  failed: 10
};

// Consolidates duplicate/multi-stage entries sharing the same Order Ref into ONE record.
export function consolidateOrderHistory(orders = []) {
  if (!Array.isArray(orders) || !orders.length) return [];
  const byRef = new Map();
  const orderRefs = [];

  for (const raw of orders) {
    if (!raw || typeof raw !== 'object') continue;
    const ref = getOrderRef(raw);
    if (!ref) continue;
    const key = ref.toLowerCase();

    if (!byRef.has(key)) {
      const steps = getOrderProcessSteps(raw);
      byRef.set(key, { ...raw, id: raw.id || ref, orderNumber: ref, processSteps: steps });
      orderRefs.push(key);
      continue;
    }

    const existing = byRef.get(key);
    const mergedSteps = [
      ...new Set([...getOrderProcessSteps(existing), ...getOrderProcessSteps(raw)])
    ];
    const existingRank = STAGE_RANK[existing.stage] ?? (isOrderCancelled(existing) ? 10 : 5);
    const incomingRank = STAGE_RANK[raw.stage] ?? (isOrderCancelled(raw) ? 10 : 5);
    const primary = incomingRank >= existingRank ? raw : existing;
    const secondary = primary === raw ? existing : raw;

    const mergedPaid =
      primary.paymentStatus === 'Paid' || secondary.paymentStatus === 'Paid'
        ? 'Paid'
        : primary.paymentStatus || secondary.paymentStatus || 'Unpaid';

    byRef.set(key, {
      ...secondary,
      ...primary,
      id: primary.id || secondary.id || ref,
      orderNumber: ref,
      customer: primary.customer || secondary.customer,
      gallonLabel: primary.gallonLabel || secondary.gallonLabel || '',
      address: primary.address || secondary.address || '',
      phone: primary.phone || secondary.phone || '',
      items: (Array.isArray(primary.items) && primary.items.length ? primary.items : secondary.items) || [],
      amount: Number(primary.amount || secondary.amount || 0),
      paymentStatus: mergedPaid,
      paymentMethod: primary.paymentMethod || secondary.paymentMethod || 'Cash',
      collectedAt: primary.collectedAt || secondary.collectedAt || null,
      collectedBy: primary.collectedBy || secondary.collectedBy || null,
      refillCompletedAt: primary.refillCompletedAt || secondary.refillCompletedAt || null,
      refilledBy: primary.refilledBy || secondary.refilledBy || null,
      deliveredAt: primary.deliveredAt || secondary.deliveredAt || null,
      deliveredBy: primary.deliveredBy || secondary.deliveredBy || null,
      releasedAt: primary.releasedAt || secondary.releasedAt || null,
      releasedBy: primary.releasedBy || secondary.releasedBy || null,
      cancelledAt: primary.cancelledAt || secondary.cancelledAt || null,
      cancelledBy: primary.cancelledBy || secondary.cancelledBy || '',
      cancelReason: primary.cancelReason || secondary.cancelReason || primary.issueReason || secondary.issueReason || '',
      notes: primary.notes || secondary.notes || '',
      processSteps: mergedSteps
    });
  }

  return orderRefs.map((key) => byRef.get(key));
}

export function matchesHistoryProcessFilter(order, filterKey = 'All') {
  if (!filterKey || filterKey === 'All') return true;
  const steps = getOrderProcessSteps(order);
  if (filterKey === 'Cancelled') return isOrderCancelled(order) || order?.stage === 'failed' || steps.includes('Cancelled');
  return steps.includes(filterKey);
}

export function matchesOrderSearch(order, query = '') {
  const clean = String(query || '').trim().toLowerCase();
  if (!clean) return true;
  const haystack = [
    getOrderRef(order),
    order?.id,
    order?.customer,
    order?.gallonLabel,
    order?.address,
    order?.phone,
    order?.source,
    order?.service,
    order?.paymentMethod,
    order?.paymentStatus,
    order?.status,
    getOrderProcessSummary(order)
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return haystack.includes(clean);
}

// ============================================================================
// Unfinished End-of-Day / Carried-Over Queue & Trip Stop Detection
// ============================================================================

function toIsoDateOnly(value) {
  if (!value) return '';
  const str = String(value).trim();
  const isoMatch = str.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  const parsed = Date.parse(str);
  if (Number.isNaN(parsed)) return '';
  return new Date(parsed).toLocaleDateString('en-CA');
}

export function getOrderBusinessDate(order) {
  if (!order || typeof order !== 'object') return '';
  return (
    toIsoDateOnly(order.date) ||
    toIsoDateOnly(order.business_date) ||
    toIsoDateOnly(order.createdAtISO) ||
    toIsoDateOnly(order.created_at) ||
    toIsoDateOnly(order.createdAt) ||
    ''
  );
}

export function getCarryOverAgeDays(order, todayStr = new Date().toLocaleDateString('en-CA')) {
  const orderDate = getOrderBusinessDate(order);
  const refToday = toIsoDateOnly(todayStr);
  if (!orderDate || !refToday || orderDate >= refToday) return 0;
  const diffMs = Date.parse(`${refToday}T12:00:00Z`) - Date.parse(`${orderDate}T12:00:00Z`);
  return Math.max(0, Math.round(diffMs / 86400000));
}

export function isUnfinishedCarriedOverOrder(order, todayStr = new Date().toLocaleDateString('en-CA')) {
  if (!order || typeof order !== 'object') return false;
  if (isOrderCancelled(order)) return false;

  const stage = String(order.stage || '').trim();
  if (['delivered', 'picked', 'walkin_completed', 'failed'].includes(stage)) return false;

  const status = getEffectiveOrderStatus(order);
  if (['Delivered', 'Picked Up', 'Completed', 'Cancelled'].includes(status)) return false;

  // Future scheduled orders are intentionally planned ahead, not unfinished EOD carry-overs
  if (isFutureScheduledOrder(order, todayStr)) return false;

  if (order.carriedOver === true || status === 'Needs Attention' || status === 'Failed Delivery') {
    return true;
  }

  const ageDays = getCarryOverAgeDays(order, todayStr);
  return ageDays > 0 && isActiveOperationalOrder(order);
}

export function collectUnfinishedRolloverItems({
  orders = [],
  trips = [],
  todayStr = new Date().toLocaleDateString('en-CA')
} = {}) {
  const byRef = new Map();
  const safeToday = toIsoDateOnly(todayStr) || new Date().toLocaleDateString('en-CA');

  for (const o of Array.isArray(orders) ? orders : []) {
    if (!isUnfinishedCarriedOverOrder(o, safeToday)) continue;
    const ref = getOrderRef(o);
    if (!ref) continue;
    const key = ref.toLowerCase();
    const orderDate = getOrderBusinessDate(o);
    const daysOverdue = getCarryOverAgeDays(o, safeToday);
    byRef.set(key, {
      id: o.id || ref,
      orderRef: ref,
      customer: o.customer || 'Station Customer',
      gallonLabel: o.gallonLabel || '',
      address: o.address || '',
      service: o.service || 'Delivery',
      status: getEffectiveOrderStatus(o),
      stage: o.stage || '',
      orderDate,
      daysOverdue,
      assigned: o.deliveredBy || o.claimedBy || o.assigned || 'Unassigned',
      isPriorDay: daysOverdue > 0,
      isIncompleteTrip: Boolean(o.tripId || o.status === 'Failed Delivery' || o.status === 'Needs Attention'),
      failureReason: o.issueReason || o.failureReason || '',
      rawOrder: o
    });
  }

  for (const t of Array.isArray(trips) ? trips : []) {
    if (!t || typeof t !== 'object') continue;
    const tStatus = String(t.status || '').trim();
    if (['Delivered', 'Completed', 'Cancelled', 'closed'].includes(tStatus)) continue;
    const tripDate = toIsoDateOnly(t.date || t.startedAt || t.created_at || t.createdAt);
    const ageDays = tripDate && tripDate < safeToday
      ? Math.max(0, Math.round((Date.parse(`${safeToday}T12:00:00Z`) - Date.parse(`${tripDate}T12:00:00Z`)) / 86400000))
      : 0;
    const isFailed = tStatus === 'Failed Delivery' || Boolean(t.failureReason);
    if (ageDays <= 0 && !isFailed) continue;

    const ref = String(t.orderId || t.id || '').trim();
    if (!ref) continue;
    const key = ref.toLowerCase();
    if (byRef.has(key)) {
      const existing = byRef.get(key);
      byRef.set(key, {
        ...existing,
        isIncompleteTrip: true,
        failureReason: existing.failureReason || t.failureReason || ''
      });
      continue;
    }

    byRef.set(key, {
      id: t.orderId || t.id,
      orderRef: ref,
      customer: t.customer || 'Delivery Stop',
      gallonLabel: t.gallonLabel || '',
      address: t.address || '',
      service: 'Delivery',
      status: tStatus || 'Incomplete Trip',
      stage: 'out',
      orderDate: tripDate,
      daysOverdue: ageDays,
      assigned: t.driver || 'Unassigned',
      isPriorDay: ageDays > 0,
      isIncompleteTrip: true,
      failureReason: t.failureReason || '',
      rawOrder: null
    });
  }

  return [...byRef.values()].sort((a, b) => {
    if (b.daysOverdue !== a.daysOverdue) return b.daysOverdue - a.daysOverdue;
    return String(a.orderDate || '').localeCompare(String(b.orderDate || ''));
  });
}
