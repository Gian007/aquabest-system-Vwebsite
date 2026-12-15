// AquaBest Centralized Admin-Configurable Delivery Locations, Towers & Floors Service (REV-03)
// Persists Milan Residence towers + per-tower floor options and Ayala Commercial buildings + floor options
// in Supabase `public.business_settings` (`setting_key = 'delivery_locations_config'`) with localStorage sync.
// Shared identically across Customer Checkout, Registration, Saved Addresses, and POS Delivery orders.
// NOTE: Default starter towers/floors below are Admin-configurable templates and should be confirmed by Admin
// in Business Settings to match the station's exact active buildings without changing source code.

import { supabase, supabaseConfigured } from './supabaseClient.js';
import { recordAuditEvent } from './auditLogService.js';

export const DELIVERY_LOCATIONS_SETTING_KEY = 'delivery_locations_config';
export const DELIVERY_LOCATIONS_STORAGE_KEY = 'aquabest-delivery-locations-config-v1';
export const DELIVERY_LOCATIONS_EVENT = 'aquabest:deliveryLocationsConfigUpdated';

export function buildFloorRangeList(minFloor = 1, maxFloor = 15, { includeGround = true, includeMezzanine = false, includePenthouse = false, includeNotApplicable = false } = {}) {
  const floors = [];
  if (includeGround) floors.push('Ground Floor (GF)');
  if (includeMezzanine) floors.push('Mezzanine (MZ)');
  const start = Math.max(includeGround ? 2 : 1, Math.min(80, Number(minFloor) || 2));
  const end = Math.max(start, Math.min(80, Number(maxFloor) || start));
  for (let n = start; n <= end; n += 1) {
    const mod100 = n % 100;
    const suffix = mod100 >= 11 && mod100 <= 13 ? 'th' : n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th';
    floors.push(`${n}${suffix} Floor (${n}F)`);
  }
  if (includePenthouse) floors.push('Penthouse (PH)');
  if (includeNotApplicable) floors.push('Not Applicable (N/A)');
  return floors;
}

const DEFAULT_MILAN_FLOORS = Object.freeze(
  buildFloorRangeList(2, 12, { includeGround: true, includePenthouse: false })
);

const DEFAULT_AYALA_FLOORS = Object.freeze([
  'Lower Ground Floor (LGF)',
  'Ground Floor (GF)',
  'Upper Ground Floor (UGF)',
  '2nd Floor (2F)',
  '3rd Floor (3F)',
  '4th Floor (4F)',
  'Not Applicable (N/A)'
]);

export const DEFAULT_DELIVERY_LOCATIONS_CONFIG = Object.freeze({
  configurationNote: 'Starter tower/floor presets — Admin should verify exact building towers and floor levels in Business Settings.',
  milanTowers: [
    { id: 'milan-t1', name: 'Tower 1', floors: [...DEFAULT_MILAN_FLOORS], active: true },
    { id: 'milan-t2', name: 'Tower 2', floors: [...DEFAULT_MILAN_FLOORS], active: true },
    { id: 'milan-t3', name: 'Tower 3', floors: [...DEFAULT_MILAN_FLOORS], active: true },
    { id: 'milan-t4', name: 'Tower 4', floors: [...DEFAULT_MILAN_FLOORS], active: true },
    { id: 'milan-t9', name: 'Tower 9', floors: [...DEFAULT_MILAN_FLOORS], active: true },
    { id: 'milan-t10', name: 'Tower 10', floors: [...DEFAULT_MILAN_FLOORS], active: true }
  ],
  ayalaBuildings: [
    {
      id: 'ayala-terraces',
      name: 'Ayala Fairview Terraces',
      floors: [...DEFAULT_AYALA_FLOORS],
      active: true
    },
    {
      id: 'ayala-commercial-strip',
      name: 'Ayala Commercial / Strip Area',
      floors: ['Ground Floor (GF)', '2nd Floor (2F)', 'Not Applicable (N/A)'],
      active: true
    }
  ]
});

function sanitizeFloorList(floors, fallback) {
  if (!Array.isArray(floors)) return [...fallback];
  const seen = new Set();
  const clean = [];
  for (const entry of floors) {
    const label = String(entry || '').trim().slice(0, 48);
    if (label && !seen.has(label.toLowerCase())) {
      seen.add(label.toLowerCase());
      clean.push(label);
    }
  }
  return clean.length ? clean : [...fallback];
}

function sanitizeTowerEntry(item, idx, fallbackFloors) {
  const name = String(item?.name || '').trim().slice(0, 60);
  if (!name) return null;
  const id = String(item?.id || `loc-${idx}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`).slice(0, 64);
  return {
    id,
    name,
    floors: sanitizeFloorList(item?.floors, fallbackFloors),
    active: item?.active !== false
  };
}

export function normalizeDeliveryLocationsConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawMilan = Array.isArray(src.milanTowers) ? src.milanTowers : DEFAULT_DELIVERY_LOCATIONS_CONFIG.milanTowers;
  const milanTowers = rawMilan
    .map((item, idx) => sanitizeTowerEntry(item, idx, DEFAULT_MILAN_FLOORS))
    .filter(Boolean);

  const rawAyala = Array.isArray(src.ayalaBuildings) ? src.ayalaBuildings : DEFAULT_DELIVERY_LOCATIONS_CONFIG.ayalaBuildings;
  const ayalaBuildings = rawAyala
    .map((item, idx) => sanitizeTowerEntry(item, idx, DEFAULT_AYALA_FLOORS))
    .filter(Boolean);

  return {
    configurationNote: String(src.configurationNote || DEFAULT_DELIVERY_LOCATIONS_CONFIG.configurationNote).trim().slice(0, 240),
    milanTowers: milanTowers.length ? milanTowers : DEFAULT_DELIVERY_LOCATIONS_CONFIG.milanTowers.map((t) => ({ ...t, floors: [...t.floors] })),
    ayalaBuildings: ayalaBuildings.length ? ayalaBuildings : DEFAULT_DELIVERY_LOCATIONS_CONFIG.ayalaBuildings.map((b) => ({ ...b, floors: [...b.floors] }))
  };
}

