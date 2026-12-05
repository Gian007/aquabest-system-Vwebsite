import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CANCEL_DELIVERY_REASONS,
  CUSTOMER_CANCEL_REASONS,
  DEFAULT_CANCEL_REASON,
  HISTORY_PROCESS_FILTERS,
  buildCancellationNote,
  canCustomerSelfCancel,
  consolidateOrderHistory,
  getCustomerCancelLockReason,
  getExactCodAmount,
  getOrderProcessSteps,
  getOrderProcessSummary,
  getOrderRef,
  getOrderStatusOptions,
  getOrderWorkflowSteps,
  getOrderWorkflowType,
  getPaymentStatusBadge,
  getProgressStepIndex,
  isActiveQueueOrder,
  matchesHistoryProcessFilter,
  matchesOrderSearch,
  parseCancellationMeta,
  toUnifiedStatus,
  unifiedStatusToDbStatus,
  unifiedStatusToStaffStage
} from '../src/utils/orderStatusWorkflow.js';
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
    'Refilling',
    'Ready for Delivery',
    'Out for Delivery',
    'Delivered'
  ]);
  assert.deepEqual(getOrderStatusOptions(order), [
    'For Pickup',
    'Refilling',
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
    'Refilling',
    'Ready for Delivery',
    'Out for Delivery',
    'Delivered'
  ]);
  assert.ok(!options.includes('For Pickup'));
  assert.ok(!options.includes('Picked Up'));
  assert.equal(toUnifiedStatus(order), 'Refilling');
  assert.equal(unifiedStatusToDbStatus('Ready for Delivery', 'delivery'), 'Ready');
  assert.equal(unifiedStatusToStaffStage('Out for Delivery', 'delivery'), 'out');
});

test('Drop-off for Later Pickup exposes only Refilling → Ready for Pickup → Picked Up', () => {
  const order = {
    id: 'AB-3014',
    service: 'Drop-off for Later Pickup',
    stage: 'pickup'
  };
  assert.equal(getOrderWorkflowType(order), 'dropoff_pickup');
  assert.deepEqual(getOrderWorkflowSteps(order), [
    'Refilling',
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
    'Refilling',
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
