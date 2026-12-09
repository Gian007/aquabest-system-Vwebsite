import { useEffect, useState } from 'react';
import { FiCheckCircle, FiSave, FiTruck } from 'react-icons/fi';
import { formatMoney } from '../data/managerDemo.js';
import {
  computeAutoDeliveryFee,
  loadDeliveryFeeConfig,
  loadLocalDeliveryFeeConfig,
  normalizeDeliveryFeeConfig,
  saveDeliveryFeeConfig
} from '../services/deliveryFeeService.js';
import { getActiveStationLocation } from '../utils/stationMapConfig.js';

export default function AdminDeliveryFeeCard({ actorName = 'Owner / Super Admin', onSaved }) {
  const [savedConfig, setSavedConfig] = useState(() => loadLocalDeliveryFeeConfig());
  const [draft, setDraft] = useState(() => loadLocalDeliveryFeeConfig());
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    let active = true;
    loadDeliveryFeeConfig().then((cfg) => {
      if (active && cfg) {
        setSavedConfig(cfg);
        setDraft(cfg);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const previewConfig = normalizeDeliveryFeeConfig(draft);
  const station = getActiveStationLocation();
  // Sample coordinates roughly ~3.2 km south of Milan Residenze Fairview for live Admin preview
  const sampleFarFee = computeAutoDeliveryFee({
    isDeliveryOrder: true,
    locationType: 'other',
    address: 'Sample Outside Fairview',
    barangay: 'Commonwealth',
    latitude: station.latitude - 0.0288,
    longitude: station.longitude,
    station,
    config: previewConfig
  });

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    setFeedback('');
    try {
      const res = await saveDeliveryFeeConfig(draft, { actorName });
      setSavedConfig(res.config);
      setDraft(res.config);
      const msg = res.config.delivery_fee_enabled
        ? `Delivery fee settings saved: Free within ${res.config.free_delivery_radius_km} km, outside zone ${
            res.config.delivery_fee_mode === 'flat'
              ? `${formatMoney(res.config.delivery_flat_fee)} flat rate`
              : `${formatMoney(res.config.delivery_rate_per_km)} per excess km`
          }.`
        : 'Delivery fee settings saved: Delivery Fee toggled OFF (all deliveries are Free ₱0).';
      setFeedback(msg);
      onSaved?.(msg, res.config);
    } catch (err) {
      setFeedback(err?.message || 'Could not save delivery fee configuration.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mgmt-card owner-schedule-card" style={{ marginTop: 14 }}>
      <div className="owner-schedule-head">
        <div>
          <strong>
            <FiTruck size={16} aria-hidden="true" /> Delivery Fee Configuration (Automatic Pin-to-Store Distance)
          </strong>
          <p className="mgmt-sub" style={{ margin: '4px 0 0' }}>
            Customer checkout calculates distance automatically from your pinned station coordinates (Milan Residenze Fairview) to the customer&apos;s map pin.
          </p>
        </div>
        <span className={'mgmt-pill ' + (savedConfig.delivery_fee_enabled ? '' : 'ok')}>
          {savedConfig.delivery_fee_enabled ? 'Distance Rules ON' : 'All Deliveries Free (OFF)'}
        </span>
      </div>

      {/* Master Delivery Fee Toggle */}
      <div className="ab-switch-row" style={{ marginTop: 12 }}>
        <div>
          <strong style={{ display: 'block', fontSize: 13.5, color: 'var(--a-navy)' }}>
            Delivery Fee Active ({draft.delivery_fee_enabled ? 'ON' : 'OFF'})
          </strong>
          <small className="mgmt-sub">
            {draft.delivery_fee_enabled
              ? 'Distance rules apply automatically beyond the free delivery radius.'
              : 'All deliveries default to Free Delivery (₱0) regardless of distance.'}
          </small>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={draft.delivery_fee_enabled}
          aria-label="Toggle delivery fee rules on or off"
          className={'ab-switch-btn' + (draft.delivery_fee_enabled ? ' is-on' : '')}
          onClick={() =>
            setDraft((prev) => ({
              ...prev,
              delivery_fee_enabled: !prev.delivery_fee_enabled
            }))
          }
        >
          <span className="ab-switch-knob" />
        </button>
      </div>

      <div className="mgmt-formgrid" style={{ marginTop: 12 }}>
        <div className="mgmt-field">
          <label htmlFor="delivery-max-radius">Approved service radius (km)</label>
          <input id="delivery-max-radius" type="number" min="0" max="100" step="0.01"
            value={draft.max_service_radius_km ?? ''}
            onChange={event => setDraft(current => ({ ...current, max_service_radius_km: event.target.value }))} />
        </div>
        <div className="mgmt-field">
          <label htmlFor="admin-free-radius-km">Free Delivery Radius (km)</label>
          <input
            id="admin-free-radius-km"
            type="number"
            min="0"
            max="50"
            step="0.1"
            disabled={!draft.delivery_fee_enabled}
            value={draft.free_delivery_radius_km}
            onChange={(e) =>
              setDraft((prev) => ({
                ...prev,
                free_delivery_radius_km: e.target.value
              }))
            }
          />
          <small className="mgmt-sub">
            Milan Residenze, Trees Residences &amp; Ayala Fairview within this radius always get ₱0 Free Delivery.
          </small>
        </div>

        <div className="mgmt-field">
          <label>Outside-Zone Fee Mode</label>
          <div className="ab-history-filter-bar" role="group" aria-label="Outside-zone delivery fee mode" style={{ margin: 0 }}>
            <button
              type="button"
              disabled={!draft.delivery_fee_enabled}
              className={'ab-history-chip' + (draft.delivery_fee_mode === 'per_km' ? ' is-active' : '')}
              aria-pressed={draft.delivery_fee_mode === 'per_km'}
              onClick={() => setDraft((prev) => ({ ...prev, delivery_fee_mode: 'per_km' }))}
            >
              Per-Kilometer Rate
            </button>
            <button
              type="button"
              disabled={!draft.delivery_fee_enabled}
              className={'ab-history-chip' + (draft.delivery_fee_mode === 'flat' ? ' is-active' : '')}
              aria-pressed={draft.delivery_fee_mode === 'flat'}
              onClick={() => setDraft((prev) => ({ ...prev, delivery_fee_mode: 'flat' }))}
            >
              Single Flat Rate
            </button>
          </div>
          <small className="mgmt-sub">
            Choose whether pins beyond {previewConfig.free_delivery_radius_km} km pay per excess km or a single fixed fee.
          </small>
        </div>

        {draft.delivery_fee_mode === 'per_km' ? (
          <div className="mgmt-field">
            <label htmlFor="admin-rate-per-km">Rate per Excess Kilometer (₱ / km)</label>
            <input
              id="admin-rate-per-km"
              type="number"
              min="0"
              max="500"
              step="1"
              disabled={!draft.delivery_fee_enabled}
              value={draft.delivery_rate_per_km}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  delivery_rate_per_km: e.target.value
                }))
              }
            />
          </div>
        ) : (
          <div className="mgmt-field">
            <label htmlFor="admin-flat-fee">Single Flat Outside-Zone Fee (₱)</label>
            <input
              id="admin-flat-fee"
              type="number"
              min="0"
              max="1000"
              step="1"
              disabled={!draft.delivery_fee_enabled}
              value={draft.delivery_flat_fee}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  delivery_flat_fee: e.target.value
                }))
              }
            />
          </div>
        )}
      </div>

      {/* Live Calculation Preview */}
      <div className="ab-auto-fee-card is-free" style={{ marginTop: 12 }}>
        <div className="ab-auto-fee-head">
          <span className="ab-auto-fee-title">
            <FiCheckCircle size={14} aria-hidden="true" /> Live Checkout Preview
          </span>
          <strong className="tnum" style={{ fontSize: 13 }}>
            {!previewConfig.delivery_fee_enabled
              ? 'All pins → Free (₱0)'
              : `≤ ${previewConfig.free_delivery_radius_km} km → ₱0 · ~${sampleFarFee.distanceKm?.toFixed(1) || '3.2'} km → ${formatMoney(sampleFarFee.fee)}`}
          </strong>
        </div>
        <p className="ab-auto-fee-breakdown tnum">{sampleFarFee.breakdown}</p>
      </div>

      {feedback && (
        <div className="mgmt-notice" role="status" style={{ marginTop: 10, marginBottom: 0 }}>
          {feedback}
        </div>
      )}

      <div className="owner-actions" style={{ marginTop: 12 }}>
        <button type="button" className="mgmt-btn" disabled={saving} onClick={handleSave}>
          <FiSave size={15} aria-hidden="true" /> {saving ? 'Saving…' : 'Save Delivery Fee Settings'}
        </button>
      </div>
    </div>
  );
}
