import { useEffect, useMemo, useState } from 'react';
import { FiChevronDown, FiPackage, FiPlus, FiSearch, FiX } from 'react-icons/fi';
import {
  ASSET_LIFECYCLE_STATUSES,
  formatMoney,
  formatShortTimestamp
} from '../data/managerDemo.js';
import { managementDataAdapter } from '../services/managementDataAdapter.js';
import { formatUserFacingSupabaseError, supabase } from '../services/supabaseClient.js';
import { triggerHaptic } from '../services/nativeBridge.js';
import { formatShortBottleId } from '../utils/shortIds.js';
import {
  BOTTLE_CONDITION_OPTIONS,
  BOTTLE_UPDATED_EVENT,
  PHYSICAL_CONTAINER_TYPES,
  computeBottleCycleCount,
  computeBottleDurationLabel,
  formatBottleHolderLabel,
  formatBottleLifespanLabel,
  generateNextBottleUnitId,
  loadLocalBottleUnits,
  normalizeBottleCondition,
  normalizeStockOrigin,
  resolvePhysicalContainerType,
  saveLocalBottleUnits
} from '../services/bottleCustodyService.js';

export const BOTTLE_UNITS_KEY = 'aquabest-bottle-units-v1';

export function loadBottleUnits() {
  return loadLocalBottleUnits();
}

const stageTone = (status) => {
  if (['Available', 'Returned'].includes(status)) return 'ok';
  if (['Damaged', 'Lost'].includes(status)) return 'warn';
  return '';
};

const conditionTone = (condition) => {
  const clean = normalizeBottleCondition(condition);
  if (clean === 'Good') return 'ok';
  if (clean === 'Needs Check' || clean === 'Damaged') return 'warn';
  return '';
};

const demoMode = managementDataAdapter.isDemo;
const mapUnit = (row) => {
  const container = resolvePhysicalContainerType(row.container_type || `${row.product_id || ''} ${row.label || ''}`);
  return {
    id: row.id,
    productId: row.product_id || container.defaultProductId,
    containerType: container.id,
    label: container.label,
    stockOrigin: normalizeStockOrigin(row.stock_origin),
    condition: normalizeBottleCondition(row.condition),
    acquiredYear: row.acquired_year ?? null,
    lifespanYears: Number(row.lifespan_years) || container.defaultLifespanYears,
    status: row.state,
    unitCost: row.unit_cost_cents == null ? container.defaultUnitCost : row.unit_cost_cents / 100,
    customer: row.holder_name,
    holderId: row.holder_id,
    gallonLabel: row.rack_label,
    cycleCount: row.cycle_count ?? 1,
    issuedAt: row.issued_at || row.updated_at,
    lastChangeReason: row.last_change_reason || '',
    updatedAt: row.updated_at
  };
};

const REUSABLE_CONTAINERS = PHYSICAL_CONTAINER_TYPES.filter((c) => c.reusable);
const CURRENT_YEAR = new Date().getFullYear();

