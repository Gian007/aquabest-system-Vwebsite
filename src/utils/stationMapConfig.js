// AquaBest Station Map Configuration, Coordinate Helpers, Nominatim Auto-Lookup & OSRM Routing
// Default station anchor: Milan Residenze Fairview, 628 Quirino Highway cor. Maligaya Drive, Quezon City 1118.

export const AQUABEST_STATION = Object.freeze({
  name: 'AquaBest Station — Milan Residenze Fairview',
  subtitle: '628 Quirino Hwy, cor. Maligaya Dr, Fairview, Quezon City 1118',
  address: '628 Quirino Highway, corner Maligaya Drive, Fairview, Quezon City, 1118 Metro Manila',
  latitude: 14.7327,
  longitude: 121.0598
});

export const STATION_LOCATION_STORAGE_KEY = 'aquabest-station-location-v1';
export const STATION_LOCATION_EVENT = 'aquabest-station-location-changed';
export const GEOCODE_CACHE_KEY = 'aquabest-nominatim-geocode-cache-v1';
const memoryGeocodeCache = new Map();

export function normalizeStationLocation(input = {}) {
  const coords = normalizeCoordinate(input?.latitude, input?.longitude);
  const address = String(input?.address || '').trim() || AQUABEST_STATION.address;
  const name = String(input?.name || '').trim() || AQUABEST_STATION.name;
  const subtitle = String(input?.subtitle || '').trim() || address;
  return {
    name,
    subtitle,
    address,
    latitude: coords ? coords.latitude : AQUABEST_STATION.latitude,
    longitude: coords ? coords.longitude : AQUABEST_STATION.longitude
  };
}

export function getActiveStationLocation() {
  const storage = typeof globalThis !== 'undefined' ? globalThis.localStorage : null;
  if (!storage || typeof storage.getItem !== 'function') return { ...AQUABEST_STATION };
  try {
    const raw = storage.getItem(STATION_LOCATION_STORAGE_KEY);
    if (!raw) return { ...AQUABEST_STATION };
    const parsed = JSON.parse(raw);
    return normalizeStationLocation(parsed);
  } catch {
    return { ...AQUABEST_STATION };
  }
}

export function saveLocalStationLocation(location) {
  const normalized = normalizeStationLocation(location);
  const storage = typeof globalThis !== 'undefined' ? globalThis.localStorage : null;
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(STATION_LOCATION_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore quota errors
    }
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(new CustomEvent(STATION_LOCATION_EVENT, { detail: normalized }));
    } catch {
      // Ignore event errors
    }
  }
  return normalized;
}

