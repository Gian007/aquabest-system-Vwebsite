import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CANCEL_DELIVERY_REASONS,
  CUSTOMER_CANCEL_REASONS,
  DEFAULT_CANCEL_REASON,
  HISTORY_PROCESS_FILTERS,
  buildCancellationNote,
  buildDailyRiderTally,
  buildPaymentPendingByDate,
  canCustomerSelfCancel,
  collectUnfinishedRolloverItems,
  consolidateOrderHistory,
  extractPreferredDeliveryDate,
  getCarryOverAgeDays,
  getCustomerActivityBadge,
  getCustomerCancelLockReason,
  getEffectiveOrderStatus,
  getExactCodAmount,
  getOrderProcessSteps,
  getOrderProcessSummary,
  getOrderRef,
  getOrderStatusOptions,
  getOrderWorkflowSteps,
  getOrderWorkflowType,
  getPaymentStatusBadge,
  getProgressStepIndex,
  getStaffInitials,
  isActiveOperationalOrder,
  isActiveQueueOrder,
  isFutureScheduledOrder,
  isOrderCancelled,
  isUnfinishedCarriedOverOrder,
  matchesHistoryProcessFilter,
  matchesOrderSearch,
  parseCancellationMeta,
  toUnifiedStatus,
  unifiedStatusToDbStatus,
  unifiedStatusToStaffStage
} from '../src/utils/orderStatusWorkflow.js';
import {
  CUSTOMER_CHAT_PRESETS,
  getCachedOrderMessages,
  getManagerChatAttentionMap,
  sendOrderMessage
} from '../src/services/orderChatService.js';
import {
  formatStructuredAddress,
  validateStructuredAddress
} from '../src/utils/stationMapConfig.js';
import {
  OPERATIONAL_AREAS,
  buildSalesReportData,
  classifyOperationalArea
} from '../src/utils/buildSalesReportData.js';
import {
  buildCollectionReminderTemplate,
  confirmCustomerBottleReturn,
  getCustomerVerifiedReturnedTotal,
  getLatestCustomerReminder,
  isActiveCollectionQueueTask,
  loadBottleCollectionTasks,
  loadBottleReminders,
  queueBottleCollectionTask,
  sendBottleCollectionReminder,
  verifyBottleCollectionReturn
} from '../src/services/bottleCollectionService.js';
import {
  acknowledgeRolloverAlert,
  getRolloverAlertForOrder,
  loadRolloverAlerts,
  notifyManagerToQueue
} from '../src/services/rolloverAlertService.js';
import {
  buildDigitalReceiptModel,
  formatDigitalReceiptHtml,
  formatDigitalReceiptText
} from '../src/utils/digitalReceipt.js';

test('Collect & Return (Same Bottles) exposes 5 steps starting with For Pickup', () => {
  const order = {
    id: 'AB-3015',
    service: 'Collect & Return (Same Bottles)',
    collectionRequired: true,
    stage: 'collection'
  };
  assert.equal(getOrderWorkflowType(order), 'collect_return');
  assert.deepEqual(getOrderWorkflowSteps(order), [
    'For Pickup',
    'Preparing',
    'Ready for Delivery',
    'Out for Delivery',
    'Delivered'
  ]);
  assert.deepEqual(getOrderStatusOptions(order), [
    'For Pickup',
    'Preparing',
    'Ready for Delivery',
    'Out for Delivery',
    'Delivered'
  ]);
  assert.equal(toUnifiedStatus(order), 'For Pickup');
  assert.equal(getProgressStepIndex(order, 'Ready for Delivery'), 2);
});

test('Standard Delivery hides collection and pickup statuses completely', () => {
  const order = {
    id: 'AB-3011',
    service: 'Delivery',
    status: 'Preparing'
  };
  assert.equal(getOrderWorkflowType(order), 'delivery');
  const options = getOrderStatusOptions(order);
  assert.deepEqual(options, [
    'Preparing',
    'Ready for Delivery',
    'Out for Delivery',
    'Delivered'
  ]);
  assert.ok(!options.includes('For Pickup'));
  assert.ok(!options.includes('Picked Up'));
  assert.equal(toUnifiedStatus(order), 'Preparing');
  assert.equal(unifiedStatusToDbStatus('Ready for Delivery', 'delivery'), 'Ready');
  assert.equal(unifiedStatusToStaffStage('Out for Delivery', 'delivery'), 'out');
});