function getStorage(customStorage) {
  if (customStorage !== undefined) return customStorage;
  return typeof window !== 'undefined' ? window.localStorage : null;
}

export function loadLocalDeliveryLocationsConfig({ storage } = {}) {
  const store = getStorage(storage);
  if (!store || typeof store.getItem !== 'function') return normalizeDeliveryLocationsConfig();
  try {
    const raw = store.getItem(DELIVERY_LOCATIONS_STORAGE_KEY);
    return raw ? normalizeDeliveryLocationsConfig(JSON.parse(raw)) : normalizeDeliveryLocationsConfig();
  } catch {
    return normalizeDeliveryLocationsConfig();
  }
}

export function saveLocalDeliveryLocationsConfig(config, { storage } = {}) {
  const normalized = normalizeDeliveryLocationsConfig(config);
  const store = getStorage(storage);
  if (store && typeof store.setItem === 'function') {
    try {
      store.setItem(DELIVERY_LOCATIONS_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore quota errors
    }
  }
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent(DELIVERY_LOCATIONS_EVENT, { detail: normalized }));
    } catch {
      // Ignore non-browser dispatch
    }
  }
  return normalized;
}

export async function loadDeliveryLocationsConfig({ storage } = {}) {
  const local = loadLocalDeliveryLocationsConfig({ storage });
  if (!supabaseConfigured || !supabase) return local;
  try {
    const { data, error } = await supabase
      .from('business_settings')
      .select('setting_value')
      .eq('setting_key', DELIVERY_LOCATIONS_SETTING_KEY)
      .maybeSingle();
    if (error || !data?.setting_value) return local;
    const normalized = normalizeDeliveryLocationsConfig(data.setting_value);
    saveLocalDeliveryLocationsConfig(normalized, { storage });
    return normalized;
  } catch {
    return local;
  }
}

export async function saveDeliveryLocationsConfig(config, { actorName = 'Admin', storage } = {}) {
  const normalized = normalizeDeliveryLocationsConfig(config);
  let persistedToSupabase = false;
  if (supabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase.rpc('save_owner_station_settings', {
        p_key: DELIVERY_LOCATIONS_SETTING_KEY,
        p_value: normalized
      });
      if (!error && data?.setting_key) persistedToSupabase = true;
    } catch {
      // Fall back to local cache when RPC is unavailable in demo/unmigrated DB
    }
  }
  saveLocalDeliveryLocationsConfig(normalized, { storage });

  try {
    await recordAuditEvent({
      category: 'Settings',
      action: 'update_delivery_locations_config',
      entityType: 'business_settings',
      entityId: DELIVERY_LOCATIONS_SETTING_KEY,
      description: `Updated delivery location towers & floors (${normalized.milanTowers.filter((t) => t.active).length} active Milan towers, ${normalized.ayalaBuildings.filter((b) => b.active).length} active Ayala buildings)`,
      actorName,
      actorRole: 'owner',
      details: {
        milanCount: normalized.milanTowers.length,
        ayalaCount: normalized.ayalaBuildings.length
      }
    });
  } catch {
    // Non-blocking audit log
  }

  return { config: normalized, persistedToSupabase };
}

export function subscribeDeliveryLocationsConfig(onChange) {
  if (typeof window === 'undefined' || typeof onChange !== 'function') return () => {};
  const sync = () => onChange(loadLocalDeliveryLocationsConfig());
  const onStorage = (e) => {
    if (!e || e.key === DELIVERY_LOCATIONS_STORAGE_KEY) sync();
  };
  window.addEventListener(DELIVERY_LOCATIONS_EVENT, sync);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(DELIVERY_LOCATIONS_EVENT, sync);
    window.removeEventListener('storage', onStorage);
  };
}

export function getActiveMilanTowers(config = null) {
  const cfg = normalizeDeliveryLocationsConfig(config || loadLocalDeliveryLocationsConfig());
  return cfg.milanTowers.filter((t) => t.active !== false);
}

export function getFloorsForMilanTower(towerName, config = null) {
  const cfg = normalizeDeliveryLocationsConfig(config || loadLocalDeliveryLocationsConfig());
  const clean = String(towerName || '').trim().toLowerCase();
  if (!clean) return [];
  const matched = cfg.milanTowers.find((t) => t.name.toLowerCase() === clean);
  return matched ? [...matched.floors] : [...DEFAULT_MILAN_FLOORS];
}

export function getActiveAyalaBuildings(config = null) {
  const cfg = normalizeDeliveryLocationsConfig(config || loadLocalDeliveryLocationsConfig());
  return cfg.ayalaBuildings.filter((b) => b.active !== false);
}

export function getFloorsForAyalaBuilding(buildingName, config = null) {
  const cfg = normalizeDeliveryLocationsConfig(config || loadLocalDeliveryLocationsConfig());
  const clean = String(buildingName || '').trim().toLowerCase();
  if (!clean) return [...DEFAULT_AYALA_FLOORS];
  const matched = cfg.ayalaBuildings.find((b) => b.name.toLowerCase() === clean);
  return matched ? [...matched.floors] : [...DEFAULT_AYALA_FLOORS];
}