export function clearLocalStationLocation() {
  const storage = typeof globalThis !== 'undefined' ? globalThis.localStorage : null;
  if (storage && typeof storage.removeItem === 'function') {
    try {
      storage.removeItem(STATION_LOCATION_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(new CustomEvent(STATION_LOCATION_EVENT, { detail: { ...AQUABEST_STATION } }));
    } catch {
      // Ignore event errors
    }
  }
  return { ...AQUABEST_STATION };
}

export function normalizeCoordinate(latitude, longitude) {
  if (
    latitude === null ||
    latitude === undefined ||
    latitude === '' ||
    longitude === null ||
    longitude === undefined ||
    longitude === ''
  ) {
    return null;
  }
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return null;
  return {
    latitude: Number(lat.toFixed(6)),
    longitude: Number(lng.toFixed(6))
  };
}

export function extractOrderCoordinates(order) {
  if (!order || typeof order !== 'object') return null;
  return (
    normalizeCoordinate(order.latitude, order.longitude) ||
    normalizeCoordinate(order.delivery_latitude, order.delivery_longitude) ||
    normalizeCoordinate(order.lat, order.lng) ||
    normalizeCoordinate(order.location?.latitude, order.location?.longitude) ||
    normalizeCoordinate(order.location?.lat, order.location?.lng) ||
    normalizeCoordinate(order.address?.latitude, order.address?.longitude) ||
    null
  );
}

export function haversineDistanceKm(origin, destination) {
  const a = normalizeCoordinate(origin?.latitude, origin?.longitude);
  const b = normalizeCoordinate(destination?.latitude, destination?.longitude);
  if (!a || !b) return null;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return Number((2 * R * Math.asin(Math.min(1, Math.sqrt(h)))).toFixed(2));
}

export function formatCoordsLabel(coords) {
  const c = normalizeCoordinate(coords?.latitude, coords?.longitude);
  if (!c) return '';
  return `${c.latitude.toFixed(5)}, ${c.longitude.toFixed(5)}`;
}

export function formatDistanceLabel(distanceKm) {
  if (distanceKm === null || distanceKm === undefined || !Number.isFinite(Number(distanceKm))) return '';
  const km = Number(distanceKm);
  if (km < 1) return `${Math.max(50, Math.round(km * 1000))} m`;
  return `${km.toFixed(km < 10 ? 1 : 0)} km`;
}

export function buildGoogleMapsDirectionsUrl({
  destination = null,
  origin = null,
  address = ''
} = {}) {
  const activeStation = getActiveStationLocation();
  const dest = normalizeCoordinate(destination?.latitude, destination?.longitude);
  const orig = normalizeCoordinate(origin?.latitude, origin?.longitude) || activeStation;
  if (dest) {
    return `https://www.google.com/maps/dir/?api=1&origin=${orig.latitude},${orig.longitude}&destination=${dest.latitude},${dest.longitude}&travelmode=driving`;
  }
  const cleanAddress = String(address || '').trim();
  if (cleanAddress) {
    const contextual = /quezon city|metro manila|philippines/i.test(cleanAddress)
      ? cleanAddress
      : `${cleanAddress}, Quezon City, Metro Manila`;
    return `https://www.google.com/maps/dir/?api=1&origin=${orig.latitude},${orig.longitude}&destination=${encodeURIComponent(contextual)}&travelmode=driving`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${orig.latitude},${orig.longitude}`;
}

function readPersistentGeocodeCache() {
  const storage = typeof globalThis !== 'undefined' ? globalThis.localStorage : null;
  if (!storage || typeof storage.getItem !== 'function') return {};
  try {
    const raw = storage.getItem(GEOCODE_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writePersistentGeocodeCache(cacheObj) {
  const storage = typeof globalThis !== 'undefined' ? globalThis.localStorage : null;
  if (!storage || typeof storage.setItem !== 'function') return;
  try {
    const entries = Object.entries(cacheObj).slice(-120);
    storage.setItem(GEOCODE_CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearGeocodeCache() {
  memoryGeocodeCache.clear();
  const storage = typeof globalThis !== 'undefined' ? globalThis.localStorage : null;
  if (storage && typeof storage.removeItem === 'function') {
    try {
      storage.removeItem(GEOCODE_CACHE_KEY);
    } catch {
      // Ignore storage errors
    }
  }
}

export function buildNominatimQueryCandidates(rawAddress) {
  const cleaned = String(rawAddress || '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || /^station pickup$/i.test(cleaned)) return [];

  const withContext = (text) => {
    const base = text.replace(/,\s*qc\b/gi, ', Quezon City').replace(/\s+/g, ' ').trim();
    if (/metro manila/i.test(base)) return base;
    if (/quezon city/i.test(base)) return `${base}, Metro Manila`;
    return `${base}, Quezon City, Metro Manila`;
  };

  const candidates = [withContext(cleaned)];

  // Strip specific unit/tower/floor/block/lot prefixes so OSM finds condo/subdivision landmarks cleanly
  const simplified = cleaned
    .replace(/^(?:(?:g\/f|gf|unit|rm|room|tower|bldg|building|phase|blk|block|lot)\s*[a-z0-9-]*[\s,/-]*)+/i, '')
    .trim();
  if (simplified && simplified.toLowerCase() !== cleaned.toLowerCase() && simplified.length >= 4) {
    candidates.push(withContext(simplified));
  }

  // Fallback to comma-separated tail (e.g., "Trees Residences, Fairview")
  const parts = cleaned.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const tail = parts.slice(1).join(', ');
    if (tail.length >= 4) candidates.push(withContext(tail));
  }

  return [...new Set(candidates)];
}

export async function geocodeAddressNominatim(address, { signal, timeoutMs = 5500 } = {}) {
  const cleanKey = String(address || '').trim().toLowerCase();
  if (!cleanKey || /^station pickup$/i.test(cleanKey)) return null;

  if (memoryGeocodeCache.has(cleanKey)) {
    const cached = memoryGeocodeCache.get(cleanKey);
    return cached ? { ...cached, source: 'cache' } : null;
  }

  const persistent = readPersistentGeocodeCache();
  if (persistent[cleanKey]) {
    const norm = normalizeCoordinate(persistent[cleanKey].latitude, persistent[cleanKey].longitude);
    if (norm) {
      const hit = { ...norm, displayName: persistent[cleanKey].displayName || address, source: 'cache' };
      memoryGeocodeCache.set(cleanKey, hit);
      return hit;
    }
  }

  if (typeof fetch !== 'function') return null;

  const queries = buildNominatimQueryCandidates(address);
  if (!queries.length) return null;

  for (const query of queries) {
    if (signal?.aborted) return null;
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=ph&q=${encodeURIComponent(query)}`;
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json' }
      });
      if (!res.ok) continue;
      const rows = await res.json();
      const first = Array.isArray(rows) ? rows[0] : null;
      const norm = normalizeCoordinate(first?.lat, first?.lon);
      if (norm) {
        const result = {
          ...norm,
          displayName: String(first.display_name || query),
          source: 'nominatim'
        };
        memoryGeocodeCache.set(cleanKey, result);
        writePersistentGeocodeCache({ ...persistent, [cleanKey]: result });
        return result;
      }
    } catch {
      // Try next simplified candidate or fail gracefully
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    }
  }

  return null;
}

