import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getOrderStatusOptions,
  getOrderWorkflowSteps,
  getOrderWorkflowType,
  getProgressStepIndex,
  isActiveQueueOrder,
  toUnifiedStatus,
  unifiedStatusToDbStatus,
  unifiedStatusToStaffStage
} from '../src/utils/orderStatusWorkflow.js';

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
