import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FiCheck,
  FiCopy,
  FiExternalLink,
  FiMapPin,
  FiNavigation,
  FiPhone,
  FiTag,
  FiTruck,
  FiX
} from 'react-icons/fi';
import { L, OSM_ATTRIBUTION, OSM_TILE_URL, createCustomerDivIcon, createStationDivIcon } from './leafletSetup.js';
import {
  STATION_LOCATION_EVENT,
  buildGoogleMapsDirectionsUrl,
  extractOrderCoordinates,
  fetchOsrmDrivingRoute,
  formatCoordsLabel,
  formatDistanceLabel,
  geocodeAddressNominatim,
  getActiveStationLocation
} from '../utils/stationMapConfig.js';
import { formatMoney, formatOrderTitle, orderSummary } from '../data/managerDemo.js';
import { formatPaymentMethodLabel } from './PaymentMethodIcons.jsx';

export default function OrderLocationMapModal({ order, onClose }) {
  const mapContainerRef = useRef(null);
  const [station, setStation] = useState(() => getActiveStationLocation());
  const [lookupResult, setLookupResult] = useState(null);
  const [routeResult, setRouteResult] = useState(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const syncStation = () => setStation(getActiveStationLocation());
    window.addEventListener(STATION_LOCATION_EVENT, syncStation);
    window.addEventListener('storage', syncStation);
    return () => {
      window.removeEventListener(STATION_LOCATION_EVENT, syncStation);
      window.removeEventListener('storage', syncStation);
    };
  }, []);

  const savedCoords = useMemo(() => extractOrderCoordinates(order), [order]);
  const resolvedAddress = useMemo(() => {
    if (!order) return '';
    if (order.address && typeof order.address === 'string') return order.address.trim();
    if (order.notes && typeof order.notes === 'string') {
      const firstPart = order.notes.split('|')[0]?.trim();
      if (firstPart && !/^station pickup$/i.test(firstPart)) return firstPart;
    }
    return '';
  }, [order]);

  const lookupKey = order && !savedCoords && resolvedAddress ? `${order.id || ''}:${resolvedAddress}` : '';
  const geocodedMatch = lookupKey && lookupResult?.key === lookupKey ? lookupResult : null;
  const geocoding = Boolean(lookupKey && !geocodedMatch);

  const activeCoords = savedCoords || geocodedMatch?.coords || null;
  const isAutoLocated = Boolean(!savedCoords && geocodedMatch?.coords);
  const lookupFailed = Boolean(lookupKey && geocodedMatch && !geocodedMatch.coords);

  const routeKey = order && activeCoords
    ? `${order.id || ''}:${station.latitude},${station.longitude}->${activeCoords.latitude},${activeCoords.longitude}`
    : '';
  const activeRoute = routeKey && routeResult?.key === routeKey ? routeResult.route : null;
  const routeLoading = Boolean(routeKey && routeResult?.key !== routeKey);

  const googleMapsUrl = useMemo(
    () =>
      buildGoogleMapsDirectionsUrl({
        destination: activeCoords,
        origin: station,
        address: resolvedAddress
      }),
    [activeCoords, station, resolvedAddress]
  );

  // Close on Escape key
  useEffect(() => {
    if (!order) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [order, onClose]);

  // Automatic Nominatim lookup when order has a text address but no saved GPS coordinates
  useEffect(() => {
    if (!lookupKey) return undefined;
    const controller = new AbortController();
    geocodeAddressNominatim(resolvedAddress, { signal: controller.signal }).then((hit) => {
      if (controller.signal.aborted) return;
      setLookupResult({
        key: lookupKey,
        coords: hit ? { latitude: hit.latitude, longitude: hit.longitude } : null,
        displayName: hit?.displayName || '',
        source: hit?.source || 'none'
      });
    });
    return () => controller.abort();
  }, [lookupKey, resolvedAddress]);

  // Mount Leaflet map + Milan Residenze station pin + customer pin + OSRM driving route
  useEffect(() => {
    if (!order || !mapContainerRef.current) return undefined;

    const controller = new AbortController();
    const map = L.map(mapContainerRef.current, {
      center: activeCoords
        ? [activeCoords.latitude, activeCoords.longitude]
        : [station.latitude, station.longitude],
      zoom: 15,
      zoomControl: true
    });

    L.tileLayer(OSM_TILE_URL, {
      attribution: OSM_ATTRIBUTION,
      maxZoom: 19
    }).addTo(map);

    // AquaBest Station pin (default: Milan Residenze Fairview, editable by Admin)
    L.marker([station.latitude, station.longitude], {
      icon: createStationDivIcon(),
      title: station.name
    })
      .addTo(map)
      .bindPopup(`<strong>${station.name}</strong><br/><span>${station.subtitle}</span>`);

    let routeLayer = null;

    if (activeCoords) {
      const custMarker = L.marker([activeCoords.latitude, activeCoords.longitude], {
        icon: createCustomerDivIcon(false),
        title: order.customer || 'Customer Delivery Pin'
      }).addTo(map);

      const pinNote = isAutoLocated
        ? `${resolvedAddress || formatCoordsLabel(activeCoords)}<br/><small>Auto-located via OpenStreetMap</small>`
        : resolvedAddress || formatCoordsLabel(activeCoords);

      custMarker.bindPopup(`<strong>${order.customer || 'Customer'}</strong><br/><span>${pinNote}</span>`);

      const initialBounds = L.latLngBounds([
        [station.latitude, station.longitude],
        [activeCoords.latitude, activeCoords.longitude]
      ]);
      map.fitBounds(initialBounds, { padding: [44, 44], maxZoom: 16 });

      fetchOsrmDrivingRoute(station, activeCoords, { signal: controller.signal }).then((route) => {
        if (controller.signal.aborted || !route) return;
        setRouteResult({ key: routeKey, route });
        if (routeLayer) map.removeLayer(routeLayer);
        routeLayer = L.polyline(route.coordinates, {
          color: route.source === 'osrm' ? '#244ea3' : '#2aa9c5',
          weight: route.source === 'osrm' ? 4.5 : 3,
          opacity: 0.9,
          dashArray: route.source === 'osrm' ? undefined : '7 7'
        }).addTo(map);
        const routeBounds = routeLayer.getBounds();
        if (routeBounds.isValid()) {
          map.fitBounds(routeBounds, { padding: [44, 44], maxZoom: 16 });
        }
      });
    }

    const resizeTimer = setTimeout(() => {
      map.invalidateSize();
    }, 90);

    return () => {
      clearTimeout(resizeTimer);
      controller.abort();
      map.remove();
    };
  }, [order, activeCoords, resolvedAddress, routeKey, isAutoLocated, station]);

  if (!order) return null;

  const itemsText =
    Array.isArray(order.items) && order.items.length
      ? orderSummary(order.items)
      : `${Number(order.quantity) || 1} container(s)`;

  const handleCopyAddress = async () => {
    const text = [resolvedAddress, activeCoords ? formatCoordsLabel(activeCoords) : ''].filter(Boolean).join(' · ');
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div className="ab-map-modal-backdrop" onClick={() => onClose?.()}>
      <section
        className="ab-map-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`Location and route for ${formatOrderTitle(order.customer, order.id)}`}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="ab-map-modal-head">
          <div className="ab-map-modal-title">
            <span className="ab-map-modal-kicker">
              <FiNavigation size={12} aria-hidden="true" /> DELIVERY ROUTE &amp; ORDER INFO
            </span>
            <h2>{formatOrderTitle(order.customer, order.id)}</h2>
          </div>
          <button type="button" className="ab-map-modal-close" aria-label="Close map modal" onClick={() => onClose?.()}>
            <FiX size={18} />
          </button>
        </header>

        <div className="ab-map-modal-body">
          <div className="ab-map-stage">
            <div className="ab-map-stage-badges">
              <span className="ab-map-badge is-station">Milan Residenze Station</span>
              {geocoding ? (
                <span className="ab-map-badge is-route">Locating street address…</span>
              ) : activeCoords ? (
                <>
                  {isAutoLocated && <span className="ab-map-badge is-station">Auto-located via OSM</span>}
                  {routeLoading ? (
                    <span className="ab-map-badge is-route">Calculating driving route…</span>
                  ) : activeRoute ? (
                    <span className="ab-map-badge is-route tnum">
                      <FiTruck size={12} aria-hidden="true" />
                      {activeRoute.source === 'osrm' ? 'OSRM Route' : 'Direct Estimate'} ·{' '}
                      {formatDistanceLabel(activeRoute.distanceKm)} · ~{activeRoute.durationMin} min
                    </span>
                  ) : null}
                </>
              ) : (
                <span className="ab-map-badge is-warn">No GPS pin saved</span>
              )}
            </div>

            <div
              ref={mapContainerRef}
              className="ab-leaflet-canvas ab-leaflet-modal"
              role="application"
              aria-label="Interactive delivery map showing Milan Residenze Fairview station and delivery stop"
            />

            {!geocoding && !activeCoords && (
              <div className="ab-map-fallback-note">
                <FiMapPin size={14} aria-hidden="true" />
                <span>
                  {lookupFailed
                    ? 'Exact coordinates could not be auto-located from this text address yet. Showing the Milan Residenze Fairview station pin — full address, contact details, and Google Maps directions are ready on the right.'
                    : 'No GPS pin or street address is saved for this order. Showing the Milan Residenze Fairview station area.'}
                </span>
              </div>
            )}
          </div>

          <aside className="ab-map-info-panel">
            <div className="ab-map-info-group">
              <span className="ab-map-info-label">Delivery Address</span>
              <p className="ab-map-info-address">
                <FiMapPin size={14} aria-hidden="true" />
                <span>{resolvedAddress || 'Station pickup / No street address provided'}</span>
              </p>
              {activeCoords && (
                <small className="ab-map-coords-chip tnum">
                  {isAutoLocated ? 'Auto-located GPS' : 'Saved GPS'}: {formatCoordsLabel(activeCoords)}
                </small>
              )}
              {(resolvedAddress || activeCoords) && (
                <button type="button" className="ab-map-inline-btn" onClick={handleCopyAddress}>
                  {copied ? <><FiCheck size={13} /> Copied</> : <><FiCopy size={13} /> Copy address</>}
                </button>
              )}
            </div>

            <div className="ab-map-info-group">
              <span className="ab-map-info-label">Customer &amp; Contact</span>
              <div className="ab-map-kv">
                <span>Customer</span>
                <strong>{order.customer || 'Customer'}</strong>
              </div>
              <div className="ab-map-kv">
                <span>Phone</span>
                {order.phone ? (
                  <a href={`tel:${order.phone}`} className="ab-map-phone-link">
                    <FiPhone size={12} aria-hidden="true" /> {order.phone}
                  </a>
                ) : (
                  <strong>Not provided</strong>
                )}
              </div>
              {order.gallonLabel && (
                <div className="ab-map-kv">
                  <span><FiTag size={12} aria-hidden="true" /> Gallon Label</span>
                  <span className="gallon-tag">{order.gallonLabel}</span>
                </div>
              )}
            </div>

            <div className="ab-map-info-group">
              <span className="ab-map-info-label">Order Summary</span>
              <div className="ab-map-kv">
                <span>Items</span>
                <strong>{itemsText}</strong>
              </div>
              <div className="ab-map-kv">
                <span>Service</span>
                <strong>{order.service || 'Delivery'}</strong>
              </div>
              <div className="ab-map-kv">
                <span>Payment</span>
                <strong className="tnum">
                  {formatPaymentMethodLabel(order.paymentMethod || 'Cash')} · {formatMoney(order.amount || 0)} ({order.paymentStatus || 'Unpaid'})
                </strong>
              </div>
              {order.notes && (
                <div className="ab-map-notes">
                  <strong>Notes:</strong> {order.notes}
                </div>
              )}
            </div>

            <div className="ab-map-info-actions">
              <a
                href={googleMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="ab-map-gmaps-btn"
              >
                <FiExternalLink size={15} aria-hidden="true" />
                Open in Google Maps
              </a>
              <button type="button" className="ab-map-close-btn" onClick={() => onClose?.()}>
                Close
              </button>
            </div>
          </aside>
        </div>
      </section>
    </div>
  );
}
