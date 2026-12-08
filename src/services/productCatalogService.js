// Shared dynamic Product Catalog service for Admin, Customer Ordering, and POS.
// Loads live rows from Supabase `products`, merges any unseeded official AquaBest items
// so all 12 official items + Ayala Commercial appear immediately even before SQL re-run,
// caches locally for fast/offline render, and broadcasts updates across tabs/views.

import { AQUABEST_PRODUCTS, getCatalogUnitPrice } from '../data/managerDemo.js';
import {
  OFFICIAL_SEED_CATALOG,
  computeDefaultBottlePrice,
  getCatalogItemPrice,
  inferSizeLabel,
  inferWaterType,
  resolveOfficialProduct
} from '../data/officialProductCatalog.js';
import { managementDataAdapter } from './managementDataAdapter.js';
import { supabaseConfigured } from './supabaseClient.js';

export const PRODUCT_CATALOG_CACHE_KEY = 'aquabest-product-catalog-cache-v3';
export const PRODUCT_CATALOG_UPDATED_EVENT = 'aquabest:productsUpdated';
export const LEGACY_SUPERSEDED_PRODUCT_IDS = Object.freeze([
  'purified_round5',
  'purified_slim5',
  'alkaline5',
  'round5',
  'slim5',
  'slim25'
]);
const LEGACY_SUPERSEDED_SET = new Set(LEGACY_SUPERSEDED_PRODUCT_IDS);
const OFFICIAL_CANONICAL_IDS = new Set(OFFICIAL_SEED_CATALOG.map((p) => p.id));

// Removes superseded legacy 5-gal duplicates (purified_round5, purified_slim5, alkaline5)
// and any accidental duplicate rows sharing the same (waterType + sizeLabel + category)
// so each distinct item/size appears strictly once in ordering & catalog views.
export function deduplicateCatalogProducts(products = []) {
  const list = Array.isArray(products) ? products : [];
  const hasCanonicalPurified = list.some((p) => p?.id === 'purified_5gal');
  const hasCanonicalAlkaline = list.some((p) => p?.id === 'alkaline_5gal');

  const seenId = new Set();
  const seenSignature = new Map();
  const result = [];

  for (const raw of list) {
    if (!raw || !raw.id) continue;
    const id = String(raw.id).trim();
    if (seenId.has(id)) continue;

    // Skip legacy 5-gal rows when canonical official 12-item SKUs are present
    if (LEGACY_SUPERSEDED_SET.has(id)) {
      const isLegacyAlkaline = id === 'alkaline5' || id === 'slim25';
      if ((isLegacyAlkaline && hasCanonicalAlkaline) || (!isLegacyAlkaline && hasCanonicalPurified)) {
        continue;
      }
    }

    const wt = inferWaterType(raw.name, raw.waterType || raw.water_type || '');
    const sz = inferSizeLabel(raw.name, raw.containerType || raw.shape || '', raw.sizeLabel || raw.size_label || '');
    const cat = String(raw.category || (id === 'ayala_commercial5' ? 'Commercial Refill' : 'Water Refill'))
      .trim()
      .toLowerCase();
    const sig = `${wt.toLowerCase()}|${sz.toLowerCase()}|${cat}`;

    if (seenSignature.has(sig)) {
      const prevIdx = seenSignature.get(sig);
      const prev = result[prevIdx];
      // Prefer canonical official SKU or active SKU over stray duplicate
      const curIsOfficial = OFFICIAL_CANONICAL_IDS.has(id);
      const prevIsOfficial = OFFICIAL_CANONICAL_IDS.has(prev.id);
      if (curIsOfficial && !prevIsOfficial) {
        result[prevIdx] = raw;
        seenId.add(id);
      }
      continue;
    }

    seenId.add(id);
    seenSignature.set(sig, result.length);
    result.push(raw);
  }

  return result;
}

