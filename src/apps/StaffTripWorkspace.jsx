import { useEffect, useMemo, useState } from 'react';
import { FiAlertTriangle, FiCamera, FiCheckCircle, FiClipboard, FiClock, FiFileText, FiMapPin, FiPlay, FiTruck, FiWifiOff, FiXCircle } from 'react-icons/fi';
import { formatUserFacingSupabaseError } from '../services/supabaseClient.js';
import PesoIcon from '../components/PesoIcon.jsx';
import OrderMetaStrip from '../components/OrderMetaStrip.jsx';
import { formatMoney, formatOrderTitle } from '../data/managerDemo.js';
import { consolidateOrderHistory, isOrderCancelled } from '../utils/orderStatusWorkflow.js';
import {
  classifyEndOfDayOrder,
  getOrderScheduledDateIso
} from '../utils/deliveryScheduleCutoffs.js';

const labelFor = (o) =>
  o.stage === 'collectionClaimed' || o.stage === 'collectionTransit' ? 'Collect' : o.stage === 'refilling' ? 'Preparation' : 'Delivery';
const stageLabel = (o) =>
  o.stage === 'out'
    ? 'Out for Delivery'
    : o.stage === 'delivery'
      ? 'Claimed — Ready to dispatch'
      : o.stage === 'collectionTransit'
        ? 'Return bottles to station'
        : o.stage === 'refilling'
          ? 'Preparing'
          : 'Ready to collect';
const completedDateOf = (order) => {
  const value = order.completedAtISO || order.completed_at || order.cancelledAt || order.createdAtISO || order.created_at || order.date || '';
  if (!value) return '';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value).slice(0, 10) : parsed.toLocaleDateString('en-CA');
};