test('Drop-off for Later Pickup exposes only Preparing → Ready for Pickup → Picked Up', () => {
  const order = {
    id: 'AB-3014',
    service: 'Drop-off for Later Pickup',
    stage: 'pickup'
  };
  assert.equal(getOrderWorkflowType(order), 'dropoff_pickup');
  assert.deepEqual(getOrderWorkflowSteps(order), [
    'Preparing',
    'Ready for Pickup',
    'Picked Up'
  ]);
  assert.equal(toUnifiedStatus(order), 'Ready for Pickup');
  assert.equal(unifiedStatusToDbStatus('Picked Up', 'dropoff_pickup'), 'Picked Up');
  assert.equal(unifiedStatusToStaffStage('Picked Up', 'dropoff_pickup'), 'picked');
});

test('Walk-in resolves to Completed only and is excluded from active Operations Queue', () => {
  const walkin = {
    id: 'AB-1040',
    source: 'Walk-in',
    service: 'Walk-in',
    status: 'Completed'
  };
  assert.equal(getOrderWorkflowType(walkin), 'walkin');
  assert.deepEqual(getOrderStatusOptions(walkin), ['Completed']);
  assert.equal(isActiveQueueOrder(walkin), false);
});

test('Walk-in Leave Container at Counter for Later Delivery routes into active delivery workflow', () => {
  const dropoffDelivery = {
    id: 'AB-3050',
    source: 'Walk-in',
    service: 'Drop-off for Delivery',
    status: 'Confirmed'
  };
  assert.equal(getOrderWorkflowType(dropoffDelivery), 'delivery');
  assert.equal(isActiveQueueOrder(dropoffDelivery), true);
  assert.deepEqual(getOrderStatusOptions(dropoffDelivery), [
    'Preparing',
    'Ready for Delivery',
    'Out for Delivery',
    'Delivered'
  ]);
});

test('Needs Attention is included only when an order is flagged with an issue', () => {
  const flagged = {
    id: 'AB-3099',
    service: 'Delivery',
    stage: 'failed',
    issueReason: 'Customer not home'
  };
  const options = getOrderStatusOptions(flagged);
  assert.ok(options.includes('Needs Attention'));
  assert.equal(toUnifiedStatus(flagged), 'Needs Attention');
});

test('getExactCodAmount returns exact unpaid total and 0 for prepaid orders', () => {
  assert.equal(getExactCodAmount({ amount: 180, paymentStatus: 'Unpaid' }), 180);
  assert.equal(getExactCodAmount({ totalAmount: 245, paymentStatus: 'Unpaid' }), 245);
  assert.equal(getExactCodAmount({ amount: 180, paymentStatus: 'Paid' }), 0);
  assert.equal(getExactCodAmount({ amount: -50, paymentStatus: 'Unpaid' }), 0);
  assert.equal(getExactCodAmount(null), 0);
});

test('cancellation helper formats no-receiver reason cleanly without dropping prior notes', () => {
  assert.ok(CANCEL_DELIVERY_REASONS.includes(DEFAULT_CANCEL_REASON));
  assert.equal(
    buildCancellationNote('', DEFAULT_CANCEL_REASON, 'No answer at gate'),
    'Cancelled (Customer unavailable / No receiver): No answer at gate'
  );
  assert.equal(
    buildCancellationNote('Call on arrival', DEFAULT_CANCEL_REASON, ''),
    'Call on arrival | Cancelled (Customer unavailable / No receiver)'
  );
});