export default function BottleIdTracker({ onNotice, customers = [] }) {
  const [units, setUnits] = useState(() => (demoMode ? loadBottleUnits() : []));
  const [saving, setSaving] = useState(false);
  const [assignment, setAssignment] = useState(null);
  const [stageFilter, setStageFilter] = useState('All');
  const [originFilter, setOriginFilter] = useState('All');
  const [query, setQuery] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [draft, setDraft] = useState(() => ({
    containerType: '5gal_round',
    stockOrigin: 'second_hand',
    condition: 'Good',
    acquiredYear: String(CURRENT_YEAR - 1),
    lifespanYears: '3',
    cycleCount: '0',
    customer: '',
    gallonLabel: '',
    status: 'Available',
    requestId: crypto.randomUUID()
  }));

  useEffect(() => {
    if (!demoMode) {
      if (!supabase) return;
      let active = true;
      const load = () => supabase.from('bottle_units').select('*').order('updated_at', { ascending: false }).then(({ data, error }) => {
        if (!active) return;
        if (error) onNotice?.('Could not load shared bottle records.');
        else setUnits((data || []).map(mapUnit));
      });
      load();
      window.addEventListener(BOTTLE_UPDATED_EVENT, load);
      const refresh = setInterval(load, 10000);
      return () => { active = false; clearInterval(refresh); window.removeEventListener(BOTTLE_UPDATED_EVENT, load); };
    }
    const onStorage = (e) => {
      if (!e?.key || e.key === BOTTLE_UNITS_KEY) setUnits(loadBottleUnits());
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener(BOTTLE_UPDATED_EVENT, onStorage);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(BOTTLE_UPDATED_EVENT, onStorage);
    };
  }, [onNotice]);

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
      if (originFilter !== 'All' && normalizeStockOrigin(u.stockOrigin) !== originFilter) return false;
      if (!q) return true;
      return [u.id, u.label, u.customer, u.gallonLabel, u.status, u.condition, u.stockOrigin, u.acquiredYear]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [units, stageFilter, originFilter, query]);

  const updateStage = async (id, nextStatus) => {
    if (!demoMode) {
      const current = units.find((unit) => unit.id === id);
      if (!current || saving) return;
      setSaving(true);
      try {
        const { data, error } = await supabase.rpc('update_bottle_unit_v2', {
          p_id: id, p_expected: current.status, p_state: nextStatus
        });
        if (error || !data?.id) throw new Error(error?.message || 'Unable to acknowledge bottle status.');
        setUnits((list) => list.map((item) => (item.id === id ? mapUnit(data) : item)));
      } catch (error) {
        onNotice?.(formatUserFacingSupabaseError(error, 'bottle-status-update'));
      } finally {
        setSaving(false);
      }
      return;
    }
    const nowIso = new Date().toISOString();
    const next = units.map((u) =>
      u.id === id
        ? {
            ...u,
            status: nextStatus,
            customer: nextStatus === 'Available' ? '' : u.customer,
            condition: nextStatus === 'Damaged' ? 'Damaged' : u.condition,
            updatedAt: nowIso
          }
        : u
    );
    setUnits(next);
    saveLocalBottleUnits(next);
    triggerHaptic('light');
    onNotice?.(`Bottle ${id} moved to ${nextStatus}.`);
  };

  const updateCondition = async (id, nextCondition) => {
    const cleanCondition = normalizeBottleCondition(nextCondition);
    if (!demoMode && supabase) {
      if (saving) return;
      setSaving(true);
      try {
        const { data, error } = await supabase.rpc('update_bottle_condition', {
          p_id: id,
          p_condition: cleanCondition
        });
        if (error) throw new Error(error.message || 'Unable to update bottle condition.');
        if (data?.id) setUnits((list) => list.map((item) => (item.id === id ? mapUnit(data) : item)));
        onNotice?.(`Bottle ${id} condition set to ${cleanCondition}.`);
      } catch (error) {
        onNotice?.(formatUserFacingSupabaseError(error, 'bottle-condition-update'));
      } finally {
        setSaving(false);
      }
      return;
    }
    const nowIso = new Date().toISOString();
    const next = units.map((u) => (u.id === id ? { ...u, condition: cleanCondition, updatedAt: nowIso } : u));
    setUnits(next);
    saveLocalBottleUnits(next);
    triggerHaptic('light');
    onNotice?.(`Bottle ${id} condition updated to ${cleanCondition}.`);
  };

  const assignBottle = async (unit) => {
    if (saving || !assignment?.customerId) return;
    if (demoMode) {
      const target = customers.find((c) => String(c.id) === String(assignment.customerId));
      const nowIso = new Date().toISOString();
      const next = units.map((item) =>
        item.id === unit.id
          ? {
              ...item,
              status: 'With Customer',
              holderId: assignment.customerId,
              customer: target?.fullName || target?.name || assignment.customerId,
              issuedAt: nowIso,
              cycleCount: (Number(item.cycleCount) || 0) + 1,
              updatedAt: nowIso
            }
          : item
      );
      setUnits(next);
      saveLocalBottleUnits(next);
      setAssignment(null);
      triggerHaptic('light');
      onNotice?.(`Bottle ${unit.id} assigned to ${target?.fullName || target?.name || 'customer'}.`);
      return;
    }
    setSaving(true);
    try {
      const { data, error } = await supabase.rpc('assign_bottle_unit', {
        p_id: unit.id, p_expected: unit.status, p_customer_id: assignment.customerId
      });
      if (error || !data?.id) throw new Error(error?.message || 'Unable to acknowledge bottle custody.');
      setUnits((list) => list.map((item) => (item.id === data.id ? mapUnit(data) : item)));
      setAssignment(null);
      onNotice?.('Bottle handover saved.');
    } catch (error) {
      onNotice?.(formatUserFacingSupabaseError(error, 'bottle-custody-update'));
    } finally {
      setSaving(false);
    }
  };

  const registerBottle = async () => {
    const container = resolvePhysicalContainerType(draft.containerType);
    const cleanOrigin = normalizeStockOrigin(draft.stockOrigin);
    const cleanCondition = normalizeBottleCondition(draft.condition);
    const cleanYear = Number.isInteger(Number(draft.acquiredYear)) ? Number(draft.acquiredYear) : CURRENT_YEAR;
    const cleanLifespan = Math.max(1, Math.min(15, Number(draft.lifespanYears) || container.defaultLifespanYears));
    const cleanCycles = Math.max(0, Math.floor(Number(draft.cycleCount) || 0));

    if (!demoMode) {
      if (saving) return;
      setSaving(true);
      try {
        let result = await supabase.rpc('register_bottle_unit_v3', {
          p_id: draft.requestId,
          p_product: container.defaultProductId,
          p_container_type: container.id,
          p_state: draft.status,
          p_holder: draft.customer,
          p_rack: draft.gallonLabel || 'Station Rack',
          p_stock_origin: cleanOrigin,
          p_condition: cleanCondition,
          p_acquired_year: cleanYear,
          p_lifespan_years: cleanLifespan,
          p_cycle_count: cleanCycles
        });
        if (result.error && (result.error.code === 'PGRST202' || /register_bottle_unit_v3/i.test(String(result.error.message || '')))) {
          result = await supabase.rpc('register_bottle_unit_v2', {
            p_id: draft.requestId,
            p_product: container.defaultProductId,
            p_state: draft.status,
            p_holder: draft.customer,
            p_rack: draft.gallonLabel || 'Station Rack'
          });
        }
        if (result.error || !result.data?.id) throw new Error(result.error?.message || 'Unable to acknowledge bottle registration.');
        setUnits((list) => [mapUnit(result.data), ...list.filter((item) => item.id !== result.data.id)]);
        setAddOpen(false);
        setDraft({
          containerType: container.id,
          stockOrigin: 'second_hand',
          condition: 'Good',
          acquiredYear: String(CURRENT_YEAR - 1),
          lifespanYears: String(container.defaultLifespanYears),
          cycleCount: '0',
          customer: '',
          gallonLabel: '',
          status: 'Available',
          requestId: crypto.randomUUID()
        });
        onNotice?.(`Bottle ID ${result.data.id} registered (${cleanOrigin === 'second_hand' ? 'Second-Hand' : 'New'} · ${cleanCondition}).`);
      } catch (error) {
        onNotice?.(formatUserFacingSupabaseError(error, 'bottle-registration'));
      } finally {
        setSaving(false);
      }
      return;
    }

    const nextId = generateNextBottleUnitId(units);
    const nowIso = new Date().toISOString();
    const entry = {
      id: nextId,
      productId: container.defaultProductId,
      containerType: container.id,
      label: container.label,
      stockOrigin: cleanOrigin,
      condition: cleanCondition,
      acquiredYear: cleanYear,
      lifespanYears: cleanLifespan,
      cycleCount: cleanCycles,
      unitCost: container.defaultUnitCost,
      status: draft.status,
      customer: draft.customer.trim(),
      gallonLabel: draft.gallonLabel.trim() || 'Station Rack',
      issuedAt: draft.status === 'With Customer' ? nowIso : null,
      updatedAt: nowIso
    };
    const next = [entry, ...units];
    setUnits(next);
    saveLocalBottleUnits(next);
    setAddOpen(false);
    setDraft({
      containerType: '5gal_round',
      stockOrigin: 'second_hand',
      condition: 'Good',
      acquiredYear: String(CURRENT_YEAR - 1),
      lifespanYears: '3',
      cycleCount: '0',
      customer: '',
      gallonLabel: '',
      status: 'Available',
      requestId: crypto.randomUUID()
    });
    triggerHaptic('success');
    onNotice?.(`Registered unique Bottle ID ${nextId} (${cleanOrigin === 'second_hand' ? 'Second-Hand' : 'New'} · ${cleanCondition}).`);
  };

  const totalCogsValue = units
    .filter((u) => !['Lost', 'Sold'].includes(u.status))
    .reduce((sum, u) => sum + (u.unitCost ?? 0), 0);

  const centralizedCounts = {
    total: units.length,
    available: units.filter((u) => u.status === 'Available').length,
    withCustomers: units.filter((u) => u.status === 'With Customer').length,
    inStationFlow: units.filter((u) => ['For Refill', 'Returned'].includes(u.status)).length,
    damagedOrLost: units.filter((u) => ['Damaged', 'Lost'].includes(u.status)).length
  };

  return (
    <section className="ab-bottle-tracker" aria-label="Unique Store-Owned Bottle IDs">
      <div className="mgmt-section-title">
        <h2>Centralized Bottle Monitoring &amp; Unique Bottle IDs</h2>
        <button type="button" className="mgmt-btn secondary" style={{ minHeight: 38, padding: '6px 12px', fontSize: 12 }} onClick={() => setAddOpen((v) => !v)}>
          {addOpen ? <><FiX /> Cancel</> : <><FiPlus /> Register Bottle ID</>}
        </button>
      </div>
      <div className="ab-cust-metrics" style={{ marginBottom: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(125px, 1fr))' }} aria-label="Centralized bottle status totals">
        <div><small>Total Registered</small><strong className="tnum">{centralizedCounts.total}</strong></div>
        <div><small>Available at Station</small><strong className="tnum">{centralizedCounts.available}</strong></div>
        <div><small>With Customers</small><strong className="tnum">{centralizedCounts.withCustomers}</strong></div>
        <div><small>Refill / Returning</small><strong className="tnum">{centralizedCounts.inStationFlow}</strong></div>
        <div><small>Damaged / Lost</small><strong className="tnum">{centralizedCounts.damagedOrLost}</strong></div>
      </div>
      <p className="mgmt-sub" style={{ marginTop: -4, marginBottom: 12 }}>
        Serialized physical containers (decoupled from water type). Second-Hand bottles in Good condition are prioritized first for borrows; untouched New stock gets a Bottle ID only when issued · Recorded container costs: <strong className="tnum">{formatMoney(totalCogsValue)}</strong>
      </p>

      {addOpen && (
        <div className="mgmt-card" style={{ marginBottom: 12 }}>
          <p className="mgmt-sub" style={{ margin: '0 0 10px' }}>
            Register Existing / Second-Hand containers with condition and year/cycle life. Leave untouched brand-new stock in the New Stock pool (via Record Stock IN) so IDs activate only upon first issue.
          </p>
          <div className="mgmt-formgrid">
            <div className="mgmt-field">
              <label htmlFor="btl-prod">Physical Container Type</label>
              <select
                id="btl-prod"
                value={draft.containerType}
                onChange={(e) => {
                  const chosen = resolvePhysicalContainerType(e.target.value);
                  setDraft((p) => ({ ...p, containerType: chosen.id, lifespanYears: String(chosen.defaultLifespanYears) }));
                }}
              >
                {REUSABLE_CONTAINERS.map((c) => (
                  <option key={c.id} value={c.id}>{c.label}</option>
                ))}
              </select>
            </div>
            <div className="mgmt-field">
              <label htmlFor="btl-origin">Stock Origin</label>
              <select id="btl-origin" value={draft.stockOrigin} onChange={(e) => setDraft((p) => ({ ...p, stockOrigin: e.target.value }))}>
                <option value="second_hand">Existing / Second-Hand (Borrow Priority)</option>
                <option value="new">New (Activating on Issue)</option>
              </select>
            </div>
            <div className="mgmt-field">
              <label htmlFor="btl-cond">Condition</label>
              <select id="btl-cond" value={draft.condition} onChange={(e) => setDraft((p) => ({ ...p, condition: e.target.value }))}>
                {BOTTLE_CONDITION_OPTIONS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </div>
            <div className="mgmt-field">
              <label htmlFor="btl-stage">Initial Stage</label>
              <select id="btl-stage" value={draft.status} onChange={(e) => setDraft((p) => ({ ...p, status: e.target.value }))}>
                {ASSET_LIFECYCLE_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div className="mgmt-field">
              <label htmlFor="btl-year">Year Acquired / In-Service</label>
              <input
                id="btl-year"
                type="number"
                min="2015"
                max={CURRENT_YEAR}
                value={draft.acquiredYear}
                onChange={(e) => setDraft((p) => ({ ...p, acquiredYear: e.target.value }))}
              />
            </div>
            <div className="mgmt-field">
              <label htmlFor="btl-cycles">Completed Cycles</label>
              <input
                id="btl-cycles"
                type="number"
                min="0"
                value={draft.cycleCount}
                onChange={(e) => setDraft((p) => ({ ...p, cycleCount: e.target.value }))}
              />
            </div>
            <div className="mgmt-field">
              <label htmlFor="btl-life">Expected Lifespan (Years)</label>
              <input
                id="btl-life"
                type="number"
                min="1"
                max="15"
                value={draft.lifespanYears}
                onChange={(e) => setDraft((p) => ({ ...p, lifespanYears: e.target.value }))}
              />
            </div>
            <div className="mgmt-field">
              <label htmlFor="btl-tag">Unit / Rack Label</label>
              <input id="btl-tag" value={draft.gallonLabel} onChange={(e) => setDraft((p) => ({ ...p, gallonLabel: e.target.value }))} placeholder="e.g. T9-111 or Station Rack A" />
            </div>
            <div className="mgmt-field">
              <label htmlFor="btl-cust">Assigned Customer (optional)</label>
              <input id="btl-cust" value={draft.customer} onChange={(e) => setDraft((p) => ({ ...p, customer: e.target.value }))} placeholder="e.g. Liza Navarro or Ayala — BDO" />
            </div>
          </div>
          <button type="button" className="mgmt-btn full" style={{ marginTop: 12 }} disabled={saving} onClick={registerBottle}>
            <FiPackage /> Save Unique Bottle ID
          </button>
        </div>
      )}

      <div className="mgmt-controls" role="group" aria-label="Filter bottles by stock origin" style={{ marginBottom: 8 }}>
        <button type="button" className={originFilter === 'All' ? 'active' : ''} onClick={() => setOriginFilter('All')}>
          All Origins ({units.length})
        </button>
        <button type="button" className={originFilter === 'second_hand' ? 'active' : ''} onClick={() => setOriginFilter('second_hand')}>
          Second-Hand ({units.filter((u) => normalizeStockOrigin(u.stockOrigin) === 'second_hand').length})
        </button>
        <button type="button" className={originFilter === 'new' ? 'active' : ''} onClick={() => setOriginFilter('new')}>
          Activated from New ({units.filter((u) => normalizeStockOrigin(u.stockOrigin) === 'new').length})
        </button>
      </div>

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
          placeholder="Search Bottle ID (AB-BTL-001), condition, year, customer, or rack"
          aria-label="Search unique bottle IDs"
        />
      </label>

      {filtered.map((u) => {
        const originLabel = normalizeStockOrigin(u.stockOrigin) === 'second_hand' ? 'Second-Hand' : 'New (Activated)';
        const condLabel = normalizeBottleCondition(u.condition);
        const lifespanLabel = formatBottleLifespanLabel(u);
        return (
          <article className="mgmt-card mgmt-order" key={u.id}>
            <div className="mgmt-order-head">
              <strong className="ab-order-title">
                {formatShortBottleId(u.id)} · {u.label}
              </strong>
              <span className={'mgmt-pill ' + stageTone(u.status)}>{u.status}</span>
            </div>
            <div className="gallon-tag-row" style={{ flexWrap: 'wrap' }}>
              <span className="gallon-tag">{originLabel}</span>
              <span className={'mgmt-pill ' + conditionTone(condLabel)} style={{ fontSize: 11, padding: '2px 8px' }}>
                Condition: {condLabel}
              </span>
              {lifespanLabel && <span className="gallon-tag tnum">{lifespanLabel}</span>}
              {u.gallonLabel && <span className="gallon-tag">{u.gallonLabel}</span>}
            </div>
            <p className="tnum">
              {formatBottleHolderLabel(u)} · Cycle #{Math.max(1, computeBottleCycleCount(u))} · {computeBottleDurationLabel(u.issuedAt || u.updatedAt)} · COGS {u.unitCost == null ? 'unknown' : formatMoney(u.unitCost)} · Updated {formatShortTimestamp(u.updatedAt)}
            </p>
            {u.lastChangeReason && (
              <p className="mgmt-sub" style={{ marginTop: 4 }}>
                Inventory swap note: {u.lastChangeReason}
              </p>
            )}
            <div className="mgmt-order-actions" style={{ marginTop: 8, flexWrap: 'wrap', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <label className="mgmt-sub" htmlFor={`btl-stage-${u.id}`}>Lifecycle Stage</label>
                <div className="ab-stage-select-wrap">
                  <select
                    id={`btl-stage-${u.id}`}
                    aria-label={`Lifecycle stage for ${u.id}`}
                    className={'ab-stage-select ' + (stageTone(u.status) ? `tone-${stageTone(u.status)}` : '')}
                    value={u.status}
                    disabled={saving}
                    onChange={(e) => {
                      if (!demoMode && e.target.value === 'With Customer') {
                        setAssignment({ id: u.id, customerId: u.holderId || '' });
                      } else {
                        setAssignment(null);
                        updateStage(u.id, e.target.value);
                      }
                    }}
                  >
                    {ASSET_LIFECYCLE_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                  <FiChevronDown size={14} className="ab-stage-select-chevron" aria-hidden="true" />
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <label className="mgmt-sub" htmlFor={`btl-cond-${u.id}`}>Condition</label>
                <div className="ab-stage-select-wrap">
                  <select
                    id={`btl-cond-${u.id}`}
                    aria-label={`Condition for ${u.id}`}
                    className={'ab-stage-select ' + (conditionTone(condLabel) ? `tone-${conditionTone(condLabel)}` : '')}
                    value={condLabel}
                    disabled={saving}
                    onChange={(e) => updateCondition(u.id, e.target.value)}
                  >
                    {BOTTLE_CONDITION_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>{opt.label}</option>
                    ))}
                  </select>
                  <FiChevronDown size={14} className="ab-stage-select-chevron" aria-hidden="true" />
                </div>
              </div>
            </div>
            {assignment?.id === u.id && (
              <div className="mgmt-field">
                <label htmlFor="btl-assignment-customer">Assign to a registered customer</label>
                <select id="btl-assignment-customer" value={assignment.customerId} disabled={saving}
                  onChange={(event) => setAssignment({ id: u.id, customerId: event.target.value })}>
                  <option value="">Choose a customer</option>
                  {customers.filter((customer) => customer.id && customer.active !== false).map((customer) => (
                    <option key={customer.id} value={customer.id}>{customer.fullName || customer.name}{customer.gallonLabel ? ' · ' + customer.gallonLabel : ''}</option>
                  ))}
                </select>
                <button type="button" className="mgmt-btn secondary" disabled={saving || !assignment.customerId} onClick={() => assignBottle(u)}>Save handover</button>
                <button type="button" className="mgmt-btn secondary" disabled={saving} onClick={() => setAssignment(null)}>Cancel handover</button>
              </div>
            )}
          </article>
        );
      })}
      {!filtered.length && (
        <div className="mgmt-card">
          <p className="mgmt-sub" style={{ margin: 0 }}>No serialized bottles match this stage, origin, or search.</p>
        </div>
      )}
    </section>
  );
}
