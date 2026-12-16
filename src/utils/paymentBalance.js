// AquaBest Configurable Down Payment & Partial Payment Balance Engine (REV-05 / REV-09)
// - Online delivery standard policy: requires either Full Electronic Payment or Required Electronic Down Payment
//   (initial proposed 30% of final payable order amount, configurable by Admin). Zero-down-payment online delivery
//   is disallowed under standard policy to prevent fake/uncommitted orders.
// - Online self-pickup: allows Pay Upon Pickup OR Full Electronic Payment (no mandatory delivery down payment).
// - POS transactions: never force mandatory online down payment.
// - Pending Verification payments (unverified references/screenshots) are NEVER counted as collected money.

import { supabase, supabaseConfigured } from '../services/supabaseClient.js';
import { recordAuditEvent } from '../services/auditLogService.js';

export const DOWN_PAYMENT_SETTING_KEY = 'down_payment_policy';
export const DOWN_PAYMENT_POLICY_KEY = 'aquabest-down-payment-policy-v1';
export const DOWN_PAYMENT_POLICY_EVENT = 'aquabest:downPaymentPolicyUpdated';

export const DEFAULT_DOWN_PAYMENT_POLICY = Object.freeze({
  enabled: true,
  mode: 'percent', // 'percent' | 'fixed'
  value: 30, // Initial proposed 30% of final payable amount for online delivery (Admin-configurable)
  appliesTo: 'delivery', // 'delivery' | 'all' | 'online_payment'
  allowZeroDownOnlineDelivery: false,
  minOrderAmount: 0,
  instructions:
    'Online delivery requires either full electronic payment or the configured electronic down payment to confirm processing. Any remaining balance is settled upon delivery handover.'
});

const toCents = (amount) => Math.max(0, Math.round((Number(amount) || 0) * 100));
const fromCents = (cents) => Math.round(Number(cents) || 0) / 100;

export function normalizeDownPaymentPolicy(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const enabled = src.enabled !== undefined ? Boolean(src.enabled) : DEFAULT_DOWN_PAYMENT_POLICY.enabled;
  const mode = String(src.mode || DEFAULT_DOWN_PAYMENT_POLICY.mode).trim().toLowerCase() === 'fixed' ? 'fixed' : 'percent';
  const rawVal = Number(src.value ?? DEFAULT_DOWN_PAYMENT_POLICY.value);
  const value = Number.isFinite(rawVal) && rawVal >= 0
    ? mode === 'percent'
      ? Math.min(100, Number(rawVal.toFixed(2)))
      : Math.min(100000, Number(rawVal.toFixed(2)))
    : DEFAULT_DOWN_PAYMENT_POLICY.value;
  const appliesTo = ['all', 'delivery', 'online_payment'].includes(String(src.appliesTo || ''))
    ? String(src.appliesTo)
    : DEFAULT_DOWN_PAYMENT_POLICY.appliesTo;
  const allowZeroDownOnlineDelivery = Boolean(src.allowZeroDownOnlineDelivery);
  const rawMin = Number(src.minOrderAmount ?? 0);
  const minOrderAmount = Number.isFinite(rawMin) && rawMin >= 0 ? Number(rawMin.toFixed(2)) : 0;
  const instructions = String(src.instructions ?? DEFAULT_DOWN_PAYMENT_POLICY.instructions).trim().slice(0, 320);

  return {
    enabled,
    mode,
    value,
    appliesTo,
    allowZeroDownOnlineDelivery,
    minOrderAmount,
    instructions: instructions || DEFAULT_DOWN_PAYMENT_POLICY.instructions
  };
}

export function loadDownPaymentPolicy(storage = typeof window !== 'undefined' ? window.localStorage : null) {
  if (!storage || typeof storage.getItem !== 'function') return { ...DEFAULT_DOWN_PAYMENT_POLICY };
  try {
    const raw = storage.getItem(DOWN_PAYMENT_POLICY_KEY);
    return raw ? normalizeDownPaymentPolicy(JSON.parse(raw)) : { ...DEFAULT_DOWN_PAYMENT_POLICY };
  } catch {
    return { ...DEFAULT_DOWN_PAYMENT_POLICY };
  }
}

export function saveDownPaymentPolicy(policy, storage = typeof window !== 'undefined' ? window.localStorage : null) {
  const normalized = normalizeDownPaymentPolicy(policy);
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(DOWN_PAYMENT_POLICY_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore storage quota errors
    }
  }
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent(DOWN_PAYMENT_POLICY_EVENT, { detail: normalized }));
    } catch {
      // Non-browser environment
    }
  }
  return normalized;
}

