// Verified AquaBest Milan Residenze (Fairview, Quezon City) catalog & pricing.
// Supports Purified 5G (₱45), Alkaline 5G (₱65), Ayala Commercial Fixed Rate (₱45),
// plus Store-Owned Container + Water purchase rates and unit cost basis for net profit.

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
  return AQUABEST_PRODUCTS.find(p => p.id === canonical) || null;
}

export const CATALOG_PRODUCTS = AQUABEST_PRODUCTS.map(p => ({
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

export const CATALOG_REFILL_PRICES = Object.freeze({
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
  purified_round5: 180,
  purified_slim5: 180,
  alkaline5: 200,
  ayala_commercial5: 180,
  round5: 180,
  slim5: 180,
  slim25: 200
});
export const CATALOG_PURCHASE_PRICES = PURCHASE_PRICES;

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
  if (!prod) return 0;
  const isSold = ownership === 'sold' || (ownership === 'store' && arrangement === 'purchase');
  return isSold ? prod.purchasePrice : prod.refillPrice;
}

export function getCatalogUnitCost(sizeId, ownership = 'own', arrangement = 'refill') {
  const prod = resolveProduct(sizeId);
  if (!prod) return 12;
  const isSold = ownership === 'sold' || (ownership === 'store' && arrangement === 'purchase');
  return isSold ? prod.purchaseCost : prod.refillCost;
}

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
    .map(({ sizeId, quantity }) => {
      const item = resolveProduct(sizeId);
      return `${quantity} × ${item ? `${item.label} (${item.shape})` : sizeId}`;
    })
    .join(' • ');
