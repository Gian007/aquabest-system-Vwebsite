import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  canonicalPaymentReferenceKey,
  findDuplicateVerifiedReference,
  isDigitalMethodConfigured,
  isOrderEligibleForFulfillment,
  normalizePaymentReference,
  validatePaymentReference
} from '../src/utils/paymentReferenceValidation.js';
import {
  computeOrderPaymentSummary,
  computeRequiredDownPayment
} from '../src/utils/paymentBalance.js';
import { getExactCodAmount } from '../src/utils/orderStatusWorkflow.js';
import {
  buildCustomRefillOrderItem,
  validateCustomRefillSelection
} from '../src/services/customRefillService.js';
import {
  canOperatePos,
  resolveEmployeePermissions
} from '../src/services/rbacPermissionsService.js';
import {
  DEFAULT_DELIVERY_LOCATIONS_CONFIG,
  getFloorsForMilanTower
} from '../src/services/deliveryLocationsService.js';
import { sortOperationalQueueWithRushFairness } from '../src/utils/rushQueuePriority.js';
import { buildSalesReportData } from '../src/utils/buildSalesReportData.js';
import {
  STATION_RECEIPT_HEADER,
  buildDigitalReceiptModel,
  formatDigitalReceiptHtml,
  formatDigitalReceiptText
} from '../src/utils/digitalReceipt.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

test('Payment reference validation enforces required method-specific rules and preserves leading zeros', () => {
  // Missing / empty digital references rejected
  assert.equal(validatePaymentReference('GCash', '').valid, false);
  assert.equal(validatePaymentReference('GCash', '   ').valid, false);
  assert.equal(validatePaymentReference('BPI', '').valid, false);
  assert.equal(validatePaymentReference('BDO', '').valid, false);

  // Cash does not require a reference
  assert.equal(validatePaymentReference('Cash', '').valid, true);

  // Leading zeros preserved + spaces stripped cleanly
  const gcashLeading = validatePaymentReference('GCash', ' 0012 3456 78901 ');
  assert.equal(gcashLeading.valid, true);
  assert.equal(gcashLeading.normalized, '0012345678901');
  assert.equal(normalizePaymentReference(' 000912345678 '), '000912345678');

  // Supported QR Ph / InstaPay alphanumeric references accepted
  assert.equal(validatePaymentReference('GCash', 'QRPH202612160001').valid, true);
  assert.equal(validatePaymentReference('BPI', '009812345678').valid, true);
  assert.equal(validatePaymentReference('BDO', 'BDO-0045678912').valid, true);

  // Invalid / malformed / placeholder / control-char references rejected
  assert.equal(validatePaymentReference('GCash', '12345').valid, false);
  assert.equal(validatePaymentReference('GCash', '0000000000000').valid, false);
  assert.equal(validatePaymentReference('GCash', 'ABCDEFGHIJKLM').valid, false);
  assert.equal(validatePaymentReference('BPI', '001234\n5678').valid, false);
  assert.equal(validatePaymentReference('BDO', '1234567').valid, false);

  // Switching methods revalidates properly
  const shortBpiRef = '00123456'; // 8 digits valid for BPI, invalid for numeric GCash (10-20 digits)
  assert.equal(validatePaymentReference('BPI', shortBpiRef).valid, true);
  assert.equal(validatePaymentReference('GCash', shortBpiRef).valid, false);
});

