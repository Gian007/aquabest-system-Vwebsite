// AquaBest Custom Water Capacity (Own Bottle / Refill Only) Pricing & Validation Service
// - Exclusively for Customer-Owned Containers (`ownership === 'own'`). NEVER for station-owned lent or purchased bottles.
// - Represents water refill volume only — does NOT create bottle inventory SKUs, bottle deposits, or borrowed-container records.
// - Safely DISABLED by default (`enabled: false`) with NO invented business prices until Admin configures valid
//   per-liter refill rates (> ₱0) and saves the configuration.
// - Formula: Custom refill subtotal = Capacity in liters × Price per liter × Container quantity (centavo-safe).

import { WATER_TYPE_OPTIONS } from '../data/officialProductCatalog.js';
import { supabase, supabaseConfigured } from './supabaseClient.js';
import { recordAuditEvent } from './auditLogService.js';

export const CUSTOM_REFILL_SETTING_KEY = 'custom_refill_config';
export const CUSTOM_REFILL_STORAGE_KEY = 'aquabest-custom-refill-config-v1';
export const CUSTOM_REFILL_EVENT = 'aquabest:customRefillConfigUpdated';
export const CUSTOM_REFILL_ID_PREFIX = 'custom_refill_';

export const DEFAULT_CUSTOM_REFILL_CONFIG = Object.freeze({
  enabled: false,
  minCapacityLiters: 1,
  maxCapacityLiters: 25,
  pricePerLiterByWaterType: Object.freeze({
    'Purified Water': null,
    'Mineral Water': null,
    'Alkaline Water': null
  })
});

const WATER_SLUG_MAP = Object.freeze({
  'Purified Water': 'purified',
  'Mineral Water': 'mineral',
  'Alkaline Water': 'alkaline'
});

const SLUG_TO_WATER_MAP = Object.freeze({
  purified: 'Purified Water',
  mineral: 'Mineral Water',
  alkaline: 'Alkaline Water'
});

function parsePositiveOrNull(raw) {
  if (raw === null || raw === undefined || String(raw).trim() === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num * 100) / 100;
}

export function normalizeCustomRefillConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawMin = Number(src.minCapacityLiters ?? src.min_capacity_liters ?? DEFAULT_CUSTOM_REFILL_CONFIG.minCapacityLiters);
  const rawMax = Number(src.maxCapacityLiters ?? src.max_capacity_liters ?? DEFAULT_CUSTOM_REFILL_CONFIG.maxCapacityLiters);
  const minCapacityLiters = Number.isFinite(rawMin) && rawMin > 0 ? Math.min(500, Math.round(rawMin * 100) / 100) : 1;
  const maxCapacityLiters = Number.isFinite(rawMax) && rawMax >= minCapacityLiters ? Math.min(500, Math.round(rawMax * 100) / 100) : Math.max(minCapacityLiters, 25);

  const rawMap = src.pricePerLiterByWaterType || src.price_per_liter_by_water_type || {};
  const pricePerLiterByWaterType = {};
  for (const wt of WATER_TYPE_OPTIONS) {
    pricePerLiterByWaterType[wt] = parsePositiveOrNull(rawMap[wt]);
  }

  const hasRate = Object.values(pricePerLiterByWaterType).some((v) => v != null && v > 0);
  // Cannot be enabled unless at least one water type has a configured valid price per liter
  const enabled = Boolean(src.enabled) && hasRate;

  return {
    enabled,
    minCapacityLiters,
    maxCapacityLiters,
    pricePerLiterByWaterType
  };
}

function getStorage(customStorage) {
  if (customStorage !== undefined) return customStorage;
  return typeof window !== 'undefined' ? window.localStorage : null;
}

export function loadLocalCustomRefillConfig({ storage } = {}) {
  const store = getStorage(storage);
  if (!store || typeof store.getItem !== 'function') return normalizeCustomRefillConfig();
  try {
    const raw = store.getItem(CUSTOM_REFILL_STORAGE_KEY);
    return raw ? normalizeCustomRefillConfig(JSON.parse(raw)) : normalizeCustomRefillConfig();
  } catch {
    return normalizeCustomRefillConfig();
  }
}