export async function loadDownPaymentPolicyRemote({ storage } = {}) {
  const local = loadDownPaymentPolicy(storage);
  if (!supabaseConfigured || !supabase) return local;
  try {
    const { data, error } = await supabase
      .from('business_settings')
      .select('setting_value')
      .eq('setting_key', DOWN_PAYMENT_SETTING_KEY)
      .maybeSingle();
    if (error || !data?.setting_value) return local;
    const normalized = normalizeDownPaymentPolicy(data.setting_value);
    saveDownPaymentPolicy(normalized, storage);
    return normalized;
  } catch {
    return local;
  }
}

export async function persistDownPaymentPolicy(policy, { actorName = 'Admin', storage } = {}) {
  const normalized = normalizeDownPaymentPolicy(policy);
  let persistedToSupabase = false;
  if (supabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase.rpc('save_owner_station_settings', {
        p_key: DOWN_PAYMENT_SETTING_KEY,
        p_value: normalized
      });
      if (!error && data?.setting_key) persistedToSupabase = true;
    } catch {
      // Keep local config if RPC unavailable
    }
  }
  saveDownPaymentPolicy(normalized, storage);
  try {
    await recordAuditEvent({
      category: 'Settings',
      action: 'update_down_payment_policy',
      entityType: 'business_settings',
      entityId: DOWN_PAYMENT_SETTING_KEY,
      description: normalized.enabled
        ? `Updated Down Payment policy (${normalized.mode === 'percent' ? `${normalized.value}%` : `₱${normalized.value}`} for ${normalized.appliesTo})`
        : 'Disabled mandatory down payment policy',
      actorName,
      actorRole: 'owner',
      details: normalized
    });
  } catch {
    // Non-blocking audit
  }
  return { policy: normalized, persistedToSupabase };
}

export function subscribeDownPaymentPolicy(onChange) {
  if (typeof window === 'undefined' || typeof onChange !== 'function') return () => {};
  const sync = () => onChange(loadDownPaymentPolicy());
  const onStorage = (e) => {
    if (!e || e.key === DOWN_PAYMENT_POLICY_KEY) sync();
  };
  window.addEventListener(DOWN_PAYMENT_POLICY_EVENT, sync);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(DOWN_PAYMENT_POLICY_EVENT, sync);
    window.removeEventListener('storage', onStorage);
  };
}

/**
 * Computes required electronic down payment (in PHP) for a checkout total according to policy.
 * Self-pickup and POS transactions do NOT require a delivery down payment.
 */
export function computeRequiredDownPayment({
  totalAmount = 0,
  isDeliveryOrder = true,
  isPosTransaction = false,
  paymentMethod = 'Cash',
  policy = null
} = {}) {
  if (isPosTransaction) return 0;
  const cfg = normalizeDownPaymentPolicy(policy || loadDownPaymentPolicy());
  const totalCents = toCents(totalAmount);
  if (!cfg.enabled || cfg.value <= 0 || totalCents <= 0) return 0;
  if (totalCents < toCents(cfg.minOrderAmount)) return 0;
  if (cfg.appliesTo === 'delivery' && !isDeliveryOrder) return 0;
  if (cfg.appliesTo === 'online_payment' && String(paymentMethod || 'Cash').trim().toLowerCase() === 'cash') return 0;

  const rawRequiredCents = cfg.mode === 'fixed'
    ? toCents(cfg.value)
    : Math.round((totalCents * cfg.value) / 100);
  return fromCents(Math.min(totalCents, Math.max(0, rawRequiredCents)));
}

/**
 * Computes consistent order balance figures (centavo-safe) across checkout, POS, order detail,
 * receipts, and sales reports.
 * - Unverified payments (`Pending Verification`) are NOT counted as verified collected money.
 * - Never produces negative balances or over-reported paid totals.
 */
