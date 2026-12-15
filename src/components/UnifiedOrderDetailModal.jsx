import { useEffect, useMemo, useState } from 'react';
import {
  FiCheckCircle,
  FiClock,
  FiCreditCard,
  FiImage,
  FiMapPin,
  FiPackage,
  FiRefreshCw,
  FiSave,
  FiX,
  FiXCircle
} from 'react-icons/fi';
import { formatMoney, formatOrderTitle, orderSummary } from '../data/managerDemo.js';
import { formatPaymentMethodLabel } from './PaymentMethodIcons.jsx';
import { formatUserFacingSupabaseError } from '../services/supabaseClient.js';
import OrderMetaStrip from './OrderMetaStrip.jsx';
import ChangeBottleModal from './ChangeBottleModal.jsx';
import {
  describeOrderBottlesForStaff,
  getOrderBottleChanges
} from '../services/bottleCustodyService.js';
import { formatShortBottleId } from '../utils/shortIds.js';
import {
  extractVerificationReasons,
  isOrderPendingManagerVerification
} from '../services/orderVerificationService.js';
import {
  buildDigitalReceiptImage,
  buildDigitalReceiptModel
} from '../utils/digitalReceipt.js';
import {
  CANCEL_DELIVERY_REASONS,
  DEFAULT_CANCEL_REASON,
  getEffectiveOrderStatus,
  getOrderRef,
  getOrderStatusOptions,
  getOrderWorkflowSteps,
  getOrderWorkflowType,
  getProgressStepIndex,
  isOrderCancelled,
  toUnifiedStatus
} from '../utils/orderStatusWorkflow.js';
import { isDigitalPaymentMethod } from '../services/paymentConfigService.js';
import { computeOrderPaymentSummary } from '../utils/paymentBalance.js';
import './unifiedOrderDetailModal.css';

const DEFAULT_PERSONNEL = ['Unassigned'];

