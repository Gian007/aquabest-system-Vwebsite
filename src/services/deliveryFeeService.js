// AquaBest Automatic Pin-to-Store Delivery Fee Configuration & Distance Calculator
// Persists Admin delivery fee settings in Supabase `public.business_settings` (`setting_key = 'delivery_fee_config'`)
// with safe localStorage caching and live cross-tab synchronization.

import { supabase, supabaseConfigured } from './supabaseClient.js';
import { recordAuditEvent } from './auditLogService.js';
import { getActiveStationLocation, haversineDistanceKm, normalizeCoordinate } from '../utils/stationMapConfig.js';

export function deliveryQuoteKey(sale) {
  return JSON.stringify([sale.service, sale.address, sale.latitude ?? null, sale.longitude ?? null]);
}

export const DELIVERY_FEE_SETTINGS_KEY = 'delivery_fee_config';
export const DELIVERY_FEE_STORAGE_KEY = 'aquabest-delivery-fee-config-v1';
export const DELIVERY_FEE_EVENT = 'aquabest:deliveryFeeConfigUpdated';

export const DEFAULT_DELIVERY_FEE_CONFIG = Object.freeze({
  delivery_fee_enabled: true,
  free_delivery_radius_km: 1.5,
  delivery_fee_mode: 'per_km', // 'per_km' | 'flat'
  delivery_rate_per_km: 10,
  delivery_flat_fee: 20,
  rush_order_enabled: true,
  rush_order_fee_mode: 'percent', // 'percent' | 'fixed'
  rush_order_percent: 10, // Initial proposed 10% of product subtotal (excluding delivery fees & bottle deposits)
  rush_order_fee: 0,
  rush_temporarily_paused: false, // Controlled by Manager during peak operational capacity
  rush_pause_reason: '',
  rush_paused_by: '',
  rush_order_note: 'Priority queue handling ahead of waiting standard orders (subject to current station and rider availability; no guaranteed delivery time).'
});

const IMMEDIATE_FREE_ZONE_PATTERN = /\b(milan\s+residenze|trees\s+residences|ayala\s+fairview|fairview\s+terraces)\b/i;

function getStorage(customStorage) {
  if (customStorage !== undefined) return customStorage;
  return typeof window !== 'undefined' ? window.localStorage : null;
}

export function normalizeDeliveryFeeConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const enabled =
    src.delivery_fee_enabled !== undefined
      ? Boolean(src.delivery_fee_enabled)
      : src.enabled !== undefined
        ? Boolean(src.enabled)
        : DEFAULT_DELIVERY_FEE_CONFIG.delivery_fee_enabled;

  const rawRadius = Number(src.free_delivery_radius_km ?? src.freeRadiusKm ?? DEFAULT_DELIVERY_FEE_CONFIG.free_delivery_radius_km);
  const freeRadiusKm = Number.isFinite(rawRadius) && rawRadius >= 0 ? Math.min(50, Number(rawRadius.toFixed(2))) : DEFAULT_DELIVERY_FEE_CONFIG.free_delivery_radius_km;

  const rawMode = String(src.delivery_fee_mode ?? src.mode ?? DEFAULT_DELIVERY_FEE_CONFIG.delivery_fee_mode).trim().toLowerCase();
  const mode = rawMode === 'flat' ? 'flat' : 'per_km';

  const rawRate = Number(src.delivery_rate_per_km ?? src.ratePerKm ?? DEFAULT_DELIVERY_FEE_CONFIG.delivery_rate_per_km);
  const ratePerKm = Number.isFinite(rawRate) && rawRate >= 0 ? Math.min(500, Number(rawRate.toFixed(2))) : DEFAULT_DELIVERY_FEE_CONFIG.delivery_rate_per_km;

  const rawFlat = Number(src.delivery_flat_fee ?? src.flatFee ?? DEFAULT_DELIVERY_FEE_CONFIG.delivery_flat_fee);
  const flatFee = Number.isFinite(rawFlat) && rawFlat >= 0 ? Math.min(1000, Number(rawFlat.toFixed(2))) : DEFAULT_DELIVERY_FEE_CONFIG.delivery_flat_fee;

  const rushEnabled = src.rush_order_enabled !== undefined
    ? Boolean(src.rush_order_enabled)
    : src.rushOrderEnabled !== undefined
      ? Boolean(src.rushOrderEnabled)
      : DEFAULT_DELIVERY_FEE_CONFIG.rush_order_enabled;
  const rawRushMode = String(src.rush_order_fee_mode ?? src.rushOrderFeeMode ?? DEFAULT_DELIVERY_FEE_CONFIG.rush_order_fee_mode).trim().toLowerCase();
  const rushFeeMode = rawRushMode === 'fixed' ? 'fixed' : 'percent';
  const rawRushPercent = Number(src.rush_order_percent ?? src.rushOrderPercent ?? DEFAULT_DELIVERY_FEE_CONFIG.rush_order_percent);
  const rushPercent = Number.isFinite(rawRushPercent) && rawRushPercent >= 0 ? Math.min(100, Number(rawRushPercent.toFixed(2))) : DEFAULT_DELIVERY_FEE_CONFIG.rush_order_percent;
  const rawRushFee = Number(src.rush_order_fee ?? src.rushOrderFee ?? DEFAULT_DELIVERY_FEE_CONFIG.rush_order_fee);
  const rushFee = Number.isFinite(rawRushFee) && rawRushFee >= 0 ? Math.min(1000, Number(rawRushFee.toFixed(2))) : 0;
  const rushPaused = Boolean(src.rush_temporarily_paused ?? src.rushTemporarilyPaused ?? false);
  const rushPauseReason = String(src.rush_pause_reason ?? src.rushPauseReason ?? '').trim().slice(0, 180);
  const rushPausedBy = String(src.rush_paused_by ?? src.rushPausedBy ?? '').trim().slice(0, 80);
  const rushNote = String(src.rush_order_note ?? src.rushOrderNote ?? DEFAULT_DELIVERY_FEE_CONFIG.rush_order_note).trim().slice(0, 240) || DEFAULT_DELIVERY_FEE_CONFIG.rush_order_note;

  return {
    delivery_fee_enabled: enabled,
    free_delivery_radius_km: freeRadiusKm,
    delivery_fee_mode: mode,
    delivery_rate_per_km: ratePerKm,
    delivery_flat_fee: flatFee,
    rush_order_enabled: rushEnabled,
    rush_order_fee_mode: rushFeeMode,
    rush_order_percent: rushPercent,
    rush_order_fee: rushFee,
    rush_temporarily_paused: rushPaused,
    rush_pause_reason: rushPauseReason,
    rush_paused_by: rushPausedBy,
    rush_order_note: rushNote,
    ...(src.max_service_radius_km != null && String(src.max_service_radius_km).trim() !== ''
      ? { max_service_radius_km: Number(src.max_service_radius_km) } : {})
  };
}

