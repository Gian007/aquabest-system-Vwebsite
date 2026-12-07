import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractPHMobileSuffix,
  formatPhoneE164PH,
  normalizePhonePH,
  validatePasswordStrength,
  signUpCustomer,
  signInCustomer,
  verifyCustomerEmail,
  resendVerificationEmail,
  requestCustomerPasswordReset,
  completeCustomerPasswordRecovery,
  getCustomerSession,
  signOutCustomer,
  canCustomerPlaceOrder
} from '../src/services/customerAuth.js';

import {
  computeAutoDeliveryFee,
  loadLocalDeliveryFeeConfig,
  saveLocalDeliveryFeeConfig
} from '../src/services/deliveryFeeService.js';
import { AQUABEST_STATION } from '../src/utils/stationMapConfig.js';

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };
}

test('Philippine mobile number validation normalizes 09 and +639 formats', () => {
  assert.equal(normalizePhonePH('09171234567'), '09171234567');
  assert.equal(normalizePhonePH('+639171234567'), '09171234567');
  assert.equal(normalizePhonePH('0917-123-4567'), '09171234567');
  assert.equal(normalizePhonePH('+63 917 123 4567'), '09171234567');
  assert.equal(normalizePhonePH('12345'), null);
  assert.equal(normalizePhonePH('08171234567'), null);

  // Split +639 prefix helpers strip leading 09 / 639 / +639 cleanly without duplication
  assert.equal(extractPHMobileSuffix('+639171234567'), '171234567');
  assert.equal(extractPHMobileSuffix('0917-123-4567'), '171234567');
  assert.equal(extractPHMobileSuffix('639171234567'), '171234567');
  assert.equal(extractPHMobileSuffix('171234567'), '171234567');
  assert.equal(formatPhoneE164PH('0917 123 4567'), '+639171234567');
  assert.equal(formatPhoneE164PH('+639171234567'), '+639171234567');
  assert.equal(formatPhoneE164PH('12345'), null);
});

test('Automatic pin-to-store delivery fee respects ON/OFF toggle, free radius, per-km rate, and flat rate', () => {
  const storage = createMemoryStorage();
  const baseCfg = saveLocalDeliveryFeeConfig(
    {
      delivery_fee_enabled: true,
      free_delivery_radius_km: 1.5,
      delivery_fee_mode: 'per_km',
      delivery_rate_per_km: 10,
      delivery_flat_fee: 25
    },
    { storage }
  );
  assert.equal(loadLocalDeliveryFeeConfig({ storage }).delivery_rate_per_km, 10);

  // Immediate Milan Residenze pin -> Free (₱0)
  const milanFee = computeAutoDeliveryFee({
    isDeliveryOrder: true,
    locationType: 'milan',
    latitude: AQUABEST_STATION.latitude + 0.0005,
    longitude: AQUABEST_STATION.longitude,
    station: AQUABEST_STATION,
    config: baseCfg
  });
  assert.equal(milanFee.fee, 0);
  assert.equal(milanFee.isFree, true);

  // ~3.2 km away (1.7 km excess -> ceil = 2 billable km * ₱10 = ₱20)
  const farPerKm = computeAutoDeliveryFee({
    isDeliveryOrder: true,
    locationType: 'other',
    address: 'Commonwealth Ave',
    barangay: 'Commonwealth',
    latitude: AQUABEST_STATION.latitude - 0.0288,
    longitude: AQUABEST_STATION.longitude,
    station: AQUABEST_STATION,
    config: baseCfg
  });
  assert.ok(farPerKm.distanceKm > 3.0);
  assert.equal(farPerKm.fee, 20);
  assert.equal(farPerKm.isFree, false);

  // Flat rate mode -> single ₱25 fee beyond free radius
  const farFlat = computeAutoDeliveryFee({
    isDeliveryOrder: true,
    locationType: 'other',
    address: 'Commonwealth Ave',
    barangay: 'Commonwealth',
    latitude: AQUABEST_STATION.latitude - 0.0288,
    longitude: AQUABEST_STATION.longitude,
    station: AQUABEST_STATION,
    config: { ...baseCfg, delivery_fee_mode: 'flat', delivery_flat_fee: 25 }
  });
  assert.equal(farFlat.fee, 25);

  // Delivery Fee toggled OFF -> Free Delivery (₱0) even far away
  const feeOff = computeAutoDeliveryFee({
    isDeliveryOrder: true,
    locationType: 'other',
    latitude: AQUABEST_STATION.latitude - 0.05,
    longitude: AQUABEST_STATION.longitude,
    station: AQUABEST_STATION,
    config: { ...baseCfg, delivery_fee_enabled: false }
  });
  assert.equal(feeOff.fee, 0);
  assert.equal(feeOff.isFree, true);

  // Unpinned outside address flags needsPin
  const unpinned = computeAutoDeliveryFee({
    isDeliveryOrder: true,
    locationType: 'other',
    address: 'Some Distant Street',
    latitude: null,
    longitude: null,
    station: AQUABEST_STATION,
    config: baseCfg
  });
  assert.equal(unpinned.needsPin, true);
  assert.equal(unpinned.fee, 0);
});

