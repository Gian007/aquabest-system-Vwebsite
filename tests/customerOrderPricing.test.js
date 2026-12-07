import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEMO_PRICES, DEMO_PURCHASE_PRICES, getCatalogUnitPrice } from '../src/data/managerDemo.js';
import {
  CONTAINER_SIZE_OPTIONS,
  OFFICIAL_AQUABEST_ITEMS,
  OFFICIAL_SEED_CATALOG,
  WATER_TYPE_OPTIONS,
  computeDefaultBottlePrice,
  getCatalogItemPrice
} from '../src/data/officialProductCatalog.js';
import { deduplicateCatalogProducts } from '../src/services/productCatalogService.js';
import {
  ALLOWED_PAYMENT_METHOD_IDS,
  DIGITAL_PAYMENT_METHOD_IDS,
  FIXED_PAYMENT_METHODS,
  isDigitalPaymentMethod,
  normalizePaymentMethodKey
} from '../src/services/paymentConfigService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.resolve(__dirname, '../src');

function collectFiles(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectFiles(full, acc);
    else if (entry.name.endsWith('.js') || entry.name.endsWith('.jsx')) acc.push(full);
  }
  return acc;
}

test('no FiDollarSign or USD dollar icon remains anywhere in src/', () => {
  const files = collectFiles(SRC_DIR);
  const offenders = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    if (/\bFiDollarSign\b|\bFaDollarSign\b|\bBsCurrencyDollar\b|\bMdAttachMoney\b/.test(text)) {
      offenders.push(path.relative(SRC_DIR, file));
    }
  }
  assert.deepEqual(offenders, [], `Found forbidden dollar sign icon(s) in: ${offenders.join(', ')}`);
});

test('Customer UI order pricing matches verified AquaBest Milan Residenze prices (₱45 Purified, ₱65 Alkaline, ₱45 Ayala Commercial)', () => {
  const orderDataSrc = fs.readFileSync(
    path.resolve(SRC_DIR, 'apps/Component_Customer/orderData.js'),
    'utf8'
  );
  // Single source of truth with Staff/Manager POS
  assert.match(orderDataSrc, /DEMO_PRICES/);
  assert.equal(DEMO_PRICES.purified_round5, 45);
  assert.equal(DEMO_PRICES.purified_slim5, 45);
  assert.equal(DEMO_PRICES.alkaline5, 65);
  assert.equal(DEMO_PRICES.ayala_commercial5, 45);

  // Store-owned new bottle + water rates
  assert.equal(DEMO_PURCHASE_PRICES.purified_round5, 180);
  assert.equal(DEMO_PURCHASE_PRICES.alkaline5, 200);
  assert.equal(getCatalogUnitPrice('purified_round5', 'sold'), 180);
  assert.equal(getCatalogUnitPrice('alkaline5', 'sold'), 200);
  assert.equal(getCatalogUnitPrice('purified_round5', 'lent'), 45);
  assert.equal(getCatalogUnitPrice('alkaline5', 'own'), 65);

  // Fixed 4-method AquaBest payment system (strictly Cash, GCash, BPI, BDO — no standalone QR)
  assert.match(orderDataSrc, /Cash on Delivery \(COD\)/);
  assert.match(orderDataSrc, /id:\s*'GCash'/);
  assert.match(orderDataSrc, /id:\s*'BPI'/);
  assert.match(orderDataSrc, /id:\s*'BDO'/);
  assert.doesNotMatch(orderDataSrc, /id:\s*'QR'/);
  assert.doesNotMatch(orderDataSrc, /Bank Transfer|Credit \/ Debit Card/);
});

test('payment config & icon system enforce strictly 4 methods (cash, gcash, bpi, bdo) and safely normalize legacy qr', () => {
  assert.deepEqual([...ALLOWED_PAYMENT_METHOD_IDS], ['cash', 'gcash', 'bpi', 'bdo']);
  assert.deepEqual(FIXED_PAYMENT_METHODS.map((m) => m.id), ['cash', 'gcash', 'bpi', 'bdo']);
  assert.deepEqual(DIGITAL_PAYMENT_METHOD_IDS, ['gcash', 'bpi', 'bdo']);

  // Legacy standalone 'qr' / 'QR Payment' values normalize safely to GCash without crashing
  assert.equal(normalizePaymentMethodKey('qr'), 'gcash');
  assert.equal(normalizePaymentMethodKey('QR'), 'gcash');
  assert.equal(normalizePaymentMethodKey('QR Payment'), 'gcash');
  assert.equal(normalizePaymentMethodKey('BPI QR'), 'bpi');
  assert.equal(normalizePaymentMethodKey('BDO QR'), 'bdo');
  assert.equal(isDigitalPaymentMethod('QR'), true);
  assert.equal(isDigitalPaymentMethod('Cash'), false);

  const iconsSrc = fs.readFileSync(
    path.resolve(SRC_DIR, 'components/PaymentMethodIcons.jsx'),
    'utf8'
  );
  assert.doesNotMatch(iconsSrc, /\bQrPaymentIcon\b/);
});

