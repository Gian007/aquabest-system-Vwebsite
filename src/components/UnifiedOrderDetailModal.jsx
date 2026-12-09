import { useEffect, useMemo, useState } from 'react';
import {
  FiCheckCircle,
  FiClock,
  FiCreditCard,
  FiFileText,
  FiImage,
  FiMapPin,
  FiPrinter,
  FiSave,
  FiShare2,
  FiX,
  FiXCircle
} from 'react-icons/fi';
import { formatMoney, formatOrderTitle, orderSummary } from '../data/managerDemo.js';
import { formatPaymentMethodLabel } from './PaymentMethodIcons.jsx';
import OrderMetaStrip from './OrderMetaStrip.jsx';
import {
  buildDigitalReceiptImage,
  buildDigitalReceiptModel,
  formatDigitalReceiptHtml
} from '../utils/digitalReceipt.js';
import {
  CANCEL_DELIVERY_REASONS,
  DEFAULT_CANCEL_REASON,
  getEffectiveOrderStatus,
  getOrderStatusOptions,
  getOrderWorkflowSteps,
  getOrderWorkflowType,
  getProgressStepIndex,
  isOrderCancelled,
  toUnifiedStatus
} from '../utils/orderStatusWorkflow.js';
import './unifiedOrderDetailModal.css';

