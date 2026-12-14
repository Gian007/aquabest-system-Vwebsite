// Verified AquaBest Milan Residenze (Fairview, Quezon City) catalog & pricing.
// Combines the 12 official AquaBest catalog items (Purified, Mineral, Alkaline across
// 5 Gallon, 1 Liter, 500 ml, 350 ml) with Ayala Commercial and legacy fixture IDs.
import { OFFICIAL_AQUABEST_ITEMS, resolveOfficialProduct } from './officialProductCatalog.js';

export const AQUABEST_PRODUCTS = Object.freeze([
  {
    id: 'purified_round5',
    legacyId: 'round5',
    name: 'Purified 5-Gallon Refill (Round)',
    label: 'Purified 5 Gal',
    shape: 'Round Container',
    waterType: 'Purified',
    refillPrice: 45,
    purchasePrice: 180,
    refillCost: 12,
    purchaseCost: 95
  },
  {
    id: 'purified_slim5',
    legacyId: 'slim5',
    name: 'Purified 5-Gallon Refill (Slim)',
    label: 'Purified 5 Gal',
    shape: 'Slim Container',
    waterType: 'Purified',
    refillPrice: 45,
    purchasePrice: 180,
    refillCost: 12,
    purchaseCost: 95
  },
  {
    id: 'alkaline5',
    legacyId: 'slim25',
    name: 'Alkaline 5-Gallon Refill',
    label: 'Alkaline 5 Gal',
    shape: 'Slim / Round Container',
    waterType: 'Alkaline',
    refillPrice: 65,
    purchasePrice: 200,
    refillCost: 18,
    purchaseCost: 105
  },
  {
    id: 'ayala_commercial5',
    legacyId: null,
    name: 'Ayala Commercial 5-Gallon Refill',
    label: 'Ayala Commercial 5 Gal',
    shape: 'Commercial Container',
    waterType: 'Purified (Ayala Fixed Rate)',
    refillPrice: 45,
    purchasePrice: 180,
    refillCost: 12,
    purchaseCost: 95
  }
]);

// Backward-compatible ID alias resolver so legacy orders or cached items resolve safely
const ALIAS_TO_CANONICAL = Object.freeze({
  round5: 'purified_round5',
  slim5: 'purified_slim5',
  slim25: 'alkaline5'
});

export function resolveProduct(sizeId) {
  const canonical = ALIAS_TO_CANONICAL[sizeId] || sizeId;
  return resolveOfficialProduct(canonical) || AQUABEST_PRODUCTS.find(p => p.id === canonical) || null;
}

const OFFICIAL_REFILL_MAP = Object.fromEntries(OFFICIAL_AQUABEST_ITEMS.map((p) => [p.id, p.refillPrice]));
const OFFICIAL_PURCHASE_MAP = Object.fromEntries(OFFICIAL_AQUABEST_ITEMS.map((p) => [p.id, p.purchasePrice]));
const OFFICIAL_BOTTLE_MAP = Object.fromEntries(OFFICIAL_AQUABEST_ITEMS.map((p) => [p.id, p.bottlePrice]));

export const DEMO_PRODUCTS = AQUABEST_PRODUCTS.map(p => ({
  id: p.id,
  label: p.label,
  shape: p.shape,
  name: p.name,
  waterType: p.waterType,
  refillPrice: p.refillPrice,
  purchasePrice: p.purchasePrice,
  refillCost: p.refillCost,
  purchaseCost: p.purchaseCost
}));

export const DEMO_PRICES = Object.freeze({
  ...OFFICIAL_REFILL_MAP,
  purified_round5: 45,
  purified_slim5: 45,
  alkaline5: 65,
  ayala_commercial5: 45,
  // Legacy aliases preserved for safe migration of cached fixtures
  round5: 45,
  slim5: 45,
  slim25: 65
});