test('Official 12-item AquaBest product catalog matches exact Refill Only, Refill with Bottle, and Bottle-Only prices', () => {
  assert.deepEqual([...WATER_TYPE_OPTIONS], ['Purified Water', 'Mineral Water', 'Alkaline Water']);
  assert.deepEqual([...CONTAINER_SIZE_OPTIONS], ['5 Gallon', '1 Liter', '500 ml', '350 ml']);
  assert.equal(OFFICIAL_AQUABEST_ITEMS.length, 12);

  const expected = [
    ['purified_5gal',  50, 260, 210],
    ['purified_1l',    15,  20,   5],
    ['purified_500ml', 10,  15,   5],
    ['purified_350ml',  7,  12,   5],
    ['mineral_5gal',   40, 260, 220],
    ['mineral_1l',     15,  20,   5],
    ['mineral_500ml',  10,  15,   5],
    ['mineral_350ml',   7,  12,   5],
    ['alkaline_5gal',  70, 270, 200],
    ['alkaline_1l',    20,  25,   5],
    ['alkaline_500ml', 15,  20,   5],
    ['alkaline_350ml', 10,  15,   5]
  ];

  for (const [id, refill, withBottle, bottle] of expected) {
    const item = OFFICIAL_AQUABEST_ITEMS.find((p) => p.id === id);
    assert.ok(item, `Missing official product: ${id}`);
    assert.equal(item.refillPrice, refill, `${id} refillPrice`);
    assert.equal(item.purchasePrice, withBottle, `${id} purchasePrice`);
    assert.equal(item.bottlePrice, bottle, `${id} bottlePrice`);
    assert.equal(computeDefaultBottlePrice(withBottle, refill), bottle, `${id} auto bottle price`);
    assert.equal(getCatalogItemPrice(item, 'own', 'refill'), refill);
    assert.equal(getCatalogItemPrice(item, 'sold', 'purchase'), withBottle);
    assert.equal(getCatalogItemPrice(item, 'bottle_only', 'bottle_only'), bottle);
    assert.equal(getCatalogUnitPrice(id, 'own'), refill);
    assert.equal(getCatalogUnitPrice(id, 'sold'), withBottle);
    assert.equal(getCatalogUnitPrice(id, 'bottle_only'), bottle);
  }
});

test('deduplicateCatalogProducts removes legacy duplicate 5-gal rows and stray repeats while preserving all 12 official items + Ayala Commercial', () => {
  const noisyCatalog = [
    ...OFFICIAL_SEED_CATALOG,
    { id: 'purified_round5', name: 'Purified 5 Gal (Round)', waterType: 'Purified Water', sizeLabel: '5 Gallon', category: 'Water Refill', price: 45, purchasePrice: 180, active: true },
    { id: 'purified_slim5', name: 'Purified 5 Gal (Slim)', waterType: 'Purified Water', sizeLabel: '5 Gallon', category: 'Water Refill', price: 45, purchasePrice: 180, active: true },
    { id: 'alkaline5', name: 'Alkaline 5 Gal', waterType: 'Alkaline Water', sizeLabel: '5 Gallon', category: 'Water Refill', price: 65, purchasePrice: 200, active: true },
    { id: 'dup_mineral_1l', name: 'Mineral Water — 1 Liter', waterType: 'Mineral Water', sizeLabel: '1 Liter', category: 'Water Refill', price: 15, purchasePrice: 20, active: true }
  ];

  const clean = deduplicateCatalogProducts(noisyCatalog);
  assert.equal(clean.length, 13);
  assert.equal(clean.filter((p) => p.id === 'purified_round5' || p.id === 'purified_slim5' || p.id === 'alkaline5').length, 0);
  assert.equal(clean.filter((p) => p.waterType === 'Mineral Water' && p.sizeLabel === '1 Liter').length, 1);
  assert.ok(clean.some((p) => p.id === 'ayala_commercial5'));
});