test('Duplicate verified payment reference detection blocks reuse across active orders', () => {
  const orders = [
    { id: 'AB-1001', paymentMethod: 'GCash', paymentStatus: 'Paid', reference: '0012345678901', status: 'Delivered' },
    { id: 'AB-1002', paymentMethod: 'GCash', paymentStatus: 'Partially Paid', reference: '0099887766554', status: 'Confirmed' },
    { id: 'AB-1003', paymentMethod: 'GCash', paymentStatus: 'Paid', reference: '0011122233344', status: 'Cancelled' },
    { id: 'AB-1004', paymentMethod: 'GCash', paymentStatus: 'Pending Verification', reference: '0055566677788', status: 'Pending Confirmation' }
  ];

  assert.equal(canonicalPaymentReferenceKey(' 0012345678901 '), '0012345678901');
  assert.equal(findDuplicateVerifiedReference(orders, { paymentMethod: 'GCash', reference: '0012345678901' })?.id, 'AB-1001');
  assert.equal(findDuplicateVerifiedReference(orders, { paymentMethod: 'GCash', reference: '0099887766554' })?.id, 'AB-1002');
  // Cancelled and Pending Verification orders do not block reuse
  assert.equal(findDuplicateVerifiedReference(orders, { paymentMethod: 'GCash', reference: '0011122233344' }), null);
  assert.equal(findDuplicateVerifiedReference(orders, { paymentMethod: 'GCash', reference: '0055566677788' }), null);
  // Same order excluded during correction
  assert.equal(findDuplicateVerifiedReference(orders, { paymentMethod: 'GCash', reference: '0012345678901', excludeOrderId: 'AB-1001' }), null);
});

test('Unconfigured digital payment methods are identified as unavailable', () => {
  assert.equal(isDigitalMethodConfigured('cash', null), true);
  assert.equal(isDigitalMethodConfigured('gcash', { enabled: true, accountNumber: '', qrImageUrl: '' }), false);
  assert.equal(isDigitalMethodConfigured('gcash', { enabled: false, accountNumber: '09171234567', qrImageUrl: '' }), false);
  assert.equal(isDigitalMethodConfigured('gcash', { enabled: true, accountNumber: '09171234567', qrImageUrl: '' }), true);
  assert.equal(isDigitalMethodConfigured('bpi', { enabled: true, accountNumber: '', qrImageUrl: 'https://example.test/qr.png' }), true);
});

test('Electronic payment processing gate keeps payment state separate from operational stages', () => {
  // Unverified digital payment MUST be blocked
  const unverified = isOrderEligibleForFulfillment({
    id: 'AB-2001',
    status: 'Pending Confirmation',
    paymentMethod: 'GCash',
    paymentStatus: 'Pending Verification',
    amount: 300
  });
  assert.equal(unverified.eligible, false);
  assert.equal(unverified.gateType, 'payment_unverified');

  // Returned/rejected reference MUST be blocked
  const rejected = isOrderEligibleForFulfillment({
    id: 'AB-2002',
    status: 'Pending Confirmation',
    paymentMethod: 'BPI',
    paymentStatus: 'Pending Verification',
    paymentReferenceReview: 'needs_correction',
    amount: 300
  });
  assert.equal(rejected.eligible, false);
  assert.equal(rejected.gateType, 'payment_correction_required');

  // Verified full electronic payment is eligible
  const fullPaid = isOrderEligibleForFulfillment({
    id: 'AB-2003',
    status: 'Confirmed',
    paymentMethod: 'GCash',
    paymentStatus: 'Paid',
    amount: 300,
    amountPaid: 300,
    remainingBalance: 0
  });
  assert.equal(fullPaid.eligible, true);

  // Verified down payment satisfying required deposit is eligible
  const verifiedDown = isOrderEligibleForFulfillment({
    id: 'AB-2004',
    status: 'Confirmed',
    paymentMethod: 'GCash',
    paymentStatus: 'Partially Paid',
    paymentOption: 'down_payment',
    amount: 500,
    downPaymentRequired: 150,
    amountPaid: 150,
    remainingBalance: 350
  });
  assert.equal(verifiedDown.eligible, true);

  // Underpaid partial payment below required down payment stays blocked
  const shortDown = isOrderEligibleForFulfillment({
    id: 'AB-2005',
    status: 'Pending Confirmation',
    paymentMethod: 'GCash',
    paymentStatus: 'Partially Paid',
    amount: 500,
    downPaymentRequired: 150,
    amountPaid: 100,
    remainingBalance: 400
  });
  assert.equal(shortDown.eligible, false);

  // Manager-held order stays blocked even if paid
  const managerHeld = isOrderEligibleForFulfillment({
    id: 'AB-2006',
    status: 'Pending Confirmation',
    paymentMethod: 'GCash',
    paymentStatus: 'Paid',
    amount: 1000,
    requiresManagerVerification: true,
    managerVerificationStatus: 'pending'
  });
  assert.equal(managerHeld.eligible, false);
  assert.equal(managerHeld.gateType, 'manager_review_pending');
});