export function normalizeCatalogProduct(raw = {}) {
  const id = String(raw.id || '').trim();
  const seed = resolveOfficialProduct(id) || AQUABEST_PRODUCTS.find((p) => p.id === id);
  const refillPrice = Number(
    raw.price ?? raw.refillPrice ?? (raw.refill_price_cents != null ? Number(raw.refill_price_cents) / 100 : seed?.refillPrice ?? 0)
  );
  const safeRefill = Number.isFinite(refillPrice) ? refillPrice : 0;
  const purchasePriceRaw =
    raw.purchasePrice ?? (raw.purchase_price_cents != null ? Number(raw.purchase_price_cents) / 100 : seed?.purchasePrice ?? safeRefill);
  const safePurchase = Number.isFinite(Number(purchasePriceRaw)) ? Number(purchasePriceRaw) : safeRefill;

  const bottlePriceRaw =
    raw.bottlePrice ??
    (raw.bottle_price_cents != null ? Number(raw.bottle_price_cents) / 100 : seed?.bottlePrice);
  const safeBottle =
    bottlePriceRaw !== undefined && bottlePriceRaw !== null && bottlePriceRaw !== '' && Number.isFinite(Number(bottlePriceRaw))
      ? Math.max(0, Number(bottlePriceRaw))
      : computeDefaultBottlePrice(safePurchase, safeRefill);

  const name = String(raw.name ?? raw.label ?? seed?.name ?? seed?.label ?? id).trim();
  const waterType = inferWaterType(name, raw.waterType ?? raw.water_type ?? seed?.waterType ?? '');
  const sizeLabel = inferSizeLabel(
    name,
    raw.containerType ?? raw.container_type ?? raw.shape ?? seed?.containerType ?? seed?.shape ?? '',
    raw.sizeLabel ?? raw.size_label ?? seed?.sizeLabel ?? ''
  );
  const containerType = String(
    raw.containerType ?? raw.container_type ?? raw.shape ?? seed?.containerType ?? seed?.shape ?? sizeLabel
  ).trim() || sizeLabel;
  const category = String(
    raw.category || seed?.category || (id === 'ayala_commercial5' ? 'Commercial Refill' : 'Water Refill')
  ).trim();
  const customImage = String(raw.image ?? raw.image_url ?? '').trim();

  return {
    id,
    name,
    label: name,
    waterType,
    sizeLabel,
    shape: containerType,
    containerType,
    category,
    description: String(raw.description ?? seed?.description ?? '').trim(),
    price: safeRefill,
    refillPrice: safeRefill,
    purchasePrice: safePurchase,
    bottlePrice: safeBottle,
    active: raw.active !== false,
    image: customImage,
    displayImage: customImage,
    hasCustomImage: Boolean(customImage),
    availability: String(
      raw.availability || seed?.availability || (category === 'Commercial Refill' ? 'Ayala Commercial Accounts' : 'Walk-in & Online')
    ).trim(),
    updatedAt: raw.updatedAt || raw.updated_at || ''
  };
}

export const SEED_CATALOG_PRODUCTS = Object.freeze(
  OFFICIAL_SEED_CATALOG.map((p) => normalizeCatalogProduct(p))
);

// Merge live backend products with official seeded catalog so all 12 official items
// appear immediately even before the backend SQL upsert is run, while keeping Admin edits
// and any existing commercial/legacy DB rows intact.
export function mergeWithOfficialSeedCatalog(remoteRows = []) {
  const normalizedRemote = (Array.isArray(remoteRows) ? remoteRows : []).map(normalizeCatalogProduct);
  const byId = new Map();

  // Official items first in canonical catalog order, overridden by any live DB row with same ID
  for (const seed of SEED_CATALOG_PRODUCTS) {
    byId.set(seed.id, seed);
  }
  for (const row of normalizedRemote) {
    if (!row.id) continue;
    byId.set(row.id, row);
  }

  return deduplicateCatalogProducts([...byId.values()]);
}

let memoryCatalog = null;

function readStorageCache() {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(PRODUCT_CATALOG_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || !parsed.length) return null;
    return mergeWithOfficialSeedCatalog(parsed);
  } catch {
    return null;
  }
}

function writeStorageCache(list) {
  memoryCatalog = list;
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PRODUCT_CATALOG_CACHE_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage quota issues when data URLs are large; memoryCatalog still holds latest
  }
  try {
    window.dispatchEvent(new CustomEvent(PRODUCT_CATALOG_UPDATED_EVENT, { detail: list }));
  } catch {
    // Non-browser environment
  }
}

export function getCachedProducts({ activeOnly = false } = {}) {
  const list = deduplicateCatalogProducts(memoryCatalog || readStorageCache() || [...SEED_CATALOG_PRODUCTS]);
  return activeOnly ? list.filter((p) => p.active !== false) : list;
}