const DEFAULT_PERSONNEL = ['Unassigned'];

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
  const [receiptFeedback, setReceiptFeedback] = useState('');
  const [savingReceiptImage, setSavingReceiptImage] = useState(false);
  const [receiptError, setReceiptError] = useState(false);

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

  const receipt = useMemo(() => (order ? buildDigitalReceiptModel(order) : null), [order]);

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
      ...personnelOptions.filter((name) => name && name !== 'Station Counter' && name !== 'Manager' && name !== 'Super Admin')
    ])
  ].filter(Boolean);
  const selectedAssigned = personnelList.includes(currentAssigned) ? currentAssigned : 'Unassigned';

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

  const cancelled = isOrderCancelled(order);
  const canCancelOrder =
    !readOnly &&
    Boolean(onCancelOrder) &&
    !cancelled &&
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

  const handleSaveReceiptImage = async () => {
    if (savingReceiptImage) return;
    setSavingReceiptImage(true);
    setReceiptFeedback('');
    setReceiptError(false);
    try {
      const file = await buildDigitalReceiptImage(receipt);
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = file.name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      setReceiptFeedback('Receipt image download started.');
    } catch (error) {
      setReceiptError(true);
      setReceiptFeedback(error?.message || 'Could not prepare the receipt image.');
    } finally {
      setSavingReceiptImage(false);
    }
  };

  return (
    <div className="ab-order-modal-backdrop" role="presentation" onClick={() => onClose?.()}>
      <div
        className="ab-order-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`Order ${formatOrderTitle(order.customer, order.id)}`}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="ab-order-modal-head">
          <div>
            <h2>Order {order.id}</h2>
            <span className="mgmt-sub">
              <strong>{order.customer || 'Customer'}</strong>
              {order.source ? ` · ${order.source}` : ''}
              {order.service ? ` · ${order.service}` : ''}
              {order.date ? ` · ${order.date}` : ''}
              {order.gallonLabel ? ` · Label: ${order.gallonLabel}` : ''}
            </span>
          </div>
          <button type="button" className="ab-order-modal-close" aria-label="Close order details" onClick={() => onClose?.()}>
            <FiX size={18} />
          </button>
        </header>

        <div className="ab-order-modal-body">
          <div className="ab-order-modal-grid">
            {/* Left Column: Operational Details, Address (with tucked Map trigger) & Controls */}
            <div style={{ display: 'grid', gap: 12, minWidth: 0 }}>
              <OrderMetaStrip order={order} />

              <div className="mgmt-card" style={{ margin: 0 }}>
                <strong style={{ display: 'block', marginBottom: 4 }}>Items &amp; Delivery Details</strong>
                <p className="mgmt-sub" style={{ margin: 0 }}>{itemsText}</p>

                {(order.address || canShowMap) && (
                  <div className="ab-order-modal-address-box">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <small style={{ display: 'block', fontSize: 10.5, fontWeight: 750, textTransform: 'uppercase', opacity: 0.7 }}>
                        Delivery / Pickup Location
                      </small>
                      <span style={{ fontSize: 12.5, fontWeight: 600 }}>
                        <FiMapPin size={12} aria-hidden="true" style={{ marginRight: 5, verticalAlign: -1 }} />
                        {order.address || 'Station Pickup / Address not set'}
                      </span>
                    </div>
                    {canShowMap && (
                      <button
                        type="button"
                        className="ab-table-btn"
                        onClick={() => onOpenMap(order)}
                      >
                        <FiMapPin size={13} aria-hidden="true" /> Open Map
                      </button>
                    )}
                  </div>
                )}

                {order.notes && order.notes !== order.address && (
                  <p className="mgmt-sub" style={{ marginTop: 8 }}>Notes: {order.notes}</p>
                )}

                <div className="mgmt-row" style={{ marginTop: 8 }}>
                  <span>Total</span>
                  <strong className="tnum">{formatMoney(order.amount || 0)}</strong>
                </div>
                <div className="mgmt-row">
                  <span>Payment ({formatPaymentMethodLabel(order.paymentMethod || 'Cash')})</span>
                  <span className={'mgmt-pill ' + paymentPillClass}>{paymentStatus}</span>
                </div>
              </div>

              {readOnly ? (
                <div className="mgmt-card" style={{ margin: 0 }}>
                  <div className="mgmt-row">
                    <span>Status</span>
                    <strong>{cancelled ? 'Cancelled' : currentStatus}</strong>
                  </div>
                  <div className="mgmt-row">
                    <span>Assigned Personnel</span>
                    <strong>{currentAssigned}</strong>
                  </div>
                </div>
              ) : (
                <div className="mgmt-formgrid" style={{ gap: 10 }}>
                  <div className="mgmt-field" style={{ margin: 0 }}>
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

                  <div className="mgmt-field" style={{ margin: 0 }}>
                    <label htmlFor="unified-order-assigned">Assigned Staff</label>
                    <select
                      id="unified-order-assigned"
                      value={selectedAssigned}
                      onChange={(e) => setNextAssigned(e.target.value)}
                    >
                      {personnelList.map((a) => (
                        <option key={a} value={a}>{a}</option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <div className="mgmt-progress" style={{ margin: '4px 0' }}>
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

              <div style={{ display: 'grid', gap: 8 }}>
                {!readOnly && onSave && (
                  <button
                    type="button"
                    className="mgmt-btn full"
                    onClick={() =>
                      onSave({
                        order,
                        unifiedStatus: currentStatus,
                        assigned: selectedAssigned,
                        workflowType
                      })
                    }
                  >
                    <FiSave /> Save Changes
                  </button>
                )}

                {!readOnly && paymentStatus !== 'Paid' && !cancelled && onMarkPaid && (
                  <button
                    type="button"
                    className="mgmt-btn full secondary"
                    onClick={() => onMarkPaid(order)}
                  >
                    <FiCreditCard /> Mark Payment Paid
                  </button>
                )}

                {canCancelOrder && !isCancelOpen && (
                  <button
                    type="button"
                    className="mgmt-btn full secondary"
                    style={{ color: '#b42318', borderColor: 'rgba(180, 35, 24, 0.35)' }}
                    onClick={() => {
                      setCancelReason(DEFAULT_CANCEL_REASON);
                      setCancelNote('');
                      setCancelOpenKey(orderKey);
                    }}
                  >
                    <FiXCircle /> Cancel Order (No Receiver / Unavailable)
                  </button>
                )}
              </div>

              {canCancelOrder && isCancelOpen && (
                <div className="mgmt-card" style={{ margin: 0, borderColor: 'rgba(180, 35, 24, 0.4)' }}>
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

            {/* Right Column (Side-by-Side on Wide Screens, Stacked on Small): Embedded Offline Digital Receipt */}
            {receipt && (
              <aside className="ab-order-modal-receipt" aria-label="Simple digital receipt">
                <div className="ab-order-modal-receipt-head">
                  <div>
                    <strong>AquaBest Digital Receipt</strong>
                    <small className="tnum">{receipt.receiptId} · {receipt.dateTime}</small>
                  </div>
                  <span className={'mgmt-pill ' + (cancelled ? 'warn' : receipt.paymentStatus === 'Paid' ? 'ok' : 'warn')}>
                    {getEffectiveOrderStatus(order)}
                  </span>
                </div>

                <div style={{ display: 'grid', gap: 4, fontSize: 12 }}>
                  <div><span className="mgmt-sub">Order Ref:</span> <strong className="tnum">{receipt.orderId}</strong></div>
                  <div><span className="mgmt-sub">Customer:</span> <strong>{receipt.customerName}</strong></div>
                  {receipt.gallonLabel && <div><span className="mgmt-sub">Gallon Tag:</span> <strong>{receipt.gallonLabel}</strong></div>}
                  <div>
                    <span className="mgmt-sub">Payment:</span>{' '}
                    <strong>{receipt.paymentMethod} ({receipt.paymentStatus})</strong>
                  </div>
                </div>

                <div className="ab-order-modal-receipt-items">
                  {receipt.items.map((item, idx) => (
                    <div className="ab-order-modal-receipt-line" key={`${item.name}-${idx}`}>
                      <span>{item.name} × {item.quantity}</span>
                      <strong className="tnum">{formatMoney(item.lineTotal)}</strong>
                    </div>
                  ))}
                  {receipt.deliveryFee > 0 && (
                    <div className="ab-order-modal-receipt-line">
                      <span>Delivery Fee</span>
                      <strong className="tnum">{formatMoney(receipt.deliveryFee)}</strong>
                    </div>
                  )}
                </div>

                <div className="ab-order-modal-receipt-total">
                  <span>Total</span>
                  <span className="tnum">{formatMoney(receipt.totalAmount)}</span>
                </div>

                {receiptFeedback && (
                  <p className="mgmt-sub" role={receiptError ? 'alert' : 'status'} style={{ margin: 0, color: receiptError ? '#b42318' : '#0e7a52', fontWeight: 650 }}>
                    {receiptFeedback}
                  </p>
                )}

                <div className="ab-order-modal-receipt-actions">
                  <button
                    type="button"
                    className="ab-table-btn primary"
                    style={{ justifyContent: 'center' }}
                    disabled={savingReceiptImage}
                    onClick={handleSaveReceiptImage}
                  >
                    <FiImage size={13} aria-hidden="true" /> {savingReceiptImage ? 'Preparing Image…' : 'Save Image'}
                  </button>
                  <button
                    type="button"
                    className="ab-table-btn"
                    style={{ justifyContent: 'center' }}
                    onClick={() => {
                      const html = formatDigitalReceiptHtml(receipt);
                      const popup = window.open('', '_blank', 'width=520,height=740');
                      if (popup) {
                        popup.document.write(html);
                        popup.document.close();
                        popup.focus();
                        popup.print();
                      } else {
                        setReceiptError(true);
                        setReceiptFeedback('Allow pop-ups to print this receipt.');
                      }
                    }}
                  >
                    <FiPrinter size={13} aria-hidden="true" /> Print
                  </button>
                  {onShareReceipt ? (
                    <button
                      type="button"
                      className="ab-table-btn"
                      style={{ justifyContent: 'center' }}
                      onClick={() => onShareReceipt(order, itemsText)}
                    >
                      <FiShare2 size={13} aria-hidden="true" /> Share
                    </button>
                  ) : onViewReceipt ? (
                    <button
                      type="button"
                      className="ab-table-btn"
                      style={{ justifyContent: 'center' }}
                      onClick={() => onViewReceipt(order)}
                    >
                      <FiFileText size={13} aria-hidden="true" /> Full View
                    </button>
                  ) : null}
                </div>
              </aside>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