test('Delivery balance settlement displays exact remaining balance for Prepaid, Partially Paid, and Cash COD', () => {
  const prepaid = { amount: 250, paymentMethod: 'GCash', paymentStatus: 'Paid', amountPaid: 250, remainingBalance: 0 };
  assert.equal(getExactCodAmount(prepaid), 0);

  const partial = { amount: 500, paymentMethod: 'GCash', paymentStatus: 'Partially Paid', downPaymentRequired: 150, amountPaid: 150, remainingBalance: 350 };
  assert.equal(getExactCodAmount(partial), 350);
  const partialSummary = computeOrderPaymentSummary(partial);
  assert.equal(partialSummary.isFullyPaid, false);
  assert.equal(partialSummary.isPartiallyPaid, true);
  assert.equal(partialSummary.remainingBalance, 350);

  const cashCod = { amount: 180, paymentMethod: 'Cash', paymentStatus: 'Unpaid', amountPaid: 0 };
  assert.equal(getExactCodAmount(cashCod), 180);

  // Down payment calculation: 30% of ₱500 = ₱150
  assert.equal(computeRequiredDownPayment({ totalAmount: 500, isDeliveryOrder: true, paymentMethod: 'GCash', policy: { enabled: true, mode: 'percent', value: 30, appliesTo: 'delivery' } }), 150);
  // Self-pickup & POS never require delivery down payment
  assert.equal(computeRequiredDownPayment({ totalAmount: 500, isDeliveryOrder: false, paymentMethod: 'Cash', policy: { enabled: true, mode: 'percent', value: 30, appliesTo: 'delivery' } }), 0);
  assert.equal(computeRequiredDownPayment({ totalAmount: 500, isDeliveryOrder: true, isPosTransaction: true, paymentMethod: 'Cash' }), 0);
});

test('Custom own-bottle capacity is own-bottle only, supports decimals, and calculates centavo-safe totals', () => {
  const cfg = {
    enabled: true,
    minCapacityLiters: 1,
    maxCapacityLiters: 25,
    pricePerLiterByWaterType: {
      'Purified Water': 3,
      'Alkaline Water': 4.5
    }
  };

  // Blocked for station-owned lent/sold containers
  assert.equal(validateCustomRefillSelection({ ownership: 'lent', waterType: 'Purified Water', capacityLiters: 10, quantity: 1 }, cfg).valid, false);
  assert.equal(validateCustomRefillSelection({ ownership: 'sold', waterType: 'Purified Water', capacityLiters: 10, quantity: 1 }, cfg).valid, false);

  // Invalid capacity rejected
  assert.equal(validateCustomRefillSelection({ ownership: 'own', waterType: 'Purified Water', capacityLiters: 0, quantity: 1 }, cfg).valid, false);
  assert.equal(validateCustomRefillSelection({ ownership: 'own', waterType: 'Purified Water', capacityLiters: 30, quantity: 1 }, cfg).valid, false);

  // Valid decimal capacity: 7.5 L × ₱4.50/L × 2 containers = ₱67.50 (15 L total)
  const ok = validateCustomRefillSelection({ ownership: 'own', waterType: 'Alkaline Water', capacityLiters: 7.5, quantity: 2 }, cfg);
  assert.equal(ok.valid, true);
  const built = buildCustomRefillOrderItem(ok, cfg);
  assert.equal(built.isCustomRefill, true);
  assert.equal(built.customCapacityLiters, 7.5);
  assert.equal(built.totalLiters, 15);
  assert.equal(built.lineTotal, 67.5);
});