test('digital receipt builds accurate model and self-contained offline HTML & TXT output', () => {
  const customProducts = [
    { id: 'purified_round5', name: 'Purified 5 Gal Special', containerType: 'Round Container', price: 50, purchasePrice: 190 }
  ];
  const order = {
    id: 'AB-7701',
    date: '2026-12-05',
    customer: 'Maria Clara',
    gallonLabel: 'T9-111',
    service: 'Delivery',
    paymentMethod: 'Cash',
    paymentStatus: 'Paid',
    status: 'Delivered',
    deliveryFee: 20,
    items: [{ sizeId: 'purified_round5', quantity: 3 }]
  };
  const receipt = buildDigitalReceiptModel(order, { products: customProducts });
  assert.equal(receipt.receiptId, 'RCPT-7701');
  assert.equal(receipt.items.length, 1);
  assert.equal(receipt.items[0].unitPrice, 50);
  assert.equal(receipt.items[0].lineTotal, 150);
  assert.equal(receipt.totalAmount, 170);

  const text = formatDigitalReceiptText(receipt);
  assert.ok(text.includes('RCPT-7701'));
  assert.ok(text.includes('Maria Clara'));
  assert.ok(text.includes('Purified 5 Gal Special'));

  const html = formatDigitalReceiptHtml(receipt);
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(!html.includes('http://') && !html.includes('https://'), 'Offline HTML receipt must have zero external URL dependencies');
  assert.ok(html.includes('RCPT-7701'));
});

test('customer self-cancellation cutoff allows Pending/Confirmed only and locks once fulfillment starts', () => {
  assert.ok(CUSTOMER_CANCEL_REASONS.length >= 4);
  assert.equal(canCustomerSelfCancel({ id: 'AB-411086', status: 'Pending Confirmation' }), true);
  assert.equal(canCustomerSelfCancel({ id: 'AB-411086', status: 'Confirmed' }), true);

  assert.equal(canCustomerSelfCancel({ id: 'AB-411086', status: 'Confirmed', stage: 'collectionClaimed' }), false);
  assert.equal(canCustomerSelfCancel({ id: 'AB-411086', status: 'Confirmed', actualEmptiesCollected: 2 }), false);
  assert.equal(canCustomerSelfCancel({ id: 'AB-411086', status: 'Preparing' }), false);
  assert.equal(canCustomerSelfCancel({ id: 'AB-411086', status: 'Ready' }), false);
  assert.equal(canCustomerSelfCancel({ id: 'AB-411086', status: 'Out for Delivery' }), false);
  assert.equal(canCustomerSelfCancel({ id: 'AB-411086', status: 'Delivered' }), false);
  assert.equal(canCustomerSelfCancel({ id: 'AB-411086', status: 'Cancelled' }), false);

  assert.match(getCustomerCancelLockReason({ status: 'Preparing' }), /already in progress/i);
});

test('consolidateOrderHistory merges multi-stage duplicate records into ONE card per Order Ref with process trail and filters', () => {
  const raw = [
    {
      id: 'AB-411086',
      customer: 'Liza Navarro',
      gallonLabel: 'T9-111',
      service: 'Collect & Return (Same Bottles)',
      stage: 'collectionTransit',
      collectedAt: '9:05 AM',
      paymentStatus: 'Unpaid',
      paymentMethod: 'Cash',
      amount: 135
    },
    {
      id: 'AB-411086',
      customer: 'Liza Navarro',
      gallonLabel: 'T9-111',
      service: 'Collect & Return (Same Bottles)',
      stage: 'delivered',
      refillCompletedAt: '9:45 AM',
      deliveredAt: '10:15 AM',
      paymentStatus: 'Paid',
      paymentMethod: 'Cash',
      amount: 135
    },
    {
      id: 'AB-411099',
      customer: 'Carlo Mendoza',
      service: 'Delivery',
      status: 'Cancelled',
      stage: 'failed',
      notes: 'Cancelled by Customer (Changed mind / Ordered by mistake)',
      paymentStatus: 'Unpaid',
      paymentMethod: 'GCash',
      amount: 90
    }
  ];

  const consolidated = consolidateOrderHistory(raw);
  assert.equal(consolidated.length, 2, 'Expected exactly 1 consolidated card per unique Order Ref');

  const multi = consolidated.find((o) => getOrderRef(o) === 'AB-411086');
  assert.deepEqual(getOrderProcessSteps(multi), ['Pickup', 'Refill', 'Delivery']);
  assert.equal(getOrderProcessSummary(multi), 'Pickup • Refill • Delivery');
  assert.equal(getPaymentStatusBadge(multi).label, 'Paid');
  assert.equal(matchesHistoryProcessFilter(multi, 'Pickup'), true);
  assert.equal(matchesHistoryProcessFilter(multi, 'Refill'), true);
  assert.equal(matchesHistoryProcessFilter(multi, 'Delivery'), true);
  assert.equal(matchesHistoryProcessFilter(multi, 'Cancelled'), false);
  assert.equal(matchesOrderSearch(multi, 'AB-411086'), true);
  assert.equal(matchesOrderSearch(multi, 'T9-111'), true);

  const cancelled = consolidated.find((o) => getOrderRef(o) === 'AB-411099');
  assert.equal(matchesHistoryProcessFilter(cancelled, 'Cancelled'), true);
  const meta = parseCancellationMeta(cancelled);
  assert.equal(meta.actor, 'Customer');
  assert.equal(meta.reason, 'Changed mind / Ordered by mistake');
  assert.deepEqual(HISTORY_PROCESS_FILTERS, ['All', 'Refill', 'Pickup', 'Delivery', 'Walk-in', 'Cancelled']);
});

