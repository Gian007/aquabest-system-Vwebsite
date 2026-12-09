import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAddressMatch, canAutoFillReverseAddress } from '../src/services/addressLookupService.js';
import {
  AQUABEST_STATION,
  buildGoogleMapsDirectionsUrl,
  buildNominatimQueryCandidates,
  clearGeocodeCache,
  clearLocalStationLocation,
  extractOrderCoordinates,
  fetchOsrmDrivingRoute,
  formatCoordsLabel,
  formatDistanceLabel,
  geocodeAddressNominatim,
  getActiveStationLocation,
  haversineDistanceKm,
  normalizeCoordinate,
  saveLocalStationLocation
} from '../src/utils/stationMapConfig.js';

test('AQUABEST_STATION anchors cleanly at Milan Residenze Fairview, QC 1118', () => {
  assert.match(AQUABEST_STATION.name, /Milan Residenze Fairview/i);
  assert.match(AQUABEST_STATION.address, /628 Quirino Highway/i);
  assert.match(AQUABEST_STATION.address, /1118/);
  assert.equal(AQUABEST_STATION.latitude, 14.7327);
  assert.equal(AQUABEST_STATION.longitude, 121.0598);
});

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
  assert.match(withCoords, /origin=14\.7327,121\.0598/);
  assert.match(withCoords, /destination=14\.7284,121\.0623/);

  const withAddress = buildGoogleMapsDirectionsUrl({
    destination: null,
    address: 'Tower 9 Unit 111, Trees Residences, Fairview'
  });
  assert.match(withAddress, /destination=Tower%209%20Unit%20111/);
  assert.match(withAddress, /Quezon%20City/);
});

test('buildNominatimQueryCandidates adds Quezon City context and strips unit/tower prefixes for fallback', () => {
  const queries = buildNominatimQueryCandidates('Tower 9 Unit 111, Trees Residences, Fairview');
  assert.ok(queries.length >= 2);
  assert.match(queries[0], /Quezon City, Metro Manila/);
  assert.ok(queries.some((q) => q.startsWith('Trees Residences, Fairview')));
  assert.deepEqual(buildNominatimQueryCandidates('Station Pickup'), []);
});

test('geocodeAddressNominatim resolves, caches repeated lookups, and falls back safely', async () => {
  clearGeocodeCache();
  const prevFetch = globalThis.fetch;
  let calls = 0;

  globalThis.fetch = async (url) => {
    calls += 1;
    assert.match(String(url), /nominatim\.openstreetmap\.org\/search/);
    assert.match(String(url), /countrycodes=ph/);
    return {
      ok: true,
      json: async () => [
        {
          lat: '14.72840',
          lon: '121.06230',
          display_name: 'Trees Residences, Fairview, Quezon City, Metro Manila, Philippines'
        }
      ]
    };
  };

  try {
    const first = await geocodeAddressNominatim('Tower 9 Unit 111, Trees Residences, Fairview');
    assert.equal(first?.latitude, 14.7284);
    assert.equal(first?.longitude, 121.0623);
    assert.equal(first?.source, 'nominatim');
    assert.equal(calls, 1);

    const second = await geocodeAddressNominatim('Tower 9 Unit 111, Trees Residences, Fairview');
    assert.equal(second?.source, 'cache');
    assert.equal(calls, 1, 'Expected cached lookup without second Nominatim network request');
  } finally {
    globalThis.fetch = prevFetch;
    clearGeocodeCache();
  }
});

test('haversineDistanceKm and formatters compute realistic local delivery distances', () => {
  const km = haversineDistanceKm(AQUABEST_STATION, { latitude: 14.7343, longitude: 121.0575 });
  assert.ok(km > 0.1 && km < 2.0, `Expected local Fairview distance, got ${km}`);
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

test('Admin station location override persists and updates Google Maps origin cleanly', () => {
  const store = new Map();
  const prevStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };
  try {
    assert.equal(getActiveStationLocation().latitude, AQUABEST_STATION.latitude);

    const saved = saveLocalStationLocation({
      name: 'AquaBest Fairview Branch 2',
      address: 'Commonwealth Ave, Fairview, QC',
      latitude: 14.7195,
      longitude: 121.0682
    });
    assert.equal(saved.latitude, 14.7195);
    assert.equal(getActiveStationLocation().name, 'AquaBest Fairview Branch 2');

    const url = buildGoogleMapsDirectionsUrl({
      destination: { latitude: 14.7284, longitude: 121.0623 }
    });
    assert.match(url, /origin=14\.7195,121\.0682/);

    const restored = clearLocalStationLocation();
    assert.equal(restored.latitude, AQUABEST_STATION.latitude);
  } finally {
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
  }
});

test('reverse suggestions auto-fill nearby streets without replacing private delivery details or the chosen pin', () => {
  const input = { locationType:'other', latitude:14.7327, longitude:121.0598, tower:'T6', floorNo:'4',
    unitNo:'417', gallonLabel:'T6-417', deliveryInstructions:'Leave at desk', street:'', barangay:'' };
  const candidate = { latitude:14.7328, longitude:121.0599, street:'628 Quirino Highway', barangay:'Fairview', resultType:'building' };
  assert.equal(canAutoFillReverseAddress(input,candidate),true);
  assert.equal(canAutoFillReverseAddress(input,{...candidate,resultType:'city'}),false);
  assert.equal(canAutoFillReverseAddress(input,{...candidate,latitude:14.81}),false);
  const result = applyAddressMatch(input,candidate,{reverse:true});
  assert.deepEqual(result, {...input, street:candidate.street, barangay:candidate.barangay});
  const manual = applyAddressMatch({...input,street:'My verified address'},candidate,{reverse:true});
  assert.equal(manual.street,'My verified address');
});
