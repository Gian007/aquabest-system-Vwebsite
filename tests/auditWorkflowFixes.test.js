import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DELIVERY_BATCH_AFTERNOON,
  DELIVERY_BATCH_MORNING,
  getBatchAvailabilityForDate,
  isAutoCancelledPastCutoff,
  isOrderEligibleForEightPmAutoCancel
} from '../src/utils/deliveryScheduleCutoffs.js';
import {
  autoPickBottlesForOrder,
  buildPhysicalContainerStockPools,
  computeBottleCycleCount,
  computeBottleDurationLabel,
  describeOrderBottlesForStaff,
  formatBottleHolderLabel,
  formatBottleLifespanLabel,
  inferOldBottleCondition,
  inferOldBottleInventoryState,
  rankBorrowCandidateBottles,
  recordStockInBatchMetadata,
  resolvePhysicalContainerType
} from '../src/services/bottleCustodyService.js';
import {
  formatShortBottleId,
  formatShortEntityId,
  formatShortOrderId,
  formatShortReceiptId,
  generateShortBottleId,
  generateShortOrderId
} from '../src/utils/shortIds.js';
import {
  MANAGER_VERIFICATION_STATUS_LABEL,
  buildVerificationNoteTag,
  evaluateOrderVerificationGate,
  isOrderPendingManagerVerification,
  reviewFlaggedOrderVerification
} from '../src/services/orderVerificationService.js';
import { getEffectiveOrderStatus } from '../src/utils/orderStatusWorkflow.js';
import { createManagementDataAdapter } from '../src/services/managementDataAdapter.js';

test('Delivery batch cutoffs enforce Morning (11 AM), Afternoon/Closing (7 PM), and Tomorrow Morning advance orders', () => {
  // 9:30 AM Manila -> both Morning and Afternoon open today
  const morningNow = new Date('2026-12-10T09:30:00+08:00');
  const todayMorning = getBatchAvailabilityForDate('2026-12-10', morningNow);
  assert.equal(todayMorning.sameDayClosed, false);
  assert.equal(todayMorning.batches[0].available, true);
  assert.equal(todayMorning.batches[1].available, true);
  assert.equal(todayMorning.recommendedDate, '2026-12-10');
  assert.equal(todayMorning.recommendedBatch, DELIVERY_BATCH_MORNING);

  // 11:15 AM Manila -> Morning greyed out, Afternoon open today
  const noonNow = new Date('2026-12-10T11:15:00+08:00');
  const todayNoon = getBatchAvailabilityForDate('2026-12-10', noonNow);
  assert.equal(todayNoon.sameDayClosed, false);
  assert.equal(todayNoon.batches[0].available, false);
  assert.equal(todayNoon.batches[1].available, true);
  assert.equal(todayNoon.recommendedBatch, DELIVERY_BATCH_AFTERNOON);

  // 7:05 PM Manila -> same-day closed, both today batches disabled, recommends tomorrow morning
  const eveningNow = new Date('2026-12-10T19:05:00+08:00');
  const todayClosed = getBatchAvailabilityForDate('2026-12-10', eveningNow);
  assert.equal(todayClosed.sameDayClosed, true);
  assert.equal(todayClosed.anyAvailable, false);
  assert.equal(todayClosed.recommendedDate, '2026-12-11');
  assert.equal(todayClosed.recommendedBatch, DELIVERY_BATCH_MORNING);

  // Tomorrow advance order at 7:05 PM -> both Morning and Afternoon open
  const tomorrowAvail = getBatchAvailabilityForDate('2026-12-11', eveningNow);
  assert.equal(tomorrowAvail.sameDayClosed, false);
  assert.equal(tomorrowAvail.batches[0].available, true);
  assert.equal(tomorrowAvail.batches[1].available, true);
});