test('AB-411086 regression: cancelled order with stale Ready status resolves strictly to Cancelled and leaves Operations Queue', () => {
  const staleCancelled = {
    id: 'AB-411086',
    customer: 'Test Customer',
    service: 'Delivery',
    status: 'Ready',
    notes: 'Milan Residenze | Cancelled (Customer unavailable / No receiver): Nobody home'
  };
  assert.equal(isOrderCancelled(staleCancelled), true);
  assert.equal(getEffectiveOrderStatus(staleCancelled), 'Cancelled');
  assert.equal(isActiveOperationalOrder(staleCancelled), false);

  const delivered = { id: 'AB-411090', service: 'Delivery', status: 'Delivered' };
  assert.equal(isActiveOperationalOrder(delivered), false);

  const active = { id: 'AB-411091', service: 'Delivery', status: 'Out for Delivery' };
  assert.equal(isActiveOperationalOrder(active), true);
});

test('isFutureScheduledOrder separates future preferred dates from today active queue', () => {
  const todayOrder = {
    id: 'AB-5001',
    service: 'Delivery',
    status: 'Confirmed',
    date: '2026-12-06',
    preferredDeliveryDate: '2026-12-06'
  };
  const futureOrder = {
    id: 'AB-5002',
    service: 'Delivery',
    status: 'Confirmed',
    date: '2026-12-06',
    preferredDeliveryDate: '2026-12-09'
  };
  const rescheduledOrder = {
    id: 'AB-5003',
    service: 'Delivery',
    status: 'Confirmed',
    date: '2026-12-06',
    rescheduleRequestedDate: '2026-12-07'
  };
  assert.equal(extractPreferredDeliveryDate(futureOrder), '2026-12-09');
  assert.equal(isFutureScheduledOrder(todayOrder, '2026-12-06'), false);
  assert.equal(isFutureScheduledOrder(futureOrder, '2026-12-06'), true);
  assert.equal(isFutureScheduledOrder(rescheduledOrder, '2026-12-06'), true);
});

test('getCustomerActivityBadge classifies Active and Inactive (3+ mos no order)', () => {
  const inactive = getCustomerActivityBadge([{ date: '2026-08-01', status: 'Delivered' }], '2026-12-06');
  assert.equal(inactive.tone, 'inactive');
  assert.match(inactive.label, /3\+ mos/i);

  const active = getCustomerActivityBadge([{ date: '2026-12-01', status: 'Delivered' }], '2026-12-06');
  assert.equal(active.tone, 'active');

  const repeatCustomer = getCustomerActivityBadge(
    [1, 2, 3, 4, 5].map((d) => ({ date: `2026-12-0${d}`, status: 'Delivered' })),
    '2026-12-06'
  );
  assert.equal(repeatCustomer.tone, 'active');
});