test('Location floor dropdown dynamically resolves tower-specific floors and RBAC restricts Admin POS', () => {
  const towers = DEFAULT_DELIVERY_LOCATIONS_CONFIG.milanTowers;
  const t1Floors = getFloorsForMilanTower(towers[0].name, DEFAULT_DELIVERY_LOCATIONS_CONFIG);
  assert.ok(Array.isArray(t1Floors) && t1Floors.length > 0);

  // Strict four-role permissions
  const adminPerms = resolveEmployeePermissions({ role: 'owner', permissionsMap: {} });
  assert.equal(canOperatePos('owner', adminPerms), false);
  const mgrDefault = resolveEmployeePermissions({ role: 'manager', permissionsMap: {} });
  assert.equal(canOperatePos('manager', mgrDefault), false);
  assert.equal(mgrDefault.can_verify_payment, true);
  const staffDefault = resolveEmployeePermissions({ role: 'staff', permissionsMap: {} });
  assert.equal(canOperatePos('staff', staffDefault), true);
  assert.equal(staffDefault.can_verify_payment, false);
  const staffGranted = resolveEmployeePermissions({
    role: 'staff',
    employeeId: 'emp-1',
    permissionsMap: { 'emp-1': { can_verify_payment: true } }
  });
  assert.equal(staffGranted.can_verify_payment, true);
});

test('Rush priority promotes verified rush orders over standard orders without bypassing verification', () => {
  const now = Date.parse('2026-12-16T02:00:00Z');
  const queue = [
    { id: 'STD-1', isRush: false, paymentMethod: 'Cash', paymentStatus: 'Unpaid', createdAtISO: '2026-12-16T01:40:00Z' },
    { id: 'RUSH-UNVERIFIED', isRush: true, paymentMethod: 'GCash', paymentStatus: 'Pending Verification', createdAtISO: '2026-12-16T01:45:00Z' },
    { id: 'RUSH-PAID', isRush: true, paymentMethod: 'GCash', paymentStatus: 'Paid', createdAtISO: '2026-12-16T01:50:00Z' }
  ];
  const sorted = sortOperationalQueueWithRushFairness(queue, { nowMs: now });
  assert.equal(sorted[0].id, 'RUSH-PAID');
});

test('Sales reporting excludes unverified payments and reconciles partial down payments without double-counting', () => {
  const orders = [
    { id: 'O-1', date: '2026-12-15', source: 'Online', service: 'Delivery', paymentMethod: 'GCash', paymentStatus: 'Paid', amount: 200, amountPaid: 200, remainingBalance: 0, status: 'Delivered' },
    { id: 'O-2', date: '2026-12-15', source: 'Online', service: 'Delivery', paymentMethod: 'GCash', paymentStatus: 'Partially Paid', amount: 500, downPaymentRequired: 150, amountPaid: 150, remainingBalance: 350, status: 'Confirmed' },
    { id: 'O-3', date: '2026-12-15', source: 'Online', service: 'Delivery', paymentMethod: 'BPI', paymentStatus: 'Pending Verification', amount: 400, amountPaid: 0, remainingBalance: 400, status: 'Pending Confirmation' },
    { id: 'O-4', date: '2026-12-15', source: 'Walk-in', service: 'Walk-in', paymentMethod: 'Cash', paymentStatus: 'Refunded', amount: 100, amountPaid: 0, remainingBalance: 0, status: 'Cancelled' }
  ];

  const report = buildSalesReportData({ orders, expenses: [], period: 'Daily', anchorDate: '2026-12-15' });
  // Verified collected = 200 (Paid) + 150 (Partially Paid deposit) = 350; Pending Verification (400) strictly excluded!
  assert.equal(report.verifiedCollected, 350);
  assert.equal(report.downPaymentsCollected, 150);
  assert.equal(report.outstandingBalance, 350);
  assert.equal(report.refundedTotal, 100);
  // Breakdown tables MUST reconcile identically with verifiedCollected!
  assert.equal(report.paymentBreakdown.GCash.verified, 350);
  assert.equal(report.paymentBreakdown.BPI.verified, 0);
  const deliverySvc = report.serviceBreakdown.find((s) => s.service === 'Delivery');
  assert.equal(deliverySvc.verified, 350);
  assert.equal(deliverySvc.outstanding, 350);
  const onlineSrc = report.sourceBreakdown.find((s) => s.source === 'Online');
  assert.equal(onlineSrc.paid, 350);
  assert.equal(onlineSrc.outstanding, 350);
  // Transactions table preserves accurate labels
  assert.equal(report.transactionsList.find((t) => t.id === 'O-2').paymentStatus, 'Partially Paid');
  assert.equal(report.transactionsList.find((t) => t.id === 'O-3').paymentStatus, 'Pending Verification');
  assert.equal(report.transactionsList.find((t) => t.id === 'O-4').paymentStatus, 'Refunded');
});