export function resolveDynamicProduct(productId, products = null) {
  const list = Array.isArray(products) && products.length ? products : getCachedProducts();
  const found = list.find((p) => p.id === productId);
  if (found) return found;
  const legacyMap = {
    round5: 'purified_5gal',
    slim5: 'purified_5gal',
    slim25: 'alkaline_5gal',
    purified_round5: 'purified_5gal',
    purified_slim5: 'purified_5gal',
    alkaline5: 'alkaline_5gal'
  };
  const mappedId = legacyMap[productId];
  if (mappedId) {
    const mapped = list.find((p) => p.id === mappedId);
    if (mapped) return mapped;
  }
  return resolveOfficialProduct(productId);
}

export function getDynamicUnitPrice(productId, ownership = 'own', arrangement = 'refill', products = null) {
  const found = resolveDynamicProduct(productId, products);
  if (found) {
    return getCatalogItemPrice(found, ownership, arrangement);
  }
  return getCatalogUnitPrice(productId, ownership, arrangement);
}

export async function fetchLiveProducts({ activeOnly = false } = {}) {
  if (!supabaseConfigured || managementDataAdapter.isDemo) {
    return getCachedProducts({ activeOnly });
  }
  try {
    const rows = await managementDataAdapter.loadProducts({ activeOnly: false });
    // In live mode the database is authoritative. Do not add seeded products that
    // the order RPC cannot find or that an administrator has not activated.
    const live = deduplicateCatalogProducts((rows || []).map(normalizeCatalogProduct));
    writeStorageCache(live);
    return activeOnly ? live.filter((p) => p.active !== false) : live;
  } catch {
    // A stale local catalog can contain SKUs unavailable to the database. Clear
    // it in live mode rather than offering products that will fail at checkout.
    writeStorageCache([]);
    return [];
  }
}

export async function saveAdminProduct(productInput, { imageFile = null } = {}) {
  const current = getCachedProducts({ activeOnly: false });
  let savedNormalized;

  if (supabaseConfigured && !managementDataAdapter.isDemo) {
    const saved = await managementDataAdapter.saveProduct({
      ...productInput,
      imageFile
    });
    savedNormalized = normalizeCatalogProduct(saved);
  } else {
    const id =
      String(
        productInput.id ||
          productInput.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
      ).slice(0, 80) || `product_${Date.now()}`;
    savedNormalized = normalizeCatalogProduct({
      ...productInput,
      id,
      updatedAt: new Date().toISOString()
    });
  }

  const exists = current.some((p) => p.id === savedNormalized.id);
  const next = exists
    ? current.map((p) => (p.id === savedNormalized.id ? savedNormalized : p))
    : [savedNormalized, ...current];
  writeStorageCache(next);
  return { product: savedNormalized, products: next };
}

export async function toggleAdminProductActive(product) {
  const nextActive = !product.active;
  if (supabaseConfigured && !managementDataAdapter.isDemo) {
    try {
      await managementDataAdapter.updateProduct(product.id, { active: nextActive });
    } catch {
      // If item was local-seed-only before SQL run, upsert it with updated active flag
      await managementDataAdapter.saveProduct({ ...product, active: nextActive });
    }
  }
  const current = getCachedProducts({ activeOnly: false });
  const next = current.map((p) =>
    p.id === product.id ? { ...p, active: nextActive, updatedAt: new Date().toISOString() } : p
  );
  writeStorageCache(next);
  return { active: nextActive, products: next };
}

export function subscribeProductCatalog(onChange, { activeOnly = false } = {}) {
  if (typeof window === 'undefined') return () => {};
  const emit = () => onChange(getCachedProducts({ activeOnly }));
  const onStorage = (e) => {
    if (!e || e.key === PRODUCT_CATALOG_CACHE_KEY) emit();
  };
  const onFocus = () => {
    fetchLiveProducts({ activeOnly }).then(onChange).catch(() => {});
  };
  window.addEventListener(PRODUCT_CATALOG_UPDATED_EVENT, emit);
  window.addEventListener('storage', onStorage);
  window.addEventListener('focus', onFocus);
  return () => {
    window.removeEventListener(PRODUCT_CATALOG_UPDATED_EVENT, emit);
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('focus', onFocus);
  };
}