export const PURCHASE_PRICES = Object.freeze({
  ...OFFICIAL_PURCHASE_MAP,
  purified_round5: 180,
  purified_slim5: 180,
  alkaline5: 200,
  ayala_commercial5: 180,
  round5: 180,
  slim5: 180,
  slim25: 200
});
export const DEMO_PURCHASE_PRICES = PURCHASE_PRICES;
export const BOTTLE_ONLY_PRICES = Object.freeze({
  ...OFFICIAL_BOTTLE_MAP,
  purified_round5: 135,
  purified_slim5: 135,
  alkaline5: 135,
  ayala_commercial5: 135
});

export const BOTTLE_OWNERSHIP_OPTIONS = Object.freeze([
  { id: 'own', label: 'Customer-Owned (Refill)', shortLabel: 'Customer-Owned' },
  { id: 'lent', label: 'Store-Owned Lent / Borrowed', shortLabel: 'Store-Owned Lent' },
  { id: 'sold', label: 'Store-Owned Sold (New Gallon + Water)', shortLabel: 'Store-Owned Sold' }
]);

export const ASSET_LIFECYCLE_STATUSES = Object.freeze([
  'Available',
  'With Customer',
  'Returned',
  'For Refill',
  'Damaged',
  'Lost',
  'Sold'
]);

export function getCatalogUnitPrice(sizeId, ownership = 'own', arrangement = 'refill') {
  const prod = resolveProduct(sizeId);
  if (!prod) return DEMO_PRICES[sizeId] || 45;
  if (ownership === 'bottle_only' || arrangement === 'bottle_only') {
    return prod.bottlePrice != null ? prod.bottlePrice : Math.max(0, (prod.purchasePrice || 0) - (prod.refillPrice || 0));
  }
  const isSold = ownership === 'sold' || (ownership === 'store' && arrangement === 'purchase');
  return isSold ? prod.purchasePrice : prod.refillPrice;
}

export function getCatalogUnitCost(sizeId, ownership = 'own', arrangement = 'refill') {
  const prod = resolveProduct(sizeId);
  if (!prod) return 12;
  const isSold = ownership === 'sold' || (ownership === 'store' && arrangement === 'purchase');
  return isSold ? prod.purchaseCost : prod.refillCost;
}

export const INITIAL_ORDERS = [
  {
    id: 'AB-1042',
    customer: 'Maria Santos',
    gallonLabel: 'T9-111',
    source: 'Online',
    items: [{ sizeId: 'purified_round5', quantity: 2 }],
    status: 'Pending Confirmation',
    paymentStatus: 'Unpaid',
    paymentMethod: 'Cash',
    amount: 90,
    deliveryFee: 0,
    service: 'Delivery',
    phone: '09170001012',
    address: 'Tower 9 Unit 111, Trees Residences, Fairview, QC',
    latitude: 14.7284,
    longitude: 121.0623,
    ownership: 'own',
    assigned: 'Unassigned',
    date: '2026-10-31'
  },
  {
    id: 'AB-1041',
    customer: 'Ayala Fairview — BDO Branch',
    gallonLabel: 'Ayala — BDO',
    source: 'Messenger',
    items: [{ sizeId: 'ayala_commercial5', quantity: 5 }],
    status: 'Preparing',
    paymentStatus: 'Unpaid',
    paymentMethod: 'GCash',
    amount: 225,
    deliveryFee: 0,
    service: 'Delivery',
    phone: '09170001003',
    address: 'G/F Ayala Fairview Terraces, Quirino Hwy, QC',
    latitude: 14.7343,
    longitude: 121.0575,
    ownership: 'lent',
    assigned: 'Staff A',
    date: '2026-10-31'
  },
  {
    id: 'AB-1040',
    customer: 'John Reyes',
    gallonLabel: 'Walk-in Counter',
    source: 'Walk-in',
    items: [{ sizeId: 'alkaline5', quantity: 1 }],
    status: 'Completed',
    paymentStatus: 'Paid',
    paymentMethod: 'Cash',
    amount: 65,
    deliveryFee: 0,
    service: 'Walk-in',
    ownership: 'own',
    assigned: 'Staff B',
    date: '2026-10-31'
  },
  {
    id: 'AB-1039',
    customer: 'Sarah Lim',
    gallonLabel: 'T4-508',
    source: 'Phone',
    items: [{ sizeId: 'purified_slim5', quantity: 3 }],
    status: 'Out for Delivery',
    paymentStatus: 'Paid',
    paymentMethod: 'GCash',
    amount: 135,
    deliveryFee: 0,
    service: 'Delivery',
    phone: '09170001012',
    address: 'Tower 9 Unit 111, Trees Residences, Fairview, QC',
    latitude: 14.7284,
    longitude: 121.0623,
    ownership: 'own',
    assigned: 'Staff A',
    date: '2026-10-31'
  }
];

