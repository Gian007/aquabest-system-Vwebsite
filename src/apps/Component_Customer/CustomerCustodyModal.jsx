import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  FiAlertCircle,
  FiArrowRight,
  FiBell,
  FiCheckCircle,
  FiClock,
  FiPackage,
  FiX
} from 'react-icons/fi';
import { useModalFocusTrap } from '../../hooks/useModalFocusTrap.js';
import { OperationalStateCard, SyncStatusBadge } from '../../components/ui/RoleUiPrimitives.jsx';
import { formatShortTimestamp } from '../../data/managerDemo.js';
import {
  computeBottleCycleCount,
  computeBottleDurationLabel,
  formatBottleLifespanLabel,
  getPhysicalContainerLabel,
  normalizeBottleCondition
} from '../../services/bottleCustodyService.js';
import { formatShortBottleId } from '../../utils/shortIds.js';
import './customerCustody.css';

export function CustomerCustodyPopover({ custody, onOpenFull }) {
  if (!custody?.enabled) return null;
  const { loanBalance, units, reminders, pendingReminders, hasActionNeeded } = custody;

  return (
    <div className="ab-custody-popover" role="region" aria-label="Borrowed bottles preview">
      <div className="ab-custody-pop-head">
        <strong>Borrowed Bottles &amp; Custody</strong>
        <span className={'ab-color-pill ' + (hasActionNeeded ? 'coral' : loanBalance > 0 ? 'amber' : 'emerald')}>
          {hasActionNeeded ? `${pendingReminders.length} Action Needed` : loanBalance > 0 ? `${loanBalance} Borrowed` : 'All Clear'}
        </span>
      </div>

      <div className="ab-custody-pop-body">
        <div className={'ab-custody-pop-row ' + (loanBalance > 0 ? 'tone-amber' : 'tone-emerald')}>
          <div className="ab-custody-pop-row-info">
            <strong>Order Bottle Loans</strong>
            <small>{loanBalance > 0 ? 'Returnable AquaBest containers linked to your orders' : 'No unreturned order bottle loans'}</small>
          </div>
          <span className={'ab-color-pill tnum ' + (loanBalance > 0 ? 'amber' : 'emerald')}>{loanBalance}</span>
        </div>

        {units.slice(0, 2).map((unit) => {
          const cycleCount = computeBottleCycleCount(unit, custody.events || []);
          const duration = computeBottleDurationLabel(unit.issued_at || unit.updated_at);
          const containerLabel = getPhysicalContainerLabel(unit.container_type || unit.containerType || unit.label);
          return (
            <div className="ab-custody-pop-row tone-blue" key={unit.id}>
              <div className="ab-custody-pop-row-info">
                <strong>
                  <span className="ab-custody-unit-id">{formatShortBottleId(unit.id)}</span>
                  {containerLabel}
                </strong>
                <small>Cycle #{Math.max(1, cycleCount)} · {duration}</small>
              </div>
              <span className="ab-color-pill teal">{unit.state}</span>
            </div>
          );
        })}

        {reminders.slice(0, 2).map((reminder) => {
          const isPending = reminder.status === 'Reminder Sent';
          return (
            <div className={'ab-custody-pop-row ' + (isPending ? 'tone-coral' : 'tone-emerald')} key={reminder.id}>
              <div className="ab-custody-pop-row-info">
                <strong>{reminder.reminder_subject || 'Bottle Return Reminder'}</strong>
                <small>{reminder.remaining_qty} bottle(s) · {reminder.preferred_window || 'Confirm return pickup window'}</small>
              </div>
              <span className={'ab-color-pill ' + (isPending ? 'coral' : 'emerald')}>
                {isPending ? 'Confirm' : reminder.status}
              </span>
            </div>
          );
        })}

        {loanBalance === 0 && units.length === 0 && reminders.length === 0 && (
          <p style={{ margin: 0, fontSize: 12.5, color: '#526785' }}>
            No borrowed AquaBest bottles or return reminders right now.
          </p>
        )}
      </div>

      <div className="ab-custody-pop-foot">
        <small>Click to view details &amp; schedule return</small>
        <button type="button" className="ab-custody-pop-cta" onClick={onOpenFull}>
          View Full Details <FiArrowRight size={13} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export default function CustomerCustodyModal({ open, custody, onClose }) {
  const dialogRef = useRef(null);
  const closeBtnRef = useRef(null);
  const [replyWindow, setReplyWindow] = useState({});
  const [replyNote, setReplyNote] = useState({});
  const [confirmFeedback, setConfirmFeedback] = useState('');

  useModalFocusTrap(open, dialogRef, { onClose, initialFocusRef: closeBtnRef });

  if (!open || !custody?.enabled) return null;
  const { loanBalance, units, events = [], reminders, pendingReminders, hasActionNeeded, error, saving, demoMode, confirmReturn } = custody;

  const handleConfirm = async (id) => {
    setConfirmFeedback('');
    try {
      await confirmReturn(id, {
        preferredWindow: replyWindow[id] || 'Morning (9 AM–12 PM)',
        note: replyNote[id] || ''
      });
      setConfirmFeedback('Return pickup window confirmed! Station staff will coordinate your bottle collection.');
    } catch {
      // Error surfaced via custody.error
    }
  };

  const modal = (
    <div className="ab-custody-backdrop" role="presentation" onClick={onClose}>
      <section
        ref={dialogRef}
        className="ab-custody-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ab-custody-modal-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="ab-custody-modal-head">
          <div>
            <span className="ab-custody-modal-kicker">CONTAINER TRACKING &amp; RETURNS</span>
            <h2 id="ab-custody-modal-title">
              <FiPackage size={19} aria-hidden="true" /> Borrowed Bottles &amp; Custody
            </h2>
            <p>
              Track borrowed order loans, registered bottle IDs, and confirm return pickup windows.
              {demoMode ? ' (Local Demo Mode)' : ''}
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="ab-custody-close"
            aria-label="Close borrowed bottles dialog"
            onClick={onClose}
          >
            <FiX size={18} aria-hidden="true" />
          </button>
        </header>

        <div className="ab-custody-modal-body">
          {/* Color-coded KPI summary strip */}
          <div className="ab-custody-kpi-grid">
            <div className={'ab-custody-kpi ' + (loanBalance > 0 ? 'tone-amber' : 'tone-emerald')}>
              <span>Order Bottle Loans</span>
              <strong className="tnum">{loanBalance}</strong>
              <small>{loanBalance > 0 ? 'Outstanding to return' : 'All returned'}</small>
            </div>
            <div className="ab-custody-kpi tone-blue">
              <span>Registered Bottles</span>
              <strong className="tnum">{units.length}</strong>
              <small>Listed separately</small>
            </div>
            <div className={'ab-custody-kpi ' + (hasActionNeeded ? 'tone-coral' : 'tone-emerald')}>
              <span>Return Reminders</span>
              <strong className="tnum">{pendingReminders.length}</strong>
              <small>{hasActionNeeded ? 'Awaiting confirmation' : 'No pending action'}</small>
            </div>
          </div>

          {error && <OperationalStateCard variant="error" title={error} />}
          {confirmFeedback && (
            <div className="ab-custody-pop-row tone-emerald" role="status">
              <div className="ab-custody-pop-row-info">
                <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <FiCheckCircle size={15} aria-hidden="true" /> {confirmFeedback}
                </strong>
              </div>
            </div>
          )}

          {/* Registered Serialized Custody */}
          <section className="ab-custody-section" aria-label="Individually registered bottles">
            <h3 className="ab-custody-section-title">
              <span>Unique Bottle IDs &amp; Cycle Tracking</span>
              <span className="ab-color-pill blue">ID Always Monitored</span>
            </h3>
            {units.length > 0 ? (
              units.map((unit) => {
                const cycleNum = Math.max(1, computeBottleCycleCount(unit, events));
                const durationLabel = computeBottleDurationLabel(unit.issued_at || unit.updated_at);
                const lifespanLabel = formatBottleLifespanLabel(unit);
                const containerLabel = getPhysicalContainerLabel(unit.container_type || unit.containerType || unit.label);
                const condLabel = unit.condition ? normalizeBottleCondition(unit.condition) : '';
                const issuedText = unit.issued_at || unit.updated_at
                  ? formatShortTimestamp(unit.issued_at || unit.updated_at)
                  : '';
                return (
                  <div className="ab-custody-unit-card" key={unit.id}>
                    <div style={{ display: 'grid', gap: 4 }}>
                      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                        <span className="ab-custody-unit-id">{formatShortBottleId(unit.id)}</span>
                        <strong>{containerLabel}</strong>
                        {condLabel && <span className="ab-color-pill blue">{condLabel}</span>}
                      </div>
                      <small style={{ fontSize: 12, opacity: 0.85 }}>
                        {lifespanLabel || `Cycle #${cycleNum}`} · {durationLabel}
                        {issuedText ? ` · Since ${issuedText}` : ''}
                      </small>
                    </div>
                    <span className={'ab-color-pill ' + (unit.state === 'With Customer' ? 'teal' : unit.state === 'Returned' ? 'emerald' : 'coral')}>
                      {unit.state}
                    </span>
                  </div>
                );
              })
            ) : (
              <p style={{ margin: 0, fontSize: 13, opacity: 0.8 }}>
                No individually serialized bottles are currently assigned to your account.
              </p>
            )}

            {events.length > 0 && (
              <div style={{ display: 'grid', gap: 6, marginTop: 4 }}>
                <small style={{ fontSize: 11.5, fontWeight: 750, opacity: 0.78 }}>
                  Bottle Cycle History (Bottle ID remains tracked even after return &amp; label masking)
                </small>
                {events.slice(0, 6).map((evt, idx) => (
                  <div className="ab-custody-pop-row" key={evt.id || `${evt.unit_id}-${idx}`}>
                    <div className="ab-custody-pop-row-info">
                      <strong>
                        <span className="ab-custody-unit-id">{formatShortBottleId(evt.unit_id)}</span>
                        {evt.prior_state ? `${evt.prior_state} → ${evt.state}` : evt.state}
                      </strong>
                      <small>
                        {evt.note || (evt.state === 'Returned' ? 'Returned — customer name covered, Bottle ID preserved' : 'Lifecycle update')}
                        {evt.happened_at ? ` · ${formatShortTimestamp(evt.happened_at)}` : ''}
                      </small>
                    </div>
                    <span className={'ab-color-pill ' + (evt.state === 'Returned' ? 'emerald' : evt.state === 'With Customer' ? 'teal' : 'blue')}>
                      {evt.state}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Collection Reminders */}
          <section className="ab-custody-section" aria-label="Bottle return reminders">
            <h3 className="ab-custody-section-title">
              <span>Return Reminders &amp; Pickup Schedule</span>
              {hasActionNeeded && (
                <span className="ab-color-pill coral">
                  <FiBell size={11} aria-hidden="true" /> Action Needed
                </span>
              )}
            </h3>
            {reminders.length > 0 ? (
              reminders.map((reminder) => {
                const isPending = reminder.status === 'Reminder Sent';
                return (
                  <article
                    className={'ab-custody-reminder-card' + (isPending ? '' : ' is-confirmed')}
                    key={reminder.id}
                  >
                    <div className="ab-custody-reminder-head">
                      <h4>{reminder.reminder_subject || 'Borrowed Container Return Reminder'}</h4>
                      <span className={'ab-color-pill ' + (isPending ? 'coral' : 'emerald')}>
                        {isPending ? <FiAlertCircle size={12} aria-hidden="true" /> : <FiCheckCircle size={12} aria-hidden="true" />}
                        {reminder.status}
                      </span>
                    </div>
                    <p className="ab-custody-reminder-msg">{reminder.reminder_message}</p>
                    <div className="ab-custody-reminder-meta">
                      <span className="ab-color-pill amber tnum">{reminder.remaining_qty} bottle(s) to return</span>
                      {reminder.preferred_window && (
                        <span className="ab-color-pill purple">
                          <FiClock size={11} aria-hidden="true" /> {reminder.preferred_window}
                        </span>
                      )}
                    </div>
                    {saving === reminder.id && <SyncStatusBadge status="pending" />}
                    {isPending && (
                      <div className="ab-custody-form">
                        <label>
                          Preferred return pickup window
                          <select
                            className="form-select"
                            value={replyWindow[reminder.id] || 'Morning (9 AM–12 PM)'}
                            onChange={(e) => setReplyWindow((p) => ({ ...p, [reminder.id]: e.target.value }))}
                            disabled={saving !== null}
                          >
                            <option value="Morning (9 AM–12 PM)">Morning (9 AM–12 PM)</option>
                            <option value="Afternoon (1 PM–5 PM)">Afternoon (1 PM–5 PM)</option>
                          </select>
                        </label>
                        <label>
                          Short note for rider (optional)
                          <input
                            className="form-control"
                            maxLength={140}
                            placeholder="e.g. Bottles are ready at lobby guard"
                            value={replyNote[reminder.id] || ''}
                            onChange={(e) => setReplyNote((p) => ({ ...p, [reminder.id]: e.target.value }))}
                            disabled={saving !== null}
                          />
                        </label>
                        <button
                          type="button"
                          className="btn order-primary"
                          onClick={() => handleConfirm(reminder.id)}
                          disabled={saving !== null}
                        >
                          <FiCheckCircle aria-hidden="true" /> Confirm bottle return pickup
                        </button>
                      </div>
                    )}
                  </article>
                );
              })
            ) : (
              <p style={{ margin: 0, fontSize: 13, color: '#526785' }}>
                You have no active return reminders at the moment.
              </p>
            )}
          </section>
        </div>
      </section>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
}