test('password strength validation enforces 8+ chars, letter, and number', () => {
  assert.equal(validatePasswordStrength('short1').valid, false);
  assert.equal(validatePasswordStrength('allletters').valid, false);
  assert.equal(validatePasswordStrength('12345678').valid, false);
  assert.equal(validatePasswordStrength('AquaBest2026').valid, true);
});

test('customer signup enforces mandatory email verification before ordering, supports resend, and persists login', async () => {
  const storage = createMemoryStorage();

  const signupRes = await signUpCustomer(
    {
      fullName: 'Carlo Mendoza',
      phone: '+639175551234',
      email: 'carlo.test@aquabest.ph',
      password: 'WaterPass2026',
      confirmPassword: 'WaterPass2026',
      gallonLabel: 'Blk 4 Lot 12 Milan',
      address: { street: 'Blk 4 Lot 12 Milan Residenze', barangay: 'Fairview', city: 'Quezon City' }
    },
    { storage, forceLocal: true }
  );

  assert.equal(signupRes.requiresVerification, true);
  assert.equal(signupRes.customer.phone, '09175551234');
  assert.equal(signupRes.customer.gallonLabel, 'Blk 4 Lot 12 Milan');
  assert.equal(signupRes.customer.emailVerified, false);
  assert.equal(canCustomerPlaceOrder(signupRes.customer), false);
  assert.match(signupRes.localVerificationCode, /^\d{6}$/);

  // Wrong code must fail
  await assert.rejects(
    verifyCustomerEmail({ email: 'carlo.test@aquabest.ph', code: '000000' }, { storage, forceLocal: true }),
    /Verification code does not match/
  );

  // Resend issues a fresh code
  const resent = await resendVerificationEmail('carlo.test@aquabest.ph', { storage, forceLocal: true });
  assert.equal(resent.sent, true);
  assert.match(resent.localVerificationCode, /^\d{6}$/);

  // Verify with fresh code unlocks ordering
  const verified = await verifyCustomerEmail(
    { email: 'carlo.test@aquabest.ph', code: resent.localVerificationCode },
    { storage, forceLocal: true }
  );
  assert.equal(verified.customer.emailVerified, true);
  assert.equal(canCustomerPlaceOrder(verified.customer), true);

  // Sign out and sign back in with email + password
  await signOutCustomer({ storage });
  assert.equal(getCustomerSession({ storage }), null);

  await assert.rejects(
    signInCustomer({ email: 'carlo.test@aquabest.ph', password: 'WrongPassword1' }, { storage, forceLocal: true }),
    /Invalid email or password/
  );

  // Forgot password & password recovery flow
  const resetReq = await requestCustomerPasswordReset('carlo.test@aquabest.ph', { forceLocal: true });
  assert.equal(resetReq.sent, true);
  await completeCustomerPasswordRecovery('NewWaterPass2026', {
    email: 'carlo.test@aquabest.ph',
    storage,
    forceLocal: true
  });
  const recoveredSignIn = await signInCustomer(
    { email: 'carlo.test@aquabest.ph', password: 'NewWaterPass2026' },
    { storage, forceLocal: true }
  );
  assert.equal(recoveredSignIn.customer.email, 'carlo.test@aquabest.ph');
  await signOutCustomer({ storage });

  // Reset back to original password and verify login
  await completeCustomerPasswordRecovery('WaterPass2026', {
    email: 'carlo.test@aquabest.ph',
    storage,
    forceLocal: true
  });

  const signedIn = await signInCustomer(
    { email: 'carlo.test@aquabest.ph', password: 'WaterPass2026' },
    { storage, forceLocal: true }
  );
  assert.equal(signedIn.requiresVerification, false);
  assert.equal(canCustomerPlaceOrder(signedIn.customer), true);
  assert.equal(getCustomerSession({ storage }).email, 'carlo.test@aquabest.ph');
});