test('buildDailyRiderTally computes per-rider delivery counts and gallons filtered by date', () => {
  const orders = [
    { id: 'AB-1', status: 'Delivered', date: '2026-12-06', deliveredBy: 'Mark Cruz', items: [{ quantity: 3 }] },
    { id: 'AB-2', status: 'Delivered', date: '2026-12-06', deliveredBy: 'Mark Cruz', items: [{ quantity: 2 }] },
    { id: 'AB-3', status: 'Delivered', date: '2026-12-06', deliveredBy: 'Carlo Reyes', items: [{ quantity: 4 }] },
    { id: 'AB-4', status: 'Delivered', date: '2026-12-05', deliveredBy: 'Carlo Reyes', items: [{ quantity: 5 }] },
    { id: 'AB-5', status: 'Cancelled', date: '2026-12-06', deliveredBy: 'Mark Cruz', items: [{ quantity: 9 }] }
  ];
  const tallyToday = buildDailyRiderTally(orders, [], '2026-12-06');
  assert.equal(tallyToday.length, 2);
  assert.equal(tallyToday[0].name, 'Mark Cruz');
  assert.equal(tallyToday[0].initials, 'MC');
  assert.equal(tallyToday[0].deliveries, 2);
  assert.equal(tallyToday[0].gallons, 5);
  assert.equal(tallyToday[1].name, 'Carlo Reyes');
  assert.equal(tallyToday[1].deliveries, 1);
  assert.equal(getStaffInitials('Mark Cruz'), 'MC');
});

test('buildPaymentPendingByDate marks dates with pending digital payments or unremitted COD', () => {
  const map = buildPaymentPendingByDate(
    [
      { id: 'AB-10', date: '2026-12-06', paymentStatus: 'Pending Verification', paymentMethod: 'GCash', amount: 180, status: 'Confirmed' },
      { id: 'AB-11', date: '2026-12-05', paymentStatus: 'Unpaid', paymentMethod: 'Cash', amount: 90, status: 'Delivered' },
      { id: 'AB-12', date: '2026-12-05', paymentStatus: 'Pending Verification', paymentMethod: 'BPI', amount: 130, status: 'Cancelled' }
    ],
    [{ id: 'TR-1', orderId: 'AB-15', date: '2026-12-06', remittance: 'Awaiting Remittance', collectedCash: 135 }]
  );
  assert.equal(map.get('2026-12-06').pendingDigital, 1);
  assert.equal(map.get('2026-12-06').pendingCod, 1);
  assert.equal(map.get('2026-12-06').totalPending, 2);
  assert.equal(map.get('2026-12-05').pendingCod, 1);
  assert.equal(map.get('2026-12-05').pendingDigital, 0);
});

test('orderChatService persists messages and flags unclaimed/unanswered orders for Manager attention', async () => {
  const bag = new Map();
  const memoryStorage = {
    getItem: (k) => (bag.has(k) ? bag.get(k) : null),
    setItem: (k, v) => bag.set(k, String(v))
  };
  assert.equal(CUSTOMER_CHAT_PRESETS.length, 3);
  const order = { id: 'AB-9001', customer: 'Ana Santos', status: 'Confirmed', assigned: 'Unassigned' };

  await sendOrderMessage(
    {
      orderId: 'AB-9001',
      senderRole: 'customer',
      senderName: 'Ana Santos',
      message: 'Hi, can we reschedule this delivery to tomorrow instead?',
      presetKey: 'reschedule_tomorrow',
      requestedDate: '2026-12-07'
    },
    { storage: memoryStorage }
  );

  const msgs = getCachedOrderMessages('AB-9001', { storage: memoryStorage });
  assert.equal(msgs.length, 1);
  const attentionBefore = getManagerChatAttentionMap([order], { storage: memoryStorage });
  assert.equal(attentionBefore.has('AB-9001'), true);
  assert.equal(attentionBefore.get('AB-9001').isUnclaimed, true);
  assert.equal(attentionBefore.get('AB-9001').hasRescheduleRequest, true);

  await sendOrderMessage(
    {
      orderId: 'AB-9001',
      senderRole: 'manager',
      senderName: 'Manager',
      message: 'Reschedule noted for Dec 7.'
    },
    { storage: memoryStorage }
  );

  const attentionAfter = getManagerChatAttentionMap([order], { storage: memoryStorage });
  assert.equal(attentionAfter.has('AB-9001'), false);
});

