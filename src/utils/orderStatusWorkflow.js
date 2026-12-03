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
