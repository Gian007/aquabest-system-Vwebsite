import { useEffect, useState } from 'react';
import { FiDroplet, FiPlus, FiTrash2 } from 'react-icons/fi';
import { formatMoney } from '../data/managerDemo.js';
import {
  buildCustomRefillOrderItem,
  calculateCustomRefillPricing,
  describeCustomRefillItem,
  formatLiters,
  getConfiguredPricePerLiter,
  getEnabledCustomWaterTypes,
  loadCustomRefillConfig,
  loadLocalCustomRefillConfig,
  subscribeCustomRefillConfig,
  validateCustomRefillSelection
} from '../services/customRefillService.js';

/**
 * Reusable "Custom Size" Own-Bottle Water Refill selector.
 * Renders EXCLUSIVELY when ownership === 'own' AND Admin has enabled & configured per-liter rates.
 * Never creates a bottle inventory SKU, bottle deposit, or borrowed-container record.
 */
export default function CustomRefillSelectorCard({
  ownership = 'own',
  items = [],
  onChange,
  idPrefix = 'custom-refill',
  compact = false
}) {
  const [config, setConfig] = useState(() => loadLocalCustomRefillConfig());
  const enabledWaterTypes = getEnabledCustomWaterTypes(config);
  const [waterType, setWaterType] = useState(() => enabledWaterTypes[0] || 'Purified Water');
  const [capacityInput, setCapacityInput] = useState('');
  const [quantityInput, setQuantityInput] = useState('1');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    loadCustomRefillConfig().then((cfg) => {
      if (active && cfg) setConfig(cfg);
    });
    const unsub = subscribeCustomRefillConfig((cfg) => {
      if (active && cfg) setConfig(cfg);
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  // Strictly Own Bottle Only AND Admin-configured
  if (String(ownership || '').toLowerCase() !== 'own' || enabledWaterTypes.length === 0) {
    return null;
  }

  const activeWaterType = enabledWaterTypes.includes(waterType) ? waterType : enabledWaterTypes[0];
  const activeRate = getConfiguredPricePerLiter(activeWaterType, config) || 0;
  const preview = calculateCustomRefillPricing(
    {
      waterType: activeWaterType,
      capacityLiters: capacityInput,
      quantity: quantityInput,
      pricePerLiter: activeRate
    },
    config
  );

  const safeItems = Array.isArray(items) ? items : [];

  const handleAdd = () => {
    setError('');
    const check = validateCustomRefillSelection(
      {
        ownership: 'own',
        waterType: activeWaterType,
        capacityLiters: capacityInput,
        quantity: Number(quantityInput)
      },
      config
    );
    if (!check.valid) {
      setError(check.error);
      return;
    }

    const built = buildCustomRefillOrderItem(check, config);
    if (!built) {
      setError('Could not calculate custom refill pricing.');
      return;
    }

    // Merge if identical waterType + capacityLiters already added, otherwise append
    const existingIdx = safeItems.findIndex(
      (entry) =>
        entry.waterType === built.waterType &&
        Number(entry.customCapacityLiters) === Number(built.customCapacityLiters)
    );
    if (existingIdx >= 0) {
      const mergedQty = Math.min(99, (Number(safeItems[existingIdx].quantity) || 0) + built.quantity);
      const updated = buildCustomRefillOrderItem(
        {
          waterType: built.waterType,
          capacityLiters: built.customCapacityLiters,
          quantity: mergedQty
        },
        config
      );
      const next = safeItems.map((entry, idx) => (idx === existingIdx ? updated : entry));
      onChange?.(next);
    } else {
      onChange?.([...safeItems, built]);
    }
    setCapacityInput('');
    setQuantityInput('1');
  };

  const handleRemove = (index) => {
    onChange?.(safeItems.filter((_, idx) => idx !== index));
  };

  return (
    <div
      style={{
        marginTop: compact ? 10 : 14,
        padding: compact ? '12px' : '14px',
        borderRadius: 12,
        border: '1px solid var(--a-line, #d0dded)',
        background: 'var(--a-surface-subtle, rgba(16, 42, 92, 0.03))'
      }}
      aria-label="Custom Size Own Bottle Refill"
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 8 }}>
        <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13.5 }}>
          <FiDroplet size={15} aria-hidden="true" /> Custom Size (Own Bottle / Refill Only)
        </strong>
        <span className="gallon-tag tnum">
          {formatLiters(config.minCapacityLiters)} – {formatLiters(config.maxCapacityLiters)} · {formatMoney(activeRate)}/L
        </span>
      </div>
      <p className="panel-hint mgmt-sub" style={{ margin: '0 0 6px', fontWeight: 700 }}>
        Customer-owned container — water refill only. No bottle is included.
      </p>
      <p className="panel-hint mgmt-sub" style={{ margin: '0 0 10px' }}>
        Enter your container&apos;s water capacity in liters (decimals supported, e.g. 7.5, 10, 12) and how many containers to refill. No new bottle stock or container deposit is created.
      </p>

      <div className="mgmt-formgrid" style={{ gap: 10 }}>
        <div className="mgmt-field" style={{ margin: 0 }}>
          <label htmlFor={`${idPrefix}-water-type`}>Water Type</label>
          <select
            id={`${idPrefix}-water-type`}
            className="form-control"
            value={activeWaterType}
            onChange={(e) => {
              setWaterType(e.target.value);
              setError('');
            }}
          >
            {enabledWaterTypes.map((wt) => (
              <option key={wt} value={wt}>
                {wt} ({formatMoney(getConfiguredPricePerLiter(wt, config))}/L)
              </option>
            ))}
          </select>
        </div>

        <div className="mgmt-field" style={{ margin: 0 }}>
          <label htmlFor={`${idPrefix}-capacity`}>Capacity per Container (Liters)</label>
          <input
            id={`${idPrefix}-capacity`}
            className="form-control"
            type="number"
            inputMode="decimal"
            min={config.minCapacityLiters}
            max={config.maxCapacityLiters}
            step="0.5"
            placeholder={`e.g. 7.5, 10, 12 (${config.minCapacityLiters}–${config.maxCapacityLiters} L)`}
            value={capacityInput}
            onChange={(e) => {
              setCapacityInput(e.target.value);
              setError('');
            }}
          />
        </div>

        <div className="mgmt-field" style={{ margin: 0 }}>
          <label htmlFor={`${idPrefix}-qty`}>Number of Containers (Qty)</label>
          <input
            id={`${idPrefix}-qty`}
            className="form-control"
            type="number"
            inputMode="numeric"
            min="1"
            max="99"
            step="1"
            value={quantityInput}
            onChange={(e) => {
              setQuantityInput(e.target.value);
              setError('');
            }}
          />
        </div>
      </div>

      {preview.lineTotal > 0 && (
        <div
          style={{
            marginTop: 10,
            padding: '8px 10px',
            borderRadius: 8,
            background: 'rgba(14, 165, 233, 0.08)',
            fontSize: 12.5
          }}
          className="tnum"
        >
          <strong>Preview:</strong> {formatLiters(preview.capacityLiters)} × {formatMoney(preview.pricePerLiter)}/L ×{' '}
          {preview.quantity} container{preview.quantity === 1 ? '' : 's'} ={' '}
          <strong>{formatMoney(preview.lineTotal)}</strong> (Total water volume: <strong>{formatLiters(preview.totalLiters)}</strong>)
        </div>
      )}

      {error && (
        <p className="mgmt-notice" role="alert" style={{ marginTop: 8, marginBottom: 0, fontSize: 12.5 }}>
          {error}
        </p>
      )}

      <div style={{ marginTop: 10, display: 'flex', justifyContent: 'flex-end' }}>
        <button type="button" className="ab-table-btn primary" onClick={handleAdd}>
          <FiPlus size={13} aria-hidden="true" /> Add Custom Refill
        </button>
      </div>

      {safeItems.length > 0 && (
        <div style={{ display: 'grid', gap: 8, marginTop: 12 }}>
          {safeItems.map((entry, idx) => {
            const desc = describeCustomRefillItem(entry);
            return (
              <div
                key={`${entry.sizeId}-${entry.customCapacityLiters}-${idx}`}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: '9px 11px',
                  borderRadius: 10,
                  border: '1px solid var(--a-line, rgba(16,42,92,0.16))',
                  background: 'var(--a-surface, #fff)'
                }}
              >
                <div style={{ display: 'grid', gap: 2, fontSize: 12.5 }}>
                  <strong>{desc.title}</strong>
                  <small className="mgmt-sub">{desc.subtitle}</small>
                  <small className="tnum">{desc.capacityLine} · {desc.quantityLine}</small>
                  <small className="tnum">
                    <strong>{desc.volumeLine}</strong>
                    {desc.rateLine ? ` · ${desc.rateLine}` : ''}
                  </small>
                </div>
                <div style={{ display: 'grid', justifyItems: 'end', gap: 6 }}>
                  <strong className="tnum">{formatMoney(entry.lineTotal)}</strong>
                  <button
                    type="button"
                    className="ab-table-btn"
                    aria-label={`Remove ${desc.title}`}
                    onClick={() => handleRemove(idx)}
                  >
                    <FiTrash2 size={12} aria-hidden="true" /> Remove
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