test('8:00 PM auto-cancellation flags unprocessed unpaid same-day orders past 8 PM while protecting advance & completed orders', () => {
  const before8pm = new Date('2026-12-10T19:55:00+08:00');
  const after8pm = new Date('2026-12-10T20:05:00+08:00');

  const todayPending = {
    id: 'AB-1',
    source: 'Online',
    service: 'Delivery',
    status: 'Pending Confirmation',
    paymentStatus: 'Unpaid',
    preferredDeliveryDate: '2026-12-10'
  };
  assert.equal(isOrderEligibleForEightPmAutoCancel(todayPending, before8pm), false);
  assert.equal(isOrderEligibleForEightPmAutoCancel(todayPending, after8pm), true);

  // Tomorrow morning advance order must NOT auto-cancel tonight
  const tomorrowAdvance = { ...todayPending, id: 'AB-2', preferredDeliveryDate: '2026-12-11' };
  assert.equal(isOrderEligibleForEightPmAutoCancel(tomorrowAdvance, after8pm), false);

  // Paid / Out for Delivery / Delivered orders must NOT auto-cancel
  assert.equal(isOrderEligibleForEightPmAutoCancel({ ...todayPending, paymentStatus: 'Paid' }, after8pm), false);
  assert.equal(isOrderEligibleForEightPmAutoCancel({ ...todayPending, status: 'Out for Delivery' }, after8pm), false);
  assert.equal(isOrderEligibleForEightPmAutoCancel({ ...todayPending, status: 'Delivered' }, after8pm), false);

  assert.equal(
    isAutoCancelledPastCutoff({ cancelReason: 'Not processed past 8:00 PM station cutoff' }),
    true
  );
});

test('Bottle cycle helpers format duration, cycle counts, masked returned holders, and Change Bottle inventory states', () => {
  const now = new Date('2026-12-10T12:00:00+08:00');
  const twoDaysAgo = new Date('2026-12-08T08:00:00+08:00').toISOString();
  assert.match(computeBottleDurationLabel(twoDaysAgo, now), /2d 4h in cycle/);

  assert.equal(
    computeBottleCycleCount({ id: 'AB-BTL-001', status: 'With Customer', cycleCount: 3 }),
    3
  );

  // Returned bottles mask customer name while keeping unique ID tracking
  const maskedLabel = formatBottleHolderLabel({
    id: 'AB-BTL-001',
    status: 'Returned',
    customer: 'Maria Santos'
  });
  assert.doesNotMatch(maskedLabel, /Maria Santos/);
  assert.match(maskedLabel, /Returned/i);

  assert.equal(inferOldBottleInventoryState('Bottle not found on station rack'), 'Lost');
  assert.equal(inferOldBottleInventoryState('Bottle damaged or cracked'), 'Damaged');
  assert.equal(inferOldBottleInventoryState('Label or cap seal issue'), 'For Refill');
  assert.equal(inferOldBottleCondition('Condition unsuitable / Needs Check'), 'Needs Check');
  assert.equal(inferOldBottleCondition('Bottle damaged or cracked'), 'Damaged');
});

test('Physical container pools decouple reusable 5-Gallon bodies from Purified, Mineral, and Alkaline water types', () => {
  assert.equal(resolvePhysicalContainerType('purified_round5').id, '5gal_round');
  assert.equal(resolvePhysicalContainerType('mineral_round5').id, '5gal_round');
  assert.equal(resolvePhysicalContainerType('alkaline5').id, '5gal_round');
  assert.equal(resolvePhysicalContainerType('purified_slim5').id, '5gal_slim');
  assert.equal(resolvePhysicalContainerType('alkaline_slim5').id, '5gal_slim');
  assert.equal(resolvePhysicalContainerType('ayala_commercial5').id, '5gal_commercial');

  const pools = buildPhysicalContainerStockPools(
    [
      { id: 'purified_round5', label: 'Purified 5 Gal Round', quantity: 20, minimum: 10 },
      { id: 'alkaline5', label: 'Alkaline 5 Gal Round', quantity: 12, minimum: 8 },
      { id: 'purified_slim5', label: 'Purified 5 Gal Slim', quantity: 15, minimum: 6 }
    ],
    [
      { id: 'AB-BTL-101', containerType: '5gal_round', stockOrigin: 'second_hand', condition: 'Good', status: 'Available' },
      { id: 'AB-BTL-102', containerType: '5gal_round', stockOrigin: 'second_hand', condition: 'Needs Check', status: 'For Refill' },
      { id: 'AB-BTL-103', containerType: '5gal_slim', stockOrigin: 'second_hand', condition: 'Fair', status: 'Available' }
    ]
  );

  const roundPool = pools.find((p) => p.containerType === '5gal_round');
  const slimPool = pools.find((p) => p.containerType === '5gal_slim');
  assert.ok(roundPool);
  assert.equal(roundPool.totalOnHand, 32);
  assert.equal(roundPool.secondHandAvailable, 1);
  assert.equal(roundPool.secondHandNeedsCheck, 1);
  assert.equal(slimPool.totalOnHand, 15);
  assert.equal(slimPool.secondHandAvailable, 1);
});

