import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AQUABEST_STATION,
  buildGoogleMapsDirectionsUrl,
  extractOrderCoordinates,
  fetchOsrmDrivingRoute,
  formatCoordsLabel,
  formatDistanceLabel,
  haversineDistanceKm,
  normalizeCoordinate
} from '../src/utils/stationMapConfig.js';

test('normalizeCoordinate validates bounds and rejects 0,0 placeholders', () => {
  assert.deepEqual(normalizeCoordinate(14.7269123, 121.0616123), {
    latitude: 14.726912,
    longitude: 121.061612
  });
  assert.equal(normalizeCoordinate(0, 0), null);
  assert.equal(normalizeCoordinate(95, 121), null);
  assert.equal(normalizeCoordinate('', ''), null);
  assert.equal(normalizeCoordinate(null, undefined), null);
});

test('extractOrderCoordinates resolves flat and nested coordinate shapes', () => {
  assert.deepEqual(
    extractOrderCoordinates({ latitude: 14.7284, longitude: 121.0623 }),
    { latitude: 14.7284, longitude: 121.0623 }
  );
  assert.deepEqual(
    extractOrderCoordinates({ delivery_latitude: 14.73, delivery_longitude: 121.05 }),
    { latitude: 14.73, longitude: 121.05 }
  );
  assert.equal(extractOrderCoordinates({ id: 'AB-1', address: 'Fairview' }), null);
});

test('buildGoogleMapsDirectionsUrl builds coordinate route or street-address fallback', () => {
  const withCoords = buildGoogleMapsDirectionsUrl({
    destination: { latitude: 14.7284, longitude: 121.0623 }
  });
  assert.match(withCoords, /origin=14\.7258,121\.0598/);
  assert.match(withCoords, /destination=14\.7284,121\.0623/);

  const withAddress = buildGoogleMapsDirectionsUrl({
    destination: null,
    address: 'Tower 9 Unit 111, Trees Residences'
  });
  assert.match(withAddress, /destination=Tower%209%20Unit%20111/);
});

test('haversineDistanceKm and formatters compute realistic local delivery distances', () => {
  const km = haversineDistanceKm(AQUABEST_STATION, { latitude: 14.7343, longitude: 121.0575 });
  assert.ok(km > 0.5 && km < 2.0, `Expected ~1 km, got ${km}`);
  assert.equal(formatCoordsLabel({ latitude: 14.7284, longitude: 121.0623 }), '14.72840, 121.06230');
  assert.equal(formatDistanceLabel(0.45), '450 m');
  assert.equal(formatDistanceLabel(1.42), '1.4 km');
});

test('fetchOsrmDrivingRoute falls back gracefully when fetch fails', async () => {
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error('Offline');
  };
  try {
    const route = await fetchOsrmDrivingRoute(AQUABEST_STATION, { latitude: 14.7284, longitude: 121.0623 });
    assert.equal(route.source, 'fallback');
    assert.equal(route.coordinates.length, 2);
    assert.ok(route.durationMin >= 2);
  } finally {
    globalThis.fetch = prevFetch;
  }
});
