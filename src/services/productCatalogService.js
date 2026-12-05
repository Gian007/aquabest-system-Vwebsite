// Shared dynamic Product Catalog service for Admin, Customer Ordering, and POS.
// Loads live rows from Supabase `products`, caches locally for fast/offline render,
// and broadcasts updates so Admin edits (photo, name, type, prices, active status)
// immediately propagate to Customer ordering and POS without reverting.

import bottle25 from '../assets/WaterBottleSize/bottle_2.5.png';
import bottle5 from '../assets/WaterBottleSize/bottle_5.png';
import bottle5Round from '../assets/WaterBottleSize/bottle_5_round.png';
import { AQUABEST_PRODUCTS, getCatalogUnitPrice } from '../data/managerDemo.js';
import { managementDataAdapter } from './managementDataAdapter.js';
import { supabaseConfigured } from './supabaseClient.js';

export const PRODUCT_CATALOG_CACHE_KEY = 'aquabest-product-catalog-cache-v1';
export const PRODUCT_CATALOG_UPDATED_EVENT = 'aquabest:productsUpdated';

const DEFAULT_PRODUCT_IMAGES = {
  purified_round5: bottle5Round,
  purified_slim5: bottle5,
  alkaline5: bottle25,
  ayala_commercial5: bottle5Round,
  round5: bottle5Round,
  slim5: bottle5,
  slim25: bottle25
};

export function getDefaultProductImage(id = '', category = '') {
  if (DEFAULT_PRODUCT_IMAGES[id]) return DEFAULT_PRODUCT_IMAGES[id];
  const lower = `${id} ${category}`.toLowerCase();
  if (lower.includes('alkaline')) return bottle25;
  if (lower.includes('slim')) return bottle5;
  return bottle5Round;
}

export function normalizeCatalogProduct(raw = {}) {
  const id = String(raw.id || '').trim();
  const seed = AQUABEST_PRODUCTS.find((p) => p.id === id);
  const refillPrice = Number(
    raw.price ?? raw.refillPrice ?? (raw.refill_price_cents != null ? Number(raw.refill_price_cents) / 100 : seed?.refillPrice ?? 0)
  );
  const purchasePriceRaw =
    raw.purchasePrice ?? (raw.purchase_price_cents != null ? Number(raw.purchase_price_cents) / 100 : seed?.purchasePrice ?? 0);
  const purchasePrice = Number.isFinite(Number(purchasePriceRaw)) ? Number(purchasePriceRaw) : 0;
  const containerType = String(raw.containerType ?? raw.container_type ?? raw.shape ?? seed?.shape ?? '5-Gallon Container').trim();
  const name = String(raw.name ?? raw.label ?? seed?.label ?? id).trim();
  const category = String(
    raw.category || (seed?.category === 'commercial' ? 'Commercial Refill' : 'Water Refill')
  ).trim();
  const customImage = String(raw.image ?? raw.image_url ?? '').trim();
  const defaultImage = getDefaultProductImage(id, `${name} ${containerType} ${category}`);

  return {
    id,
    name,
    label: name,
    shape: containerType,
    containerType,
    category,
    description: String(raw.description ?? seed?.description ?? '').trim(),
    price: Number.isFinite(refillPrice) ? refillPrice : 0,
    refillPrice: Number.isFinite(refillPrice) ? refillPrice : 0,
    purchasePrice,
    active: raw.active !== false,
    image: customImage,
    displayImage: customImage || defaultImage,
    defaultImage,
    availability: String(
      raw.availability || (seed?.category === 'commercial' ? 'Ayala Commercial Accounts' : 'Walk-in & Online')
    ).trim(),
    updatedAt: raw.updatedAt || raw.updated_at || ''
  };
}

export const SEED_CATALOG_PRODUCTS = Object.freeze(
  AQUABEST_PRODUCTS.map((p) =>
    normalizeCatalogProduct({
      id: p.id,
      name: p.label,
      containerType: p.shape,
      category: p.category === 'commercial' ? 'Commercial Refill' : 'Water Refill',
      description: p.description,
      price: p.refillPrice,
      purchasePrice: p.purchasePrice,
      active: true,
      image: '',
      availability: p.category === 'commercial' ? 'Ayala Commercial Accounts' : 'Walk-in & Online'
    })
  )
);

let memoryCatalog = null;

function readStorageCache() {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(PRODUCT_CATALOG_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || !parsed.length) return null;
    return parsed.map(normalizeCatalogProduct);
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
  const list = memoryCatalog || readStorageCache() || [...SEED_CATALOG_PRODUCTS];
  return activeOnly ? list.filter((p) => p.active !== false) : list;
}

export function resolveDynamicProduct(productId, products = null) {
  const list = Array.isArray(products) && products.length ? products : getCachedProducts();
  const found = list.find((p) => p.id === productId);
  if (found) return found;
  const legacyMap = { round5: 'purified_round5', slim5: 'purified_slim5', slim25: 'alkaline5' };
  const mappedId = legacyMap[productId];
  if (mappedId) {
    const mapped = list.find((p) => p.id === mappedId);
    if (mapped) return mapped;
  }
  return null;
}

export function getDynamicUnitPrice(productId, ownership = 'own', arrangement = 'refill', products = null) {
  const found = resolveDynamicProduct(productId, products);
  if (found) {
    const isPurchase = ownership === 'sold' || arrangement === 'purchase';
    return isPurchase ? Number(found.purchasePrice || found.price || 0) : Number(found.price || found.refillPrice || 0);
  }
  return getCatalogUnitPrice(productId, ownership, arrangement);
}

export async function fetchLiveProducts({ activeOnly = false } = {}) {
  if (!supabaseConfigured || managementDataAdapter.isDemo) {
    return getCachedProducts({ activeOnly });
  }
  try {
    const rows = await managementDataAdapter.loadProducts({ activeOnly: false });
    if (Array.isArray(rows) && rows.length) {
      const normalized = rows.map(normalizeCatalogProduct);
      writeStorageCache(normalized);
      return activeOnly ? normalized.filter((p) => p.active !== false) : normalized;
    }
    return getCachedProducts({ activeOnly });
  } catch {
    return getCachedProducts({ activeOnly });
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
    await managementDataAdapter.updateProduct(product.id, { active: nextActive });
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