export function saveLocalCustomRefillConfig(config, { storage } = {}) {
  const normalized = normalizeCustomRefillConfig(config);
  const store = getStorage(storage);
  if (store && typeof store.setItem === 'function') {
    try {
      store.setItem(CUSTOM_REFILL_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore storage quota errors
    }
  }
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent(CUSTOM_REFILL_EVENT, { detail: normalized }));
    } catch {
      // Non-browser environment
    }
  }
  return normalized;
}

export async function loadCustomRefillConfig({ storage } = {}) {
  const local = loadLocalCustomRefillConfig({ storage });
  if (!supabaseConfigured || !supabase) return local;
  try {
    const { data, error } = await supabase
      .from('business_settings')
      .select('setting_value')
      .eq('setting_key', CUSTOM_REFILL_SETTING_KEY)
      .maybeSingle();
    if (error || !data?.setting_value) return local;
    const normalized = normalizeCustomRefillConfig(data.setting_value);
    saveLocalCustomRefillConfig(normalized, { storage });
    return normalized;
  } catch {
    return local;
  }
}

export async function saveCustomRefillConfig(config, { actorName = 'Admin', storage } = {}) {
  const src = config && typeof config === 'object' ? config : {};
  const rawMin = Number(src.minCapacityLiters ?? src.min_capacity_liters);
  const rawMax = Number(src.maxCapacityLiters ?? src.max_capacity_liters);
  if (!Number.isFinite(rawMin) || rawMin <= 0) {
    throw new Error('Minimum custom capacity must be greater than 0 liters.');
  }
  if (!Number.isFinite(rawMax) || rawMax < rawMin || rawMax > 500) {
    throw new Error('Maximum custom capacity must be greater than or equal to the minimum capacity (up to 500 L).');
  }

  const normalized = normalizeCustomRefillConfig(src);
  if (Boolean(src.enabled) && !normalized.enabled) {
    throw new Error('Configure at least one water type price per liter (greater than ₱0.00) before enabling custom-size refills.');
  }

  let persistedToSupabase = false;
  if (supabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase.rpc('save_owner_station_settings', {
        p_key: CUSTOM_REFILL_SETTING_KEY,
        p_value: normalized
      });
      if (!error && data?.setting_key) {
        persistedToSupabase = true;
      }
    } catch {
      // Fallback to local cache if DB migration is not yet applied
    }
  }

  saveLocalCustomRefillConfig(normalized, { storage });

  try {
    await recordAuditEvent({
      category: 'Products',
      action: 'update_custom_refill_config',
      entityType: 'business_settings',
      entityId: CUSTOM_REFILL_SETTING_KEY,
      description: normalized.enabled
        ? `Enabled custom own-bottle refills (${normalized.minCapacityLiters} L – ${normalized.maxCapacityLiters} L)`
        : 'Updated custom own-bottle refill configuration (disabled)',
      actorName,
      actorRole: 'owner',
      details: normalized
    });
  } catch {
    // Non-blocking audit log
  }

  return { config: normalized, persistedToSupabase };
}

export function subscribeCustomRefillConfig(onChange) {
  if (typeof window === 'undefined' || typeof onChange !== 'function') return () => {};
  const sync = () => onChange(loadLocalCustomRefillConfig());
  const onStorage = (e) => {
    if (!e || e.key === CUSTOM_REFILL_STORAGE_KEY) sync();
  };
  window.addEventListener(CUSTOM_REFILL_EVENT, sync);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(CUSTOM_REFILL_EVENT, sync);
    window.removeEventListener('storage', onStorage);
  };
}

export function formatLiters(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return '0 L';
  const rounded = Math.round(num * 100) / 100;
  return `${Number.isInteger(rounded) ? rounded : Number(rounded.toFixed(2))} L`;
}