export function loadLocalDeliveryFeeConfig({ storage } = {}) {
  const store = getStorage(storage);
  if (!store || typeof store.getItem !== 'function') return { ...DEFAULT_DELIVERY_FEE_CONFIG };
  try {
    const raw = store.getItem(DELIVERY_FEE_STORAGE_KEY);
    return raw ? normalizeDeliveryFeeConfig(JSON.parse(raw)) : { ...DEFAULT_DELIVERY_FEE_CONFIG };
  } catch {
    return { ...DEFAULT_DELIVERY_FEE_CONFIG };
  }
}

export function saveLocalDeliveryFeeConfig(config, { storage } = {}) {
  const normalized = normalizeDeliveryFeeConfig(config);
  const store = getStorage(storage);
  if (store && typeof store.setItem === 'function') {
    try {
      store.setItem(DELIVERY_FEE_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore storage quota errors
    }
  }
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent(DELIVERY_FEE_EVENT, { detail: normalized }));
    } catch {
      // Non-browser environment
    }
  }
  return normalized;
}

export async function loadDeliveryFeeConfig({ storage } = {}) {
  const local = loadLocalDeliveryFeeConfig({ storage });
  if (!supabaseConfigured || !supabase) return local;
  try {
    const { data, error } = await supabase
      .from('business_settings')
      .select('setting_value')
      .eq('setting_key', DELIVERY_FEE_SETTINGS_KEY)
      .maybeSingle();
    if (error || !data?.setting_value) return local;
    const normalized = normalizeDeliveryFeeConfig(data.setting_value);
    saveLocalDeliveryFeeConfig(normalized, { storage });
    return normalized;
  } catch {
    return local;
  }
}

