import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  isCustomerPickupOrder,
  isOrderEligibleForCustomerReview,
  loadCustomerOrderReviews,
  submitCustomerOrderReview,
  validateCustomerReviewInput
} from '../src/services/customerReviewService.js';
import { mapOrderRowToUi } from '../src/services/supabaseDataAdapter.js';
import { computeOrderPaymentSummary } from '../src/utils/paymentBalance.js';
import { isOrderEligibleForFulfillment } from '../src/utils/paymentReferenceValidation.js';
import { isOrderPendingManagerVerification } from '../src/services/orderVerificationService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); }
  };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

await test('1. MyOrders.jsx fixes broken tab === "completed" bug and renders Rate Order / View Rating modal in history tab', () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'src/apps/Component_Customer/MyOrders.jsx'), 'utf8');
  assert.ok(!src.includes("tab === 'completed'"), 'Must NOT reference non-existent tab === "completed"');
  assert.ok(src.includes('isOrderEligibleForCustomerReview(order)'), 'Must check isOrderEligibleForCustomerReview(order)');
  assert.ok(src.includes('Rate Order'), 'Must render visible Rate Order button');
  assert.ok(src.includes('Rated · View Rating'), 'Must render Rated / View Rating state after submission');
  assert.ok(src.includes('role="dialog"'), 'Must open an accessible rating modal');
  assert.ok(src.includes('throwOnError: true'), 'Must NOT silently swallow review loading errors');
  assert.ok(src.includes('reviewsError'), 'Must display review loading errors to the customer');
});

await test('2. CustomerOrderRatingCard.jsx supports Water Quality, Delivery/Pickup Service, Staff Service, and pickup terminology', () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'src/components/CustomerOrderRatingCard.jsx'), 'utf8');
  assert.ok(src.includes('WATER QUALITY'), 'Must include Water Quality rating row');
  assert.ok(src.includes('DELIVERY SERVICE'), 'Must include Delivery Service rating row');
  assert.ok(src.includes('PICKUP / STATION SERVICE'), 'Must adapt service terminology for customer pickup orders');
  assert.ok(src.includes('STAFF SERVICE'), 'Must include Staff Service rating row');
  assert.ok(src.includes('Submit Feedback'), 'Must include Submit Feedback button');
});

await test('3. isCustomerPickupOrder distinguishes Station Pickup / Drop-off from Delivery and Collect & Return', () => {
  assert.equal(isCustomerPickupOrder({ service: 'dropoff-pickup' }), true);
  assert.equal(isCustomerPickupOrder({ service: 'Drop-off for Later Pickup' }), true);
  assert.equal(isCustomerPickupOrder({ service: 'Station Pickup' }), true);
  assert.equal(isCustomerPickupOrder({ service: 'delivery' }), false);
  assert.equal(isCustomerPickupOrder({ service: 'Delivery' }), false);
  assert.equal(isCustomerPickupOrder({ service: 'pickup-return' }), false);
  assert.equal(isCustomerPickupOrder({ service: 'Collect & Return (Same Bottles)' }), false);
});

await test('4. isOrderEligibleForCustomerReview blocks Cancelled, Failed, and unfinished orders and allows Delivered / Picked Up / Completed', () => {
  assert.equal(isOrderEligibleForCustomerReview({ status: 'Delivered' }), true);
  assert.equal(isOrderEligibleForCustomerReview({ status: 'Picked Up' }), true);
  assert.equal(isOrderEligibleForCustomerReview({ status: 'Completed' }), true);
  assert.equal(isOrderEligibleForCustomerReview({ status: 'Cancelled' }), false);
  assert.equal(isOrderEligibleForCustomerReview({ status: 'Failed' }), false);
  assert.equal(isOrderEligibleForCustomerReview({ status: 'Delivered', stage: 'failed' }), false);
  assert.equal(isOrderEligibleForCustomerReview({ status: 'Pending Confirmation' }), false);
  assert.equal(isOrderEligibleForCustomerReview({ status: 'Out for Delivery' }), false);
  assert.equal(isOrderEligibleForCustomerReview({ status: 'Preparing' }), false);
});

