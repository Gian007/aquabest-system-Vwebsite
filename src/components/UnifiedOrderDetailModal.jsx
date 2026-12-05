import { useEffect, useMemo, useState } from 'react';
import {
  FiCheckCircle,
  FiClock,
  FiCreditCard,
  FiFileText,
  FiMapPin,
  FiSave,
  FiShare2,
  FiX,
  FiXCircle
} from 'react-icons/fi';
import { formatMoney, formatOrderTitle, orderSummary } from '../data/managerDemo.js';
import { formatPaymentMethodLabel } from './PaymentMethodIcons.jsx';
import OrderMetaStrip from './OrderMetaStrip.jsx';
import {
  CANCEL_DELIVERY_REASONS,
  DEFAULT_CANCEL_REASON,
  getOrderStatusOptions,
  getOrderWorkflowSteps,
  getOrderWorkflowType,
  getProgressStepIndex,
  toUnifiedStatus
} from '../utils/orderStatusWorkflow.js';

const DEFAULT_PERSONNEL = ['Unassigned', 'Station Counter', 'Staff A', 'Staff B', 'Manager', 'Super Admin'];

export default function UnifiedOrderDetailModal({
  order,
  personnelOptions = DEFAULT_PERSONNEL,
  readOnly = false,
  onClose,
  onSave,
  onMarkPaid,
  onCancelOrder,
  onOpenMap,
  onViewReceipt,
  onShareReceipt
}) {
  const orderKey = order ? `${order.id}:${order.status || ''}:${order.stage || ''}:${order.assigned || order.claimedBy || ''}` : '';
  const initialStatus = useMemo(() => (order ? toUnifiedStatus(order) : 'Refilling'), [order]);
  const initialAssigned = order
    ? (order.claimedBy || order.assigned || 'Unassigned')
    : 'Unassigned';

  const [draft, setDraft] = useState(() => ({
    key: orderKey,
    status: initialStatus,
    assigned: initialAssigned
  }));
  const [cancelOpenKey, setCancelOpenKey] = useState('');
  const [cancelReason, setCancelReason] = useState(DEFAULT_CANCEL_REASON);
  const [cancelNote, setCancelNote] = useState('');
  const [cancelling, setCancelling] = useState(false);

  const currentStatus = draft.key === orderKey ? draft.status : initialStatus;
  const currentAssigned = draft.key === orderKey ? draft.assigned : initialAssigned;
  const isCancelOpen = cancelOpenKey === orderKey;

  const setNextStatus = (status) =>
    setDraft({ key: orderKey, status, assigned: currentAssigned });
  const setNextAssigned = (assigned) =>
    setDraft({ key: orderKey, status: currentStatus, assigned });

  useEffect(() => {
    if (!order) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [order, onClose]);

  if (!order) return null;

  const workflowType = getOrderWorkflowType(order);
  const statusOptions = getOrderStatusOptions(order);
  const progressSteps = getOrderWorkflowSteps(order);
  const progressIndex = getProgressStepIndex(order, currentStatus);
  const selectOptions = statusOptions.includes(currentStatus)
    ? statusOptions
    : [...statusOptions, currentStatus];
  const personnelList = [
    ...new Set([
      ...DEFAULT_PERSONNEL,
      ...personnelOptions,
      ...(currentAssigned ? [currentAssigned] : [])
    ])
  ].filter(Boolean);

  const itemsText =
    Array.isArray(order.items) && order.items.length
      ? orderSummary(order.items)
      : `${Number(order.quantity) || 1} container(s)`;

  const canShowMap =
    Boolean(onOpenMap) &&
    (workflowType !== 'walkin' || Boolean(order.address) || order.latitude != null);

  const paymentStatus = order.paymentStatus || 'Unpaid';
  const paymentPillClass =
    paymentStatus === 'Paid'
      ? 'ok'
      : paymentStatus === 'Unpaid' || paymentStatus === 'Pending Verification'
        ? 'warn'
        : '';

  const canCancelOrder =
    !readOnly &&
    Boolean(onCancelOrder) &&
    !['Delivered', 'Picked Up', 'Completed', 'Cancelled'].includes(order.status) &&
    !['delivered', 'picked', 'walkin_completed', 'failed'].includes(order.stage);

  const handleConfirmCancel = async () => {
    if (cancelling || !onCancelOrder) return;
    setCancelling(true);
    try {
      await onCancelOrder(order, cancelReason, cancelNote);
      setCancelOpenKey('');
      setCancelNote('');
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="mgmt-drawer" role="presentation" onClick={() => onClose?.()}>
      <div
        className="mgmt-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={`Order ${formatOrderTitle(order.customer, order.id)}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mgmt-sheet-head">
          <h2>Order {order.id}</h2>
          <button type="button" className="mgmt-icobtn" aria-label="Close" onClick={() => onClose?.()}>
            <FiX />
          </button>
        </div>

        <p className="mgmt-sub">
          <strong>{order.customer || 'Customer'}</strong>
          {order.source ? ` · ${order.source}` : ''}
          {order.service ? ` · ${order.service}` : ''}
          {order.date ? ` · ${order.date}` : ''}
          {order.gallonLabel ? ` · Label: ${order.gallonLabel}` : ''}
        </p>

        <OrderMetaStrip order={order} />

        <div className="mgmt-card" style={{ margin: '12px 0' }}>
          <strong>Items</strong>
          <p className="mgmt-sub">{itemsText}</p>
          {order.address && (
            <p className="mgmt-sub" style={{ marginTop: 4 }}>
              <FiMapPin size={12} aria-hidden="true" style={{ marginRight: 4, verticalAlign: -1 }} />
              {order.address}
            </p>
          )}
          {order.notes && order.notes !== order.address && (
            <p className="mgmt-sub" style={{ marginTop: 4 }}>Notes: {order.notes}</p>
          )}
          <div className="mgmt-row">
            <span>Total</span>
            <strong className="tnum">{formatMoney(order.amount || 0)}</strong>
          </div>
          <div className="mgmt-row">
            <span>Payment ({formatPaymentMethodLabel(order.paymentMethod || 'Cash')})</span>
            <span className={'mgmt-pill ' + paymentPillClass}>{paymentStatus}</span>
          </div>
        </div>

        {readOnly ? (
          <div className="mgmt-card" style={{ marginBottom: 12 }}>
            <div className="mgmt-row">
              <span>Status</span>
              <strong>{currentStatus}</strong>
            </div>
            <div className="mgmt-row">
              <span>Assigned Personnel</span>
              <strong>{currentAssigned}</strong>
            </div>
          </div>
        ) : (
          <>
            <div className="mgmt-field">
              <label htmlFor="unified-order-status">Order / Task Status</label>
              <select
                id="unified-order-status"
                value={currentStatus}
                onChange={(e) => setNextStatus(e.target.value)}
              >
                {selectOptions.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>

            <div className="mgmt-field">
              <label htmlFor="unified-order-assigned">Assigned Personnel</label>
              <select
                id="unified-order-assigned"
                value={currentAssigned}
                onChange={(e) => setNextAssigned(e.target.value)}
              >
                {personnelList.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
            </div>
          </>
        )}

        <div className="mgmt-progress" style={{ margin: '14px 0' }}>
          {progressSteps.map((stepLabel, idx) => {
            const done = progressIndex >= idx;
            return (
              <div key={stepLabel} className={done ? 'done' : ''}>
                {done ? <FiCheckCircle /> : <FiClock />}
                {stepLabel}
              </div>
            );
          })}
        </div>

        {!readOnly && onSave && (
          <button
            type="button"
            className="mgmt-btn full"
            onClick={() =>
              onSave({
                order,
                unifiedStatus: currentStatus,
                assigned: currentAssigned,
                workflowType
              })
            }
          >
            <FiSave /> Save Changes
          </button>
        )}

        {!readOnly && paymentStatus !== 'Paid' && onMarkPaid && (
          <button
            type="button"
            className="mgmt-btn full secondary"
            style={{ marginTop: 9 }}
            onClick={() => onMarkPaid(order)}
          >
            <FiCreditCard /> Mark Payment Paid
          </button>
        )}

        {canShowMap && (
          <button
            type="button"
            className="mgmt-btn full secondary ab-map-trigger-btn"
            style={{ marginTop: 9 }}
            onClick={() => onOpenMap(order)}
          >
            <FiMapPin /> View Route &amp; Location Map
          </button>
        )}

        {onViewReceipt && (
          <button
            type="button"
            className="mgmt-btn full secondary"
            style={{ marginTop: 9 }}
            onClick={() => onViewReceipt(order)}
          >
            <FiFileText /> View &amp; Download Receipt
          </button>
        )}

        {onShareReceipt && (
          <button
            type="button"
            className="mgmt-btn full secondary"
            style={{ marginTop: 9 }}
            onClick={() => onShareReceipt(order, itemsText)}
          >
            <FiShare2 /> Share Receipt
          </button>
        )}

        {canCancelOrder && !isCancelOpen && (
          <button
            type="button"
            className="mgmt-btn full secondary"
            style={{ marginTop: 9, color: '#b42318', borderColor: 'rgba(180, 35, 24, 0.35)' }}
            onClick={() => {
              setCancelReason(DEFAULT_CANCEL_REASON);
              setCancelNote('');
              setCancelOpenKey(orderKey);
            }}
          >
            <FiXCircle /> Cancel Order (No Receiver / Unavailable)
          </button>
        )}

        {canCancelOrder && isCancelOpen && (
          <div className="mgmt-card" style={{ marginTop: 12, borderColor: 'rgba(180, 35, 24, 0.4)' }}>
            <strong style={{ color: '#b42318' }}>Cancel Order</strong>
            <p className="mgmt-sub" style={{ marginTop: 4 }}>
              Cancel this order if no one is available to receive the delivery.
            </p>
            <div className="mgmt-field" style={{ marginTop: 8 }}>
              <label htmlFor="unified-cancel-reason">Cancellation Reason</label>
              <select
                id="unified-cancel-reason"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
              >
                {CANCEL_DELIVERY_REASONS.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </div>
            <div className="mgmt-field">
              <label htmlFor="unified-cancel-note">Note (optional)</label>
              <input
                id="unified-cancel-note"
                value={cancelNote}
                onChange={(e) => setCancelNote(e.target.value)}
                placeholder="e.g., Called twice, no answer at gate"
              />
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <button
                type="button"
                className="mgmt-btn secondary"
                disabled={cancelling}
                onClick={() => setCancelOpenKey('')}
              >
                Keep Order
              </button>
              <button
                type="button"
                className="mgmt-btn"
                style={{ flex: 1, background: '#b42318', borderColor: '#b42318' }}
                disabled={cancelling}
                onClick={handleConfirmCancel}
              >
                <FiXCircle /> {cancelling ? 'Cancelling…' : 'Confirm Cancel Order'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