export const INITIAL_STOCK = [
  { id: 'purified_round5', label: 'Purified 5 Gal · Round Container', quantity: 78, minimum: 15 },
  { id: 'purified_slim5', label: 'Purified 5 Gal · Slim Container', quantity: 36, minimum: 12 },
  { id: 'alkaline5', label: 'Alkaline 5 Gal · Container', quantity: 16, minimum: 20 },
  { id: 'ayala_commercial5', label: 'Ayala Commercial 5 Gal · Container', quantity: 42, minimum: 15 }
];

export const INITIAL_LENT_ASSETS = [
  {
    id: 'DISP-AYALA-01',
    assetType: 'Water Dispenser',
    model: 'Hot & Cold Floor Dispenser',
    customer: 'Ayala Fairview — BDO Branch',
    gallonLabel: 'Ayala — BDO',
    quantity: 2,
    status: 'With Customer',
    updatedAt: '2026-11-27',
    notes: 'Lent commercial units — Ayala Fairview Terraces'
  },
  {
    id: 'DISP-AYALA-02',
    assetType: 'Water Dispenser',
    model: 'Hot & Cold Countertop Dispenser',
    customer: 'Ayala Fairview — Mercury Drug',
    gallonLabel: 'Ayala — Mercury Drug',
    quantity: 1,
    status: 'With Customer',
    updatedAt: '2026-11-26',
    notes: 'Active commercial account unit'
  },
  {
    id: 'DISP-STATION-03',
    assetType: 'Water Dispenser',
    model: 'Hot & Cold Floor Dispenser',
    customer: 'Station Bay',
    gallonLabel: 'Milan Residenze Station',
    quantity: 2,
    status: 'Available',
    updatedAt: '2026-11-25',
    notes: 'Sanitized and ready for Ayala commercial lending'
  },
  {
    id: 'GAL-LENT-01',
    assetType: 'Store-Owned Gallon',
    model: '5-Gallon Round (Lent)',
    customer: 'Trees Residences — Tower 9',
    gallonLabel: 'T9-111',
    quantity: 4,
    status: 'With Customer',
    updatedAt: '2026-11-27',
    notes: 'Returnable gallons with repeat condo unit'
  },
  {
    id: 'GAL-LENT-02',
    assetType: 'Store-Owned Gallon',
    model: '5-Gallon Commercial (Lent)',
    customer: 'Ayala Fairview — Mabini Clinic',
    gallonLabel: 'Ayala — Mabini Clinic',
    quantity: 6,
    status: 'For Refill',
    updatedAt: '2026-11-27',
    notes: 'Returned empties queued for station wash & refill'
  }
];

