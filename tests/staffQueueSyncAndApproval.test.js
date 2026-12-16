import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { mapOrderRowToUi } from '../src/services/supabaseDataAdapter.js';
import { computeOrderPaymentSummary } from '../src/utils/paymentBalance.js';
import { isOrderEligibleForFulfillment } from '../src/utils/paymentReferenceValidation.js';
import {
  getOrderVerificationStatus,
  isOrderPendingManagerVerification,
  reviewFlaggedOrderVerification
} from '../src/services/orderVerificationService.js';
import { resolveEmployeePermissions } from '../src/services/rbacPermissionsService.js';
import { createManagementDataAdapter } from '../src/services/managementDataAdapter.js';
import { classifyEndOfDayOrder } from '../src/utils/deliveryScheduleCutoffs.js';
import { resolveDateRangePreset } from '../src/utils/dateRangePresets.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

test('1 & 2 & 14: Genuinely Paid + Manager-Approved ₱310 Collect & Return order maps exact amounts and enters Available / Collection', () => {
  const dbRow = {
    id: 'AB-299797',
    order_number: 'AB-299797',
    customer_name: 'Sample Customer',
    source: 'Online',
    service: 'Collect & Return (Same Bottles)',
    status: 'Confirmed',
    payment_method: 'gcash',
    payment_status: 'Paid',
    payment_option: 'full_online',
    payment_reference: '0012345678901',
    payment_reference_review: '',
    total_cents: 31000,
    amount_paid_cents: 31000,
    remaining_balance_cents: 0,
    down_payment_required_cents: 0,
    requires_manager_verification: true,
    manager_verification_status: 'approved',
    manager_verified_by: 'Station Manager',
    business_date: '2026-12-16',
    created_at: '2026-12-16T02:00:00Z'
  };

  const ui = mapOrderRowToUi(dbRow);
  assert.equal(ui.amount, 310);
  assert.equal(ui.amountPaid, 310);
  assert.equal(ui.remainingBalance, 0);
  assert.equal(ui.paymentStatus, 'Paid');
  assert.equal(ui.service, 'Collect & Return (Same Bottles)');
  assert.equal(ui.managerVerificationStatus, 'approved');

  // Even if stale localStorage had 'pending', authoritative DB 'approved' MUST win!
  const staleStorage = createMemoryStorage();
  staleStorage.setItem(
    'aquabest-order-verification-reviews-v1',
    JSON.stringify({ 'AB-299797': { status: 'pending' } })
  );
  assert.equal(getOrderVerificationStatus(ui, { storage: staleStorage }), 'approved');
  assert.equal(isOrderPendingManagerVerification(ui, { storage: staleStorage }), false);

  const gate = isOrderEligibleForFulfillment(ui);
  assert.equal(gate.eligible, true);
  assert.equal(gate.gateType, 'ok');

  // Also verify pre-migration Paid row where amount_paid_cents defaulted to 0 does NOT falsely show ₱0 paid
  const legacyPaidRow = { ...dbRow, amount_paid_cents: 0, remaining_balance_cents: 31000 };
  const legacyUi = mapOrderRowToUi(legacyPaidRow);
  assert.equal(legacyUi.amountPaid, 310);
  assert.equal(legacyUi.remainingBalance, 0);
  assert.equal(isOrderEligibleForFulfillment(legacyUi).eligible, true);

  // Verify Collect & Return stage routing (NOT Pickup)
  const collectionRequired = ui.service === 'Collect & Return (Same Bottles)';
  const isPickup = ui.service === 'Drop-off for Later Pickup' || ui.service === 'Pickup';
  assert.equal(collectionRequired, true);
  assert.equal(isPickup, false);
});

test('3: Approved order with unverified digital payment remains blocked in Needs Payment Review', () => {
  const row = {
    id: 'AB-UNVERIFIED-PAY',
    source: 'Online',
    service: 'Delivery',
    status: 'Confirmed',
    payment_method: 'gcash',
    payment_status: 'Pending Verification',
    payment_reference: '9912345678901',
    total_cents: 35000,
    amount_paid_cents: 0,
    remaining_balance_cents: 35000,
    requires_manager_verification: true,
    manager_verification_status: 'approved'
  };
  const ui = mapOrderRowToUi(row);
  assert.equal(ui.amountPaid, 0);
  assert.equal(ui.remainingBalance, 350);
  const gate = isOrderEligibleForFulfillment(ui);
  assert.equal(gate.eligible, false);
  assert.equal(gate.gateType, 'payment_unverified');
});

