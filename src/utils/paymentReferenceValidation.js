// Centralized Electronic Payment Reference Validation & Fulfillment Payment Eligibility Engine
// - Preserves leading zeros (never parses reference numbers as JS Numbers).
// - Enforces method-specific validation for GCash, BPI, and BDO manual electronic transfers.
// - Prevents empty, malformed, all-repeated-digit, or unconfigured-channel submissions.
// - Enforces payment eligibility gate separately from operational order status.

import { isDigitalPaymentMethod, normalizePaymentMethodKey } from '../services/paymentConfigService.js';
import { isOrderPendingManagerVerification } from '../services/orderVerificationService.js';
import { computeOrderPaymentSummary } from './paymentBalance.js';

export const PAYMENT_REFERENCE_RULES = Object.freeze({
  gcash: Object.freeze({
    label: 'GCash',
    minLength: 9,
    maxLength: 32,
    minDigits: 6,
    standardDigitLength: 13,
    hint: 'Enter the 13-digit GCash reference number (or QR Ph / InstaPay reference). Leading zeros are preserved.',
    placeholder: 'e.g. 0012345678901'
  }),
  bpi: Object.freeze({
    label: 'BPI',
    minLength: 8,
    maxLength: 32,
    minDigits: 6,
    standardDigitLength: null,
    hint: 'Enter the BPI transfer or InstaPay/PESONet reference number (8–32 characters). Leading zeros are preserved.',
    placeholder: 'e.g. 009812345678'
  }),
  bdo: Object.freeze({
    label: 'BDO',
    minLength: 8,
    maxLength: 32,
    minDigits: 6,
    standardDigitLength: null,
    hint: 'Enter the BDO transfer or InstaPay/QR Ph reference number (8–32 characters). Leading zeros are preserved.',
    placeholder: 'e.g. 004567891234'
  })
});

/**
 * Safely normalizes a payment reference string while preserving leading zeros and hyphens.
 * Removes outer whitespace and internal spaces so pasted grouped references like
 * "0012 3456 78901" normalize cleanly to "0012345678901".
 */
export function normalizePaymentReference(rawReference = '') {
  return String(rawReference ?? '')
    .trim()
    .replace(/ /g, '');
}

/**
 * Canonical uppercase key for duplicate-reference checks (leading zeros strictly preserved).
 */
export function canonicalPaymentReferenceKey(rawReference = '') {
  return normalizePaymentReference(rawReference).toUpperCase();
}

/**
 * Validates whether a configured digital payment channel actually has receiving account details
 * (account number OR QR code image) and is enabled by Admin.
 * Cash is always considered configured when enabled.
 */
export function isDigitalMethodConfigured(methodId, config = null) {
  const key = normalizePaymentMethodKey(methodId);
  if (key === 'cash') return true;
  if (!config || typeof config !== 'object') return false;
  if (config.enabled === false) return false;
  const hasAccountNumber = Boolean(String(config.accountNumber || config.account_number || '').trim());
  const hasQr = Boolean(String(config.qrImageUrl || config.qr_image_url || '').trim());
  return hasAccountNumber || hasQr;
}

/**
 * Validates a payment reference against payment-method-specific rules.
 * Supports:
 * - Standard 13-digit GCash references (with leading zeros)
 * - Verified QR Ph / InstaPay / PESONet alphanumeric references containing at least 6 digits
 * - Standard numeric and alphanumeric BPI & BDO transfer references
 * Rejects empty, control characters, invalid symbols, too short/long, or all-identical digit strings.
 */
export function validatePaymentReference(paymentMethod = 'Cash', rawReference = '') {
  const methodKey = normalizePaymentMethodKey(paymentMethod);
  const rawStr = String(rawReference ?? '');
  const normalized = normalizePaymentReference(rawStr);

  if (!isDigitalPaymentMethod(methodKey)) {
    return {
      valid: true,
      required: false,
      methodKey,
      normalized,
      error: '',
      hint: ''
    };
  }

  const rule = PAYMENT_REFERENCE_RULES[methodKey] || PAYMENT_REFERENCE_RULES.gcash;

  if (/[\x00-\x1F\x7F]/.test(rawStr)) {
    return {
      valid: false,
      required: true,
      methodKey,
      normalized,
      error: 'Payment reference cannot contain line breaks or control characters.',
      hint: rule.hint
    };
  }

  if (!normalized) {
    return {
      valid: false,
      required: true,
      methodKey,
      normalized: '',
      error: `Enter your ${rule.label} payment reference number before submitting.`,
      hint: rule.hint
    };
  }

  if (!/^[A-Za-z0-9-]+$/.test(normalized)) {
    return {
      valid: false,
      required: true,
      methodKey,
      normalized,
      error: `${rule.label} reference may contain only letters, numbers, and hyphens.`,
      hint: rule.hint
    };
  }

  if (normalized.length < rule.minLength || normalized.length > rule.maxLength) {
    return {
      valid: false,
      required: true,
      methodKey,
      normalized,
      error:
        methodKey === 'gcash'
          ? `Enter a valid ${rule.label} reference (13-digit standard or ${rule.minLength}–${rule.maxLength} character QR Ph/InstaPay ref).`
          : `Enter a valid ${rule.label} reference (${rule.minLength}–${rule.maxLength} characters).`,
      hint: rule.hint
    };
  }

  const digitsOnly = normalized.replace(/[^0-9]/g, '');
  if (digitsOnly.length < rule.minDigits) {
    return {
      valid: false,
      required: true,
      methodKey,
      normalized,
      error: `${rule.label} reference must include at least ${rule.minDigits} digits from your official transfer receipt.`,
      hint: rule.hint
    };
  }

  // Reject purely numeric placeholder strings of all identical digits (e.g. 0000000000000)
  if (/^(\d)\1+$/.test(normalized)) {
    return {
      valid: false,
      required: true,
      methodKey,
      normalized,
      error: `Enter the actual ${rule.label} transaction reference number from your receipt.`,
      hint: rule.hint
    };
  }

  // Reject purely numeric GCash strings that are not 13 digits and not >= 10 digits (some legacy InstaPay numeric refs are 10-16 digits)
  if (methodKey === 'gcash' && /^\d+$/.test(normalized) && (normalized.length < 10 || normalized.length > 20)) {
    return {
      valid: false,
      required: true,
      methodKey,
      normalized,
      error: 'Numeric GCash references are normally 13 digits (or 10–20 digits for InstaPay/QR Ph). Check your receipt and try again.',
      hint: rule.hint
    };
  }

  return {
    valid: true,
    required: true,
    methodKey,
    normalized,
    error: '',
    hint: rule.hint
  };
}