// Unique store-owned Bottle IDs implementing the 7-stage physical container lifecycle + per-unit COGS
// Physical containers are decoupled from water type (Purified, Mineral, Alkaline share the same physical 5-Gal bottle pools).
export const INITIAL_BOTTLE_UNITS = [
  { id: 'AB-BTL-001', productId: 'purified_round5', containerType: '5gal_round', label: '5-Gallon Round Container', stockOrigin: 'second_hand', condition: 'Good', acquiredYear: 2025, lifespanYears: 3, cycleCount: 14, unitCost: 95, status: 'With Customer', customer: 'Liza Navarro', gallonLabel: 'T9-111', issuedAt: '2026-11-29T09:00:00+08:00', updatedAt: '2026-11-29' },
  { id: 'AB-BTL-002', productId: 'purified_round5', containerType: '5gal_round', label: '5-Gallon Round Container', stockOrigin: 'second_hand', condition: 'Good', acquiredYear: 2025, lifespanYears: 3, cycleCount: 11, unitCost: 95, status: 'With Customer', customer: 'Liza Navarro', gallonLabel: 'T9-111', issuedAt: '2026-11-29T09:00:00+08:00', updatedAt: '2026-11-29' },
  { id: 'AB-BTL-003', productId: 'ayala_commercial5', containerType: '5gal_commercial', label: '5-Gallon Commercial Container', stockOrigin: 'second_hand', condition: 'Good', acquiredYear: 2024, lifespanYears: 3, cycleCount: 22, unitCost: 95, status: 'With Customer', customer: 'Ayala Fairview — BDO Branch', gallonLabel: 'Ayala — BDO', issuedAt: '2026-11-29T10:00:00+08:00', updatedAt: '2026-11-29' },
  { id: 'AB-BTL-004', productId: 'ayala_commercial5', containerType: '5gal_commercial', label: '5-Gallon Commercial Container', stockOrigin: 'second_hand', condition: 'Good', acquiredYear: 2024, lifespanYears: 3, cycleCount: 19, unitCost: 95, status: 'With Customer', customer: 'Ayala Fairview — BDO Branch', gallonLabel: 'Ayala — BDO', issuedAt: '2026-11-29T10:00:00+08:00', updatedAt: '2026-11-29' },
  { id: 'AB-BTL-005', productId: 'ayala_commercial5', containerType: '5gal_commercial', label: '5-Gallon Commercial Container', stockOrigin: 'second_hand', condition: 'Fair', acquiredYear: 2024, lifespanYears: 3, cycleCount: 28, unitCost: 95, status: 'With Customer', customer: 'Ayala Fairview — Chowking', gallonLabel: 'Ayala — Chowking', issuedAt: '2026-11-29T11:00:00+08:00', updatedAt: '2026-11-29' },
  { id: 'AB-BTL-006', productId: 'purified_round5', containerType: '5gal_round', label: '5-Gallon Round Container', stockOrigin: 'second_hand', condition: 'Good', acquiredYear: 2025, lifespanYears: 3, cycleCount: 8, unitCost: 95, status: 'Available', customer: '', gallonLabel: 'Station Rack A', updatedAt: '2026-11-29' },
  { id: 'AB-BTL-007', productId: 'purified_slim5', containerType: '5gal_slim', label: '5-Gallon Slim Container', stockOrigin: 'second_hand', condition: 'Good', acquiredYear: 2025, lifespanYears: 3, cycleCount: 6, unitCost: 95, status: 'Available', customer: '', gallonLabel: 'Station Rack B', updatedAt: '2026-11-29' },
  { id: 'AB-BTL-008', productId: 'ayala_commercial5', containerType: '5gal_commercial', label: '5-Gallon Commercial Container', stockOrigin: 'second_hand', condition: 'Fair', acquiredYear: 2024, lifespanYears: 3, cycleCount: 25, unitCost: 95, status: 'Returned', customer: 'Ayala Fairview — Mabini Clinic', gallonLabel: 'Ayala — Mabini Clinic', updatedAt: '2026-11-28' },
  { id: 'AB-BTL-009', productId: 'purified_round5', containerType: '5gal_round', label: '5-Gallon Round Container', stockOrigin: 'second_hand', condition: 'Needs Check', acquiredYear: 2023, lifespanYears: 3, cycleCount: 41, unitCost: 95, status: 'For Refill', customer: 'Grace Soriano', gallonLabel: 'Blk 4 Lot 12, Milan Residenze', updatedAt: '2026-11-29' },
  { id: 'AB-BTL-010', productId: 'purified_slim5', containerType: '5gal_slim', label: '5-Gallon Slim Container', stockOrigin: 'second_hand', condition: 'Damaged', acquiredYear: 2023, lifespanYears: 3, cycleCount: 38, unitCost: 95, status: 'Damaged', customer: '', gallonLabel: 'Station Quarantine', updatedAt: '2026-11-26' },
  { id: 'AB-BTL-011', productId: 'purified_round5', containerType: '5gal_round', label: '5-Gallon Round Container', stockOrigin: 'new', condition: 'Good', acquiredYear: 2026, lifespanYears: 3, cycleCount: 1, unitCost: 95, status: 'Sold', customer: 'Walk-in Customer', gallonLabel: 'Walk-in Counter', updatedAt: '2026-11-29' },
  { id: 'AB-BTL-012', productId: 'purified_round5', containerType: '5gal_round', label: '5-Gallon Round Container', stockOrigin: 'second_hand', condition: 'Good', acquiredYear: 2025, lifespanYears: 3, cycleCount: 9, unitCost: 95, status: 'Lost', customer: 'Unreturned Unit', gallonLabel: 'T4-210', updatedAt: '2026-11-20' }
];