export function getCustomRefillProductId(waterType = 'Purified Water') {
  const slug = WATER_SLUG_MAP[waterType] || 'purified';
  return `${CUSTOM_REFILL_ID_PREFIX}${slug}`;
}

export function inferWaterTypeFromCustomId(sizeId = '') {
  const raw = String(sizeId || '').trim().toLowerCase();
  if (!raw.startsWith(CUSTOM_REFILL_ID_PREFIX)) return null;
  const slug = raw.slice(CUSTOM_REFILL_ID_PREFIX.length);
  return SLUG_TO_WATER_MAP[slug] || 'Purified Water';
}

export function isCustomRefillItem(item) {
  if (!item || typeof item !== 'object') return false;
  return Boolean(
    item.isCustomRefill ||
    item.is_custom_refill ||
    Number(item.customCapacityLiters ?? item.custom_capacity_liters) > 0 ||
    String(item.sizeId || item.productId || item.product_id || '').startsWith(CUSTOM_REFILL_ID_PREFIX)
  );
}

export function getConfiguredPricePerLiter(waterType, config = null) {
  const cfg = normalizeCustomRefillConfig(config || loadLocalCustomRefillConfig());
  const rate = cfg.pricePerLiterByWaterType?.[waterType];
  return rate != null && Number.isFinite(Number(rate)) && Number(rate) > 0 ? Number(rate) : null;
}

export function getEnabledCustomWaterTypes(config = null) {
  const cfg = normalizeCustomRefillConfig(config || loadLocalCustomRefillConfig());
  if (!cfg.enabled) return [];
  return WATER_TYPE_OPTIONS.filter((wt) => cfg.pricePerLiterByWaterType?.[wt] != null && cfg.pricePerLiterByWaterType[wt] > 0);
}

export function isCustomRefillAvailable(config = null) {
  return getEnabledCustomWaterTypes(config).length > 0;
}

export function validateCustomRefillSelection(
  { ownership = 'own', waterType = 'Purified Water', capacityLiters, quantity },
  config = null
) {
  const cfg = normalizeCustomRefillConfig(config || loadLocalCustomRefillConfig());
  if (String(ownership || '').toLowerCase() !== 'own') {
    return { valid: false, error: 'Custom Size is available exclusively for Customer-Owned Containers (Own Bottle / Refill Only).' };
  }
  if (!cfg.enabled) {
    return { valid: false, error: 'Custom-size refills are currently disabled by station administration.' };
  }
  const rate = getConfiguredPricePerLiter(waterType, cfg);
  if (rate == null) {
    return { valid: false, error: `No refill price per liter is configured for ${waterType}.` };
  }

  const capNum = Number(capacityLiters);
  if (!Number.isFinite(capNum) || capNum <= 0) {
    return { valid: false, error: 'Enter a valid water capacity greater than 0 liters (e.g. 7.5 or 10).' };
  }
  const cleanCap = Math.round(capNum * 100) / 100;
  if (cleanCap < cfg.minCapacityLiters || cleanCap > cfg.maxCapacityLiters) {
    return {
      valid: false,
      error: `Custom capacity must be between ${formatLiters(cfg.minCapacityLiters)} and ${formatLiters(cfg.maxCapacityLiters)}.`
    };
  }

  const qtyNum = Number(quantity);
  if (!Number.isInteger(qtyNum) || qtyNum < 1 || qtyNum > 99) {
    return { valid: false, error: 'Enter a valid container quantity between 1 and 99.' };
  }

  return {
    valid: true,
    error: '',
    waterType,
    capacityLiters: cleanCap,
    quantity: qtyNum,
    pricePerLiter: rate
  };
}

/**
 * Exact centavo-safe formula:
 * Custom refill subtotal = Capacity in liters × Price per liter × Container quantity.
 */