test('Receipt outputs include mandatory bold UNOFFICIAL RECEIPT disclaimer and accurate pending/partial labels', () => {
  assert.equal(STATION_RECEIPT_HEADER.unofficialBanner, 'UNOFFICIAL RECEIPT — FOR REFERENCE ONLY');
  assert.equal(
    STATION_RECEIPT_HEADER.nonBirDisclaimer,
    'This document is a transaction reference only and is not a BIR-registered invoice or official receipt.'
  );

  const partialReceipt = buildDigitalReceiptModel({
    id: 'AB-9001',
    customer: 'Test Customer',
    paymentMethod: 'GCash',
    paymentStatus: 'Partially Paid',
    amount: 500,
    downPaymentRequired: 150,
    amountPaid: 150,
    remainingBalance: 350,
    reference: '0012345678901',
    items: [{ sizeId: 'purified_round5', quantity: 10, unitPrice: 50 }]
  });
  assert.equal(partialReceipt.isPaid, false);
  assert.equal(partialReceipt.amountPaid, 150);
  assert.equal(partialReceipt.remainingBalance, 350);

  const text = formatDigitalReceiptText(partialReceipt);
  const html = formatDigitalReceiptHtml(partialReceipt);
  assert.ok(text.includes('UNOFFICIAL RECEIPT — FOR REFERENCE ONLY'));
  assert.ok(text.includes('This document is a transaction reference only and is not a BIR-registered invoice or official receipt.'));
  assert.ok(html.includes('UNOFFICIAL RECEIPT — FOR REFERENCE ONLY'));
  assert.ok(html.includes('This document is a transaction reference only and is not a BIR-registered invoice or official receipt.'));
});

test('Forward SQL migrations enforce payment gates, reconciled RBAC, and disable auto-Paid fabrication', () => {
  const mig03 = fs.readFileSync(
    path.join(repoRoot, 'supabase/migrations/202612160003_payment_integrity_rbac_and_gates.sql'),
    'utf8'
  );
  const mig04 = fs.readFileSync(
    path.join(repoRoot, 'supabase/migrations/202612160004_atomic_delivery_settlement_and_order_rpcs.sql'),
    'utf8'
  );

  // Unified RBAC: Admin electronic oversight, Manager, and Staff can_verify_payment
  assert.match(mig03, /operator\.role\s*=\s*'owner'/);
  assert.match(mig03, /can_verify_payment/);
  assert.match(mig03, /next_payment_status\s*:=\s*'Partially Paid'/);
  assert.match(mig03, /is_order_payment_eligible/);
  assert.match(mig03, /is_verified_reference_reused/);

  // Auto-Paid fabrication disabled + atomic partial-paid delivery settlement
  assert.doesNotMatch(mig04, /new\.payment_status\s*:=\s*'Paid'/i);
  assert.match(mig04, /Automatic payment fabrication is disabled/);
  assert.match(mig04, /record_delivery_outcome_v2/);
  assert.match(mig04, /submit_order_remittance_v2/);
  assert.match(mig04, /is_custom_refill/);
  assert.match(mig04, /Admin accounts are monitoring-only and cannot operate POS/);
});