export async function fetchOsrmDrivingRoute(origin, destination, { signal, timeoutMs = 6000 } = {}) {
  const orig = normalizeCoordinate(origin?.latitude, origin?.longitude) || getActiveStationLocation();
  const dest = normalizeCoordinate(destination?.latitude, destination?.longitude);
  if (!dest) return null;

  const straightKm = haversineDistanceKm(orig, dest) ?? 0;
  const fallback = {
    coordinates: [
      [orig.latitude, orig.longitude],
      [dest.latitude, dest.longitude]
    ],
    distanceKm: straightKm,
    durationMin: Math.max(2, Math.round((straightKm / 22) * 60) + 1),
    source: 'fallback'
  };

  if (typeof fetch !== 'function') return fallback;

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) return fallback;
    signal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const url =
      `https://router.project-osrm.org/route/v1/driving/` +
      `${orig.longitude},${orig.latitude};${dest.longitude},${dest.latitude}` +
      `?overview=full&geometries=geojson`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return fallback;
    const data = await res.json();
    const route = data?.routes?.[0];
    const geoCoords = route?.geometry?.coordinates;
    if (!Array.isArray(geoCoords) || geoCoords.length < 2) return fallback;

    const latLngs = geoCoords
      .filter((pair) => Array.isArray(pair) && pair.length >= 2)
      .map(([lng, lat]) => [Number(lat), Number(lng)]);

    return {
      coordinates: latLngs.length >= 2 ? latLngs : fallback.coordinates,
      distanceKm: Number(((Number(route.distance) || 0) / 1000).toFixed(2)),
      durationMin: Math.max(1, Math.round((Number(route.duration) || 0) / 60)),
      source: 'osrm'
    };
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

export const LOCATION_TYPE_OPTIONS = Object.freeze([
  { id: 'milan', label: 'Milan Residence', description: 'Tower, Floor & Unit Number' },
  { id: 'ayala', label: 'Ayala Commercial', description: 'Establishment, Building & Unit/Shop' },
  { id: 'other', label: 'Other Location', description: 'Full residential or commercial address' }
]);

