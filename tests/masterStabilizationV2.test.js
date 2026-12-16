import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { createManagementDataAdapter } from '../src/services/managementDataAdapter.js';
import { classifyEndOfDayOrder, isOrderEligibleForEightPmAutoCancel } from '../src/utils/deliveryScheduleCutoffs.js';
import {
  clearOfflineOutboxOnLogout,
  enqueueOfflineTaskEvent,
  flushOfflineOutbox,
  getPendingOutboxCount
} from '../src/services/offlineOutbox.js';
import { computeCustomerReviewAnalytics, loadCustomerOrderReviews } from '../src/services/customerReviewService.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

test('Phase B & H: Demo adapter blocks unverified electronic delivery fabrication and collects exact remaining balance only', async () => {
  const storage = createMemoryStorage();
  const adapter = createManagementDataAdapter({ mode: 'demo', storage });

  await adapter.createOrder({
    id: 'AB-DIG-UNVERIFIED',
    customer: 'Maria Clara',
    service: 'Delivery',
    status: 'Out for Delivery',
    paymentMethod: 'GCash',
    paymentStatus: 'Pending Verification',
    amount: 450,
    amountPaid: 0
  });

  await assert.rejects(
    () => adapter.updateOrder('AB-DIG-UNVERIFIED', { status: 'Delivered' }),
    /Electronic payment must be verified/i
  );

  // Partially Paid order (₱1,000 total, ₱300 verified down payment) collects ₱700 remaining cash ONLY
  await adapter.createOrder({
    id: 'AB-PARTIAL-700',
    customer: 'Juan Dela Cruz',
    service: 'Delivery',
    status: 'Out for Delivery',
    paymentMethod: 'GCash',
    paymentStatus: 'Partially Paid',
    amount: 1000,
    amountPaid: 300,
    remainingBalance: 700
  });

  const settled = await adapter.updateOrder('AB-PARTIAL-700', { status: 'Delivered' });
  assert.equal(settled.order.status, 'Delivered');
  assert.equal(settled.order.paymentStatus, 'Paid');
  assert.equal(settled.order.actualCashCollected, 700);
  assert.equal(settled.order.remainingBalance, 0);
});

test('Phase C: EOD classifier enforces Cases A / B / C and excludes future-scheduled & completed orders', () => {
  const past8pmManila = new Date('2026-12-16T20:30:00+08:00');

  // CASE A: Same-day unclaimed, unprocessed, unpaid -> auto_cancel_eligible
  const caseA = {
    id: 'AB-EOD-A',
    date: '2026-12-16',
    source: 'Online',
    service: 'Delivery',
    status: 'Pending Confirmation',
    assigned: 'Unassigned',
    paymentMethod: 'Cash',
    paymentStatus: 'Unpaid',
    amount: 135
  };
  assert.equal(classifyEndOfDayOrder(caseA, past8pmManila).category, 'auto_cancel_eligible');
  assert.equal(isOrderEligibleForEightPmAutoCancel(caseA, past8pmManila), true);

  // CASE B: Claimed / Preparing -> NEVER auto-cancelled; carried over
  const caseB = {
    ...caseA,
    id: 'AB-EOD-B',
    status: 'Preparing',
    assigned: 'Staff Carlo',
    assignedEmployeeId: 'emp-carlo'
  };
  assert.equal(classifyEndOfDayOrder(caseB, past8pmManila).category, 'carry_over_claimed');
  assert.equal(isOrderEligibleForEightPmAutoCancel(caseB, past8pmManila), false);

  // CASE C: Pending Digital Verification / Partially Paid -> NEVER auto-cancelled; financial review hold
  const caseC = {
    ...caseA,
    id: 'AB-EOD-C',
    paymentMethod: 'GCash',
    paymentStatus: 'Pending Verification',
    reference: '0012345678901'
  };
  assert.equal(classifyEndOfDayOrder(caseC, past8pmManila).category, 'financial_review_hold');
  assert.equal(isOrderEligibleForEightPmAutoCancel(caseC, past8pmManila), false);

  // Future-scheduled order -> NEVER expires on today's 8 PM cutoff
  const futureOrder = {
    ...caseA,
    id: 'AB-EOD-FUT',
    preferredDeliveryDate: '2026-12-18'
  };
  assert.equal(classifyEndOfDayOrder(futureOrder, past8pmManila).category, 'future_scheduled');
  assert.equal(isOrderEligibleForEightPmAutoCancel(futureOrder, past8pmManila), false);

  // Delivered order -> historical, never auto-cancelled
  const completedOrder = { ...caseA, id: 'AB-EOD-DONE', status: 'Delivered', paymentStatus: 'Paid' };
  assert.equal(isOrderEligibleForEightPmAutoCancel(completedOrder, past8pmManila), false);
});

test('Phase C2: Browser polling in CustomerWeb, StaffOperations, and ManagementWeb no longer invokes global EOD mutations', () => {
  const root = process.cwd();
  const customerSrc = fs.readFileSync(path.join(root, 'src/apps/CustomerWeb.jsx'), 'utf8');
  const staffSrc = fs.readFileSync(path.join(root, 'src/apps/StaffOperations.jsx'), 'utf8');
  const mgmtSrc = fs.readFileSync(path.join(root, 'src/apps/ManagementWeb.jsx'), 'utf8');

  assert.equal(customerSrc.includes('autoCancelOverdueOrdersPast8pm'), false);
  assert.equal(staffSrc.includes('autoCancelOverdueOrdersPast8pm'), false);
  // ManagementWeb may only invoke EOD via explicit manual recovery handler, NEVER inside syncFromBackend polling
  const syncBlock = mgmtSrc.slice(mgmtSrc.indexOf('const syncFromBackend'), mgmtSrc.indexOf('const handleManualEodRecovery'));
  assert.equal(syncBlock.includes('autoCancelOverdueOrdersPast8pm'), false);
});