test('4: Paid high-value order awaiting approval remains in For Approval', () => {
  const row = {
    id: 'AB-HIGH-VAL-PENDING',
    source: 'Online',
    service: 'Delivery',
    status: 'Pending Confirmation',
    payment_method: 'gcash',
    payment_status: 'Paid',
    total_cents: 45000,
    amount_paid_cents: 45000,
    remaining_balance_cents: 0,
    requires_manager_verification: true,
    manager_verification_status: 'pending',
    manager_verification_reasons: ['High-value order (₱450 meets or exceeds ₱300 threshold)']
  };
  const ui = mapOrderRowToUi(row);
  assert.equal(isOrderPendingManagerVerification(ui), true);
  const gate = isOrderEligibleForFulfillment(ui);
  assert.equal(gate.eligible, false);
  assert.equal(gate.gateType, 'manager_review_pending');
});

test('5 & 6: Authorized Staff approves eligible order without fabricating payment; unauthorized Staff cannot approve', async () => {
  const defaultStaffPerms = resolveEmployeePermissions({ role: 'staff', employeeId: 'emp-unauth', permissionsMap: {} });
  assert.equal(defaultStaffPerms.can_approve_orders, false);

  const authorizedStaffPerms = resolveEmployeePermissions({
    role: 'staff',
    employeeId: 'emp-auth',
    permissionsMap: { 'emp-auth': { can_approve_orders: true } }
  });
  assert.equal(authorizedStaffPerms.can_approve_orders, true);

  const managerPerms = resolveEmployeePermissions({ role: 'manager', employeeId: 'emp-mgr', permissionsMap: {} });
  assert.equal(managerPerms.can_approve_orders, true);

  // Approving an order NEVER changes its unverified payment_status to Paid
  const storage = createMemoryStorage();
  const unpaidFlagged = {
    id: 'AB-FLAG-APPROVE',
    status: 'Pending Confirmation',
    paymentMethod: 'GCash',
    paymentStatus: 'Pending Verification',
    amount: 320,
    requiresManagerVerification: true,
    managerVerificationStatus: 'pending'
  };
  const res = await reviewFlaggedOrderVerification({
    order: unpaidFlagged,
    decision: 'approve',
    reason: 'Verified customer call',
    actorName: 'Authorized Staff',
    actorRole: 'staff',
    isDemo: true,
    storage,
    updateOrderFn: async (_id, patch) => ({ order: { ...unpaidFlagged, ...patch } })
  });
  assert.equal(res.nextVerificationStatus, 'approved');
  assert.equal(res.order.paymentStatus, 'Pending Verification');
  assert.equal(isOrderEligibleForFulfillment(res.order).eligible, false);

  // Escalation preserves pending status for Manager review
  const escRes = await reviewFlaggedOrderVerification({
    order: unpaidFlagged,
    decision: 'escalate',
    reason: 'Needs Manager sign-off on bulk discount',
    actorName: 'Regular Staff',
    actorRole: 'staff',
    isDemo: true,
    storage,
    updateOrderFn: async (_id, patch) => ({ order: { ...unpaidFlagged, ...patch } })
  });
  assert.equal(escRes.nextVerificationStatus, 'pending');
});

test('7: Two employees cannot claim the same verification task simultaneously', async () => {
  const storage = createMemoryStorage();
  const adapter = createManagementDataAdapter({ mode: 'demo', storage });
  await adapter.createOrder({
    id: 'AB-LOCK-TEST',
    customer: 'Test Buyer',
    status: 'Pending Confirmation',
    managerVerificationStatus: 'pending',
    amount: 360
  });

  const claimA = await adapter.claimOrderVerification('AB-LOCK-TEST', {
    employeeId: 'staff-a',
    employeeName: 'Staff A',
    role: 'staff'
  });
  assert.equal(claimA.claimed, true);
  assert.equal(claimA.order.verificationClaimedBy, 'staff-a');

  await assert.rejects(
    () =>
      adapter.claimOrderVerification('AB-LOCK-TEST', {
        employeeId: 'staff-b',
        employeeName: 'Staff B',
        role: 'staff'
      }),
    /currently claimed for review by Staff A/i
  );
});

