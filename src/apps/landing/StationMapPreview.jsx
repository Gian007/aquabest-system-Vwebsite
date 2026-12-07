import { useEffect, useRef } from 'react';
import { FiExternalLink, FiMapPin } from 'react-icons/fi';
import { L, OSM_ATTRIBUTION, OSM_TILE_URL, createStationDivIcon } from '../../components/leafletSetup.js';
import { buildGoogleMapsDirectionsUrl, formatCoordsLabel } from '../../utils/stationMapConfig.js';

// Reuses the project's existing Leaflet integration and verified station pin coordinates
// cleanly isolated inside the Contact & Location media area (never overlapping text).
export default function StationMapPreview({ station }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);

  const lat = station?.latitude ?? 14.7327;
  const lng = station?.longitude ?? 121.0598;
  const name = station?.name || 'AquaBest Station — Milan Residenze Fairview';
  const address = station?.address || '628 Quirino Highway, cor. Maligaya Drive, Fairview, Quezon City 1118';

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;

    const map = L.map(el, {
      center: [lat, lng],
      zoom: 16,
      zoomControl: true,
      scrollWheelZoom: false
    });
    mapRef.current = map;

    L.tileLayer(OSM_TILE_URL, {
      attribution: OSM_ATTRIBUTION,
      maxZoom: 19
    }).addTo(map);

    const marker = L.marker([lat, lng], {
      icon: createStationDivIcon(),
      title: name
    }).addTo(map);
    const popupEl = document.createElement('div');
    const titleEl = document.createElement('strong');
    titleEl.textContent = name;
    const brEl = document.createElement('br');
    const subEl = document.createElement('span');
    subEl.textContent = 'Basement BM-05 · Milan Residenze Fairview';
    popupEl.append(titleEl, brEl, subEl);
    marker.bindPopup(popupEl);
    markerRef.current = marker;

    const timer = setTimeout(() => map.invalidateSize(), 140);
    let io = null;
    if (typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver(
        (entries) => {
          if (entries[0]?.isIntersecting) {
            map.invalidateSize();
          }
        },
        { threshold: 0.1 }
      );
      io.observe(el);
    }

    return () => {
      clearTimeout(timer);
      if (io) io.disconnect();
      markerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, [lat, lng, name]);

  const directionsUrl = buildGoogleMapsDirectionsUrl({
    destination: { latitude: lat, longitude: lng },
    address
  });

  return (
    <div className="ab-cine-map-card">
      <div className="ab-cine-map-bar">
        <span className="ab-cine-map-title">
          <FiMapPin size={15} aria-hidden="true" />
          <strong>Verified Station Pin</strong>
          <small className="tnum">{formatCoordsLabel({ latitude: lat, longitude: lng })}</small>
        </span>
        <a
          href={directionsUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="ab-cine-directions-link"
        >
          <span>Get Directions</span>
          <FiExternalLink size={14} aria-hidden="true" />
        </a>
      </div>
      <div
        ref={containerRef}
        className="ab-cine-leaflet-canvas"
        role="region"
        aria-label={`Interactive map pin for ${name}`}
      />
    </div>
  );
}