test('Borrow priority selects Second-Hand (Good -> Fair) before New stock and skips Needs Check / Damaged containers', () => {
  const candidates = [
    { id: 'AB-BTL-NEW1', containerType: '5gal_round', stockOrigin: 'new', condition: 'Good', cycleCount: 0, status: 'Available' },
    { id: 'AB-BTL-CHK1', containerType: '5gal_round', stockOrigin: 'second_hand', condition: 'Needs Check', cycleCount: 2, status: 'Available' },
    { id: 'AB-BTL-DMG1', containerType: '5gal_round', stockOrigin: 'second_hand', condition: 'Damaged', cycleCount: 4, status: 'Available' },
    { id: 'AB-BTL-FAIR1', containerType: '5gal_round', stockOrigin: 'second_hand', condition: 'Fair', cycleCount: 3, status: 'Available' },
    { id: 'AB-BTL-GOOD2', containerType: '5gal_round', stockOrigin: 'second_hand', condition: 'Good', cycleCount: 11, status: 'Available' },
    { id: 'AB-BTL-GOOD1', containerType: '5gal_round', stockOrigin: 'second_hand', condition: 'Good', cycleCount: 5, status: 'Available' }
  ];

  const ranked = rankBorrowCandidateBottles(candidates, '5gal_round');
  assert.deepEqual(
    ranked.map((u) => u.id),
    ['AB-BTL-GOOD1', 'AB-BTL-GOOD2', 'AB-BTL-FAIR1', 'AB-BTL-NEW1']
  );

  // When an Alkaline 5-Gal borrow order needs 2 bottles, it draws from Second-Hand Good 5-Gal physical pool first
  const picked = autoPickBottlesForOrder(
    { id: 'AB-TEST-BORROW-1', ownership: 'lent', items: [{ sizeId: 'alkaline5', quantity: 2 }] },
    candidates,
    { persist: false }
  );
  assert.deepEqual(picked, ['AB-BTL-GOOD1', 'AB-BTL-GOOD2']);

  // When no eligible Second-Hand bottles remain, a fresh Unique Bottle ID is activated on issuance
  const activated = autoPickBottlesForOrder(
    { id: 'AB-TEST-BORROW-2', ownership: 'lent', items: [{ sizeId: 'purified_round5', quantity: 1 }] },
    [{ id: 'AB-BTL-CHK1', containerType: '5gal_round', stockOrigin: 'second_hand', condition: 'Needs Check', status: 'Available' }],
    { persist: false }
  );
  assert.equal(activated.length, 1);
  assert.match(activated[0], /^AB-BTL-\d+$/);
});

test('Untouched New stock-in defers Bottle ID assignment while lifespan helper formats age and cycle count', () => {
  const newStockRes = recordStockInBatchMetadata({
    containerType: '5gal_round',
    stockOrigin: 'new',
    quantity: 5,
    reason: 'Factory supplier delivery'
  });
  assert.equal(newStockRes.origin, 'new');
  assert.deepEqual(newStockRes.activatedIds, []);

  const label = formatBottleLifespanLabel(
    { acquiredYear: 2024, lifespanYears: 3, cycleCount: 14 },
    new Date('2026-12-10T12:00:00+08:00')
  );
  assert.equal(label, 'Yr 2024 (2/3 yrs) · Cycle #14');
});