export default function UnifiedOrderDetailModal({
  order,
  personnelOptions = DEFAULT_PERSONNEL,
  readOnly = false,
  actorName = 'Manager',
  actorRole = 'manager',
  isDemo = false,
  onClose,
  onSave,
  onMarkPaid,
  onVerifyDigitalPayment,
  onRecordPartialPayment,
  onCancelOrder,
  onOpenMap,
  onBottleChanged,
  onReviewVerification
}) {
  const orderKey = order ? `${order.id}:${order.status || ''}:${order.stage || ''}:${order.assigned || order.claimedBy || ''}` : '';
  const initialStatus = useMemo(() => (order ? toUnifiedStatus(order) : 'Preparing'), [order]);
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
  const [changeBottleTarget, setChangeBottleTarget] = useState('');
  const [bottleRefreshTick, setBottleRefreshTick] = useState(0);
  const [verifyNote, setVerifyNote] = useState('');
  const [verifyBusy, setVerifyBusy] = useState('');
  const [verifyError, setVerifyError] = useState('');
  const [digitalVerifyBusy, setDigitalVerifyBusy] = useState(false);
  const [digitalVerifyError, setDigitalVerifyError] = useState('');
  const [partialAmount, setPartialAmount] = useState('');
  const [partialBusy, setPartialBusy] = useState(false);
  const [partialError, setPartialError] = useState('');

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
  const bottleInfo = useMemo(() => {
    void bottleRefreshTick;
    return order ? describeOrderBottlesForStaff(order) : null;
  }, [order, bottleRefreshTick]);
  const assignedBottleIds = useMemo(
    () => (bottleInfo?.entries || []).map((e) => e.id),
    [bottleInfo]
  );
  const bottleChanges = useMemo(() => {
    void bottleRefreshTick;
    return order ? getOrderBottleChanges(order) : [];
  }, [order, bottleRefreshTick]);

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

  const paymentSummary = computeOrderPaymentSummary(order);
  const paymentStatus = order.paymentStatus || paymentSummary.paymentStatus || 'Unpaid';
  const pendingDigitalVerification = paymentStatus === 'Pending Verification' && isDigitalPaymentMethod(order.paymentMethod);
  const paymentPillClass =
    paymentStatus === 'Paid'
      ? 'ok'
      : paymentStatus === 'Unpaid' || paymentStatus === 'Pending Verification' || paymentStatus === 'Partially Paid'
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
            <h2>Order {getOrderRef(order)}</h2>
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

              {!cancelled && isOrderPendingManagerVerification(order) && (
                <div
                  className="mgmt-card"
                  role="region"
                  aria-label="Manager verification required"
                  style={{
                    margin: 0,
                    background: 'rgba(245, 158, 11, 0.12)',
                    border: '1px solid rgba(217, 119, 6, 0.45)'
                  }}
                >
                  <strong style={{ display: 'block', marginBottom: 4 }}>
                    Pending Manager Verification (Held Before Dispatch)
                  </strong>
                  <p className="mgmt-sub" style={{ margin: '0 0 8px' }}>
                    {extractVerificationReasons(order).join(' · ') || 'High-value or anti-spam check triggered.'}
                  </p>
                  {!readOnly && onReviewVerification && (
                    <div style={{ display: 'grid', gap: 8 }}>
                      <input
                        className="form-control"
                        value={verifyNote}
                        maxLength={240}
                        disabled={Boolean(verifyBusy)}
                        placeholder="Reason / note (required if rejecting, optional when approving)"
                        onChange={(e) => { setVerifyNote(e.target.value); setVerifyError(''); }}
                      />
                      {verifyError && <p className="mgmt-notice" role="alert" style={{ margin: 0 }}>{verifyError}</p>}
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="mgmt-btn"
                          disabled={Boolean(verifyBusy)}
                          onClick={async () => {
                            setVerifyBusy('approve');
                            setVerifyError('');
                            try {
                              await onReviewVerification(order, 'approve', verifyNote.trim());
                              setVerifyNote('');
                            } catch (err) {
                              setVerifyError(err?.message || 'Could not approve order.');
                            } finally {
                              setVerifyBusy('');
                            }
                          }}
                        >
                          <FiCheckCircle /> {verifyBusy === 'approve' ? 'Approving…' : 'Approve & Release to Queue'}
                        </button>
                        <button
                          type="button"
                          className="mgmt-btn secondary"
                          disabled={Boolean(verifyBusy)}
                          onClick={async () => {
                            if (!verifyNote.trim()) {
                              setVerifyError('Enter a rejection reason for the audit log.');
                              return;
                            }
                            setVerifyBusy('reject');
                            setVerifyError('');
                            try {
                              await onReviewVerification(order, 'reject', verifyNote.trim());
                              setVerifyNote('');
                            } catch (err) {
                              setVerifyError(err?.message || 'Could not reject order.');
                            } finally {
                              setVerifyBusy('');
                            }
                          }}
                        >
                          <FiXCircle /> {verifyBusy === 'reject' ? 'Rejecting…' : 'Reject Order'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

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

                {bottleInfo && (
                  <div className="ab-order-bottle-box">
                    <div className="ab-order-bottle-box-head">
                      <strong><FiPackage size={13} aria-hidden="true" /> Containers &amp; Unique Bottle IDs</strong>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                      <span className="gallon-tag tnum">
                        Borrowed (5-Gal): <strong>{bottleInfo.borrowedCount}</strong>
                      </span>
                      <span className="gallon-tag tnum">
                        Own Container Refill: <strong>{bottleInfo.ownCount}</strong>
                      </span>
                      {bottleInfo.purchasedCount > 0 && (
                        <span className="gallon-tag tnum">
                          {bottleInfo.nonReusableQty > 0 && bottleInfo.reusableQty === 0 ? 'Small Bottles (1L/500ml/350ml)' : 'Purchased New'}: <strong>{bottleInfo.purchasedCount}</strong>
                        </span>
                      )}
                    </div>
                    {bottleInfo.entries.length > 0 ? (
                      <div style={{ display: 'grid', gap: 6, marginTop: 8, maxHeight: 240, overflowY: 'auto', paddingRight: 2 }}>
                        {bottleInfo.entries.map((entry) => (
                          <div
                            key={entry.id}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                              flexWrap: 'wrap',
                              padding: '6px 8px',
                              borderRadius: 8,
                              background: entry.isNewBottle ? 'rgba(245, 158, 11, 0.12)' : 'rgba(14, 165, 233, 0.08)',
                              border: entry.isNewBottle ? '1px solid rgba(217, 119, 6, 0.45)' : '1px solid rgba(14, 165, 233, 0.25)'
                            }}
                          >
                            <div style={{ display: 'grid', gap: 2 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                <span className="ab-custody-unit-id">{entry.displayId}</span>
                                <span
                                  style={{
                                    fontSize: 11,
                                    fontWeight: 800,
                                    padding: '2px 7px',
                                    borderRadius: 999,
                                    background: entry.isNewBottle ? '#d97706' : '#0369a1',
                                    color: '#fff'
                                  }}
                                >
                                  {entry.badgeText}
                                </span>
                              </div>
                              <small className="mgmt-sub" style={{ margin: 0 }}>{entry.instruction}</small>
                            </div>
                            {!readOnly && !cancelled && (
                              <button
                                type="button"
                                className="ab-table-btn"
                                aria-label={`Change bottle ${entry.displayId}`}
                                title={`Change bottle ${entry.displayId}`}
                                onClick={() => setChangeBottleTarget(entry.id)}
                              >
                                <FiRefreshCw size={11} aria-hidden="true" /> Swap
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <small className="mgmt-sub" style={{ display: 'block', marginTop: 6 }}>
                        {bottleInfo.ownership === 'own'
                          ? `Customer own container refill (${bottleInfo.ownCount} container${bottleInfo.ownCount === 1 ? '' : 's'}) — no borrowed bottle ID required.`
                          : bottleInfo.ownership === 'sold'
                            ? `New container purchase (${bottleInfo.purchasedCount}).`
                            : 'No bottle ID assigned yet.'}
                      </small>
                    )}
                    {bottleChanges.length > 0 && (
                      <small className="mgmt-sub" style={{ display: 'block', marginTop: 6 }}>
                        Last swap: {formatShortBottleId(bottleChanges[0].oldBottleId)} → {formatShortBottleId(bottleChanges[0].newBottleId)} ({bottleChanges[0].reason})
                      </small>
                    )}
                  </div>
                )}

                <div className="mgmt-row" style={{ marginTop: 8 }}>
                  <span>Total</span>
                  <strong className="tnum">{formatMoney(paymentSummary.totalAmount || order.amount || 0)}</strong>
                </div>
                {paymentSummary.downPaymentRequired > 0 && (
                  <div className="mgmt-row">
                    <span>Required Down Payment</span>
                    <strong className="tnum">{formatMoney(paymentSummary.downPaymentRequired)}</strong>
                  </div>
                )}
                {(paymentSummary.amountPaid > 0 || paymentSummary.downPaymentRequired > 0 || paymentStatus === 'Partially Paid') && (
                  <>
                    <div className="mgmt-row">
                      <span>Amount Paid</span>
                      <strong className="tnum">{formatMoney(paymentSummary.amountPaid)}</strong>
                    </div>
                    <div className="mgmt-row">
                      <span>Remaining Balance</span>
                      <strong className="tnum" style={{ color: paymentSummary.remainingBalance > 0 ? '#b45309' : '#0e7a52' }}>
                        {formatMoney(paymentSummary.remainingBalance)}
                      </strong>
                    </div>
                  </>
                )}
                <div className="mgmt-row">
                  <span>Payment ({formatPaymentMethodLabel(order.paymentMethod || 'Cash')})</span>
                  <span className={'mgmt-pill ' + paymentPillClass}>{paymentStatus}</span>
                </div>
                {!cancelled && pendingDigitalVerification && onVerifyDigitalPayment && (
                  <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px dashed var(--a-line, rgba(16,42,92,0.14))', display: 'grid', gap: 8 }}>
                    <p className="mgmt-sub" style={{ margin: 0 }}>
                      Approving records the full order amount of <strong className="tnum">{formatMoney(order.amount)}</strong> as paid. No amount entry is needed.
                    </p>
                    {!order.reference && !order.paymentReference && (
                      <small role="status" className="mgmt-sub">Waiting for the customer’s GCash reference before approval.</small>
                    )}
                    {digitalVerifyError && <small role="alert" style={{ color: '#b42318', fontWeight: 600 }}>{digitalVerifyError}</small>}
                    <button
                      type="button"
                      className="mgmt-btn full"
                      disabled={digitalVerifyBusy || !(order.reference || order.paymentReference)}
                      onClick={async () => {
                        setDigitalVerifyBusy(true);
                        setDigitalVerifyError('');
                        try {
                          await onVerifyDigitalPayment(order);
                        } catch (error) {
                          setDigitalVerifyError(formatUserFacingSupabaseError(error, 'digital-payment-approve'));
                        } finally {
                          setDigitalVerifyBusy(false);
                        }
                      }}
                    >
                      <FiCheckCircle /> {digitalVerifyBusy ? 'Approving…' : `Approve ${formatPaymentMethodLabel(order.paymentMethod)} Payment · ${formatMoney(order.amount)}`}
                    </button>
                  </div>
                )}
                {!readOnly && !cancelled && !pendingDigitalVerification && !paymentSummary.isFullyPaid && onRecordPartialPayment && (
                  <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px dashed var(--a-line, rgba(16,42,92,0.14))', display: 'grid', gap: 6 }}>
                    <label htmlFor="unified-partial-amount" style={{ fontSize: 12, fontWeight: 700 }}>
                      Record Down Payment / Balance Collection (Max {formatMoney(paymentSummary.remainingBalance)})
                    </label>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      <input
                        id="unified-partial-amount"
                        type="number"
                        min="0.01"
                        max={paymentSummary.remainingBalance}
                        step="0.01"
                        placeholder={paymentSummary.downPaymentRequired > 0 && paymentSummary.amountPaid === 0 ? String(paymentSummary.downPaymentRequired) : String(paymentSummary.remainingBalance)}
                        value={partialAmount}
                        onChange={(e) => {
                          setPartialAmount(e.target.value);
                          setPartialError('');
                        }}
                        style={{ flex: 1, minHeight: 34, padding: '4px 10px', borderRadius: 8, border: '1px solid var(--a-line)' }}
                      />
                      <button
                        type="button"
                        className="ab-table-btn primary"
                        disabled={partialBusy || !partialAmount}
                        onClick={async () => {
                          const parsed = Number(partialAmount);
                          if (!Number.isFinite(parsed) || parsed <= 0) {
                            setPartialError('Enter an amount greater than ₱0.00.');
                            return;
                          }
                          if (parsed > paymentSummary.remainingBalance + 0.001) {
                            setPartialError(`Cannot exceed remaining balance of ${formatMoney(paymentSummary.remainingBalance)}.`);
                            return;
                          }
                          setPartialBusy(true);
                          setPartialError('');
                          try {
                            await onRecordPartialPayment(order, parsed);
                            setPartialAmount('');
                          } catch (err) {
                            setPartialError(err?.message || 'Could not record payment collection.');
                          } finally {
                            setPartialBusy(false);
                          }
                        }}
                      >
                        {partialBusy ? 'Saving…' : 'Record Payment'}
                      </button>
                    </div>
                    {partialError && (
                      <small role="alert" style={{ color: '#b42318', fontWeight: 600 }}>{partialError}</small>
                    )}
                  </div>
                )}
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
                {!readOnly && ['Delivered', 'Picked Up', 'Completed'].includes(currentStatus) && order.paymentStatus !== 'Paid' && (
                  <p className="mgmt-notice" role="status" style={{ margin: 0, fontSize: 12.5 }}>
                    {isDigitalPaymentMethod(order.paymentMethod) && !(order.reference || order.paymentReference)
                      ? 'Unpaid online payment cannot be marked Delivered yet. Verify the customer payment reference first.'
                      : `Saving as ${currentStatus} automatically marks Payment as Paid (${formatMoney(order.amount || 0)}) so End-of-Day sales and customer balance stay accurate.`}
                  </p>
                )}
                {!readOnly && onSave && (
                  <button
                    type="button"
                    className="mgmt-btn full"
                    disabled={
                      ['Delivered', 'Picked Up', 'Completed'].includes(currentStatus) &&
                      order.paymentStatus !== 'Paid' &&
                      isDigitalPaymentMethod(order.paymentMethod) &&
                      !(order.reference || order.paymentReference)
                    }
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
              <aside className="ab-order-modal-receipt" aria-label="Unofficial digital transaction reference">
                <div
                  role="note"
                  aria-label="Unofficial receipt notice"
                  style={{
                    background: '#fff7ed',
                    border: '2px solid #c2410c',
                    borderRadius: 9,
                    padding: '8px 10px',
                    marginBottom: 10,
                    textAlign: 'center'
                  }}
                >
                  <strong style={{ display: 'block', fontSize: 11.5, fontWeight: 900, letterSpacing: '0.04em', color: '#9a3412' }}>
                    {receipt.unofficialBanner || 'UNOFFICIAL RECEIPT — FOR REFERENCE ONLY'}
                  </strong>
                  <small style={{ display: 'block', marginTop: 3, fontSize: 10.5, lineHeight: 1.35, color: '#7c2d12', fontWeight: 600 }}>
                    {receipt.nonBirDisclaimer || 'This document is for transaction reference only and is not a BIR-registered invoice or official receipt.'}
                  </small>
                </div>
                <div className="ab-order-modal-receipt-head">
                  <div>
                    <strong>{receipt.documentTitle || 'Transaction Reference'}</strong>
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
                {(receipt.amountPaid > 0 || receipt.downPaymentRequired > 0) && (
                  <div style={{ display: 'grid', gap: 3, fontSize: 11.5, marginTop: 4 }}>
                    <div className="ab-order-modal-receipt-line">
                      <span>Amount Paid</span>
                      <strong className="tnum">{formatMoney(receipt.amountPaid)}</strong>
                    </div>
                    <div className="ab-order-modal-receipt-line">
                      <span>Remaining Balance</span>
                      <strong className="tnum">{formatMoney(receipt.remainingBalance)}</strong>
                    </div>
                  </div>
                )}
                <p className="mgmt-sub" style={{ margin: '6px 0 0', fontSize: 10.5, lineHeight: 1.35 }}>
                  {receipt.nonBirDisclaimer}
                </p>

                {receiptFeedback && (
                  <p className="mgmt-sub" role={receiptError ? 'alert' : 'status'} style={{ margin: 0, color: receiptError ? '#b42318' : '#0e7a52', fontWeight: 650 }}>
                    {receiptFeedback}
                  </p>
                )}

                <div className="ab-order-modal-receipt-actions">
                  <button
                    type="button"
                    className="ab-table-btn primary"
                    style={{ justifyContent: 'center', width: '100%' }}
                    disabled={savingReceiptImage}
                    onClick={handleSaveReceiptImage}
                  >
                    <FiImage size={13} aria-hidden="true" /> {savingReceiptImage ? 'Preparing Image…' : 'Save Image'}
                  </button>
                </div>
              </aside>
            )}
          </div>
        </div>
      </div>

      <ChangeBottleModal
        open={Boolean(changeBottleTarget)}
        order={order}
        currentBottleId={changeBottleTarget === '__new__' ? '' : changeBottleTarget}
        actorName={actorName}
        actorRole={actorRole}
        isDemo={isDemo}
        onChanged={(res) => {
          setBottleRefreshTick((n) => n + 1);
          onBottleChanged?.(order, res);
        }}
        onClose={() => setChangeBottleTarget('')}
      />
    </div>
  );
}