test('Smart structured address formats and validates Milan Residence, Ayala Commercial, and Other Location', () => {
  assert.match(validateStructuredAddress({ locationType: 'milan', tower: '9', floorNo: '', unitNo: '111' }), /Floor/i);
  assert.equal(validateStructuredAddress({ locationType: 'milan', tower: '9', floorNo: '5', unitNo: '508' }), '');
  const milan = formatStructuredAddress({ locationType: 'milan', tower: '9', floorNo: '5', unitNo: '508' });
  assert.equal(milan.street, 'Tower 9, Floor 5, Unit 508, Milan Residenze');
  assert.equal(milan.gallonLabel, 'T9-508');

  assert.match(validateStructuredAddress({ locationType: 'ayala', businessName: 'BDO', buildingArea: '', unitNo: '201' }), /Building/i);
  const ayala = formatStructuredAddress({
    locationType: 'ayala',
    businessName: 'BDO Branch',
    buildingArea: 'Fairview Terraces G/F',
    unitNo: 'Space 12',
    deliveryInstructions: 'Deliver at service door'
  });
  assert.equal(ayala.street, 'BDO Branch, Fairview Terraces G/F, Space 12, Ayala Fairview');
  assert.equal(ayala.gallonLabel, 'Ayala — BDO Branch');

  assert.match(validateStructuredAddress({ locationType: 'other', street: '', barangay: 'Fairview' }), /street/i);
  assert.equal(validateStructuredAddress({ locationType: 'other', street: 'Blk 2 Lot 5', barangay: 'Fairview' }), '');
});

test('Sales analytics operational area buckets classify strictly into Milan, Ayala, and Other', () => {
  assert.deepEqual(OPERATIONAL_AREAS, ['Milan', 'Ayala', 'Other']);
  assert.equal(classifyOperationalArea({ address: 'Tower 9, Unit 111, Milan Residenze' }), 'Milan');
  assert.equal(classifyOperationalArea({ address: 'BDO Branch, Ayala Fairview', items: [{ sizeId: 'ayala_commercial5', quantity: 2 }] }), 'Ayala');
  assert.equal(classifyOperationalArea({ address: '14 Dahlia St, Commonwealth' }), 'Other');

  const report = buildSalesReportData({
    orders: [
      { id: 'AB-A1', date: '2026-12-06', address: 'Milan Residenze T1', amount: 90, status: 'Delivered', paymentStatus: 'Paid', items: [] },
      { id: 'AB-A2', date: '2026-12-06', address: 'Ayala Fairview Terraces', amount: 180, status: 'Delivered', paymentStatus: 'Paid', items: [{ sizeId: 'ayala_commercial5', quantity: 4 }] },
      { id: 'AB-A3', date: '2026-12-06', address: 'Lagro Subdivision', amount: 45, status: 'Delivered', paymentStatus: 'Paid', items: [] }
    ],
    period: 'All Time'
  });
  assert.equal(report.areaBreakdown.find((b) => b.area === 'Milan').revenue, 90);
  assert.equal(report.areaBreakdown.find((b) => b.area === 'Ayala').revenue, 180);
  assert.equal(report.areaBreakdown.find((b) => b.area === 'Other').revenue, 45);
});