export async function saveDeliveryFeeConfig(config, { actorName = 'Admin', storage } = {}) {
  const normalized = normalizeDeliveryFeeConfig(config);
  let persistedToSupabase = false;
  if (supabaseConfigured && supabase) {
    if (!Number.isFinite(normalized.max_service_radius_km) || normalized.max_service_radius_km < normalized.free_delivery_radius_km || normalized.max_service_radius_km > 100) {
      throw new Error('Enter the approved maximum delivery radius and confirm the station pin.');
    }
    const { data, error } = await supabase.rpc('save_owner_station_settings', {
      p_key: DELIVERY_FEE_SETTINGS_KEY, p_value: normalized
    });
    if (error || !data?.setting_key) throw new Error(error?.message || 'The server did not acknowledge the delivery tariff.');
    persistedToSupabase = true;
  }
  saveLocalDeliveryFeeConfig(normalized, { storage });

  try {
    await recordAuditEvent({
      category: 'Settings',
      action: 'update_delivery_fee_config',
      entityType: 'business_settings',
      entityId: DELIVERY_FEE_SETTINGS_KEY,
      description: normalized.delivery_fee_enabled
        ? `Delivery fee enabled: Free within ${normalized.free_delivery_radius_km} km, outside zone ${
            normalized.delivery_fee_mode === 'flat'
              ? `₱${normalized.delivery_flat_fee} flat`
              : `₱${normalized.delivery_rate_per_km}/excess km`
          }`
        : 'Delivery fee disabled — all deliveries set to Free Delivery (₱0)',
      actorName,
      actorRole: 'owner',
      details: normalized
    });
  } catch {
    // Non-blocking audit log
  }

  return { config: normalized, persistedToSupabase };
}

/**
 * Manager operational control (REV-04): allows Manager to temporarily pause or resume
 * Rush Order availability during high load without modifying Admin's pricing policy.
 */
export async function setManagerRushAvailability(
  paused,
  { reason = '', actorName = 'Manager', storage } = {}
) {
  const current = loadLocalDeliveryFeeConfig({ storage });
  const updated = normalizeDeliveryFeeConfig({
    ...current,
    rush_temporarily_paused: Boolean(paused),
    rush_pause_reason: paused ? String(reason || 'Temporarily paused due to high station/rider load.').trim().slice(0, 180) : '',
    rush_paused_by: paused ? String(actorName || 'Manager').trim().slice(0, 80) : ''
  });

  let persistedToSupabase = false;
  if (supabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase.rpc('set_manager_rush_availability', {
        p_paused: updated.rush_temporarily_paused,
        p_reason: updated.rush_pause_reason
      });
      if (!error && data) persistedToSupabase = true;
    } catch {
      // Pending migration — local override remains active until DB RPC is installed
    }
  }

  saveLocalDeliveryFeeConfig(updated, { storage });
  try {
    await recordAuditEvent({
      category: 'Operations',
      action: paused ? 'manager_pause_rush_orders' : 'manager_resume_rush_orders',
      entityType: 'business_settings',
      entityId: DELIVERY_FEE_SETTINGS_KEY,
      description: paused
        ? `Manager temporarily paused Rush Orders (${updated.rush_pause_reason})`
        : 'Manager resumed Rush Order availability',
      actorName,
      actorRole: 'manager',
      details: { paused: updated.rush_temporarily_paused, reason: updated.rush_pause_reason }
    });
  } catch {
    // Non-blocking audit
  }

  return { config: updated, persistedToSupabase };
}

export function subscribeDeliveryFeeConfig(onChange) {
  if (typeof window === 'undefined') return () => {};
  const onEvent = () => onChange(loadLocalDeliveryFeeConfig());
  const onStorage = (e) => {
    if (!e || e.key === DELIVERY_FEE_STORAGE_KEY) onChange(loadLocalDeliveryFeeConfig());
  };
  window.addEventListener(DELIVERY_FEE_EVENT, onEvent);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(DELIVERY_FEE_EVENT, onEvent);
    window.removeEventListener('storage', onStorage);
  };
}

