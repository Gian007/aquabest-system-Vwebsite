import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWelcomeGreeting, formatRoleLabel, getFirstName } from '../src/utils/portalLabels.js';
import { applyAddressMatch } from '../src/services/addressLookupService.js';
import { buildDigitalReceiptModel } from '../src/utils/digitalReceipt.js';
import { formatUserFacingSupabaseError } from '../src/services/supabaseClient.js';

test('portalLabels formats clean role labels without Super Admin and builds personalized greetings', () => {
  assert.equal(formatRoleLabel('owner'), 'Admin');
  assert.equal(formatRoleLabel('Super Admin'), 'Admin');
  assert.equal(formatRoleLabel('manager'), 'Manager');
  assert.equal(formatRoleLabel('staff'), 'Staff');
  assert.equal(formatRoleLabel('customer'), 'Customer');

  assert.equal(getFirstName('Elena Reyes', 'Admin'), 'Elena');
  assert.equal(buildWelcomeGreeting('Elena Reyes', 'owner'), 'Welcome back, Elena');
  assert.equal(buildWelcomeGreeting('Marco Santos', 'manager'), 'Welcome back, Marco');
  assert.equal(buildWelcomeGreeting('Carlo Mendoza', 'staff'), 'Welcome back, Carlo');
  assert.equal(buildWelcomeGreeting('Maria Clara Santos', 'customer'), 'Welcome back, Maria');
  assert.equal(buildWelcomeGreeting('Super Admin', 'owner'), 'Welcome back, Admin');
});

test('applyAddressMatch preserves prefilled fields on auto-fill but updates them on explicit user click', () => {
  const current = {
    locationType: 'other',
    street: 'Old St',
    barangay: 'Fairview',
    city: 'Quezon City',
    tower: 'Tower 9',
    floorNo: '5F',
    unitNo: '508',
    latitude: 14.7336,
    longitude: 121.0598
  };
  const match = {
    street: 'Quirino Highway',
    barangay: 'Greater Lagro',
    city: 'Quezon City',
    latitude: 14.734,
    longitude: 121.06
  };

  // Auto-fill reverse keeps non-empty user fields
  const autoFilled = applyAddressMatch(current, match, { reverse: true, explicit: false });
  assert.equal(autoFilled.street, 'Old St');
  assert.equal(autoFilled.barangay, 'Fairview');

  // Explicit candidate click updates street & barangay while preserving tower/floor/unit and chosen pin
  const explicitPicked = applyAddressMatch(current, match, { reverse: true, explicit: true });
  assert.equal(explicitPicked.street, 'Quirino Highway');
  assert.equal(explicitPicked.barangay, 'Greater Lagro');
  assert.equal(explicitPicked.tower, 'Tower 9');
  assert.equal(explicitPicked.floorNo, '5F');
  assert.equal(explicitPicked.unitNo, '508');
  assert.equal(explicitPicked.latitude, 14.7336);
});

test('buildDigitalReceiptModel distinguishes Paid official receipts from Unpaid, Pending Verification, and Cancelled summaries', () => {
  const paid = buildDigitalReceiptModel({
    id: 'AB-101',
    customer: 'Maria Santos',
    paymentStatus: 'Paid',
    status: 'Delivered',
    amount: 135
  });
  assert.equal(paid.isPaid, true);
  assert.equal(paid.documentTitle, 'FULL PAYMENT ACKNOWLEDGMENT (REFERENCE ONLY)');
  assert.equal(paid.unofficialBanner, 'UNOFFICIAL RECEIPT — FOR REFERENCE ONLY');

  const pending = buildDigitalReceiptModel({
    id: 'AB-102',
    customer: 'Maria Santos',
    paymentStatus: 'Pending Verification',
    status: 'Pending Confirmation',
    amount: 130
  });
  assert.equal(pending.isPaid, false);
  assert.equal(pending.documentTitle, 'ORDER SUMMARY · PENDING PAYMENT VERIFICATION');

  const unpaid = buildDigitalReceiptModel({
    id: 'AB-103',
    customer: 'Maria Santos',
    paymentStatus: 'Unpaid',
    status: 'Confirmed',
    amount: 90
  });
  assert.equal(unpaid.isPaid, false);
  assert.equal(unpaid.documentTitle, 'ORDER SUMMARY · UNPAID (NOT A PAYMENT RECEIPT)');

  const cancelled = buildDigitalReceiptModel({
    id: 'AB-104',
    customer: 'Maria Santos',
    paymentStatus: 'Unpaid',
    status: 'Cancelled',
    amount: 90
  });
  assert.equal(cancelled.isCancelled, true);
  assert.equal(cancelled.documentTitle, 'CANCELLED ORDER RECORD');
});

test('formatUserFacingSupabaseError hides raw PostgreSQL codes from end users', () => {
  const msg42703 = formatUserFacingSupabaseError({ code: '42703', message: 'column cash_remittances.order_id does not exist' });
  assert.doesNotMatch(msg42703, /42703|cash_remittances/);
  assert.match(msg42703, /system update is needed|schema update is pending/i);

  const msg42501 = formatUserFacingSupabaseError({ code: '42501', message: 'new row violates row-level security policy' });
  assert.doesNotMatch(msg42501, /42501|row-level security/i);
  assert.match(msg42501, /access|permission|session/i);
});