test('bottleCollectionService supports reminder templates, partial returns, shortage logging, and prevents duplicate stock-in', async () => {
  const bag = new Map();
  const memoryStorage = {
    getItem: (k) => (bag.has(k) ? bag.get(k) : null),
    setItem: (k, v) => bag.set(k, String(v))
  };

  const tpl = buildCollectionReminderTemplate({
    customerName: 'Elena Cruz',
    borrowedCount: 3,
    gallonLabel: 'T4-205',
    daysInactive: 120
  });
  assert.match(tpl.subject, /3 5-Gallon Bottles/);
  assert.match(tpl.body, /Elena Cruz/);

  const task = await queueBottleCollectionTask(
    {
      customerName: 'Elena Cruz',
      gallonLabel: 'T4-205',
      expectedQty: 3,
      reminderMessage: tpl.body,
      createdBy: 'Manager'
    },
    { storage: memoryStorage }
  );
  assert.equal(task.status, 'Queued');
  assert.equal(task.remainingQty, 3);

  let stockInCount = 0;
  let totalStockedQty = 0;
  const mockStockIn = async ({ quantity }) => {
    stockInCount += 1;
    totalStockedQty += quantity;
  };

  // Partial return: 2 of 3 returned
  const partialRes = await verifyBottleCollectionReturn(
    {
      taskId: task.id,
      returnedQty: 2,
      shortageNote: '1 bottle still inside condo',
      verifiedBy: 'Manager',
      eventId: 'COLRET-TEST-1',
      onStockIn: mockStockIn
    },
    { storage: memoryStorage }
  );
  assert.equal(partialRes.stockedIn, true);
  assert.equal(partialRes.task.status, 'Partial Return');
  assert.equal(partialRes.task.remainingQty, 1);
  assert.match(partialRes.shortageNotice, /1 borrowed bottle\(s\) still remaining/i);
  assert.equal(totalStockedQty, 2);

  // Replaying same eventId MUST prevent duplicate stock-in
  const dupRes = await verifyBottleCollectionReturn(
    {
      taskId: task.id,
      returnedQty: 1,
      verifiedBy: 'Manager',
      eventId: 'COLRET-TEST-1',
      onStockIn: mockStockIn
    },
    { storage: memoryStorage }
  );
  assert.equal(dupRes.duplicatePrevented, true);
  assert.equal(stockInCount, 1);
  assert.equal(totalStockedQty, 2);

  // Final return of remaining 1 bottle closes task cleanly
  const finalRes = await verifyBottleCollectionReturn(
    {
      taskId: task.id,
      returnedQty: 1,
      verifiedBy: 'Manager',
      eventId: 'COLRET-TEST-2',
      onStockIn: mockStockIn
    },
    { storage: memoryStorage }
  );
  assert.equal(finalRes.task.status, 'Completed');
  assert.equal(finalRes.task.remainingQty, 0);
  assert.equal(totalStockedQty, 3);
  assert.equal(getCustomerVerifiedReturnedTotal(loadBottleCollectionTasks({ storage: memoryStorage }), 'Elena Cruz'), 3);
});

test('bottleCollectionService enforces Send Reminder -> Customer Reply Confirmation -> Queue Collect-Only lifecycle', async () => {
  const bag = new Map();
  const memoryStorage = {
    getItem: (k) => (bag.has(k) ? bag.get(k) : null),
    setItem: (k, v) => bag.set(k, String(v))
  };

  // 1. Premature queueing when requireConfirmation=true MUST be rejected
  await assert.rejects(
    () =>
      queueBottleCollectionTask(
        {
          customerName: 'Marco Reyes',
          expectedQty: 2,
          requireConfirmation: true
        },
        { storage: memoryStorage }
      ),
    /Send a reminder and record the customer confirmation/i
  );

  // 2. Send Reminder logs sent status without auto-queueing into Collect-Only Queue
  const reminder = await sendBottleCollectionReminder(
    {
      customerName: 'Marco Reyes',
      email: 'marco@example.com',
      phone: '09171234567',
      gallonLabel: 'T3-402',
      expectedQty: 2,
      subject: 'Borrowed Container Reminder',
      body: 'Please reply with a pickup window for your 2 borrowed containers.',
      sentBy: 'Manager'
    },
    { storage: memoryStorage }
  );
  assert.equal(reminder.status, 'sent');
  assert.equal(reminder.replyStatus, 'awaiting_reply');
  assert.equal(loadBottleCollectionTasks({ storage: memoryStorage }).length, 0);

  // 3. Still cannot queue before customer replies/confirms
  await assert.rejects(
    () =>
      queueBottleCollectionTask(
        {
          customerName: 'Marco Reyes',
          expectedQty: 2,
          reminderId: reminder.id,
          requireConfirmation: true
        },
        { storage: memoryStorage }
      ),
    /customer confirmation/i
  );

  // 4. Record customer reply/confirmation
  const confirmed = await confirmCustomerBottleReturn(
    {
      reminderId: reminder.id,
      replyNote: 'Customer replied via SMS — ready tomorrow afternoon',
      preferredWindow: 'Tomorrow 2–4 PM',
      confirmedBy: 'Manager'
    },
    { storage: memoryStorage }
  );
  assert.equal(confirmed.status, 'confirmed');
  assert.equal(confirmed.replyStatus, 'confirmed_return');
  assert.ok(confirmed.confirmedAt);

  // 5. Now queueing into Collect-Only Queue succeeds and links the reminder
  const queued = await queueBottleCollectionTask(
    {
      customerName: 'Marco Reyes',
      expectedQty: 2,
      reminderId: reminder.id,
      requireConfirmation: true,
      createdBy: 'Manager'
    },
    { storage: memoryStorage }
  );
  assert.equal(queued.status, 'Queued');
  assert.equal(isActiveCollectionQueueTask(queued), true);
  assert.equal(queued.preferredWindow, 'Tomorrow 2–4 PM');
  assert.match(queued.customerReplyNote, /ready tomorrow afternoon/i);
  const latestRem = getLatestCustomerReminder(loadBottleReminders({ storage: memoryStorage }), 'Marco Reyes');
  assert.equal(latestRem.status, 'queued');
  assert.equal(latestRem.queuedTaskId, queued.id);
});