export default function StaffTripWorkspace({
  assigned,
  visibleAssigned,
  completed,
  trips,
  online,
  onDispatch,
  onComplete,
  onAction,
  onDetails,
  onCloseTrip,
  onIssue,
  onCancelOrder,
  onSubmitRemittance,
  onRemittanceFollowup,
  onOpenMap,
  onViewReceipt,
  requestedTab = null,
  unseenCompletedCount = 0,
  recentCompletedId = '',
  onViewedCompleted
}) {
  const [selected, setSelected] = useState([]);
  const [tab, setTab] = useState('active');
  const [completedDate, setCompletedDate] = useState('');
  const [tripDetails, setTripDetails] = useState(null);
  const [handoverNote, setHandoverNote] = useState(null);
  const [handoverBusy, setHandoverBusy] = useState(false);
  const [handoverError, setHandoverError] = useState('');
  const respondToHandover = async (event, order, action) => {
    event.preventDefault();
    if (handoverBusy || !handoverNote?.reason.trim()) return;
    setHandoverBusy(true);
    setHandoverError('');
    try {
      await onRemittanceFollowup(order, action, handoverNote.reason);
      setHandoverNote(null);
    } catch (error) { setHandoverError(formatUserFacingSupabaseError(error, 'staff-trip-handover')); }
    finally { setHandoverBusy(false); }
  };

  useEffect(() => {
    if (requestedTab === 'completed' || requestedTab === 'active') {
      setTab(requestedTab);
      if (requestedTab === 'completed') onViewedCompleted?.();
    }
  }, [requestedTab, onViewedCompleted]);
  const allActiveTrips = trips.filter((t) => t.status !== 'closed');
  const activeTrip = allActiveTrips[0];
  const staffOrders = [...assigned, ...completed];
  const matchedTripOrders = activeTrip
    ? staffOrders.filter((o) => o.tripId === activeTrip.id || (activeTrip.orderIds || []).includes(o.id))
    : [];
  // If trip_stops is temporarily unavailable, keep the staff member's active
  // out-for-delivery work visible instead of rendering an empty 0/0 trip card.
  const tripOrders = activeTrip
    ? (matchedTripOrders.length ? matchedTripOrders : assigned.filter((o) => o.stage === 'out'))
    : [];
  const delivered = tripOrders.filter((o) => o.stage === 'delivered');
  const waiting = tripOrders.filter((o) => o.stage === 'out');
  const failed = tripOrders.filter((o) => o.stage === 'failed');
  const carriedOverAssigned = useMemo(
    () =>
      visibleAssigned
        .map((o) => ({ order: o, eod: classifyEndOfDayOrder(o) }))
        .filter(({ eod }) => eod.category === 'carry_over_claimed' || eod.category === 'financial_review_hold')
        .sort((a, b) => (b.eod.daysCarriedOver || 0) - (a.eod.daysCarriedOver || 0)),
    [visibleAssigned]
  );
  const carriedOverIdSet = useMemo(() => new Set(carriedOverAssigned.map(({ order }) => order.id)), [carriedOverAssigned]);
  const available = visibleAssigned.filter((o) => o.stage === 'delivery' && !carriedOverIdSet.has(o.id));
  const selectedValid = available.filter((o) => selected.includes(o.id));
  const otherTasks = visibleAssigned.filter((o) => o.stage !== 'out' && !carriedOverIdSet.has(o.id));
  const resumeCarriedOverTask = (order) => {
    if (!order) return;
    if (order.stage === 'out') {
      onComplete?.(order.id);
      return;
    }
    if (order.stage === 'delivery') {
      onDispatch?.([order.id]);
      return;
    }
    onDetails?.(order.id);
  };
  const completedOrders = useMemo(
    () =>
      consolidateOrderHistory(
        completed.filter((o) => ['delivered', 'picked', 'walkin_completed', 'failed'].includes(o.stage) || isOrderCancelled(o))
      ).filter((order) => !completedDate || completedDateOf(order) === completedDate),
    [completed, completedDate]
  );
  const visibleTrips = useMemo(() => trips.slice().reverse(), [trips]);
  const availableKeys = available.map((o) => o.id).join('|');

  useEffect(() => {
    setSelected((prev) => {
      const next = prev.filter((id) => availableKeys.split('|').includes(id));
      return next.length === prev.length ? prev : next;
    });
  }, [availableKeys]);

  return (
    <div className="staffapp-trip-workspace">
      <section className="staffapp-panel" aria-label="My Tasks summary" style={{ marginBottom: 12, padding: '12px 14px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div>
            <strong style={{ fontSize: 13, letterSpacing: '0.04em', textTransform: 'uppercase' }}>MY TASKS</strong>
            <p className="staffapp-muted" style={{ margin: '2px 0 0', fontSize: 12.5 }}>
              <strong className="tnum">{assigned.length}</strong> active assigned task{assigned.length === 1 ? '' : 's'}
              {carriedOverAssigned.length > 0 ? (
                <> · <strong style={{ color: '#b42318' }} className="tnum">{carriedOverAssigned.length} unfinished / carried over requiring attention</strong></>
              ) : (
                ' · All tasks on schedule'
              )}
            </p>
          </div>
          <div className="staffapp-trip-switch" role="group" aria-label="Task status" style={{ margin: 0 }}>
            <button type="button" className={tab === 'active' ? 'active' : ''} onClick={() => setTab('active')}>
              Active ({assigned.length})
            </button>
            <button
              type="button"
              className={(tab === 'completed' ? 'active' : '') + (unseenCompletedCount > 0 ? ' has-new' : '')}
              onClick={() => {
                setTab('completed');
                onViewedCompleted?.();
              }}
            >
              <span>Completed ({completedOrders.length})</span>
              {unseenCompletedCount > 0 && (
                <em className="staffapp-completed-new-pill">+{unseenCompletedCount} new</em>
              )}
            </button>
          </div>
        </div>
      </section>
      {tab === 'active' ? (
        <>
          {carriedOverAssigned.length > 0 && (
            <section
              className="staffapp-panel"
              aria-label="Unfinished and carried-over tasks"
              style={{
                marginBottom: 14,
                padding: '14px',
                border: '1.5px solid rgba(180, 35, 24, 0.45)',
                background: 'rgba(254, 242, 242, 0.85)'
              }}
            >
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}>
                <h2 style={{ margin: 0, fontSize: 14, color: '#991b1b', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <FiAlertTriangle aria-hidden="true" /> UNFINISHED / CARRIED-OVER TASKS ({carriedOverAssigned.length})
                </h2>
                <span className="mgmt-pill warn" style={{ background: '#fee2e2', color: '#991b1b', borderColor: '#fca5a5' }}>
                  Requires Immediate Action
                </span>
              </div>
              <div style={{ display: 'grid', gap: 10 }}>
                {carriedOverAssigned.map(({ order: o, eod }) => {
                  const origDate = getOrderScheduledDateIso(o) || String(o.date || o.createdAt || '').slice(0, 10) || 'Previous day';
                  const qty = o.quantity || o.items?.reduce((n, i) => n + (Number(i.quantity) || 0), 0) || 1;
                  return (
                    <article
                      key={`carry-${o.id}`}
                      className="staffapp-task-mini"
                      style={{
                        border: '1px solid rgba(217, 119, 6, 0.5)',
                        background: 'var(--a-surface, #ffffff)'
                      }}
                    >
                      <div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                          <span className="mgmt-pill warn" style={{ background: '#dc2626', color: '#fff', borderColor: '#dc2626', fontWeight: 800 }}>
                            OVERDUE
                          </span>
                          <span className="mgmt-pill warn" style={{ background: '#fef3c7', color: '#92400e', borderColor: '#f59e0b', fontWeight: 700 }}>
                            <FiClock size={11} aria-hidden="true" /> CARRIED OVER · {eod.daysCarriedOver}d
                          </span>
                          <span className="staffapp-mini-type">{labelFor(o)}</span>
                        </div>
                        <strong className="ab-order-title" title={`${o.id} · ${o.customer}`}>
                          {formatOrderTitle(o.customer, o.id)}
                        </strong>
                        {o.gallonLabel && (
                          <div className="gallon-tag-row">
                            <span className="gallon-tag">{o.gallonLabel}</span>
                          </div>
                        )}
                        <OrderMetaStrip order={o} compact />
                        <small style={{ display: 'block' }}>
                          Original date: <strong className="tnum">{origDate}</strong> · {o.service || 'Delivery'} · <strong className="tnum">{qty} container{qty === 1 ? '' : 's'}</strong>
                        </small>
                        <small style={{ display: 'block' }}>
                          Last activity: <strong>{stageLabel(o)}</strong> · Assigned: <strong>{o.claimedBy || o.assigned || 'Assigned to you'}</strong>
                        </small>
                      </div>
                      <div className="staffapp-mini-actions">
                        <button type="button" className="staffapp-primary" onClick={() => resumeCarriedOverTask(o)}>
                          <FiPlay aria-hidden="true" /> Resume Task
                        </button>
                        <button type="button" className="staffapp-secondary" onClick={() => onDetails(o.id)}>Details</button>
                        {onOpenMap && (o.address || o.latitude != null) && (
                          <button type="button" className="staffapp-secondary ab-map-trigger-btn" onClick={() => onOpenMap(o)}>
                            <FiMapPin /> Map
                          </button>
                        )}
                        {onAction(o)}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}
          {activeTrip && (
            <section className="staffapp-trip-panel">
              <div className="staffapp-trip-head">
                <span><FiTruck /> ACTIVE DELIVERY TRIP</span>
                <strong className="tnum">{delivered.length}/{tripOrders.length} delivered</strong>
              </div>
              <div className="staffapp-trip-meter">
                <span style={{ width: `${tripOrders.length ? Math.round((100 * delivered.length) / tripOrders.length) : 0}%` }} />
              </div>
              <p>{waiting.length} remaining · {failed.length} issues · {online ? 'Network available' : 'No network detected'}</p>
              {!online && (
                <p className="staffapp-trip-offline">
                  <FiWifiOff /> Offline mode active — delivery records save locally until synced.
                </p>
              )}
              {waiting.map((o) => (
                <article className="staffapp-trip-stop" key={o.id}>
                  <div>
                    <strong className="ab-order-title" title={`${o.id} · ${o.customer}`}>
                      {formatOrderTitle(o.customer, o.id)}
                    </strong>
                    {o.gallonLabel && (
                      <div className="gallon-tag-row">
                        <span className="gallon-tag">{o.gallonLabel}</span>
                      </div>
                    )}
                    <OrderMetaStrip order={o} compact />
                    <small>{o.quantity || o.items?.reduce((n, i) => n + i.quantity, 0)} containers · {formatMoney(o.amount)}</small>
                    {o.address && <small><FiMapPin /> {o.address}</small>}
                  </div>
                  <div className="staffapp-stop-actions">
                    <button type="button" className="staffapp-primary" onClick={() => onComplete(o.id)}>
                      <FiCamera /> Confirm Delivered
                    </button>
                    {onCancelOrder && (
                      <button type="button" className="staffapp-secondary staffapp-danger-btn" onClick={() => onCancelOrder(o.id)}>
                        <FiXCircle /> Cancel Order
                      </button>
                    )}
                    <button type="button" className="staffapp-secondary" onClick={() => onIssue(o.id)}>
                      Report Issue
                    </button>
                    {onOpenMap && (
                      <button
                        type="button"
                        className="staffapp-secondary ab-map-trigger-btn"
                        onClick={() => onOpenMap(o)}
                        title="Open interactive map, OSRM route, and contact info"
                      >
                        <FiMapPin /> Location &amp; Map
                      </button>
                    )}
                  </div>
                </article>
              ))}
              <div className="staffapp-trip-actions">
                <button type="button" className="staffapp-secondary" onClick={() => setTripDetails(activeTrip.id)}>Trip summary</button>
                <button type="button" className="staffapp-primary" disabled={waiting.length > 0 || tripOrders.length === 0} onClick={() => onCloseTrip(activeTrip.id)}>
                  Finish Trip
                </button>
              </div>
            </section>
          )}
          {available.length > 0 && (
            <section className="staffapp-dispatch-panel">
              <div className="staffapp-trip-head">
                <span><FiClipboard /> PREPARE DELIVERY</span>
                <strong>{selectedValid.length} selected</strong>
              </div>
              <p>Select claimed delivery orders to dispatch on your trip. Confirm each customer handover separately.</p>
              <div className="staffapp-dispatch-tools">
                <button type="button" onClick={() => setSelected(available.map((o) => o.id))}>Select all ({available.length})</button>
                <button type="button" onClick={() => setSelected([])}>Clear selection</button>
              </div>
              {available.map((o) => (
                <label className="staffapp-dispatch-item" key={o.id}>
                  <input
                    type="checkbox"
                    checked={selected.includes(o.id)}
                    onChange={(e) => setSelected((prev) => (e.target.checked ? [...prev, o.id] : prev.filter((id) => id !== o.id)))}
                  />
                  <span>
                    <strong className="ab-order-title" title={`${o.id} · ${o.customer}`}>
                      {formatOrderTitle(o.customer, o.id)}
                    </strong>
                    {o.gallonLabel && (
                      <div className="gallon-tag-row">
                        <span className="gallon-tag">{o.gallonLabel}</span>
                      </div>
                    )}
                    <small>{o.address || 'No address provided'}</small>
                  </span>
                  {onOpenMap && (
                    <button
                      type="button"
                      className="staffapp-secondary ab-map-trigger-btn ab-map-trigger-compact"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onOpenMap(o);
                      }}
                      title="View delivery route & customer info"
                    >
                      <FiMapPin /> Map
                    </button>
                  )}
                </label>
              ))}
              <button
                type="button"
                className="staffapp-primary staffapp-dispatch-submit"
                disabled={!selectedValid.length}
                onClick={() => {
                  onDispatch(selectedValid.map((o) => o.id));
                  setSelected([]);
                }}
              >
                <FiTruck /> Out for Delivery ({selectedValid.length})
              </button>
            </section>
          )}
          <section className="staffapp-task-remaining">
            <h2>ACTIVE TASKS <small>{otherTasks.filter((o) => o.stage !== 'delivery').length}</small></h2>
            {otherTasks
              .filter((o) => o.stage !== 'delivery')
              .map((o) => (
                <article key={o.id} className={'staffapp-task-mini staffapp-type-' + (labelFor(o) === 'Collect' ? 'collection' : labelFor(o) === 'Refill' ? 'refill' : 'delivery')}>
                  <div>
                    <span className="staffapp-mini-type">{labelFor(o)}</span>
                    <strong className="ab-order-title" title={`${o.id} · ${o.customer}`}>
                      {formatOrderTitle(o.customer, o.id)}
                    </strong>
                    {o.gallonLabel && (
                      <div className="gallon-tag-row">
                        <span className="gallon-tag">{o.gallonLabel}</span>
                      </div>
                    )}
                    <OrderMetaStrip order={o} compact />
                    <small>{stageLabel(o)}</small>
                  </div>
                  <div className="staffapp-mini-actions">
                    {onViewReceipt && (
                      <button type="button" className="staffapp-secondary" onClick={() => onViewReceipt(o)}>
                        <FiFileText /> Receipt
                      </button>
                    )}
                    <button type="button" className="staffapp-secondary" onClick={() => onDetails(o.id)}>Details</button>
                    {onOpenMap && (o.address || o.latitude != null) && (
                      <button type="button" className="staffapp-secondary ab-map-trigger-btn" onClick={() => onOpenMap(o)}>
                        <FiMapPin /> Map
                      </button>
                    )}
                    {onAction(o)}
                  </div>
                </article>
              ))}
            {!otherTasks.filter((o) => o.stage !== 'delivery').length && !available.length && !activeTrip && (
              <p className="staffapp-muted">No assigned tasks. Claim open work in Queues.</p>
            )}
          </section>
        </>
      ) : (
        <>
          <section className="staffapp-task-remaining">
            <div className="staffapp-completed-heading">
              <h2>Completed Orders &amp; Automatic Cash Handover</h2>
              <label>
                <span>Completed date</span>
                <input type="date" value={completedDate} onChange={(event) => setCompletedDate(event.target.value)} aria-label="Show completed tasks for date" />
              </label>
              {completedDate && <button type="button" className="staffapp-secondary" onClick={() => setCompletedDate('')}>All dates</button>}
            </div>
            {completedOrders.map((o) => {
              const cashAmt = Number(o.cashCollected || 0);
              const hasCash = o.stage === 'delivered' && cashAmt > 0;
              const remStatus = String(o.remittance || '').trim();
              const needsResponse = ['Correction Requested', 'Rejected', 'Discrepancy'].includes(remStatus);
              const cashHandoverLabel = !hasCash
                ? (o.proofStorage === 'indexeddb' ? 'Photo proof saved on device' : 'Completed · No cash handover needed')
                : remStatus === 'Verified'
                  ? 'Cash Handover Verified by Manager'
                  : needsResponse
                    ? `Discrepancy / Response Required (${remStatus})`
                    : 'Cash Recorded Automatically — Awaiting Manager Handover Confirmation';
              const isJustCompleted = Boolean(recentCompletedId && o.id === recentCompletedId);
              return (
                <article className={'staffapp-task-mini ab-history-card' + (isJustCompleted ? ' is-just-completed' : '')} key={o.id}>
                  <div>
                    <div className="staffapp-completed-title-row">
                      <strong className="ab-order-title" title={`${o.id} · ${o.customer}`}>
                        {formatOrderTitle(o.customer, o.id)}
                      </strong>
                      {isJustCompleted && <span className="staffapp-just-done-badge">Just Completed</span>}
                    </div>
                    {o.gallonLabel && (
                      <div className="gallon-tag-row">
                        <span className="gallon-tag">{o.gallonLabel}</span>
                      </div>
                    )}
                    <OrderMetaStrip order={o} compact />
                    <small>
                      {isOrderCancelled(o) ? 'Cancelled' : o.stage === 'delivered' ? 'Delivered' : o.stage === 'walkin_completed' ? 'Walk-in Counter' : 'Picked Up'} ·{' '}
                      <span className="tnum">{formatMoney(isOrderCancelled(o) ? 0 : o.stage === 'walkin_completed' ? o.amount : cashAmt)}</span>
                    </small>
                    <small>
                      {cashHandoverLabel}
                    </small>
                  </div>
                  <div className="ab-history-actions-left">
                    <button type="button" className="staffapp-secondary" onClick={() => onDetails(o.id)}>Details</button>
                    {onViewReceipt && (
                      <button type="button" className="staffapp-secondary" onClick={() => onViewReceipt(o)}>
                        <FiFileText /> Receipt
                      </button>
                    )}
                    {hasCash && remStatus === 'Verified' && (
                      <span className="staffapp-payment-badge"><FiCheckCircle /> Verified</span>
                    )}
                    {hasCash && remStatus !== 'Verified' && !needsResponse && (
                      <span className="staffapp-payment-badge"><PesoIcon /> Awaiting Manager Confirmation</span>
                    )}
                    {onRemittanceFollowup && o.remittanceId && remStatus !== 'Verified' && (
                      <button type="button" className="staffapp-secondary" disabled={handoverBusy} onClick={() => {
                        setHandoverError('');
                        setHandoverNote({ id: o.id, reason: '' });
                      }}>{needsResponse ? 'Respond to discrepancy' : 'Report discrepancy'}</button>
                    )}
                  </div>
                  {o.remittanceReviewNote && <p className="staffapp-muted">{o.remittanceReviewNote}</p>}
                  {handoverNote?.id === o.id && (
                    <form className="mgmt-field" onSubmit={(event) => respondToHandover(event, o, needsResponse ? 'respond' : 'report')}>
                      <label htmlFor="staff-remittance-response">Explain the cash discrepancy or correction</label>
                      <textarea id="staff-remittance-response" required maxLength={500} disabled={handoverBusy}
                        value={handoverNote.reason} onChange={(event) => setHandoverNote({ ...handoverNote, reason: event.target.value })} />
                      {handoverError && <p role="alert">{handoverError}</p>}
                      <button type="submit" className="staffapp-primary" disabled={handoverBusy}>Save response</button>
                      <button type="button" className="staffapp-secondary" disabled={handoverBusy} onClick={() => setHandoverNote(null)}>Cancel</button>
                    </form>
                  )}
                </article>
              );
            })}
            {!completedOrders.length && <p className="staffapp-muted">No completed tasks yet on this device.</p>}
          </section>
          <section className="staffapp-task-remaining">
            <h2>Trip History</h2>
            {visibleTrips.map((t) => (
              <button type="button" className="staffapp-trip-history" key={t.id} onClick={() => setTripDetails(t.id)}>
                <FiTruck /> {new Date(t.startedAt).toLocaleString('en-PH')} · {t.orderIds.length} stops · {t.status === 'closed' ? 'Finished' : 'Active'}
              </button>
            ))}
          </section>
        </>
      )}
      {tripDetails && (
        <div className="staffapp-overlay" onClick={() => setTripDetails(null)}>
          <section className="staffapp-sheet staffapp-trip-summary" role="dialog" aria-modal="true" aria-label="Delivery trip summary" onClick={(e) => e.stopPropagation()}>
            <div className="staffapp-sheet-head">
              <h2>Trip Summary</h2>
              <button type="button" aria-label="Close summary" onClick={() => setTripDetails(null)}>×</button>
            </div>
            {(() => {
              const trip = trips.find((t) => t.id === tripDetails);
              const tOrders = [...assigned, ...completed].filter((o) => o.tripId === tripDetails);
              const total = tOrders.reduce((a, o) => a + (o.stage === 'delivered' ? Number(o.cashCollected) || 0 : 0), 0);
              return trip ? (
                <>
                  <p className="staffapp-muted">{new Date(trip.startedAt).toLocaleString('en-PH')} · {trip.status === 'closed' ? 'Finished' : 'Active'}</p>
                  <div className="staffapp-trip-summary-stats">
                    <div><b className="tnum">{tOrders.filter((o) => o.stage === 'delivered').length}</b><small>Delivered</small></div>
                    <div><b className="tnum">{tOrders.filter((o) => o.stage === 'out').length}</b><small>Pending</small></div>
                    <div><b className="tnum">{tOrders.filter((o) => o.stage === 'failed').length}</b><small>Issues</small></div>
                  </div>
                  <p><strong className="tnum">Cash collected: {formatMoney(total)}</strong></p>
                  <p>Proof photos saved: {tOrders.filter((o) => o.proofStorage === 'indexeddb').length}</p>
                  <p className="staffapp-muted">Submit COD cash under Completed Orders so the Manager can verify handover.</p>
                </>
              ) : null;
            })()}
          </section>
        </div>
      )}
    </div>
  );
}
