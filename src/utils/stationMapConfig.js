// AquaBest Station Map Configuration, Coordinate Helpers & OSRM Routing
// Shared across Customer self-pinning flow and Business delivery/order map modals.

export const AQUABEST_STATION = Object.freeze({
  name: 'AquaBest Water Refilling Station',
  subtitle: 'Milan Residenze · Fairview, Quezon City',
  address: 'Milan Residenze, Fairview, Quezon City, Metro Manila',
  latitude: 14.7258,
  longitude: 121.0598
});

export function normalizeCoordinate(latitude, longitude) {
  if (latitude === null || latitude === undefined || latitude === '' || longitude === null || longitude === undefined || longitude === '') {
    return null;
  }
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  // Reject 0,0 placeholder coordinates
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
  origin = AQUABEST_STATION,
  address = ''
} = {}) {
  const dest = normalizeCoordinate(destination?.latitude, destination?.longitude);
  const orig = normalizeCoordinate(origin?.latitude, origin?.longitude) || AQUABEST_STATION;
  if (dest) {
    return `https://www.google.com/maps/dir/?api=1&origin=${orig.latitude},${orig.longitude}&destination=${dest.latitude},${dest.longitude}&travelmode=driving`;
  }
  const cleanAddress = String(address || '').trim();
  if (cleanAddress) {
    return `https://www.google.com/maps/dir/?api=1&origin=${orig.latitude},${orig.longitude}&destination=${encodeURIComponent(cleanAddress)}&travelmode=driving`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${orig.latitude},${orig.longitude}`;
}

export async function fetchOsrmDrivingRoute(origin, destination, { signal, timeoutMs = 6000 } = {}) {
  const orig = normalizeCoordinate(origin?.latitude, origin?.longitude) || AQUABEST_STATION;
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