await test('5. Demo review submission validates 1-5 ratings, persists, and blocks duplicates', async () => {
  const storage = makeMemoryStorage();
  const bad = validateCustomerReviewInput({ waterQualityRating: 0, deliveryRating: 5, staffServiceRating: 5 });
  assert.equal(bad.valid, false);

  const completedOrder = { id: 'AB-881122', status: 'Delivered', service: 'Delivery' };
  const saved = await submitCustomerOrderReview(
    {
      order: completedOrder,
      waterQualityRating: 5,
      deliveryRating: 4,
      staffServiceRating: 5,
      comment: 'Fast and clean gallons [verified].'
    },
    { isDemo: true, storage }
  );
  assert.equal(saved.orderId, 'AB-881122');
  assert.equal(saved.waterQualityRating, 5);
  assert.equal(saved.deliveryRating, 4);
  assert.equal(saved.staffServiceRating, 5);

  const loaded = await loadCustomerOrderReviews({ isDemo: true, storage, throwOnError: true });
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].orderId, 'AB-881122');

  await assert.rejects(
    () =>
      submitCustomerOrderReview(
        {
          order: completedOrder,
          waterQualityRating: 5,
          deliveryRating: 5,
          staffServiceRating: 5
        },
        { isDemo: true, storage }
      ),
    /already been submitted/i
  );

  await assert.rejects(
    () =>
      submitCustomerOrderReview(
        {
          order: { id: 'AB-CANCELLED', status: 'Cancelled', service: 'Delivery' },
          waterQualityRating: 5,
          deliveryRating: 5,
          staffServiceRating: 5
        },
        { isDemo: true, storage }
      ),
    /after your order is delivered or picked up/i
  );
});

await test('6. Cross-role order state trace: AB-299797 paid PHP 310 & Manager-approved maps consistently for Customer, Manager, and Staff', () => {
  const dbRow = {
    id: 'AB-299797',
    order_number: 'AB-299797',
    customer_id: '00000000-0000-0000-0000-000000000010',
    customer_name: 'Maria Clara',
    service: 'Collect & Return (Same Bottles)',
    status: 'Confirmed',
    payment_method: 'gcash',
    payment_status: 'Paid',
    payment_option: 'full_online',
    payment_reference: '1029384756123',
    payment_reference_review: '',
    total_cents: 31000,
    amount_paid_cents: 31000,
    remaining_balance_cents: 0,
    down_payment_required_cents: 0,
    requires_manager_verification: true,
    manager_verification_status: 'approved',
    manager_verification_reasons: ['High value order >= PHP 300'],
    manager_verified_by: 'Station Manager',
    manager_verified_at: '2026-12-16T10:00:00Z',
    assigned_staff: 'Unassigned',
    assigned_employee_id: null
  };

  const mapped = mapOrderRowToUi(dbRow, new Map());
  assert.equal(mapped.id, 'AB-299797');
  assert.equal(mapped.amount, 310);
  assert.equal(mapped.amountPaid, 310);
  assert.equal(mapped.remainingBalance, 0);
  assert.equal(mapped.paymentStatus, 'Paid');
  assert.equal(mapped.managerVerificationStatus, 'approved');
  assert.equal(isOrderPendingManagerVerification(mapped), false);

  const summary = computeOrderPaymentSummary(mapped);
  assert.equal(summary.amountPaid, 310);
  assert.equal(summary.remainingBalance, 0);

  const gate = isOrderEligibleForFulfillment(mapped);
  assert.equal(gate.eligible, true, `Expected AB-299797 to be released into Staff Available/Collection queue, got blocked: ${gate.reason}`);

  // Also ensure CustomerWeb.jsx preserves these authoritative fields when mapping serverOrders
  const customerWebSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/apps/CustomerWeb.jsx'), 'utf8');
  assert.ok(customerWebSrc.includes('amountPaid: o.amountPaid'), 'CustomerWeb.jsx must map authoritative amountPaid');
  assert.ok(customerWebSrc.includes('remainingBalance: o.remainingBalance'), 'CustomerWeb.jsx must map authoritative remainingBalance');
  assert.ok(customerWebSrc.includes('managerVerificationStatus: o.managerVerificationStatus'), 'CustomerWeb.jsx must map authoritative managerVerificationStatus');
});

await test('7. 202612160007_customer_order_reviews.sql uses valid PostgreSQL control-char regex and strict RLS/RPC guards', () => {
  const sql = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/migrations/202612160007_customer_order_reviews.sql'),
    'utf8'
  );
  assert.ok(!sql.includes('[[:cntrl:]&&'), 'Must NOT use invalid Java-style && character-class intersection in PostgreSQL regex');
  assert.ok(sql.includes("E'[\\\\x00-\\\\x08"), 'Must use valid PostgreSQL escape regex for disallowed control chars');
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS public.customer_order_reviews'), 'Must create dedicated customer_order_reviews table');
  assert.ok(sql.includes('ENABLE ROW LEVEL SECURITY'), 'Must enable RLS');
  assert.ok(sql.includes('CREATE OR REPLACE FUNCTION public.submit_customer_order_review'), 'Must define submit_customer_order_review RPC');
  assert.ok(sql.includes("SET search_path = ''"), 'Must pin search_path on SECURITY DEFINER function');
});

console.log(`\nAll ${passed} customer rating & cross-role sync tests passed.`);