test('Uniform 6-digit IDs replace long UUIDs deterministically while preserving short numeric IDs', () => {
  const uuidOrder = 'AB-58f49e35-4b23-4dc7-ae90-ed94b7d9472f';
  const shortOrder = formatShortOrderId(uuidOrder);
  assert.match(shortOrder, /^AB-\d{6}$/);
  assert.equal(formatShortOrderId(uuidOrder), shortOrder);

  const shortReceipt = formatShortReceiptId(`RCPT-58f49e35-4b23-4dc7-ae90-ed94b7d9472f`);
  assert.match(shortReceipt, /^RCPT-\d{6}$/);
  assert.equal(shortReceipt.replace('RCPT-', ''), shortOrder.replace('AB-', ''));

  const shortBottle = formatShortBottleId('AB-BTL-58f49e35-4b23-4dc7-ae90-ed94b7d9472f');
  assert.match(shortBottle, /^AB-BTL-\d{6}$/);
  assert.equal(formatShortEntityId(uuidOrder), shortOrder);

  // Existing short numeric references remain intact
  assert.equal(formatShortOrderId('AB-411086'), 'AB-411086');
  assert.equal(formatShortReceiptId('AB-7701'), 'RCPT-7701');
  assert.equal(formatShortBottleId('AB-BTL-001'), 'AB-BTL-001');

  // Newly generated IDs are always 6-digit
  assert.match(generateShortOrderId(), /^AB-\d{6}$/);
  assert.match(generateShortBottleId(), /^AB-BTL-\d{6}$/);
});

test('Staff queue bottle breakdown separates borrowed vs. own containers and badges Existing vs. NEW BOTTLE — Mark ID', () => {
  const units = [
    { id: 'AB-BTL-200001', containerType: '5gal_round', stockOrigin: 'second_hand', condition: 'Good', status: 'With Customer', gallonLabel: 'Rack A' },
    { id: 'AB-BTL-200002', containerType: '5gal_round', stockOrigin: 'new', condition: 'Good', cycleCount: 1, status: 'With Customer' }
  ];

  const borrowedOrder = {
    id: 'AB-412345',
    ownership: 'lent',
    assignedBottleIds: ['AB-BTL-200001', 'AB-BTL-200002'],
    items: [{ sizeId: 'purified_round5', quantity: 2 }]
  };
  const borrowedInfo = describeOrderBottlesForStaff(borrowedOrder, units);
  assert.equal(borrowedInfo.borrowedCount, 2);
  assert.equal(borrowedInfo.ownCount, 0);
  assert.equal(borrowedInfo.existingCount, 1);
  assert.equal(borrowedInfo.newBottleCount, 1);
  assert.equal(borrowedInfo.entries[0].isNewBottle, false);
  assert.match(borrowedInfo.entries[0].badgeText, /Existing \/ Second-Hand/);
  assert.equal(borrowedInfo.entries[1].isNewBottle, true);
  assert.equal(borrowedInfo.entries[1].badgeText, 'NEW BOTTLE — Mark ID');

  const ownOrder = {
    id: 'AB-412346',
    ownership: 'own',
    items: [{ sizeId: 'purified_round5', quantity: 3 }]
  };
  const ownInfo = describeOrderBottlesForStaff(ownOrder, units);
  assert.equal(ownInfo.ownCount, 3);
  assert.equal(ownInfo.borrowedCount, 0);
  assert.equal(ownInfo.entries.length, 0);
});