export function computeOrderPaymentSummary(order = {}) {
  const totalCents = toCents(order.totalAmount ?? order.amount ?? (order.total_cents != null ? Number(order.total_cents) / 100 : 0));
  const rawPayStatus = String(order.paymentStatus ?? order.payment_status ?? '').trim();
  const payStatusLower = rawPayStatus.toLowerCase();

  const explicitDownCents = toCents(
    order.downPaymentRequired ??
      order.down_payment_required ??
      (order.down_payment_required_cents != null ? Number(order.down_payment_required_cents) / 100 : 0)
  );
  const requiredDownCents = Math.min(totalCents, explicitDownCents);

  const isRefunded = payStatusLower === 'refunded';
  const isPendingVerification = payStatusLower === 'pending verification';

  const hasExplicitPaid =
    order.amountPaid != null ||
    order.amount_paid != null ||
    order.amount_paid_cents != null;

  let paidCents = 0;
  if (isRefunded) {
    paidCents = 0;
  } else if (isPendingVerification) {
    // Never count unverified payment submission as verified collected money
    paidCents = 0;
  } else if (hasExplicitPaid) {
    const rawPaid =
      order.amountPaid != null
        ? Number(order.amountPaid)
        : order.amount_paid != null
          ? Number(order.amount_paid)
          : Number(order.amount_paid_cents) / 100;
    const rawPaidCents = Math.min(totalCents, toCents(rawPaid));
    // Reconcile pre-migration Paid rows where amount_paid_cents defaulted to 0 while payment_status is authoritatively 'Paid'
    if ((payStatusLower === 'paid' || payStatusLower === 'fully paid') && rawPaidCents === 0 && totalCents > 0) {
      paidCents = totalCents;
    } else {
      paidCents = rawPaidCents;
    }
  } else if (payStatusLower === 'paid' || payStatusLower === 'fully paid') {
    paidCents = totalCents;
  } else {
    paidCents = 0;
  }

  const remainingCents = isRefunded ? 0 : Math.max(0, totalCents - paidCents);
  const isFullyPaid = !isRefunded && (
    totalCents > 0
      ? remainingCents === 0 && (payStatusLower === 'paid' || payStatusLower === 'fully paid' || (hasExplicitPaid && !isPendingVerification))
      : (payStatusLower === 'paid' || payStatusLower === 'fully paid')
  );
  const isPartiallyPaid = !isRefunded && !isFullyPaid && paidCents > 0 && remainingCents > 0;

  const derivedPaymentStatus = isRefunded
    ? 'Refunded'
    : isFullyPaid
      ? 'Paid'
      : isPartiallyPaid
        ? 'Partially Paid'
        : isPendingVerification
          ? 'Pending Verification'
          : rawPayStatus || 'Unpaid';

  return {
    totalAmount: fromCents(totalCents),
    requiredDownPayment: fromCents(requiredDownCents),
    downPaymentRequired: fromCents(requiredDownCents),
    amountPaid: fromCents(paidCents),
    remainingBalance: fromCents(remainingCents),
    isFullyPaid,
    isPartiallyPaid,
    isPendingVerification,
    isRefunded,
    paymentStatus: derivedPaymentStatus,
    displayPaymentStatus: derivedPaymentStatus === 'Paid' ? 'Fully Paid' : derivedPaymentStatus
  };
}

/**
 * Validates and applies an incremental verified payment collection (down payment or final balance settlement).
 * Prevents overpayment, negative balances, and duplicate collection on already-Paid orders.
 */
export function applyOrderPaymentCollection(order, collectionAmount) {
  const summary = computeOrderPaymentSummary(order);
  const totalCents = toCents(summary.totalAmount);
  const currentPaidCents = toCents(summary.amountPaid);
  const remainingCents = Math.max(0, totalCents - currentPaidCents);

  if (summary.isRefunded) {
    return { ok: false, error: 'Cannot record payment on a refunded order.' };
  }
  if (summary.isFullyPaid || remainingCents <= 0) {
    return { ok: false, error: 'This order is already fully paid. Duplicate payment collection is blocked.' };
  }

  const addNum = Number(collectionAmount);
  if (!Number.isFinite(addNum) || addNum <= 0) {
    return { ok: false, error: 'Enter a valid payment amount greater than ₱0.00.' };
  }

  const addCents = toCents(addNum);
  if (addCents > remainingCents) {
    return {
      ok: false,
      error: `Payment amount (₱${fromCents(addCents).toFixed(2)}) exceeds the remaining balance (₱${fromCents(remainingCents).toFixed(2)}).`
    };
  }

  const nextPaidCents = currentPaidCents + addCents;
  const nextRemainingCents = Math.max(0, totalCents - nextPaidCents);
  const nextStatus = nextRemainingCents === 0 ? 'Paid' : 'Partially Paid';

  return {
    ok: true,
    appliedAmount: fromCents(addCents),
    collectedDelta: fromCents(addCents),
    amountPaid: fromCents(nextPaidCents),
    nextAmountPaid: fromCents(nextPaidCents),
    remainingBalance: fromCents(nextRemainingCents),
    nextRemainingBalance: fromCents(nextRemainingCents),
    paymentStatus: nextStatus,
    nextPaymentStatus: nextStatus
  };
}
