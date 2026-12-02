// Shared Leaflet bootstrap & inline SVG markers (never relies on external PNG icon URLs)
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

export const OSM_TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
export const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors';

export function createStationDivIcon() {
  return L.divIcon({
    className: 'ab-map-divicon-wrap',
    iconSize: [38, 46],
    iconAnchor: [19, 44],
    popupAnchor: [0, -38],
    html: `
      <div class="ab-map-pin ab-map-pin-station" aria-label="AquaBest Station">
        <span class="ab-map-pin-dot">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"></path>
          </svg>
        </span>
      </div>
    `
  });
}

export function createCustomerDivIcon(draggable = false) {
  return L.divIcon({
    className: 'ab-map-divicon-wrap',
    iconSize: [38, 46],
    iconAnchor: [19, 44],
    popupAnchor: [0, -38],
    html: `
      <div class="ab-map-pin ab-map-pin-customer ${draggable ? 'is-draggable' : ''}" aria-label="Customer Location">
        <span class="ab-map-pin-dot">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path>
            <circle cx="12" cy="10" r="3"></circle>
          </svg>
        </span>
      </div>
    `
  });
}

export { L };
