// AquaBest Rush Order Pricing & Fair Priority Queue Engine (REV-04)
// - Default proposed rush fee: 10% of product subtotal ONLY (excluding delivery fees & refundable bottle deposits),
//   configurable by Admin in Business Settings.
// - Manager can temporarily pause rush availability when operational capacity is full.
// - Queue behavior:
//   1. Never interrupts an order already being prepared or delivered.
//   2. Unpaid or unverified online delivery orders NEVER gain rush priority merely because Rush was selected.
//   3. Eligible Rush orders receive priority over waiting Standard orders (FIFO among Rush orders).
//   4. Standard-order starvation prevention: waiting standard orders older than STARVATION_THRESHOLD_MINS
//      are promoted by FIFO age so standard customers are never indefinitely delayed.

import { computeOrderPaymentSummary } from './paymentBalance.js';
import { isOrderEligibleForFulfillment } from './paymentReferenceValidation.js';

export const DEFAULT_RUSH_STARVATION_MINS = 45;

const toCents = (amount) => Math.max(0, Math.round((Number(amount) || 0) * 100));
const fromCents = (cents) => Math.round(Number(cents) || 0) / 100;

/**
 * Computes Rush Order fee from product subtotal ONLY (excluding delivery fee & refundable bottle deposits).
 */
export function computeRushOrderFee({
  isRush = false,
  productSubtotal = 0,
  config = {}
} = {}) {
  if (!isRush) return 0;
  const subtotalCents = toCents(productSubtotal);
  if (subtotalCents <= 0) return 0;

  const mode = String(config?.rush_order_fee_mode || 'percent').trim().toLowerCase();
  if (mode === 'fixed') {
    return fromCents(toCents(config?.rush_order_fee ?? 0));
  }
  const pct = Number(config?.rush_order_percent ?? 10);
  if (!Number.isFinite(pct) || pct <= 0) return 0;
  const clampedPct = Math.min(100, Math.max(0, pct));
  return fromCents(Math.round((subtotalCents * clampedPct) / 100));
}

export function isRushCurrentlyAvailable(config = {}) {
  return Boolean(config?.rush_order_enabled) && !config?.rush_temporarily_paused;
}

/**
 * An unpaid or unverified online delivery order MUST NOT gain rush operational priority
 * merely because Rush was selected.
 */
export function isOrderEligibleForRushPriority(order = {}) {
  if (!order || !(order.isRush || order.is_rush)) return false;

  // Unverified electronic payment or manager-held orders NEVER gain rush operational priority
  if (!isOrderEligibleForFulfillment(order).eligible) return false;

  const source = String(order.source || '').trim().toLowerCase();
  const service = String(order.service || 'Delivery').trim().toLowerCase();
  const isOnlineDelivery =
    source === 'online' &&
    !service.includes('pickup') &&
    !service.includes('walk-in');

  if (!isOnlineDelivery) return true;

  const summary = computeOrderPaymentSummary(order);
  return summary.isFullyPaid || summary.isPartiallyPaid;
}

function getOrderCreatedMs(order) {
  const candidates = [
    order?.createdAtMS,
    order?.created_at_ms,
    order?.created_at,
    order?.createdAt,
    order?.date
  ];
  for (const val of candidates) {
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) return val;
    if (typeof val === 'string' && val.trim()) {
      const parsed = Date.parse(val);
      if (!Number.isNaN(parsed)) return parsed;
    }
  }
  return 0;
}

const IN_PROGRESS_STAGES = new Set(['collectionClaimed', 'collectionTransit', 'refilling', 'delivery', 'out']);
const IN_PROGRESS_STATUSES = new Set(['Preparing', 'Refilling', 'Out for Delivery']);

export function isOrderInProgress(order = {}) {
  const stage = String(order.stage || '').trim();
  const status = String(order.status || '').trim();
  return IN_PROGRESS_STAGES.has(stage) || IN_PROGRESS_STATUSES.has(status);
}

/**
 * Sorts an operational queue honoring:
 * 1) Active in-progress work stays first (never interrupted).
 * 2) Eligible Rush orders & starvation-protected Standard orders (>= threshold mins) follow FIFO.
 * 3) Remaining Standard orders follow FIFO (or requested sort direction).
 */
export function sortOperationalQueueWithRushFairness(
  orders = [],
  { nowMs = Date.now(), starvationThresholdMins = DEFAULT_RUSH_STARVATION_MINS, standardDirection = 'oldest' } = {}
) {
  const thresholdMs = Math.max(15, Number(starvationThresholdMins) || DEFAULT_RUSH_STARVATION_MINS) * 60000;

  return [...orders].sort((a, b) => {
    const aInProg = isOrderInProgress(a) ? 1 : 0;
    const bInProg = isOrderInProgress(b) ? 1 : 0;
    if (aInProg !== bInProg) return bInProg - aInProg;

    const aCreated = getOrderCreatedMs(a);
    const bCreated = getOrderCreatedMs(b);
    const aAgeMs = aCreated > 0 ? Math.max(0, nowMs - aCreated) : 0;
    const bAgeMs = bCreated > 0 ? Math.max(0, nowMs - bCreated) : 0;

    const aRush = isOrderEligibleForRushPriority(a);
    const bRush = isOrderEligibleForRushPriority(b);
    const aProtected = aRush || aAgeMs >= thresholdMs;
    const bProtected = bRush || bAgeMs >= thresholdMs;

    if (aProtected !== bProtected) return aProtected ? -1 : 1;
    if (aProtected && bProtected) {
      // Strictly FIFO among rush / starvation-protected orders
      if (aCreated && bCreated && aCreated !== bCreated) return aCreated - bCreated;
      return bAgeMs - aAgeMs;
    }

    if (aCreated && bCreated && aCreated !== bCreated) {
      return standardDirection === 'newest' ? bCreated - aCreated : aCreated - bCreated;
    }
    return 0;
  });
}
