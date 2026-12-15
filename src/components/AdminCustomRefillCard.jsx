import { useEffect, useState } from 'react';
import { FiDroplet, FiSave } from 'react-icons/fi';
import { WATER_TYPE_OPTIONS } from '../data/officialProductCatalog.js';
import { formatMoney } from '../data/managerDemo.js';
import { formatUserFacingSupabaseError } from '../services/supabaseClient.js';
import {
  calculateCustomRefillPricing,
  formatLiters,
  loadCustomRefillConfig,
  loadLocalCustomRefillConfig,
  saveCustomRefillConfig
} from '../services/customRefillService.js';

export default function AdminCustomRefillCard({ actorName = 'Admin', onSaved }) {
  const [draft, setDraft] = useState(() => loadLocalCustomRefillConfig());
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    loadCustomRefillConfig().then((cfg) => {
      if (active && cfg) setDraft(cfg);
    });
    return () => {
      active = false;
    };
  }, []);

  const hasAnyRate = WATER_TYPE_OPTIONS.some((wt) => {
    const val = Number(draft.pricePerLiterByWaterType?.[wt]);
    return Number.isFinite(val) && val > 0;
  });

  const sampleWaterType = WATER_TYPE_OPTIONS.find((wt) => Number(draft.pricePerLiterByWaterType?.[wt]) > 0) || 'Purified Water';
  const samplePricing = calculateCustomRefillPricing(
    {
      waterType: sampleWaterType,
      capacityLiters: 10,
      quantity: 2,
      pricePerLiter: Number(draft.pricePerLiterByWaterType?.[sampleWaterType]) || 0
    },
    draft
  );

  const handleRateChange = (waterType, rawVal) => {
    setError('');
    setFeedback('');
    setDraft((prev) => ({
      ...prev,
      pricePerLiterByWaterType: {
        ...prev.pricePerLiterByWaterType,
        [waterType]: rawVal === '' ? null : rawVal
      }
    }));
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    setFeedback('');
    try {
      const res = await saveCustomRefillConfig(draft, { actorName });
      setDraft(res.config);
      const msg = res.config.enabled
        ? `Custom own-bottle refill pricing saved & enabled (${formatLiters(res.config.minCapacityLiters)} – ${formatLiters(res.config.maxCapacityLiters)})${res.persistedToSupabase ? ' to Supabase' : ' locally'}.`
        : `Custom own-bottle refill configuration saved (currently disabled)${res.persistedToSupabase ? ' to Supabase' : ' locally'}.`;
      setFeedback(msg);
      onSaved?.(msg, res.config);
    } catch (err) {
      setError(formatUserFacingSupabaseError(err, 'custom-refill-settings'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="mgmt-card owner-schedule-card" style={{ marginBottom: 14 }} aria-label="Custom own-bottle water capacity pricing">
      <div className="owner-schedule-head">
        <div>
          <strong>
            <FiDroplet size={16} aria-hidden="true" /> Custom Water Capacity Pricing (Own Bottle / Refill Only)
          </strong>
          <p className="mgmt-sub" style={{ margin: '4px 0 0' }}>
            Allow customers and authorized POS staff to enter custom water capacities in liters (e.g., 7.5 L, 10 L, 12 L) exclusively for Customer-Owned Containers. Formula: <strong>Capacity (L) × Price per Liter × Container Quantity</strong>.
          </p>
        </div>
        <span className={'mgmt-pill ' + (draft.enabled ? 'ok' : 'warn')}>
          {draft.enabled ? 'Custom Size ON' : 'Custom Size OFF'}
        </span>
      </div>

      <div className="ab-switch-row" style={{ marginTop: 12 }}>
        <div>
          <strong style={{ display: 'block', fontSize: 13.5, color: 'var(--a-navy)' }}>
            Enable Custom-Size Own-Bottle Refills ({draft.enabled ? 'ON' : 'OFF'})
          </strong>
          <small className="mgmt-sub">
            {hasAnyRate
              ? 'Never applies to station-owned lent or purchased bottles. Existing orders keep immutable price snapshots.'
              : 'Enter a valid refill price per liter (greater than ₱0.00) for at least one water type before enabling.'}
          </small>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={Boolean(draft.enabled)}
          aria-label="Toggle custom own-bottle refill availability"
          className={'ab-switch-btn' + (draft.enabled ? ' is-on' : '')}
          onClick={() => {
            setError('');
            if (!draft.enabled && !hasAnyRate) {
              setError('Configure at least one water type price per liter (greater than ₱0.00) before enabling custom-size refills.');
              return;
            }
            setDraft((prev) => ({ ...prev, enabled: !prev.enabled }));
          }}
        >
          <span className="ab-switch-knob" />
        </button>
      </div>

      <div className="mgmt-formgrid" style={{ marginTop: 12 }}>
        {WATER_TYPE_OPTIONS.map((wt) => (
          <div className="mgmt-field" key={wt}>
            <label htmlFor={`custom-rate-${wt.toLowerCase().replace(/\s+/g, '-')}`}>
              {wt} — Price per Liter (₱ / L)
            </label>
            <input
              id={`custom-rate-${wt.toLowerCase().replace(/\s+/g, '-')}`}
              type="number"
              min="0"
              max="500"
              step="0.25"
              placeholder="Not configured"
              value={draft.pricePerLiterByWaterType?.[wt] ?? ''}
              onChange={(e) => handleRateChange(wt, e.target.value)}
            />
          </div>
        ))}
      </div>

      <div className="mgmt-formgrid" style={{ marginTop: 10 }}>
        <div className="mgmt-field">
          <label htmlFor="custom-min-liters">Minimum Capacity (Liters)</label>
          <input
            id="custom-min-liters"
            type="number"
            min="0.5"
            max="500"
            step="0.5"
            value={draft.minCapacityLiters ?? 1}
            onChange={(e) => setDraft((prev) => ({ ...prev, minCapacityLiters: e.target.value }))}
          />
        </div>
        <div className="mgmt-field">
          <label htmlFor="custom-max-liters">Maximum Capacity (Liters)</label>
          <input
            id="custom-max-liters"
            type="number"
            min="1"
            max="500"
            step="0.5"
            value={draft.maxCapacityLiters ?? 25}
            onChange={(e) => setDraft((prev) => ({ ...prev, maxCapacityLiters: e.target.value }))}
          />
        </div>
      </div>

      {samplePricing.lineTotal > 0 && (
        <p className="mgmt-sub tnum" style={{ marginTop: 10, marginBottom: 0 }}>
          Live calculation preview ({sampleWaterType}): 10 L × {formatMoney(samplePricing.pricePerLiter)}/L × 2 containers ={' '}
          <strong>{formatMoney(samplePricing.lineTotal)}</strong> (Total water volume: 20 L)
        </p>
      )}

      {error && (
        <div className="mgmt-notice" role="alert" style={{ marginTop: 10, marginBottom: 0 }}>
          {error}
        </div>
      )}
      {feedback && (
        <div className="mgmt-notice" role="status" style={{ marginTop: 10, marginBottom: 0 }}>
          {feedback}
        </div>
      )}

      <div className="owner-actions" style={{ marginTop: 12 }}>
        <button type="button" className="mgmt-btn" disabled={saving} onClick={handleSave}>
          <FiSave size={15} aria-hidden="true" /> {saving ? 'Saving…' : 'Save Custom Refill Pricing'}
        </button>
      </div>
    </section>
  );
}
