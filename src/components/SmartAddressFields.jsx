import { useEffect, useRef, useState } from 'react';
import { FiBriefcase, FiHome, FiMapPin, FiTag } from 'react-icons/fi';
import CustomerLocationPinPicker from './CustomerLocationPinPicker.jsx';
import { addressLookupEnabled, addressLookupText, applyAddressMatch, canAutoFillReverseAddress, lookupDeliveryAddress } from '../services/addressLookupService.js';
import {
  AQUABEST_STATION,
  LOCATION_TYPE_OPTIONS,
  formatStructuredAddress
} from '../utils/stationMapConfig.js';

const PRESET_LOCATION_COORDS = Object.freeze({
  milan: { latitude: AQUABEST_STATION.latitude, longitude: AQUABEST_STATION.longitude },
  ayala: { latitude: 14.7343, longitude: 121.0575 }
});

const TYPE_ICONS = {
  milan: FiHome,
  ayala: FiBriefcase,
  other: FiMapPin
};

export default function SmartAddressFields({
  value = {},
  onChange,
  idPrefix = 'addr',
  showGallonLabel = true,
  requirePin = false,
  compactHint = 'Optional: Use GPS or pin your building on the map to auto-fill address fields.'
}) {
  const locationType = ['milan', 'ayala', 'other'].includes(value.locationType) ? value.locationType : 'other';
  const requestRef = useRef(null);
  const latestAddress = useRef(value);
  const latestChange = useRef(onChange);
  const autofilled = useRef({});
  useEffect(() => { latestAddress.current = value; latestChange.current = onChange; }, [value, onChange]);
  const [lookup, setLookup] = useState(null);
  useEffect(() => () => requestRef.current?.abort(), []);

  const emit = (patch) => {
    const current = latestAddress.current;
    const merged = { ...current, ...patch };
    const formatted = formatStructuredAddress(merged);
    const next = {
      ...merged,
      ...formatted,
      // Keep user's explicit gallonLabel when already typed unless blank
      gallonLabel:
        patch.gallonLabel !== undefined
          ? patch.gallonLabel
          : String(current.gallonLabel || '').trim()
            ? current.gallonLabel
            : formatted.gallonLabel
    };
    latestAddress.current = next;
    latestChange.current?.(next);
  };

  const changeAddress = (patch, { clearPin = false } = {}) => {
    requestRef.current?.abort();
    setLookup(null);
    emit(clearPin ? { ...patch, latitude: null, longitude: null } : patch);
  };

  const search = async (input, reverse = false) => {
    if (!addressLookupEnabled) return;
    requestRef.current?.abort();
    const request = new AbortController();
    requestRef.current = request;
    setLookup({ status: 'pending', reverse });
    try {
      const candidates = await lookupDeliveryAddress(input, { signal: request.signal });
      if (request.signal.aborted) return;
      const current = latestAddress.current;
      if (reverse && current.locationType === 'other' && canAutoFillReverseAddress(input, candidates[0])) {
        const matched = applyAddressMatch(current, candidates[0], { reverse: true });
        for (const field of ['street','barangay','city']) {
          if (matched[field] && matched[field] !== current[field]) autofilled.current[field] = matched[field];
        }
        if (Object.keys(autofilled.current).length) {
          emit(matched);
          setLookup({ status: 'autofilled' });
          return;
        }
      }
      setLookup({ status: candidates.length ? 'found' : 'empty', candidates, reverse });
    } catch {
      if (!request.signal.aborted) setLookup({ status: 'failed', reverse });
    }
  };

  const handleSelectType = (nextType) => {
    const presetCoords = PRESET_LOCATION_COORDS[nextType] || { latitude: null, longitude: null };
    const nextDefaults =
      nextType === 'milan'
        ? { locationType: 'milan', barangay: 'Fairview', city: 'Quezon City', ...presetCoords }
        : nextType === 'ayala'
          ? { locationType: 'ayala', barangay: 'Fairview', city: 'Quezon City', ...presetCoords }
          : { locationType: 'other', ...presetCoords };
    if (nextType === locationType) return;
    autofilled.current = {};
    changeAddress({ ...nextDefaults, street: '', landmark: '' });
  };

  const handlePinChange = (latitude, longitude) => {
    requestRef.current?.abort();
    setLookup(null);
    const clear = {};
    for (const [field, text] of Object.entries(autofilled.current)) {
      if (latestAddress.current[field] === text) clear[field] = '';
    }
    autofilled.current = {};
    emit({ ...clear, latitude, longitude });
    if (latitude != null && longitude != null) search({ latitude, longitude }, true);
  };

  return (
    <div className="ab-smart-address" style={{ display: 'grid', gap: 12 }}>
      <div className="ab-loc-type-section">
        <label style={{ display: 'block', fontSize: 12, fontWeight: 750, marginBottom: 6 }}>
          Step 1: Select Delivery Location Type
        </label>
        <div className="ab-loc-type-grid" role="radiogroup" aria-label="Delivery location type">
          {LOCATION_TYPE_OPTIONS.map((opt) => {
            const Icon = TYPE_ICONS[opt.id] || FiMapPin;
            const active = locationType === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={active}
                className={'ab-loc-type-pill' + (active ? ' is-active' : '')}
                onClick={() => handleSelectType(opt.id)}
              >
                <Icon size={15} aria-hidden="true" />
                <span>
                  <strong>{opt.label}</strong>
                  <small>{opt.description}</small>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {locationType === 'milan' && (
        <div className="customer-signup-grid ab-smart-addr-grid">
          <div className="customer-field-group">
            <label htmlFor={`${idPrefix}-tower`}>Tower *</label>
            <input
              id={`${idPrefix}-tower`}
              className="form-control"
              value={value.tower || ''}
              onChange={(e) => changeAddress({ tower: e.target.value })}
              placeholder="e.g. Tower 1, Tower 9"
              required
              maxLength={30}
            />
          </div>
          <div className="customer-field-group">
            <label htmlFor={`${idPrefix}-floor`}>Floor *</label>
            <input
              id={`${idPrefix}-floor`}
              className="form-control"
              value={value.floorNo || ''}
              onChange={(e) => emit({ floorNo: e.target.value })}
              placeholder="e.g. 5th Floor, 12F"
              required
              maxLength={20}
            />
          </div>
          <div className="customer-field-group">
            <label htmlFor={`${idPrefix}-unit`}>Unit Number *</label>
            <input
              id={`${idPrefix}-unit`}
              className="form-control"
              value={value.unitNo || ''}
              onChange={(e) => emit({ unitNo: e.target.value })}
              placeholder="e.g. 508, 111"
              required
              maxLength={24}
            />
          </div>
          <div className="customer-field-group">
            <label htmlFor={`${idPrefix}-landmark`}>Delivery note / lobby (optional)</label>
            <input
              id={`${idPrefix}-landmark`}
              className="form-control"
              value={value.landmark || ''}
              onChange={(e) => emit({ landmark: e.target.value })}
              placeholder="e.g. Leave at lobby or ring unit"
              maxLength={100}
            />
          </div>
        </div>
      )}

      {locationType === 'ayala' && (
        <div className="customer-signup-grid ab-smart-addr-grid">
          <div className="customer-field-group">
            <label htmlFor={`${idPrefix}-business`}>Business / Establishment Name *</label>
            <input
              id={`${idPrefix}-business`}
              className="form-control"
              value={value.businessName || ''}
              onChange={(e) => changeAddress({ businessName: e.target.value })}
              placeholder="e.g. BDO Branch, Dental Clinic"
              required
              maxLength={80}
            />
          </div>
          <div className="customer-field-group">
            <label htmlFor={`${idPrefix}-building`}>Building / Area *</label>
            <input
              id={`${idPrefix}-building`}
              className="form-control"
              value={value.buildingArea || ''}
              onChange={(e) => changeAddress({ buildingArea: e.target.value })}
              placeholder="e.g. Ayala Fairview Terraces, G/F Wing"
              required
              maxLength={80}
            />
          </div>
          <div className="customer-field-group">
            <label htmlFor={`${idPrefix}-shop`}>Unit / Shop *</label>
            <input
              id={`${idPrefix}-shop`}
              className="form-control"
              value={value.unitNo || ''}
              onChange={(e) => emit({ unitNo: e.target.value })}
              placeholder="e.g. Space 204, Stall 12"
              required
              maxLength={40}
            />
          </div>
          <div className="customer-field-group">
            <label htmlFor={`${idPrefix}-instructions`}>Delivery Instructions (optional)</label>
            <input
              id={`${idPrefix}-instructions`}
              className="form-control"
              value={value.deliveryInstructions || ''}
              onChange={(e) => emit({ deliveryInstructions: e.target.value })}
              placeholder="Receiving entrance, contact person, hours"
              maxLength={120}
            />
          </div>
        </div>
      )}

      {locationType === 'other' && (
        <div className="customer-signup-grid ab-smart-addr-grid">
          <div className="customer-field-group">
            <label htmlFor={`${idPrefix}-street`}>House / Unit / Building &amp; Street *</label>
            <input
              id={`${idPrefix}-street`}
              className="form-control"
              autoComplete="address-line1"
              value={value.street || ''}
              onChange={(e) => changeAddress({ street: e.target.value })}
              placeholder="e.g. Blk 4 Lot 12 Dahlia St., Trees Residences"
              required
              maxLength={150}
            />
          </div>
          <div className="customer-field-group">
            <label htmlFor={`${idPrefix}-barangay`}>Barangay / Subdivision *</label>
            <input
              id={`${idPrefix}-barangay`}
              className="form-control"
              value={value.barangay || ''}
              onChange={(e) => changeAddress({ barangay: e.target.value })}
              placeholder="e.g. Fairview"
              required
              maxLength={80}
            />
          </div>
          <div className="customer-field-group">
            <label htmlFor={`${idPrefix}-city`}>City / Municipality</label>
            <input
              id={`${idPrefix}-city`}
              className="form-control"
              value={value.city || 'Quezon City'}
              onChange={(e) => changeAddress({ city: e.target.value })}
              placeholder="Quezon City"
              maxLength={60}
            />
          </div>
          <div className="customer-field-group">
            <label htmlFor={`${idPrefix}-landmark`}>Landmark (optional)</label>
            <input
              id={`${idPrefix}-landmark`}
              className="form-control"
              value={value.landmark || ''}
              onChange={(e) => emit({ landmark: e.target.value })}
              placeholder="Nearby gate, lobby, or landmark"
              maxLength={120}
            />
          </div>
        </div>
      )}

      {showGallonLabel && (
        <div className="customer-field-group">
          <label htmlFor={`${idPrefix}-gallon-label`}>
            <FiTag aria-hidden="true" /> Gallon Label / Unit Tag (optional)
          </label>
          <input
            id={`${idPrefix}-gallon-label`}
            className="form-control"
            value={value.gallonLabel || ''}
            onChange={(e) => emit({ gallonLabel: e.target.value })}
            placeholder={
              locationType === 'milan'
                ? 'e.g. T9-111'
                : locationType === 'ayala'
                  ? 'e.g. Ayala — BDO'
                  : 'e.g. Blk 4 Lot 12'
            }
            maxLength={40}
          />
          <small>Printed on your order tickets so riders match your exact gallons every refill.</small>
        </div>
      )}

      {value.street && locationType !== 'other' && (
        <div className="ab-addr-preview" role="status">
          <FiMapPin size={13} aria-hidden="true" />
          <span>Formatted address: <strong>{value.street}, {value.barangay || 'Fairview'}, {value.city || 'Quezon City'}</strong></span>
        </div>
      )}

      <CustomerLocationPinPicker
        latitude={value.latitude}
        longitude={value.longitude}
        requirePin={requirePin}
        compactHint={compactHint}
        onChange={handlePinChange}
      />
      {addressLookupEnabled && (
        <div className="ab-address-lookup">
          <button type="button" className="ab-pin-action-btn"
            disabled={lookup?.status === 'pending' || addressLookupText(value).length < 4}
            onClick={() => search({ text: addressLookupText(value) })}>Find address on map</button>
          {lookup?.status === 'pending' && <small role="status">Searching for an address…</small>}
          {lookup?.status === 'autofilled' && <small role="status">Address filled from the pin. Review it before saving.</small>}
          {lookup?.status === 'empty' && <small role="status">No match. Confirm the address and position the pin manually.</small>}
          {lookup?.status === 'failed' && <small role="status">Address lookup is unavailable. Keep the manual address and confirm the pin.</small>}
          {lookup?.candidates?.map((match, index) => (
            <button type="button" key={match.label + index} className="ab-pin-action-btn" onClick={() => {
              requestRef.current?.abort();
              emit(applyAddressMatch(value, match, { reverse: lookup.reverse, explicit: true }));
              setLookup(null);
            }}>Use {match.label}</button>
          ))}
          {import.meta.env.MODE !== 'demo' && <small>Address suggestions by <a href="https://www.geoapify.com/" target="_blank" rel="noreferrer">Geoapify</a>. For verified accounts.</small>}
        </div>
      )}
    </div>
  );
}
