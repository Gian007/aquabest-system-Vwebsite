import { useEffect, useMemo, useRef, useState } from 'react';
import { FiChevronDown, FiChevronUp, FiCrosshair, FiMapPin, FiNavigation, FiRotateCcw } from 'react-icons/fi';
import { L, OSM_ATTRIBUTION, OSM_TILE_URL, createCustomerDivIcon, createStationDivIcon } from './leafletSetup.js';
import {
  STATION_LOCATION_EVENT,
  formatCoordsLabel,
  formatDistanceLabel,
  getActiveStationLocation,
  haversineDistanceKm,
  normalizeCoordinate
} from '../utils/stationMapConfig.js';

export default function CustomerLocationPinPicker({
  latitude,
  longitude,
  onChange,
  compactHint = 'Pin your exact gate or tower for faster delivery routing.',
  requirePin = false,
  defaultExpanded = false
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [locating, setLocating] = useState(false);
  const [geoMessage, setGeoMessage] = useState('');
  const [tilesUnavailable, setTilesUnavailable] = useState(false);
  const [station, setStation] = useState(() => getActiveStationLocation());

  useEffect(() => {
    const syncStation = () => setStation(getActiveStationLocation());
    window.addEventListener(STATION_LOCATION_EVENT, syncStation);
    window.addEventListener('storage', syncStation);
    return () => {
      window.removeEventListener(STATION_LOCATION_EVENT, syncStation);
      window.removeEventListener('storage', syncStation);
    };
  }, []);

  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const customerMarkerRef = useRef(null);
  const connectorLineRef = useRef(null);
  const locationAttempt = useRef(0);
  useEffect(() => () => { locationAttempt.current += 1; }, []);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const pinnedCoords = useMemo(() => normalizeCoordinate(latitude, longitude), [latitude, longitude]);
  const distanceKm = pinnedCoords ? haversineDistanceKm(station, pinnedCoords) : null;

  // Mount & tear down Leaflet map cleanly only while expanded (zero bloat when collapsed)
  useEffect(() => {
    if (!expanded || !mapContainerRef.current) return undefined;

    const initialTarget = pinnedCoords || {
      latitude: station.latitude + 0.0018,
      longitude: station.longitude + 0.0014
    };

    const map = L.map(mapContainerRef.current, {
      center: [initialTarget.latitude, initialTarget.longitude],
      zoom: 16,
      zoomControl: true,
      scrollWheelZoom: false
    });
    mapRef.current = map;

    let tilesFailed = false;
    const tiles = L.tileLayer(OSM_TILE_URL, { attribution: OSM_ATTRIBUTION, maxZoom: 19 });
    tiles.on('loading', () => { tilesFailed = false; });
    tiles.on('tileerror', () => { tilesFailed = true; });
    tiles.on('load', () => setTilesUnavailable(tilesFailed));
    tiles.addTo(map);

    // Fixed AquaBest Station Marker
    L.marker([station.latitude, station.longitude], {
      icon: createStationDivIcon(),
      keyboard: true,
      title: station.name
    })
      .addTo(map)
      .bindPopup(`<strong>${station.name}</strong><br/><span>${station.subtitle}</span>`);

    const upsertCustomerMarker = (lat, lng, shouldNotify = false) => {
      const normalized = normalizeCoordinate(lat, lng);
      if (!normalized) return;

      if (!customerMarkerRef.current) {
        const marker = L.marker([normalized.latitude, normalized.longitude], {
          icon: createCustomerDivIcon(true),
          draggable: true,
          title: 'Your Delivery Pin (drag to adjust)'
        }).addTo(map);

        marker.bindPopup('<strong>Your Delivery Pin</strong><br/><span>Drag marker or click map to adjust</span>');
        marker.on('dragend', () => {
          const pos = marker.getLatLng();
          const next = normalizeCoordinate(pos.lat, pos.lng);
          if (next) {
            if (connectorLineRef.current) {
              connectorLineRef.current.setLatLngs([
                [station.latitude, station.longitude],
                [next.latitude, next.longitude]
              ]);
            }
            locationAttempt.current += 1;
            setLocating(false);
            onChangeRef.current?.(next.latitude, next.longitude);
          }
        });
        customerMarkerRef.current = marker;
      } else {
        customerMarkerRef.current.setLatLng([normalized.latitude, normalized.longitude]);
      }

      const linePoints = [
        [station.latitude, station.longitude],
        [normalized.latitude, normalized.longitude]
      ];
      if (!connectorLineRef.current) {
        connectorLineRef.current = L.polyline(linePoints, {
          color: '#2aa9c5',
          weight: 2.5,
          opacity: 0.85,
          dashArray: '6 6'
        }).addTo(map);
      } else {
        connectorLineRef.current.setLatLngs(linePoints);
      }

      if (shouldNotify) {
        locationAttempt.current += 1;
        setLocating(false);
        onChangeRef.current?.(normalized.latitude, normalized.longitude);
      }
    };

    if (pinnedCoords) {
      upsertCustomerMarker(pinnedCoords.latitude, pinnedCoords.longitude, false);
      const bounds = L.latLngBounds([
        [station.latitude, station.longitude],
        [pinnedCoords.latitude, pinnedCoords.longitude]
      ]);
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 16 });
    }

    map.on('click', (event) => {
      setGeoMessage('');
      upsertCustomerMarker(event.latlng.lat, event.latlng.lng, true);
    });

    const resizeTimer = setTimeout(() => {
      map.invalidateSize();
    }, 80);

    return () => {
      clearTimeout(resizeTimer);
      customerMarkerRef.current = null;
      connectorLineRef.current = null;
      map.remove();
      mapRef.current = null;
    };
    // Intentionally re-initialize when toggling expanded state or station pin changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded, station.latitude, station.longitude, station.name]);

  // Sync external coordinate updates (e.g., Use My Location or Clear Pin) while map is open
  useEffect(() => {
    const map = mapRef.current;
    if (!expanded || !map) return;

    if (!pinnedCoords) {
      if (customerMarkerRef.current) {
        map.removeLayer(customerMarkerRef.current);
        customerMarkerRef.current = null;
      }
      if (connectorLineRef.current) {
        map.removeLayer(connectorLineRef.current);
        connectorLineRef.current = null;
      }
      return;
    }

    if (customerMarkerRef.current) {
      customerMarkerRef.current.setLatLng([pinnedCoords.latitude, pinnedCoords.longitude]);
    } else {
      const marker = L.marker([pinnedCoords.latitude, pinnedCoords.longitude], {
        icon: createCustomerDivIcon(true),
        draggable: true,
        title: 'Your Delivery Pin (drag to adjust)'
      }).addTo(map);
      marker.bindPopup('<strong>Your Delivery Pin</strong><br/><span>Drag marker or click map to adjust</span>');
      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        const next = normalizeCoordinate(pos.lat, pos.lng);
        if (next) {
          locationAttempt.current += 1;
          setLocating(false);
          onChangeRef.current?.(next.latitude, next.longitude);
        }
      });
      customerMarkerRef.current = marker;
    }

    const linePoints = [
      [station.latitude, station.longitude],
      [pinnedCoords.latitude, pinnedCoords.longitude]
    ];
    if (connectorLineRef.current) {
      connectorLineRef.current.setLatLngs(linePoints);
    } else {
      connectorLineRef.current = L.polyline(linePoints, {
        color: '#2aa9c5',
        weight: 2.5,
        opacity: 0.85,
        dashArray: '6 6'
      }).addTo(map);
    }

    const bounds = L.latLngBounds(linePoints);
    map.fitBounds(bounds, { padding: [36, 36], maxZoom: 16 });
  }, [expanded, pinnedCoords, station.latitude, station.longitude]);

  const handleUseCurrentLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoMessage('Location services are unavailable in this browser. Click the map to place your pin manually.');
      setExpanded(true);
      return;
    }
    const attempt = ++locationAttempt.current;
    setLocating(true);
    setGeoMessage('');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (attempt !== locationAttempt.current) return;
        setLocating(false);
        if (Number.isFinite(position.coords.accuracy)) {
          setGeoMessage('Approximate location accuracy: ' + Math.round(position.coords.accuracy) + ' m. Review the pin and confirm the address.');
        }
        const next = normalizeCoordinate(position.coords.latitude, position.coords.longitude);
        if (next) {
          onChange?.(next.latitude, next.longitude);
          setExpanded(true);
        }
      },
      (error) => {
        if (attempt !== locationAttempt.current) return;
        setLocating(false);
        setGeoMessage(error.code === 1 ? 'Location permission denied. Place the pin manually.' : 'Location unavailable. Place the pin manually.');
        setExpanded(true);
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
    );
  };

  const handleRecenterStation = () => {
    if (!mapRef.current) return;
    mapRef.current.setView([station.latitude, station.longitude], 16);
  };

  const handleClearPin = () => {
    locationAttempt.current += 1;
    setLocating(false);
    setGeoMessage('');
    onChange?.(null, null);
  };

  return (
    <div className={`ab-pin-picker ${expanded ? 'is-expanded' : ''}`}>
      <div className="ab-pin-picker-bar">
        <div className="ab-pin-picker-status">
          <span className={`ab-pin-dot ${pinnedCoords ? 'is-set' : requirePin ? 'is-required' : ''}`} aria-hidden="true" />
          <div>
            <strong>
              {pinnedCoords
                ? 'Delivery Location Pinned'
                : requirePin
                  ? 'Map Delivery Pin (Required)'
                  : 'Map Delivery Pin (Optional)'}
            </strong>
            <small>
              {pinnedCoords
                ? `${formatCoordsLabel(pinnedCoords)}${distanceKm !== null ? ` · ~${formatDistanceLabel(distanceKm)} from AquaBest Station` : ''}`
                : requirePin
                  ? 'Required to calculate your exact delivery fee — tap "Use My Current Location" or "Pin on Map".'
                  : compactHint}
            </small>
          </div>
        </div>

        <div className="ab-pin-picker-actions">
          <button
            type="button"
            className="ab-pin-action-btn"
            onClick={handleUseCurrentLocation}
            disabled={locating}
            title="Use current GPS location"
          >
            <FiCrosshair size={14} aria-hidden="true" />
            <span>{locating ? 'Locating…' : 'Use My Current Location'}</span>
          </button>
          <button
            type="button"
            className={`ab-pin-action-btn ${expanded ? 'is-active' : ''}`}
            onClick={() => { setTilesUnavailable(false); setExpanded((prev) => !prev); }}
            aria-expanded={expanded}
          >
            <FiMapPin size={14} aria-hidden="true" />
            <span>{expanded ? 'Hide Map' : pinnedCoords ? 'Adjust Pin' : 'Pin on Map'}</span>
            {expanded ? <FiChevronUp size={14} aria-hidden="true" /> : <FiChevronDown size={14} aria-hidden="true" />}
          </button>
        </div>
      </div>

      {geoMessage && <p className="ab-pin-geo-note" role="status">{geoMessage}</p>}

      {expanded && (
        <div className="ab-pin-map-shell">
          <div className="ab-pin-map-legend">
            <span><i className="ab-legend-swatch is-station" /> AquaBest Station</span>
            <span><i className="ab-legend-swatch is-customer" /> Your Pin (click map or drag marker)</span>
          </div>

          <div
            ref={mapContainerRef}
            className="ab-leaflet-canvas ab-leaflet-picker"
            role="application"
            aria-label="Interactive map showing AquaBest Station and customer delivery pin"
          />

          {tilesUnavailable && <p className="ab-pin-geo-note" role="status">
            Some map tiles could not load. You can use GPS or enter the full delivery address.
          </p>}
          <div className="ab-pin-map-footer">
            <span className="ab-pin-coords-readout tnum">
              {pinnedCoords
                ? `Pinned: ${formatCoordsLabel(pinnedCoords)}`
                : 'Click anywhere on the map to place your delivery pin.'}
            </span>
            <div className="ab-pin-map-footer-btns">
              <button type="button" className="ab-pin-link-btn" onClick={handleRecenterStation}>
                <FiNavigation size={12} aria-hidden="true" /> Station
              </button>
              {pinnedCoords && (
                <button type="button" className="ab-pin-link-btn is-danger" onClick={handleClearPin}>
                  <FiRotateCcw size={12} aria-hidden="true" /> Clear Pin
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
