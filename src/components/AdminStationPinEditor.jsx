import { useEffect, useRef, useState } from 'react';
import { FiCrosshair, FiMapPin, FiRotateCcw, FiSave, FiSearch } from 'react-icons/fi';
import { L, OSM_ATTRIBUTION, OSM_TILE_URL, createStationDivIcon } from './leafletSetup.js';
import {
  AQUABEST_STATION,
  formatCoordsLabel,
  geocodeAddressNominatim,
  getActiveStationLocation,
  normalizeCoordinate
} from '../utils/stationMapConfig.js';
import {
  loadStationLocation,
  resetStationLocation,
  saveStationLocation
} from '../services/stationLocationService.js';

export default function AdminStationPinEditor({ actorName = 'Owner / Super Admin', onSaved }) {
  const [draft, setDraft] = useState(() => getActiveStationLocation());
  const [saving, setSaving] = useState(false);
  const [locating, setLocating] = useState(false);
  const [searching, setSearching] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);

  useEffect(() => {
    let active = true;
    loadStationLocation().then((loc) => {
      if (active && loc) setDraft(loc);
    });
    return () => {
      active = false;
    };
  }, []);

  // Mount interactive station pin Leaflet map
  useEffect(() => {
    if (!mapContainerRef.current) return undefined;
    const initial = getActiveStationLocation();
    const map = L.map(mapContainerRef.current, {
      center: [initial.latitude, initial.longitude],
      zoom: 16,
      zoomControl: true,
      scrollWheelZoom: false
    });
    mapRef.current = map;

    L.tileLayer(OSM_TILE_URL, {
      attribution: OSM_ATTRIBUTION,
      maxZoom: 19
    }).addTo(map);

    const marker = L.marker([initial.latitude, initial.longitude], {
      icon: createStationDivIcon(),
      draggable: true,
      title: 'AquaBest Station Pin (drag or click map to reposition)'
    }).addTo(map);
    marker.bindPopup(`<strong>${initial.name}</strong><br/><span>Drag marker or click map to move station pin</span>`);

    marker.on('dragend', () => {
      const pos = marker.getLatLng();
      const norm = normalizeCoordinate(pos.lat, pos.lng);
      if (norm) {
        setDraft((prev) => ({ ...prev, latitude: norm.latitude, longitude: norm.longitude }));
        setStatusMsg('');
      }
    });

    map.on('click', (e) => {
      const norm = normalizeCoordinate(e.latlng.lat, e.latlng.lng);
      if (norm) {
        marker.setLatLng([norm.latitude, norm.longitude]);
        setDraft((prev) => ({ ...prev, latitude: norm.latitude, longitude: norm.longitude }));
        setStatusMsg('');
      }
    });

    markerRef.current = marker;
    const resizeTimer = setTimeout(() => map.invalidateSize(), 90);

    return () => {
      clearTimeout(resizeTimer);
      markerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Keep marker & map centered when coordinates change from inputs / GPS / search / reset
  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    const coords = normalizeCoordinate(draft.latitude, draft.longitude);
    if (!map || !marker || !coords) return;
    marker.setLatLng([coords.latitude, coords.longitude]);
    map.panTo([coords.latitude, coords.longitude]);
  }, [draft.latitude, draft.longitude]);

  const handleLocateAddress = async () => {
    const query = String(draft.address || '').trim();
    if (!query || searching) return;
    setSearching(true);
    setStatusMsg('');
    try {
      const hit = await geocodeAddressNominatim(query);
      if (hit) {
        setDraft((prev) => ({ ...prev, latitude: hit.latitude, longitude: hit.longitude }));
        setStatusMsg(`Located address on map (${formatCoordsLabel(hit)}). Click Save Station Pin to apply.`);
      } else {
        setStatusMsg('Address could not be auto-located. Click or drag the station pin directly on the map.');
      }
    } finally {
      setSearching(false);
    }
  };

  const handleUseGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setStatusMsg('GPS is unavailable in this browser. Click the map to move the pin manually.');
      return;
    }
    setLocating(true);
    setStatusMsg('');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const norm = normalizeCoordinate(pos.coords.latitude, pos.coords.longitude);
        if (norm) {
          setDraft((prev) => ({ ...prev, latitude: norm.latitude, longitude: norm.longitude }));
          setStatusMsg(`GPS detected (${formatCoordsLabel(norm)}). Click Save Station Pin to apply.`);
        }
      },
      () => {
        setLocating(false);
        setStatusMsg('GPS permission denied. Click or drag the station pin directly on the map.');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const handleSave = async () => {
    const coords = normalizeCoordinate(draft.latitude, draft.longitude);
    if (!coords) {
      setStatusMsg('Enter valid latitude (-90 to 90) and longitude (-180 to 180) coordinates.');
      return;
    }
    setSaving(true);
    setStatusMsg('');
    try {
      const saved = await saveStationLocation(
        {
          name: draft.name,
          address: draft.address,
          subtitle: draft.address,
          latitude: coords.latitude,
          longitude: coords.longitude
        },
        actorName
      );
      setDraft(saved);
      setStatusMsg(`Station map pin saved (${formatCoordsLabel(saved)}). Customer maps and delivery routes now use this origin.`);
      onSaved?.(saved);
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    setStatusMsg('');
    try {
      const restored = await resetStationLocation(actorName);
      setDraft(restored);
      setStatusMsg('Station pin restored to default Milan Residenze Fairview (QC 1118).');
      onSaved?.(restored);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mgmt-card owner-station-pin-card" style={{ marginTop: 14 }}>
      <div className="owner-schedule-head">
        <div>
          <strong><FiMapPin size={16} aria-hidden="true" /> Station Map Pin &amp; Route Origin</strong>
          <p className="mgmt-sub" style={{ margin: '4px 0 0' }}>
            Default: Milan Residenze Fairview (628 Quirino Hwy, cor. Maligaya Dr, QC 1118). Click or drag the pin below to adjust your station origin for customer maps and OSRM delivery routes.
          </p>
        </div>
        <span className="owner-schedule-summary-badge tnum">
          {formatCoordsLabel(draft) || formatCoordsLabel(AQUABEST_STATION)}
        </span>
      </div>

      <div className="mgmt-formgrid">
        <div className="mgmt-field">
          <label htmlFor="station-pin-name">Station Display Name</label>
          <input
            id="station-pin-name"
            value={draft.name}
            onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
            placeholder="AquaBest Station — Milan Residenze Fairview"
          />
        </div>
        <div className="mgmt-field">
          <label htmlFor="station-pin-address">Station Street Address</label>
          <input
            id="station-pin-address"
            value={draft.address}
            onChange={(e) => setDraft((p) => ({ ...p, address: e.target.value }))}
            placeholder="628 Quirino Highway, corner Maligaya Drive, Fairview, QC 1118"
          />
        </div>
        <div className="mgmt-field">
          <label htmlFor="station-pin-lat">Latitude</label>
          <input
            id="station-pin-lat"
            type="number"
            step="0.000001"
            value={draft.latitude}
            onChange={(e) => setDraft((p) => ({ ...p, latitude: e.target.value }))}
          />
        </div>
        <div className="mgmt-field">
          <label htmlFor="station-pin-lng">Longitude</label>
          <input
            id="station-pin-lng"
            type="number"
            step="0.000001"
            value={draft.longitude}
            onChange={(e) => setDraft((p) => ({ ...p, longitude: e.target.value }))}
          />
        </div>
      </div>

      <div className="owner-actions" style={{ marginTop: 10 }}>
        <button type="button" className="mgmt-btn secondary" disabled={searching} onClick={handleLocateAddress}>
          <FiSearch /> {searching ? 'Locating…' : 'Locate Address'}
        </button>
        <button type="button" className="mgmt-btn secondary" disabled={locating} onClick={handleUseGps}>
          <FiCrosshair /> {locating ? 'Getting GPS…' : 'Use Current GPS'}
        </button>
        <button type="button" className="mgmt-btn secondary" disabled={saving} onClick={handleReset}>
          <FiRotateCcw /> Reset to Milan Residenze
        </button>
      </div>

      <div
        ref={mapContainerRef}
        className="ab-leaflet-canvas ab-leaflet-picker"
        style={{ marginTop: 10 }}
        role="application"
        aria-label="Interactive station map pin editor"
      />

      {statusMsg && <div className="mgmt-notice" role="status" style={{ marginTop: 10, marginBottom: 0 }}>{statusMsg}</div>}

      <div className="owner-actions" style={{ marginTop: 12, marginBottom: 0 }}>
        <button type="button" className="mgmt-btn" disabled={saving} onClick={handleSave}>
          <FiSave /> {saving ? 'Saving…' : 'Save Station Pin'}
        </button>
      </div>
    </div>
  );
}
