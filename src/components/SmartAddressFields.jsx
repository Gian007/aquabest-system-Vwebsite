import { FiBriefcase, FiHome, FiMapPin, FiTag } from 'react-icons/fi';
import CustomerLocationPinPicker from './CustomerLocationPinPicker.jsx';
import {
  LOCATION_TYPE_OPTIONS,
  formatStructuredAddress
} from '../utils/stationMapConfig.js';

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
  compactHint = 'Optional: Use GPS or pin your building on the map to auto-fill address fields.'
}) {
  const locationType = ['milan', 'ayala', 'other'].includes(value.locationType) ? value.locationType : 'other';

  const emit = (patch) => {
    const merged = { ...value, ...patch };
    const formatted = formatStructuredAddress(merged);
    onChange?.({
      ...merged,
      ...formatted,
      // Keep user's explicit gallonLabel when already typed unless blank
      gallonLabel:
        patch.gallonLabel !== undefined
          ? patch.gallonLabel
          : String(value.gallonLabel || '').trim()
            ? value.gallonLabel
            : formatted.gallonLabel
    });
  };

  const handleSelectType = (nextType) => {
    const nextDefaults =
      nextType === 'milan'
        ? { locationType: 'milan', barangay: 'Fairview', city: 'Quezon City' }
        : nextType === 'ayala'
          ? { locationType: 'ayala', barangay: 'Fairview', city: 'Quezon City' }
          : { locationType: 'other' };
    emit(nextDefaults);
  };

  const handleGpsResolved = (resolved) => {
    if (!resolved) return;
    const text = `${resolved.street} ${resolved.landmark} ${resolved.displayName}`.toLowerCase();
    const patch = {
      latitude: resolved.latitude,
      longitude: resolved.longitude
    };
    if (locationType === 'other') {
      if (resolved.street) patch.street = resolved.street;
      if (resolved.barangay) patch.barangay = resolved.barangay;
      if (resolved.city) patch.city = resolved.city;
      if (resolved.landmark && !value.landmark) patch.landmark = resolved.landmark;
    } else {
      if (resolved.barangay) patch.barangay = resolved.barangay;
      if (resolved.city) patch.city = resolved.city;
      if (locationType === 'ayala' && resolved.landmark && !value.buildingArea) {
        patch.buildingArea = resolved.landmark;
      }
      if (/milan residenze/i.test(text) && locationType !== 'milan') {
        patch.landmark = 'Milan Residenze Fairview';
      }
    }
    emit(patch);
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
              onChange={(e) => emit({ tower: e.target.value })}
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
              onChange={(e) => emit({ businessName: e.target.value })}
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
              onChange={(e) => emit({ buildingArea: e.target.value })}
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
              onChange={(e) => emit({ street: e.target.value })}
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
              onChange={(e) => emit({ barangay: e.target.value })}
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
              onChange={(e) => emit({ city: e.target.value })}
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
        compactHint={compactHint}
        onChange={(lat, lng) => onChange?.({ ...value, latitude: lat, longitude: lng })}
        onAddressResolved={handleGpsResolved}
      />
    </div>
  );
}
