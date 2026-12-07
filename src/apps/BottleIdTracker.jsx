import { useEffect, useMemo, useState } from 'react';
import { FiChevronDown, FiPackage, FiPlus, FiSearch, FiX } from 'react-icons/fi';
import {
  AQUABEST_PRODUCTS,
  ASSET_LIFECYCLE_STATUSES,
  INITIAL_BOTTLE_UNITS,
  formatMoney,
  formatShortTimestamp
} from '../data/managerDemo.js';
import { triggerHaptic } from '../services/nativeBridge.js';

export const BOTTLE_UNITS_KEY = 'aquabest-bottle-units-v1';

export function loadBottleUnits() {
  try {
    const raw = window.localStorage.getItem(BOTTLE_UNITS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length) return parsed;
    }
  } catch {
    // Fallback to initial units
  }
  return INITIAL_BOTTLE_UNITS;
}

function saveBottleUnits(units) {
  try {
    window.localStorage.setItem(BOTTLE_UNITS_KEY, JSON.stringify(units));
  } catch {
    // Ignore storage quota errors
  }
}

const stageTone = (status) => {
  if (['Available', 'Returned'].includes(status)) return 'ok';
  if (['Damaged', 'Lost'].includes(status)) return 'warn';
  return '';
};

export default function BottleIdTracker({ onNotice }) {
  const [units, setUnits] = useState(loadBottleUnits);
  const [stageFilter, setStageFilter] = useState('All');
  const [query, setQuery] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [draft, setDraft] = useState({
    productId: 'purified_round5',
    customer: '',
    gallonLabel: '',
    status: 'Available'
  });

  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === BOTTLE_UNITS_KEY) setUnits(loadBottleUnits());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const countsByStage = useMemo(() => {
    const map = {};
    ASSET_LIFECYCLE_STATUSES.forEach((s) => { map[s] = 0; });
    units.forEach((u) => {
      if (map[u.status] !== undefined) map[u.status] += 1;
    });
    return map;
  }, [units]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return units.filter((u) => {
      if (stageFilter !== 'All' && u.status !== stageFilter) return false;
      if (!q) return true;
      return [u.id, u.label, u.customer, u.gallonLabel, u.status]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [units, stageFilter, query]);

  const updateStage = (id, nextStatus) => {
    const today = new Date().toLocaleDateString('en-CA');
    const next = units.map((u) =>
      u.id === id
        ? {
            ...u,
            status: nextStatus,
            customer: nextStatus === 'Available' ? '' : u.customer,
            updatedAt: today
          }
        : u
    );
    setUnits(next);
    saveBottleUnits(next);
    triggerHaptic('light');
    onNotice?.(`Bottle ${id} moved to ${nextStatus}.`);
  };

  const registerBottle = () => {
    const prod = AQUABEST_PRODUCTS.find((p) => p.id === draft.productId) || AQUABEST_PRODUCTS[0];
    const maxNum = units.reduce((m, u) => {
      const n = Number(String(u.id).replace(/\D/g, '')) || 0;
      return Math.max(m, n);
    }, 12);
    const nextId = `AB-BTL-${String(maxNum + 1).padStart(3, '0')}`;
    const entry = {
      id: nextId,
      productId: prod.id,
      label: `${prod.label} (${prod.shape.split(' ')[0]})`,
      unitCost: prod.purchaseCost || 95,
      status: draft.status,
      customer: draft.customer.trim(),
      gallonLabel: draft.gallonLabel.trim() || 'Station Rack',
      updatedAt: new Date().toLocaleDateString('en-CA')
    };
    const next = [entry, ...units];
    setUnits(next);
    saveBottleUnits(next);
    setAddOpen(false);
    setDraft({ productId: 'purified_round5', customer: '', gallonLabel: '', status: 'Available' });
    triggerHaptic('success');
    onNotice?.(`Registered unique Bottle ID ${nextId} (${entry.status}).`);
  };

  const totalCogsValue = units
    .filter((u) => !['Lost', 'Sold'].includes(u.status))
    .reduce((sum, u) => sum + (Number(u.unitCost) || 95), 0);

  return (
    <section className="ab-bottle-tracker" aria-label="Unique Store-Owned Bottle IDs">
      <div className="mgmt-section-title">
        <h2>Unique Bottle IDs (7-Stage Lifecycle)</h2>
        <button type="button" className="mgmt-btn secondary" style={{ minHeight: 38, padding: '6px 12px', fontSize: 12 }} onClick={() => setAddOpen((v) => !v)}>
          {addOpen ? <><FiX /> Cancel</> : <><FiPlus /> Register Bottle ID</>}
        </button>
      </div>
      <p className="mgmt-sub" style={{ marginTop: -4, marginBottom: 12 }}>
        Individual serialized AquaBest containers across all 7 lifecycle stages · Active container asset COGS: <strong className="tnum">{formatMoney(totalCogsValue)}</strong>
      </p>

      {addOpen && (
        <div className="mgmt-card" style={{ marginBottom: 12 }}>
          <div className="mgmt-formgrid">
            <div className="mgmt-field">
              <label htmlFor="btl-prod">Container Type</label>
              <select id="btl-prod" value={draft.productId} onChange={(e) => setDraft((p) => ({ ...p, productId: e.target.value }))}>
                {AQUABEST_PRODUCTS.map((p) => (
                  <option key={p.id} value={p.id}>{p.label} · {p.shape} (COGS {formatMoney(p.purchaseCost)})</option>
                ))}
              </select>
            </div>
            <div className="mgmt-field">
              <label htmlFor="btl-stage">Initial Stage</label>
              <select id="btl-stage" value={draft.status} onChange={(e) => setDraft((p) => ({ ...p, status: e.target.value }))}>
                {ASSET_LIFECYCLE_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div className="mgmt-field">
              <label htmlFor="btl-cust">Assigned Customer (optional)</label>
              <input id="btl-cust" value={draft.customer} onChange={(e) => setDraft((p) => ({ ...p, customer: e.target.value }))} placeholder="e.g. Liza Navarro or Ayala — BDO" />
            </div>
            <div className="mgmt-field">
              <label htmlFor="btl-tag">Unit / Rack Label</label>
              <input id="btl-tag" value={draft.gallonLabel} onChange={(e) => setDraft((p) => ({ ...p, gallonLabel: e.target.value }))} placeholder="e.g. T9-111 or Station Rack A" />
            </div>
          </div>
          <button type="button" className="mgmt-btn full" style={{ marginTop: 12 }} onClick={registerBottle}>
            <FiPackage /> Save Unique Bottle ID
          </button>
        </div>
      )}

      <div className="mgmt-controls" role="group" aria-label="Filter bottles by lifecycle stage">
        <button type="button" className={stageFilter === 'All' ? 'active' : ''} onClick={() => setStageFilter('All')}>
          All ({units.length})
        </button>
        {ASSET_LIFECYCLE_STATUSES.map((s) => (
          <button type="button" key={s} className={stageFilter === s ? 'active' : ''} onClick={() => setStageFilter(s)}>
            {s} ({countsByStage[s] || 0})
          </button>
        ))}
      </div>

      <label className="staffapp-search" style={{ marginBottom: 10 }}>
        <FiSearch />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search Bottle ID (AB-BTL-001), customer, or unit label"
          aria-label="Search unique bottle IDs"
        />
      </label>

      {filtered.map((u) => (
        <article className="mgmt-card mgmt-order" key={u.id}>
          <div className="mgmt-order-head">
            <strong className="ab-order-title">
              {u.id} · {u.label}
            </strong>
            <span className={'mgmt-pill ' + stageTone(u.status)}>{u.status}</span>
          </div>
          {u.gallonLabel && (
            <div className="gallon-tag-row">
              <span className="gallon-tag">{u.gallonLabel}</span>
            </div>
          )}
          <p className="tnum">
            {u.customer ? `Holder: ${u.customer} · ` : 'In Station · '}
            COGS {formatMoney(u.unitCost)} · Updated {formatShortTimestamp(u.updatedAt)}
          </p>
          <div className="mgmt-order-actions" style={{ marginTop: 8 }}>
            <label className="mgmt-sub" htmlFor={`btl-stage-${u.id}`}>Lifecycle Stage</label>
            <div className="ab-stage-select-wrap">
              <select
                id={`btl-stage-${u.id}`}
                aria-label={`Lifecycle stage for ${u.id}`}
                className={'ab-stage-select ' + (stageTone(u.status) ? `tone-${stageTone(u.status)}` : '')}
                value={u.status}
                onChange={(e) => updateStage(u.id, e.target.value)}
              >
                {ASSET_LIFECYCLE_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <FiChevronDown size={14} className="ab-stage-select-chevron" aria-hidden="true" />
            </div>
          </div>
        </article>
      ))}
      {!filtered.length && (
        <div className="mgmt-card">
          <p className="mgmt-sub" style={{ margin: 0 }}>No serialized bottles match this stage or search.</p>
        </div>
      )}
    </section>
  );
}
