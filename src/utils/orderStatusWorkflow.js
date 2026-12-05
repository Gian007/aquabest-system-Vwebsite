// Context-aware Order / Task Status Workflow Helper
// Ensures Orders and Operations Queue show ONLY concise, relevant statuses per service type
// while mapping cleanly back to Supabase `orders.status` CHECK values and staff queue `stage` keys.

export const WORKFLOW_STEPS = Object.freeze({
  collect_return: Object.freeze([
    'For Pickup',
    'Refilling',
    'Ready for Delivery',
    'Out for Delivery',
    'Delivered'
  ]),
  delivery: Object.freeze([
    'Refilling',
    'Ready for Delivery',
    'Out for Delivery',
    'Delivered'
  ]),
  dropoff_pickup: Object.freeze([
    'Refilling',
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
  if (!order || typeof order !== 'object') return 'Refilling';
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
    return 'Refilling';
  }

  if (type === 'collect_return') {
    if (stage === 'delivered' || status === 'Delivered' || status === 'Completed') return 'Delivered';
    if (stage === 'out' || status === 'Out for Delivery') return 'Out for Delivery';
    if (stage === 'ready' || stage === 'delivery' || status === 'Ready' || status === 'Ready for Delivery') {
      return 'Ready for Delivery';
    }
    if (stage === 'refilling' || status === 'Preparing' || status === 'Refilling') return 'Refilling';
    if (
      ['collection', 'collectionClaimed', 'collectionTransit'].includes(stage) ||
      status === 'For Pickup' ||
      status === 'Pending Confirmation' ||
      (status === 'Confirmed' && !(Number(order.actualEmptiesCollected) > 0))
    ) {
      return 'For Pickup';
    }
    return 'Refilling';
  }

  // Standard Delivery (no pickup step)
  if (stage === 'delivered' || status === 'Delivered' || status === 'Completed') return 'Delivered';
  if (stage === 'out' || status === 'Out for Delivery') return 'Out for Delivery';
  if (stage === 'ready' || stage === 'delivery' || status === 'Ready' || status === 'Ready for Delivery') {
    return 'Ready for Delivery';
  }
  return 'Refilling';
}

export function unifiedStatusToDbStatus(unifiedStatus, workflowType = 'delivery') {
  switch (unifiedStatus) {
    case 'For Pickup':
      return 'Confirmed';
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

// Strict COD amount helper: returns exact order total (₱0 when prepaid) with no manual tip/overpayment override.
export function getExactCodAmount(order) {
  if (!order || typeof order !== 'object') return 0;
  if (order.paymentStatus === 'Paid') return 0;
  const raw = Number(order.amount ?? order.totalAmount ?? 0);
  return Number.isFinite(raw) && raw > 0 ? raw : 0;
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
  return String(order.orderNumber || order.order_number || order.id || '').trim();
}

export function isOrderCancelled(order) {
  if (!order || typeof order !== 'object') return false;
  const status = String(order.status || '').trim().toLowerCase();
  const stage = String(order.stage || '').trim().toLowerCase();
  return (
    status === 'cancelled' ||
    stage === 'cancelled' ||
    (stage === 'failed' && Boolean(order.cancelReason || order.cancelledAt || /cancelled/i.test(String(order.notes || ''))))
  );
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
  if (raw === 'Pending Verification') return { label: 'Pending Verification', tone: 'pending', isPaid: false };
  if (raw === 'Refunded') return { label: 'Refunded', tone: 'neutral', isPaid: false };
  return { label: 'Unpaid', tone: 'unpaid', isPaid: false };
}

export function parseCancellationMeta(order) {
  if (!order || typeof order !== 'object') return null;
  const notes = String(order.notes || '');
  const noteMatch = notes.match(/Cancelled(?:\s+by\s+([^(:|]+?))?\s*\(([^)]+)\)(?::\s*([^|]+))?/i);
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
