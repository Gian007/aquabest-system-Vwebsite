// Standard Browser / Web Notifications, Timers & Receipt Sharing Helper
// Pure Web APIs — zero Capacitor or native wrapper dependencies.

import { formatMoney, formatOrderTitle } from '../data/managerDemo.js';

const webTimers = new Map();

export const isNativeApp = () => false;

export async function initNativeNotifications() {
  return false;
}

export async function fireNativeNotification({ title, body }) {
  try {
    if (typeof window !== 'undefined' && 'Notification' in window && window.Notification.permission === 'granted') {
      new window.Notification(title, { body });
      return true;
    }
  } catch {
    // Ignore unsupported browser notification contexts
  }
  return false;
}

export async function fireTaskAssignedNotification(order) {
  if (!order) return;
  const label = formatOrderTitle(order.customer, order.id);
  const qty = Number(order.quantity) || (order.items || []).reduce((n, it) => n + (Number(it.quantity) || 0), 0);
  await fireNativeNotification({
    title: `New Task Assigned: ${label}`,
    body: `${qty} gal · ${order.gallonLabel || order.service || 'Station Task'} — Open My Tasks to begin.`
  });
}

export async function scheduleRefillOverdueWarning(order, delayMinutes = 15, onWebFallback = null) {
  if (!order?.id) return;
  const label = formatOrderTitle(order.customer, order.id);
  if (webTimers.has(order.id)) clearTimeout(webTimers.get(order.id));
  const timer = setTimeout(() => {
    webTimers.delete(order.id);
    onWebFallback?.(`Warning: ${label} has been Refilling for ${delayMinutes} minutes!`);
  }, delayMinutes * 60 * 1000);
  webTimers.set(order.id, timer);
}

export async function cancelRefillOverdueWarning(orderId) {
  if (!orderId) return;
  if (webTimers.has(orderId)) {
    clearTimeout(webTimers.get(orderId));
    webTimers.delete(orderId);
  }
}

export async function fireBatchCutoffWarning(batchLabel, pendingCount) {
  await fireNativeNotification({
    title: `${batchLabel} Dispatch Soon!`,
    body: `${pendingCount} order${pendingCount === 1 ? '' : 's'} still not Ready for Delivery. Prioritize refilling now.`
  });
}

export async function fireCustomerStatusNotification(order) {
  if (!order?.id) return;
  const statusCopy = {
    Confirmed: 'Your order is confirmed and queued for refilling.',
    'Out for Delivery': 'Our AquaBest rider is on the way with your water!',
    Delivered: 'Your water order has been delivered. Thank you!'
  }[order.status];
  if (!statusCopy) return;
  await fireNativeNotification({
    title: `Order #${order.id} · ${order.status}`,
    body: statusCopy
  });
}

export async function triggerHaptic() {
  // No-op on standard desktop/web browsers
}

export async function shareReceipt(order, itemsText = '') {
  if (!order) return false;
  const title = `AquaBest Receipt — ${order.id}`;
  const lines = [
    'AQUABEST MILAN RESIDENZE (Fairview, QC)',
    `Order: ${formatOrderTitle(order.customer, order.id)}`,
    order.gallonLabel ? `Gallon Label: ${order.gallonLabel}` : null,
    itemsText ? `Items: ${itemsText}` : null,
    `Total: ${formatMoney(order.amount ?? order.totalAmount ?? 0)}`,
    `Payment: ${order.paymentMethod || 'Cash'} (${order.paymentStatus || 'Paid'})`,
    `Status: ${order.status || order.stage || 'Completed'}`,
    'Thank you for choosing AquaBest!'
  ].filter(Boolean);
  const text = lines.join('\n');

  try {
    if (navigator?.share) {
      await navigator.share({ title, text });
      return true;
    }
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Ignore user cancellation
  }
  return false;
}

export async function syncNativeWidget() {
  // No-op on standard desktop/web browsers
}

export async function syncNativeStatusBar() {
  // No-op on standard desktop/web browsers
}

export function consumeLaunchTarget() {
  try {
    const val = window.sessionStorage.getItem('aquabest_launch_target');
    if (val) window.sessionStorage.removeItem('aquabest_launch_target');
    return val || null;
  } catch {
    return null;
  }
}