/**
 * Checks whether a reference number duplicates an already-verified reference on another active order.
 */
export function findDuplicateVerifiedReference(orders = [], { paymentMethod, reference, excludeOrderId = '' } = {}) {
  const methodKey = normalizePaymentMethodKey(paymentMethod);
  if (!isDigitalPaymentMethod(methodKey)) return null;
  const targetKey = canonicalPaymentReferenceKey(reference);
  if (!targetKey) return null;

  return (
    (Array.isArray(orders) ? orders : []).find((order) => {
      if (!order || order.id === excludeOrderId) return false;
      const status = String(order.status || '').trim();
      if (status === 'Cancelled') return false;
      const orderMethod = normalizePaymentMethodKey(order.paymentMethod || order.payment_method || 'cash');
      if (orderMethod !== methodKey) return false;
      const payStatus = String(order.paymentStatus || order.payment_status || '').trim().toLowerCase();
      if (payStatus !== 'paid' && payStatus !== 'partially paid') return false;
      const orderRefKey = canonicalPaymentReferenceKey(order.reference || order.paymentReference || order.payment_reference || '');
      return Boolean(orderRefKey && orderRefKey === targetKey);
    }) || null
  );
}

/**
 * Centralized Fulfillment Payment Eligibility Gate (Phase 1 Section 7.4).
 * Keeps payment state strictly separate from operational state.
 * Unverified electronic payment orders MUST NOT enter actionable fulfillment stages
 * (confirmation, claiming, collection, preparation, dispatch, pickup/delivery completion)
 * unless they are verified Paid OR verified Partially Paid satisfying required down payment.
 */
export function isOrderEligibleForFulfillment(order) {
  if (!order || typeof order !== 'object') {
    return { eligible: false, gateType: 'invalid', reason: 'Invalid order record.' };
  }
  const status = String(order.status || '').trim();
  if (status === 'Cancelled' || order.stage === 'cancelled') {
    return { eligible: false, gateType: 'cancelled', reason: 'Order is cancelled.' };
  }
  if (isOrderPendingManagerVerification(order)) {
    return {
      eligible: false,
      gateType: 'manager_review_pending',
      reason: 'Awaiting Manager verification (high-value or anti-spam check).'
    };
  }

  const methodKey = normalizePaymentMethodKey(order.paymentMethod || order.payment_method || 'cash');
  if (!isDigitalPaymentMethod(methodKey)) {
    return { eligible: true, gateType: 'ok', reason: '' };
  }

  const reviewState = String(order.paymentReferenceReview || order.payment_reference_review || '').trim();
  if (reviewState === 'needs_correction' || reviewState === 'rejected') {
    return {
      eligible: false,
      gateType: 'payment_correction_required',
      reason:
        reviewState === 'rejected'
          ? 'Electronic payment reference was rejected and requires review.'
          : 'Electronic payment reference requires customer correction before fulfillment.'
    };
  }

  const summary = computeOrderPaymentSummary(order);
  if (summary.isRefunded) {
    return { eligible: false, gateType: 'cancelled', reason: 'Order payment has been refunded.' };
  }
  if (summary.isFullyPaid) {
    return { eligible: true, gateType: 'ok', reason: '' };
  }
  if (summary.isPartiallyPaid && summary.amountPaid > 0 && summary.amountPaid >= summary.requiredDownPayment) {
    return { eligible: true, gateType: 'ok', reason: '' };
  }

  return {
    eligible: false,
    gateType: 'payment_unverified',
    reason: 'Electronic payment is pending verification. Verify payment before starting fulfillment.'
  };
}