test('Unfinished EOD rollover detection surfaces prior-day open orders/trips and Admin notifyManagerToQueue prevents duplicate spam', async () => {
  const todayStr = '2026-12-07';
  const priorOpen = {
    id: 'AB-8001',
    customer: 'Carla Dizon',
    service: 'Delivery',
    status: 'Ready',
    date: '2026-12-06'
  };
  const todayOpen = {
    id: 'AB-8002',
    customer: 'Leo Tan',
    service: 'Delivery',
    status: 'Confirmed',
    date: '2026-12-07'
  };
  const futureScheduled = {
    id: 'AB-8003',
    customer: 'Mina Go',
    service: 'Delivery',
    status: 'Confirmed',
    date: '2026-12-05',
    preferredDeliveryDate: '2026-12-09'
  };
  const priorDelivered = {
    id: 'AB-8004',
    customer: 'Ramon Cruz',
    service: 'Delivery',
    status: 'Delivered',
    date: '2026-12-06'
  };
  const failedTrip = {
    id: 'TRIP-99',
    orderId: 'AB-8005',
    customer: 'Liza Navarro',
    status: 'Failed Delivery',
    failureReason: 'Gate closed at end of day',
    date: '2026-12-06',
    driver: 'Rico'
  };

  assert.equal(isUnfinishedCarriedOverOrder(priorOpen, todayStr), true);
  assert.equal(getCarryOverAgeDays(priorOpen, todayStr), 1);
  assert.equal(isUnfinishedCarriedOverOrder(todayOpen, todayStr), false);
  assert.equal(isUnfinishedCarriedOverOrder(futureScheduled, todayStr), false);
  assert.equal(isUnfinishedCarriedOverOrder(priorDelivered, todayStr), false);

  const rollover = collectUnfinishedRolloverItems({
    orders: [priorOpen, todayOpen, futureScheduled, priorDelivered],
    trips: [failedTrip],
    todayStr
  });
  assert.equal(rollover.length, 2);
  assert.deepEqual(
    rollover.map((i) => i.orderRef).sort(),
    ['AB-8001', 'AB-8005']
  );

  // Non-spamming Admin -> Manager rollover notification
  const bag = new Map();
  const memoryStorage = {
    getItem: (k) => (bag.has(k) ? bag.get(k) : null),
    setItem: (k, v) => bag.set(k, String(v))
  };

  const first = await notifyManagerToQueue(
    {
      orderId: priorOpen.id,
      orderRef: 'AB-8001',
      customer: priorOpen.customer,
      orderDate: priorOpen.date,
      daysOverdue: 1,
      actorName: 'Owner / Admin'
    },
    { storage: memoryStorage }
  );
  assert.equal(first.alreadyNotified, false);
  assert.equal(first.alert.alertStatus, 'notified_pending_queue');

  // Calling again MUST NOT duplicate or spam
  const second = await notifyManagerToQueue(
    {
      orderId: priorOpen.id,
      orderRef: 'AB-8001',
      customer: priorOpen.customer,
      orderDate: priorOpen.date,
      daysOverdue: 1,
      actorName: 'Owner / Admin'
    },
    { storage: memoryStorage }
  );
  assert.equal(second.alreadyNotified, true);
  assert.equal(loadRolloverAlerts({ storage: memoryStorage }).length, 1);

  // Manager acknowledges & marks queued
  const ack = await acknowledgeRolloverAlert(
    { orderRef: 'AB-8001', actorName: 'Manager', markQueued: true },
    { storage: memoryStorage }
  );
  assert.equal(ack.alertStatus, 'queued');
  assert.equal(getRolloverAlertForOrder(loadRolloverAlerts({ storage: memoryStorage }), 'AB-8001').alertStatus, 'queued');
});