import { formatShortOrderId } from '../utils/shortIds.js';

export const formatMoney = amount =>
  '₱' + Number(amount || 0).toLocaleString('en-PH', { maximumFractionDigits: 2 });

// Clean concise business title: "FirstName - 411086" (converts long UUIDs to 6-digit codes)
export function formatOrderTitle(customer, orderId) {
  const rawName = String(customer || 'Walk-in').trim();
  let shortName;
  if (/^ayala\b/i.test(rawName)) {
    const parts = rawName.split(/—|-/).map((s) => s.trim()).filter(Boolean);
    shortName = parts.length > 1 ? `Ayala ${parts[1].split(/\s+/)[0]}` : 'Ayala';
  } else if (/^walk-?in/i.test(rawName)) {
    shortName = 'Walk-in';
  } else {
    shortName = rawName.split(/\s+/)[0] || 'Customer';
  }
  const formatted = formatShortOrderId(orderId);
  const cleanId = String(formatted || '').replace(/^AB-/i, '').replace(/^DEMO-/i, '').trim();
  return cleanId ? `${shortName} - ${cleanId}` : shortName;
}

// Human-friendly timestamp (never displays raw ISO strings like 2026-11-29T09:25:00+08:00)
export function formatShortTimestamp(value) {
  if (!value) return '—';
  const str = String(value).trim();
  if (/^\d{1,2}:\d{2}\s*(AM|PM)$/i.test(str)) return str;
  const parsed = Date.parse(str);
  if (!Number.isFinite(parsed)) return str;
  const d = new Date(parsed);
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric' });
  }
  return d.toLocaleString('en-PH', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

export const orderSummary = items =>
  (items || [])
    .map((entry) => {
      if (!entry) return '';
      const isCustom =
        Boolean(entry.isCustomRefill || entry.is_custom_refill) ||
        Number(entry.customCapacityLiters ?? entry.custom_capacity_liters) > 0 ||
        String(entry.sizeId || entry.productId || '').startsWith('custom_refill_');
      if (isCustom) {
        const cap = Number(entry.customCapacityLiters ?? entry.custom_capacity_liters ?? 0);
        const qty = Number(entry.quantity) || 1;
        const totL = Number(entry.totalLiters ?? entry.total_liters) || Math.round(cap * qty * 100) / 100;
        const title = entry.name || `${entry.waterType || 'Purified Water'} — Custom Refill`;
        return `${qty} × ${title} (${cap} L/container · ${totL} L total)`;
      }
      const { sizeId, quantity } = entry;
      const item = resolveProduct(sizeId);
      return `${quantity} × ${item ? `${item.label} (${item.shape})` : sizeId}`;
    })
    .filter(Boolean)
    .join(' • ');