test('High-value (> ₱300/₱350/₱400) & anti-spam gate holds flagged orders in Pending Manager Verification until approved or rejected', async () => {
  const now = new Date('2026-12-10T10:00:00+08:00');
  const rules = {
    enabled: true,
    high_value_threshold_php: 300,
    max_items_per_order: 10,
    rapid_order_window_minutes: 10,
    rapid_order_max_count: 2
  };

  // A low-value electronic payment proceeds without a manager hold.
  const normalGate = evaluateOrderVerificationGate(
    { source: 'Online', service: 'Delivery', customerId: 'c1', paymentMethod: 'GCash', totalAmount: 180, items: [{ sizeId: 'purified_round5', quantity: 4 }] },
    [],
    rules,
    now
  );
  assert.equal(normalGate.requiresVerification, false);

  // Instant walk-in counter sale skips online anti-spam hold
  const walkinGate = evaluateOrderVerificationGate(
    { source: 'Walk-in', service: 'Walk-in', totalAmount: 900, items: [{ sizeId: 'purified_round5', quantity: 20 }] },
    [],
    rules,
    now
  );
  assert.equal(walkinGate.requiresVerification, false);

  // High-value ₱450 order triggers hold
  const highValueGate = evaluateOrderVerificationGate(
    { source: 'Online', service: 'Delivery', customerId: 'c1', totalAmount: 450, items: [{ sizeId: 'purified_round5', quantity: 10 }] },
    [],
    rules,
    now
  );
  assert.equal(highValueGate.requiresVerification, true);
  assert.equal(highValueGate.flagType, 'high_value');

  // Rapid repeated submissions trigger anti-spam hold
  const recentOrders = [
    { id: 'AB-111111', customerId: 'c2', status: 'Confirmed', created_at: '2026-12-10T09:54:00+08:00' },
    { id: 'AB-111112', customerId: 'c2', status: 'Confirmed', created_at: '2026-12-10T09:57:00+08:00' }
  ];
  const spamGate = evaluateOrderVerificationGate(
    { source: 'Online', service: 'Delivery', customerId: 'c2', paymentMethod: 'GCash', totalAmount: 90, items: [{ sizeId: 'purified_round5', quantity: 2 }] },
    recentOrders,
    rules,
    now
  );
  assert.equal(spamGate.requiresVerification, true);
  assert.equal(spamGate.flagType, 'anti_spam');

  // Pending Manager Verification detection & status formatting
  const flaggedOrder = {
    id: 'AB-654321',
    status: 'Pending Confirmation',
    notes: `Fairview | ${buildVerificationNoteTag(highValueGate.reasons)}`
  };
  assert.equal(isOrderPendingManagerVerification(flaggedOrder), true);
  assert.equal(getEffectiveOrderStatus(flaggedOrder), MANAGER_VERIFICATION_STATUS_LABEL);

  // Approve releases order to Confirmed
  const approveRes = await reviewFlaggedOrderVerification({
    order: flaggedOrder,
    decision: 'approve',
    reason: 'Confirmed via phone',
    actorName: 'Manager Ana',
    actorRole: 'manager',
    isDemo: true,
    updateOrderFn: async (id, patch) => ({ order: { ...flaggedOrder, ...patch } })
  });
  assert.equal(approveRes.nextStatus, 'Confirmed');
  assert.equal(approveRes.nextVerificationStatus, 'approved');

  // Reject requires a reason and cancels the order
  await assert.rejects(
    () => reviewFlaggedOrderVerification({ order: flaggedOrder, decision: 'reject', reason: '', isDemo: true }),
    /Enter a reason/i
  );
  const rejectRes = await reviewFlaggedOrderVerification({
    order: { ...flaggedOrder, id: 'AB-654322' },
    decision: 'reject',
    reason: 'Suspected spam duplicate',
    actorName: 'Manager Ana',
    actorRole: 'manager',
    isDemo: true,
    updateOrderFn: async (id, patch) => ({ order: { ...flaggedOrder, id, ...patch } })
  });
  assert.equal(rejectRes.nextStatus, 'Cancelled');
  assert.equal(rejectRes.nextVerificationStatus, 'rejected');
});

test('Non-reusable 1L/500ml/350ml orders never steal 5-Gallon Bottle IDs, and Delivered orders auto-mark Paid', async () => {
  const units = [
    { id: 'AB-BTL-006', containerType: '5gal_round', stockOrigin: 'second_hand', condition: 'Good', status: 'Available' }
  ];
  const literOrder = {
    id: 'AB-418061',
    ownership: 'lent',
    items: [{ sizeId: 'alkaline_1l', quantity: 15 }]
  };
  const info = describeOrderBottlesForStaff(literOrder, units);
  assert.equal(info.borrowedCount, 0);
  assert.equal(info.entries.length, 0);
  assert.equal(info.nonReusableQty, 15);
  assert.deepEqual(autoPickBottlesForOrder(literOrder, units, { persist: false }), []);

  // Demo adapter auto-marks order Paid and captures exact cash when status is set to Delivered
  const memStore = new Map();
  const storage = {
    getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
    setItem: (k, v) => memStore.set(k, String(v))
  };
  const adapter = createManagementDataAdapter({ mode: 'demo', storage });
  const created = await adapter.createOrder({
    id: 'AB-990123',
    customer: 'Rowena Catubig',
    service: 'Delivery',
    status: 'Out for Delivery',
    paymentMethod: 'Cash',
    paymentStatus: 'Unpaid',
    amount: 330,
    items: [{ sizeId: 'alkaline_1l', quantity: 15 }]
  });
  assert.equal(created.order.paymentStatus, 'Unpaid');

  const delivered = await adapter.updateOrder('AB-990123', { status: 'Delivered' });
  assert.equal(delivered.order.status, 'Delivered');
  assert.equal(delivered.order.paymentStatus, 'Paid');
  assert.equal(delivered.order.actualCashCollected, 330);
});