test('Phase H: Offline outbox enforces employee ownership isolation, blocks cross-account replay, and clears on logout', async () => {
  const storage = createMemoryStorage();
  enqueueOfflineTaskEvent(
    {
      client_event_id: 'ev-staff-a-1',
      type: 'delivery_complete',
      orderId: 'AB-101',
      ownerAuthUserId: 'auth-staff-a',
      ownerEmployeeId: 'emp-a',
      patch: { actualCashCollected: 200 }
    },
    { storage }
  );
  enqueueOfflineTaskEvent(
    {
      client_event_id: 'ev-staff-b-1',
      type: 'delivery_complete',
      orderId: 'AB-202',
      ownerAuthUserId: 'auth-staff-b',
      ownerEmployeeId: 'emp-b',
      patch: { actualCashCollected: 150 }
    },
    { storage }
  );

  assert.equal(getPendingOutboxCount({ authUserId: 'auth-staff-a', employeeId: 'emp-a' }, { storage }), 1);
  assert.equal(getPendingOutboxCount({ authUserId: 'auth-staff-b', employeeId: 'emp-b' }, { storage }), 1);

  const replayed = [];
  const res = await flushOfflineOutbox(
    async (ev) => {
      replayed.push(ev.client_event_id);
    },
    { authUserId: 'auth-staff-a', employeeId: 'emp-a', storage }
  );
  assert.deepEqual(replayed, ['ev-staff-a-1']);
  assert.equal(res.syncedCount, 1);
  assert.equal(res.skippedForeignCount, 1);
  assert.equal(res.remaining, 1);

  // Logout for Staff B clears Staff B's pending event cleanly
  clearOfflineOutboxOnLogout({ authUserId: 'auth-staff-b', employeeId: 'emp-b', storage });
  assert.equal(getPendingOutboxCount({ authUserId: 'auth-staff-b', employeeId: 'emp-b' }, { storage }), 0);
});

test('Phase F1 & H: Custom refill RPC payload preserves custom capacity fields and ManagementWeb drops demo stock fallback', () => {
  const root = process.cwd();
  const adapterSrc = fs.readFileSync(path.join(root, 'src/services/supabaseDataAdapter.js'), 'utf8');
  const mgmtSrc = fs.readFileSync(path.join(root, 'src/apps/ManagementWeb.jsx'), 'utf8');

  assert.match(adapterSrc, /is_custom_refill:\s*true/);
  assert.match(adapterSrc, /custom_capacity_liters:\s*it\.custom_capacity_liters/);
  assert.match(adapterSrc, /water_type_snapshot:\s*it\.water_type_snapshot/);
  assert.equal(mgmtSrc.includes('INITIAL_ORDERS'), false);
  assert.equal(mgmtSrc.includes('INITIAL_STOCK'), false);
  assert.match(mgmtSrc, /if\s*\(Array\.isArray\(ws\.stock\)\)\s*setStock\(ws\.stock\)/);
});

test('Phase A, D & E: Prepared SQL migrations enforce EOD auth, race-safe cash batches, and physical bottle custody separation', () => {
  const root = process.cwd();
  const m1 = fs.readFileSync(path.join(root, 'supabase/migrations/202612170001_eod_security_and_activity_history_hardening.sql'), 'utf8');
  const m2 = fs.readFileSync(path.join(root, 'supabase/migrations/202612170002_cash_handover_concurrency_and_rbac.sql'), 'utf8');
  const m3 = fs.readFileSync(path.join(root, 'supabase/migrations/202612170003_physical_bottle_handover_reconciliation.sql'), 'utf8');

  assert.match(m1, /pg_try_advisory_xact_lock/);
  assert.match(m1, /run_eod_overdue_orders_scheduled/);
  assert.match(m1, /role IN \('manager', 'owner'\)/);

  assert.match(m2, /idx_cash_handover_batches_one_open/);
  assert.match(m2, /pg_advisory_xact_lock/);
  assert.match(m2, /verify_legacy_cash_handover_group/);
  assert.match(m2, /owner_review_required/);

  assert.match(m3, /CREATE TABLE IF NOT EXISTS public\.bottle_handover_batches/);
  assert.match(m3, /submit_bottle_handover/);
  assert.match(m3, /verify_bottle_handover/);
  assert.match(m3, /bottle_ownership IN \('station_loan_return', 'station_empty_collection'\)/);
});

test('Phase G5: Customer feedback analytics never fabricates scores when empty', async () => {
  const storage = createMemoryStorage();
  const emptyList = await loadCustomerOrderReviews({ isDemo: true, storage });
  assert.deepEqual(emptyList, []);
  const stats = computeCustomerReviewAnalytics(emptyList);
  assert.equal(stats.totalReviews, 0);
  assert.equal(stats.overallAverage, null);
  assert.equal(stats.avgDelivery, null);
});
