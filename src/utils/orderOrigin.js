export function isWalkInOrder(order) {
  if (!order) return false;
  const service = String(order.service || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  const source = String(order.source || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  const id = String(order.id || order.order_id || '').trim().toLowerCase();
  return service === 'walkin' || source === 'walkin' || id.startsWith('walk-') || id.startsWith('walkin-');
}

export function isInstantWalkInOrder(order) {
  if (!order) return false;
  const source = String(order.source || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  const service = String(order.service || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  const stage = String(order.stage || '').trim().toLowerCase();
  return stage === 'walkincompleted' || service === 'walkin' || (source === 'walkin' && !service);
}