export function computeAutoDeliveryFee({
  isDeliveryOrder = true,
  locationType = 'other',
  address = '',
  barangay = '',
  latitude = null,
  longitude = null,
  station = null,
  config = null
} = {}) {
  const cfg = normalizeDeliveryFeeConfig(config || loadLocalDeliveryFeeConfig());
  if (!isDeliveryOrder) {
    return {
      fee: 0,
      distanceKm: null,
      excessKm: 0,
      isFree: true,
      needsPin: false,
      mode: cfg.delivery_fee_mode,
      feeEnabled: cfg.delivery_fee_enabled,
      freeRadiusKm: cfg.free_delivery_radius_km,
      zoneLabel: 'Station Pickup',
      breakdown: 'Station pickup — Free (₱0)'
    };
  }

  const activeStation = station || getActiveStationLocation();
  const pinnedCoords = normalizeCoordinate(latitude, longitude);
  const distanceKm = pinnedCoords ? haversineDistanceKm(activeStation, pinnedCoords) : null;

  // 1. Admin toggled Delivery Fee OFF -> all deliveries are Free Delivery (₱0)
  if (!cfg.delivery_fee_enabled) {
    return {
      fee: 0,
      distanceKm,
      excessKm: 0,
      isFree: true,
      needsPin: false,
      mode: cfg.delivery_fee_mode,
      feeEnabled: false,
      freeRadiusKm: cfg.free_delivery_radius_km,
      zoneLabel: 'Free Delivery (Station Promo)',
      breakdown: distanceKm != null
        ? `Free delivery active (${distanceKm.toFixed(2)} km from station) — ₱0`
        : 'Free delivery active for all areas — ₱0'
    };
  }

  const cleanType = String(locationType || 'other').trim().toLowerCase();
  const addressText = `${address || ''} ${barangay || ''}`.trim();
  const isImmediateFreeZone =
    cleanType === 'milan' ||
    cleanType === 'ayala' ||
    IMMEDIATE_FREE_ZONE_PATTERN.test(addressText);

  // 2. Immediate free zone (Milan Residenze / Trees Residences / Ayala Fairview)
  //    or pinned coordinates within configured free delivery radius
  if (isImmediateFreeZone && (distanceKm === null || distanceKm <= Math.max(cfg.free_delivery_radius_km, 1.5))) {
    return {
      fee: 0,
      distanceKm,
      excessKm: 0,
      isFree: true,
      needsPin: false,
      mode: cfg.delivery_fee_mode,
      feeEnabled: true,
      freeRadiusKm: cfg.free_delivery_radius_km,
      zoneLabel: 'Free Delivery Zone (Milan / Trees / Ayala Fairview)',
      breakdown: distanceKm != null
        ? `${distanceKm.toFixed(2)} km from AquaBest Milan Residenze (inside free zone) — ₱0`
        : 'Immediate station zone (Milan Residenze / Ayala Fairview) — Free Delivery (₱0)'
    };
  }

  if (distanceKm !== null && distanceKm <= cfg.free_delivery_radius_km) {
    return {
      fee: 0,
      distanceKm,
      excessKm: 0,
      isFree: true,
      needsPin: false,
      mode: cfg.delivery_fee_mode,
      feeEnabled: true,
      freeRadiusKm: cfg.free_delivery_radius_km,
      zoneLabel: 'Within Free Delivery Radius',
      breakdown: `${distanceKm.toFixed(2)} km from station (within ${cfg.free_delivery_radius_km} km free radius) — Free Delivery (₱0)`
    };
  }

  // 3. Outside immediate zone & no map pin dropped yet
  if (distanceKm === null) {
    return {
      fee: 0,
      distanceKm: null,
      excessKm: 0,
      isFree: true,
      needsPin: true,
      mode: cfg.delivery_fee_mode,
      feeEnabled: true,
      freeRadiusKm: cfg.free_delivery_radius_km,
      zoneLabel: 'Pin Location to Calculate Delivery Fee',
      breakdown: `Free within ${cfg.free_delivery_radius_km} km of Milan Residenze. Pin your location on the map above to calculate exact distance & delivery fee.`
    };
  }

  // 4. Pinned beyond free delivery radius -> apply configured Flat or Per-Km fee
  const excessKm = Number(Math.max(0, distanceKm - cfg.free_delivery_radius_km).toFixed(2));
  if (cfg.delivery_fee_mode === 'flat') {
    const fee = Math.max(0, Math.round(cfg.delivery_flat_fee));
    return {
      fee,
      distanceKm,
      excessKm,
      isFree: fee === 0,
      needsPin: false,
      mode: 'flat',
      feeEnabled: true,
      freeRadiusKm: cfg.free_delivery_radius_km,
      zoneLabel: 'Outside Free Delivery Zone (Flat Rate)',
      breakdown: `${distanceKm.toFixed(2)} km from station (beyond ${cfg.free_delivery_radius_km} km free radius) · Flat fee: ₱${fee.toFixed(2)}`
    };
  }

  const billableKm = Math.max(1, Math.ceil(excessKm));
  const rate = Math.max(0, Math.round(cfg.delivery_rate_per_km));
  const fee = Math.round(billableKm * rate);
  return {
    fee,
    distanceKm,
    excessKm,
    billableKm,
    isFree: fee === 0,
    needsPin: false,
    mode: 'per_km',
    feeEnabled: true,
    freeRadiusKm: cfg.free_delivery_radius_km,
    zoneLabel: 'Outside Free Delivery Radius (Distance Rate)',
    breakdown: `${distanceKm.toFixed(2)} km from station (${excessKm.toFixed(2)} km beyond ${cfg.free_delivery_radius_km} km free radius · ${billableKm} km × ₱${rate}/km) = ₱${fee.toFixed(2)}`
  };
}