export function formatStructuredAddress(input = {}) {
  const locationType = ['milan', 'ayala', 'other'].includes(input.locationType) ? input.locationType : 'other';
  const tower = String(input.tower || '').trim();
  const floorNo = String(input.floorNo || '').trim();
  const unitNo = String(input.unitNo || '').trim();
  const businessName = String(input.businessName || '').trim();
  const buildingArea = String(input.buildingArea || '').trim();
  const deliveryInstructions = String(input.deliveryInstructions || '').trim();
  const rawStreet = String(input.street || '').trim();
  const rawBarangay = String(input.barangay || '').trim();
  const rawCity = String(input.city || 'Quezon City').trim() || 'Quezon City';
  const rawLandmark = String(input.landmark || '').trim();
  const rawLabel = String(input.gallonLabel || '').trim();

  if (locationType === 'milan') {
    const parts = [
      tower ? (/\btower\b/i.test(tower) ? tower : `Tower ${tower}`) : '',
      floorNo ? (/\bfloor|flr\b/i.test(floorNo) ? floorNo : `Floor ${floorNo}`) : '',
      unitNo ? (/\bunit\b/i.test(unitNo) ? unitNo : `Unit ${unitNo}`) : ''
    ].filter(Boolean);
    const street = parts.length ? `${parts.join(', ')}, Milan Residenze` : rawStreet;
    const cleanTowerCode = tower.replace(/^tower\s*/i, '').trim();
    const cleanUnitCode = unitNo.replace(/^unit\s*/i, '').trim();
    const suggestedLabel =
      cleanTowerCode && cleanUnitCode ? `T${cleanTowerCode}-${cleanUnitCode}` : cleanUnitCode || rawLabel;
    return {
      locationType: 'milan',
      tower,
      floorNo,
      unitNo,
      businessName: '',
      buildingArea: '',
      deliveryInstructions: '',
      street,
      barangay: rawBarangay || 'Fairview',
      city: rawCity || 'Quezon City',
      landmark: rawLandmark || 'Milan Residenze Fairview',
      gallonLabel: rawLabel || suggestedLabel
    };
  }

  if (locationType === 'ayala') {
    const parts = [
      businessName,
      buildingArea,
      unitNo ? (/\b(unit|shop|stall|suite|space)\b/i.test(unitNo) ? unitNo : `Unit ${unitNo}`) : ''
    ].filter(Boolean);
    const street = parts.length ? `${parts.join(', ')}, Ayala Fairview` : rawStreet;
    const suggestedLabel = businessName ? `Ayala — ${businessName}`.slice(0, 40) : rawLabel;
    return {
      locationType: 'ayala',
      tower: '',
      floorNo: '',
      unitNo,
      businessName,
      buildingArea,
      deliveryInstructions,
      street,
      barangay: rawBarangay || 'Fairview',
      city: rawCity || 'Quezon City',
      landmark: deliveryInstructions || rawLandmark || 'Ayala Fairview Terraces',
      gallonLabel: rawLabel || suggestedLabel
    };
  }

  return {
    locationType: 'other',
    tower: '',
    floorNo: '',
    unitNo: '',
    businessName: '',
    buildingArea: '',
    deliveryInstructions: '',
    street: rawStreet,
    barangay: rawBarangay,
    city: rawCity,
    landmark: rawLandmark,
    gallonLabel: rawLabel
  };
}

export function validateStructuredAddress(input = {}) {
  const locationType = ['milan', 'ayala', 'other'].includes(input.locationType) ? input.locationType : 'other';
  if (locationType === 'milan') {
    if (!String(input.tower || '').trim()) return 'Enter your Milan Residence Tower.';
    if (!String(input.floorNo || '').trim()) return 'Enter your Milan Residence Floor.';
    if (!String(input.unitNo || '').trim()) return 'Enter your Milan Residence Unit Number.';
    return '';
  }
  if (locationType === 'ayala') {
    if (!String(input.businessName || '').trim()) return 'Enter your Business / Establishment Name.';
    if (!String(input.buildingArea || '').trim()) return 'Enter your Building / Area in Ayala.';
    if (!String(input.unitNo || '').trim()) return 'Enter your Unit / Shop number.';
    return '';
  }
  if (!String(input.street || '').trim()) return 'Enter your house/unit and street address.';
  if (!String(input.barangay || '').trim()) return 'Enter your barangay or subdivision.';
  return '';
}

export async function reverseGeocodeNominatim(latitude, longitude, { signal, timeoutMs = 5500 } = {}) {
  const coords = normalizeCoordinate(latitude, longitude);
  if (!coords || typeof fetch !== 'function') return null;

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) return null;
    signal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&lat=${coords.latitude}&lon=${coords.longitude}`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) return null;
    const data = await res.json();
    const addr = data?.address || {};
    const streetParts = [
      addr.house_number,
      addr.building || addr.amenity || addr.shop,
      addr.road || addr.residential || addr.pedestrian
    ].filter(Boolean);
    const street = streetParts.join(' ').trim() || String(data?.name || '').trim();
    const barangay = String(
      addr.suburb || addr.quarter || addr.neighbourhood || addr.village || ''
    ).trim();
    const city = String(addr.city || addr.town || addr.municipality || 'Quezon City').trim();
    const landmark = String(addr.amenity || addr.building || addr.commercial || '').trim();
    return {
      latitude: coords.latitude,
      longitude: coords.longitude,
      street,
      barangay,
      city,
      landmark,
      displayName: String(data?.display_name || '').trim()
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}