export function calculateCustomRefillPricing(
  { waterType = 'Purified Water', capacityLiters = 0, quantity = 0, pricePerLiter = null },
  config = null
) {
  const cap = Number(capacityLiters);
  const qty = Math.max(0, Math.floor(Number(quantity) || 0));
  const rate =
    pricePerLiter != null && Number.isFinite(Number(pricePerLiter)) && Number(pricePerLiter) > 0
      ? Number(pricePerLiter)
      : getConfiguredPricePerLiter(waterType, config) || 0;

  if (!Number.isFinite(cap) || cap <= 0 || qty <= 0 || rate <= 0) {
    return {
      capacityLiters: 0,
      quantity: 0,
      pricePerLiter: rate,
      totalLiters: 0,
      unitPrice: 0,
      unitPriceCents: 0,
      lineTotal: 0,
      lineTotalCents: 0
    };
  }

  const cleanCap = Math.round(cap * 100) / 100;
  const totalLiters = Math.round(cleanCap * qty * 100) / 100;
  const unitPriceCents = Math.round(cleanCap * rate * 100);
  const lineTotalCents = Math.round(cleanCap * rate * qty * 100);

  return {
    capacityLiters: cleanCap,
    quantity: qty,
    pricePerLiter: rate,
    totalLiters,
    unitPrice: unitPriceCents / 100,
    unitPriceCents,
    lineTotal: lineTotalCents / 100,
    lineTotalCents
  };
}

/**
 * Builds an immutable order item snapshot for a validated custom own-bottle refill.
 * Updating Admin's price per liter later NEVER retroactively alters this snapshot.
 */
export function buildCustomRefillOrderItem(selection, config = null) {
  const check = validateCustomRefillSelection({ ...selection, ownership: 'own' }, config);
  if (!check.valid) return null;

  const pricing = calculateCustomRefillPricing(
    {
      waterType: check.waterType,
      capacityLiters: check.capacityLiters,
      quantity: check.quantity,
      pricePerLiter: check.pricePerLiter
    },
    config
  );

  const sizeId = getCustomRefillProductId(check.waterType);
  return {
    sizeId,
    productId: sizeId,
    isCustomRefill: true,
    ownership: 'own',
    arrangement: 'refill',
    waterType: check.waterType,
    name: `${check.waterType} — Custom Refill`,
    customCapacityLiters: pricing.capacityLiters,
    quantity: pricing.quantity,
    totalLiters: pricing.totalLiters,
    pricePerLiter: pricing.pricePerLiter,
    unitPrice: pricing.unitPrice,
    lineTotal: pricing.lineTotal,
    unit_price_cents: pricing.unitPriceCents,
    line_total_cents: pricing.lineTotalCents
  };
}

/**
 * Standardized multi-line customer/operational/receipt breakdown for a custom refill item.
 */
export function describeCustomRefillItem(item = {}) {
  const waterType = item.waterType || inferWaterTypeFromCustomId(item.sizeId || item.productId) || 'Purified Water';
  const capacityLiters = Number(item.customCapacityLiters ?? item.custom_capacity_liters ?? 0) || 0;
  const quantity = Math.max(1, Number(item.quantity) || 1);
  const totalLiters =
    Number(item.totalLiters ?? item.total_liters) > 0
      ? Number(item.totalLiters ?? item.total_liters)
      : Math.round(capacityLiters * quantity * 100) / 100;
  const pricePerLiter = Number(item.pricePerLiter ?? item.price_per_liter ?? 0) || 0;

  return {
    title: `${waterType} — Custom Refill`,
    subtitle: 'Customer-owned container',
    capacityLine: `Capacity: ${formatLiters(capacityLiters)} per container`,
    quantityLine: `Quantity: ${quantity}`,
    volumeLine: `Total water volume: ${formatLiters(totalLiters)}`,
    rateLine: pricePerLiter > 0 ? `₱${pricePerLiter.toFixed(2)} / L` : '',
    compactSummary: `${quantity} × ${waterType} Custom Refill (${formatLiters(capacityLiters)}/container · ${formatLiters(totalLiters)} total)`
  };
}
