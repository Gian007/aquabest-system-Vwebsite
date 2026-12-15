import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FiAlertCircle, FiPackage, FiRefreshCw, FiX } from 'react-icons/fi';
import { useModalFocusTrap } from '../hooks/useModalFocusTrap.js';
import {
  CHANGE_BOTTLE_REASONS,
  formatBottleLifespanLabel,
  inferOldBottleCondition,
  inferOldBottleInventoryState,
  loadLocalBottleUnits,
  normalizeBottleCondition,
  normalizeStockOrigin,
  rankBorrowCandidateBottles,
  replaceOrderBottle,
  resolvePhysicalContainerType
} from '../services/bottleCustodyService.js';
import { formatShortBottleId, formatShortOrderId } from '../utils/shortIds.js';
import { formatUserFacingSupabaseError, supabase, supabaseConfigured } from '../services/supabaseClient.js';

export default function ChangeBottleModal({
  open,
  order,
  currentBottleId = '',
  availableUnits = null,
  actorName = 'Staff',
  actorRole = 'staff',
  isDemo = false,
  onChanged,
  onClose
}) {
  const dialogRef = useRef(null);
  const closeBtnRef = useRef(null);
  const [units, setUnits] = useState(() => (Array.isArray(availableUnits) ? availableUnits : loadLocalBottleUnits()));
  const [formKey, setFormKey] = useState('');
  const [selectedReplacement, setSelectedReplacement] = useState('');
  const [manualReplacement, setManualReplacement] = useState('');
  const [activateFromNewStock, setActivateFromNewStock] = useState(false);
  const [reason, setReason] = useState(CHANGE_BOTTLE_REASONS[0]);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const activeKey = open && order ? `${order.id}:${currentBottleId}` : '';
  if (activeKey && formKey !== activeKey) {
    setFormKey(activeKey);
    setSelectedReplacement('');
    setManualReplacement('');
    setActivateFromNewStock(false);
    setReason(CHANGE_BOTTLE_REASONS[0]);
    setNote('');
    setError('');
  }

  useModalFocusTrap(open, dialogRef, {
    onClose: () => { if (!saving) onClose?.(); },
    initialFocusRef: closeBtnRef
  });

  useEffect(() => {
    if (!open) return;
    if (Array.isArray(availableUnits) && availableUnits.length) return;
    if (!isDemo && supabaseConfigured && supabase) {
      let active = true;
      supabase
        .from('bottle_units')
        .select('*')
        .in('state', ['Available', 'Returned', 'For Refill'])
        .order('id')
        .then(({ data }) => {
          if (active && Array.isArray(data) && data.length) {
            setUnits(data.map((row) => {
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
                cycleCount: Number(row.cycle_count) || 0,
                status: row.state,
                gallonLabel: row.rack_label
              };
            }));
          }
        })
        .catch(() => {});
      return () => { active = false; };
    }
    return undefined;
  }, [open, availableUnits, isDemo]);

  const effectiveUnits = useMemo(
    () =>
      Array.isArray(availableUnits) && availableUnits.length
        ? availableUnits
        : (isDemo ? loadLocalBottleUnits() : units),
    [availableUnits, isDemo, units]
  );

  const targetContainer = useMemo(
    () => resolvePhysicalContainerType(order?.containerType || order?.productId || order?.product || order?.label || '5gal_round'),
    [order]
  );

  const selectableUnits = useMemo(() => {
    const candidates = (effectiveUnits || []).filter((u) => u.id !== currentBottleId);
    return rankBorrowCandidateBottles(candidates, targetContainer.id);
  }, [effectiveUnits, currentBottleId, targetContainer.id]);

  if (!open || !order) return null;

  const rawManual = manualReplacement.trim().toUpperCase();
  const normalizedManual = /^\d{3,6}$/.test(rawManual) ? `AB-BTL-${rawManual}` : rawManual;
  const replacementId = normalizedManual || selectedReplacement.trim().toUpperCase();
  const canSubmit = activateFromNewStock || Boolean(replacementId);
  const predictedInventoryState = inferOldBottleInventoryState(reason);
  const predictedCondition = inferOldBottleCondition(reason);

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (saving) return;
    setError('');
    if (!canSubmit) {
      setError('Select an eligible Second-Hand Bottle ID, type a Bottle ID, or choose to activate a fresh ID from New Stock.');
      return;
    }
    if (!reason.trim()) {
      setError('Choose a reason for changing the bottle.');
      return;
    }
    setSaving(true);
    try {
      const result = await replaceOrderBottle({
        order,
        oldBottleId: currentBottleId,
        newBottleId: activateFromNewStock ? '' : replacementId,
        activateFromNewStock,
        containerType: targetContainer.id,
        reason,
        note,
        actorName,
        actorRole,
        isDemo
      });
      onChanged?.(result);
      onClose?.();
    } catch (err) {
      setError(formatUserFacingSupabaseError(err, 'bottle-assignment'));
    } finally {
      setSaving(false);
    }
  };

  const modal = (
    <div
      className="ab-custody-backdrop"
      role="presentation"
      style={{ zIndex: 1250 }}
      onClick={() => { if (!saving) onClose?.(); }}
    >
      <section
        ref={dialogRef}
        className="ab-custody-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="change-bottle-modal-title"
        tabIndex={-1}
        style={{ maxWidth: 500 }}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="ab-custody-modal-head">
          <div>
            <span className="ab-custody-modal-kicker">INVENTORY &amp; BOTTLE TRACKING</span>
            <h2 id="change-bottle-modal-title">
              <FiRefreshCw size={18} aria-hidden="true" /> Change Bottle
            </h2>
            <p>
              Order {formatShortOrderId(order.orderNumber || order.id)} · {targetContainer.label}. Pick a Second-Hand container or manually type a replacement Bottle ID.
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="ab-custody-close"
            aria-label="Close change bottle dialog"
            disabled={saving}
            onClick={() => onClose?.()}
          >
            <FiX size={18} aria-hidden="true" />
          </button>
        </header>

        <form className="ab-custody-modal-body" onSubmit={handleSubmit} style={{ gap: 13 }}>
          {currentBottleId && (
            <div className="ab-custody-pop-row tone-amber">
              <div className="ab-custody-pop-row-info">
                <strong>Current / Auto-Picked Bottle ID</strong>
                <small>
                  Will be logged as <strong>{predictedInventoryState}</strong>
                  {predictedCondition ? ` (Condition: ${predictedCondition})` : ''}
                </small>
              </div>
              <span className="ab-custody-unit-id" style={{ marginRight: 0 }}>{formatShortBottleId(currentBottleId)}</span>
            </div>
          )}

          <label style={{ display: 'grid', gap: 5, fontSize: 13, fontWeight: 700 }}>
            Manual Replacement Bottle ID (type or scan ID directly)
            <input
              className="form-control"
              value={manualReplacement}
              disabled={saving || activateFromNewStock}
              maxLength={60}
              placeholder="e.g. AB-BTL-482913 or 482913"
              onChange={(e) => {
                setManualReplacement(e.target.value);
                if (e.target.value.trim()) {
                  setSelectedReplacement('');
                  setActivateFromNewStock(false);
                }
                setError('');
              }}
            />
            <small style={{ fontWeight: 500, fontSize: 11.5, opacity: 0.78 }}>
              Type any available station Bottle ID directly when the pre-assigned bottle cannot be found or is unsuitable.
            </small>
          </label>

          {selectableUnits.length > 0 && (
            <label style={{ display: 'grid', gap: 5, fontSize: 13, fontWeight: 700 }}>
              Or choose from station stock (Second-Hand Good prioritized)
              <select
                className="form-select"
                value={selectedReplacement}
                disabled={saving || activateFromNewStock}
                onChange={(e) => {
                  setSelectedReplacement(e.target.value);
                  if (e.target.value) {
                    setManualReplacement('');
                    setActivateFromNewStock(false);
                  }
                  setError('');
                }}
              >
                <option value="">Select from prioritized available bottles…</option>
                {selectableUnits.map((u) => {
                  const originText = normalizeStockOrigin(u.stockOrigin) === 'second_hand' ? 'Second-Hand' : 'New';
                  const condText = normalizeBottleCondition(u.condition);
                  const lifeText = formatBottleLifespanLabel(u);
                  return (
                    <option key={u.id} value={u.id}>
                      {formatShortBottleId(u.id)} — [{originText} · {condText}] {u.label}{lifeText ? ` · ${lifeText}` : ''}{u.gallonLabel ? ` (${u.gallonLabel})` : ''}
                    </option>
                  );
                })}
              </select>
            </label>
          )}

          <label
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 8,
              fontSize: 12.5,
              fontWeight: 650,
              padding: '9px 11px',
              borderRadius: 10,
              border: '1px solid var(--ab-border, #cbd5e1)',
              background: activateFromNewStock ? 'var(--ab-surface-soft, #f0f9ff)' : 'transparent',
              cursor: 'pointer'
            }}
          >
            <input
              type="checkbox"
              checked={activateFromNewStock}
              disabled={saving}
              onChange={(e) => {
                const checked = e.target.checked;
                setActivateFromNewStock(checked);
                if (checked) {
                  setSelectedReplacement('');
                  setManualReplacement('');
                }
                setError('');
              }}
              style={{ marginTop: 2 }}
            />
            <span>
              No eligible Second-Hand bottle available — <strong>activate a fresh Unique Bottle ID from untouched New Stock</strong> ({targetContainer.shortLabel}) on issuance.
            </span>
          </label>

          <label style={{ display: 'grid', gap: 5, fontSize: 13, fontWeight: 700 }}>
            Reason for change (required for inventory audit)
            <select
              className="form-select"
              value={reason}
              disabled={saving}
              onChange={(e) => setReason(e.target.value)}
            >
              {CHANGE_BOTTLE_REASONS.map((opt) => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
            </select>
          </label>

          <label style={{ display: 'grid', gap: 5, fontSize: 13, fontWeight: 700 }}>
            Additional inventory note (optional)
            <textarea
              className="form-control"
              rows={2}
              maxLength={200}
              value={note}
              disabled={saving}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Checked Rack A & B, original bottle missing — swapped to AB-BTL-009"
            />
          </label>

          {error && (
            <p className="onboarding-error" role="alert" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
              <FiAlertCircle size={15} aria-hidden="true" /> {error}
            </p>
          )}

          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
            <button type="button" className="ab-shopee-btn secondary" disabled={saving} onClick={() => onClose?.()}>
              Cancel
            </button>
            <button type="submit" className="ab-shopee-btn primary" disabled={saving || !canSubmit}>
              <FiPackage size={14} aria-hidden="true" /> {saving ? 'Saving…' : 'Confirm Change Bottle'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
}