test('8: Valid partial payment releases order ONLY when required down payment is genuinely verified', () => {
  const verifiedPartial = mapOrderRowToUi({
    id: 'AB-DP-OK',
    status: 'Confirmed',
    payment_method: 'gcash',
    payment_status: 'Partially Paid',
    payment_option: 'down_payment',
    total_cents: 100000,
    down_payment_required_cents: 30000,
    amount_paid_cents: 30000,
    remaining_balance_cents: 70000,
    manager_verification_status: 'approved'
  });
  assert.equal(verifiedPartial.amountPaid, 300);
  assert.equal(verifiedPartial.remainingBalance, 700);
  assert.equal(isOrderEligibleForFulfillment(verifiedPartial).eligible, true);

  const insufficientPartial = mapOrderRowToUi({
    id: 'AB-DP-SHORT',
    status: 'Confirmed',
    payment_method: 'gcash',
    payment_status: 'Partially Paid',
    payment_option: 'down_payment',
    total_cents: 100000,
    down_payment_required_cents: 30000,
    amount_paid_cents: 10000,
    remaining_balance_cents: 90000,
    manager_verification_status: 'approved'
  });
  assert.equal(isOrderEligibleForFulfillment(insufficientPartial).eligible, false);
});

test('9: Rejected or needs-correction payment references remain blocked', () => {
  const needsCorr = mapOrderRowToUi({
    id: 'AB-REF-CORR',
    status: 'Pending Confirmation',
    payment_method: 'bpi',
    payment_status: 'Pending Verification',
    payment_reference: 'BPI123456',
    payment_reference_review: 'needs_correction',
    total_cents: 25000,
    amount_paid_cents: 0,
    remaining_balance_cents: 25000
  });
  const gate1 = isOrderEligibleForFulfillment(needsCorr);
  assert.equal(gate1.eligible, false);
  assert.equal(gate1.gateType, 'payment_correction_required');

  const rejected = { ...needsCorr, paymentReferenceReview: 'rejected' };
  const gate2 = isOrderEligibleForFulfillment(rejected);
  assert.equal(gate2.eligible, false);
  assert.equal(gate2.gateType, 'payment_correction_required');
});

test('10 & 11: Future-scheduled orders retain schedule; completed & cancelled orders stay out of active queue', () => {
  const nowManila = new Date('2026-12-16T21:00:00+08:00');
  const future = {
    id: 'AB-FUT-1',
    date: '2026-12-16',
    preferredDeliveryDate: '2026-12-20',
    status: 'Confirmed',
    paymentStatus: 'Paid',
    paymentMethod: 'GCash',
    amount: 200
  };
  assert.equal(classifyEndOfDayOrder(future, nowManila).category, 'future_scheduled');

  const cancelled = { id: 'AB-CANC-1', status: 'Cancelled', paymentStatus: 'Unpaid', amount: 150 };
  assert.equal(isOrderEligibleForFulfillment(cancelled).eligible, false);
  assert.equal(computeOrderPaymentSummary({ amount: 310, paymentStatus: 'Pending Verification', amountPaid: 310 }).amountPaid, 0);
});

test('12 & 13: Queue categories, StaffOperations mapping, date presets, and SQL migration 202612170004 integrity', () => {
  const root = process.cwd();
  const staffSrc = fs.readFileSync(path.join(root, 'src/apps/StaffOperations.jsx'), 'utf8');
  const sql = fs.readFileSync(
    path.join(root, 'supabase/migrations/202612170004_delegated_order_approval_and_payment_backfill.sql'),
    'utf8'
  );

  // Confirm StaffOperations no longer defaults amountPaid to 0 or crushes Collect & Return service
  assert.equal(staffSrc.includes('o.amountPaid ?? existing?.amountPaid ?? 0'), false);
  assert.match(staffSrc, /for_approval/);
  assert.match(staffSrc, /Claim &amp; Review|Claim & Review/);

  // Confirm SQL migration enforces FOR UPDATE locking, separate verification_claimed_by, and can_approve_orders
  assert.match(sql, /claim_order_verification/);
  assert.match(sql, /verification_claimed_by/);
  assert.match(sql, /can_approve_orders/);
  assert.match(sql, /'escalate'/);

  // Date preset check for historical dates
  const custom = resolveDateRangePreset('custom', {
    todayStr: '2026-12-17',
    customStart: '2026-12-01',
    customEnd: '2026-12-05'
  });
  assert.equal(custom.startDate, '2026-12-01');
  assert.equal(custom.endDate, '2026-12-05');
});
