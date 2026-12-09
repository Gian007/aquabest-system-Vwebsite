import { useMemo, useState } from 'react';
import {
  FiAlertTriangle, FiArrowLeft, FiArrowRight, FiBookmark, FiCheckCircle, FiClock, FiFileText,
  FiLock, FiMessageSquare, FiPackage, FiRefreshCcw, FiSearch, FiShoppingBag, FiTrash2, FiTruck, FiXCircle
} from 'react-icons/fi';
import { bottleOptions, calculateLineTotal, formatCustomerMoney, getPaymentMethodLabel, isDelivery } from './orderData.js';
import { formatShortTimestamp, resolveProduct } from '../../data/managerDemo.js';
import { resolveDynamicProduct } from '../../services/productCatalogService.js';
import {
  CUSTOMER_CANCEL_REASONS,
  canCustomerSelfCancel,
  consolidateOrderHistory,
  getCustomerCancelLockReason,
  getOrderRef,
  isOrderCancelled,
  matchesHistoryProcessFilter,
  matchesOrderSearch
} from '../../utils/orderStatusWorkflow.js';
import { PaymentMethodIcon } from '../../components/PaymentMethodIcons.jsx';
import ProductVisualBadge from '../../components/ProductVisualBadge.jsx';
import OrderChatDrawer from '../../components/OrderChatDrawer.jsx';
import { isDigitalPaymentMethod } from '../../services/paymentConfigService.js';
import { RequestFinancialReview } from '../../components/FinancialReviewWorkspace.jsx';
import DigitalReceiptModal from '../../components/DigitalReceiptModal.jsx';
import './customerCustody.css';

function orderAmountOf(order) {
  if (Number.isFinite(Number(order?.totalAmount)) && Number(order.totalAmount) > 0) return Number(order.totalAmount);
  if (Number.isFinite(Number(order?.amount)) && Number(order.amount) > 0) return Number(order.amount);
  return (order.items || []).reduce(
    (sum, item) => sum + calculateLineTotal(item.sizeId, item.quantity, order.ownership || 'own', order.arrangement || 'refill'),
    0
  );
}

const PROGRESS_STAGES = ['Pending Confirmation', 'Confirmed', 'Preparing', 'Out for Delivery', 'Delivered'];
const CUSTOMER_HISTORY_FILTERS = ['All', 'Refill', 'Pickup', 'Delivery', 'Cancelled'];

const stageIndexOf = (order) => {
  if (Number.isFinite(order.currentStep)) return order.currentStep;
  const idx = PROGRESS_STAGES.indexOf(order.status);
  return idx >= 0 ? idx : order.status === 'Completed' || order.status === 'Picked Up' ? 4 : 0;
};

const statusToneFor = (order, cancelled) => {
  if (cancelled) return 'tone-coral';
  if (['Completed', 'Delivered', 'Picked Up'].includes(order.status)) return 'tone-emerald';
  if (order.status === 'Out for Delivery') return 'tone-teal';
  if (order.status === 'Confirmed' || order.status === 'Preparing') return 'tone-blue';
  return 'tone-amber';
};

const ownershipLabelFor = (ownership) =>
  ownership === 'sold' ? 'New Bottle + Water' : ownership === 'lent' ? 'Lent Container' : 'Own Container Refill';

function PaymentReferenceBar({ order, onSave }) {
  const [editing, setEditing] = useState(false);
  const [reference, setReference] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event) => {
    event.preventDefault();
    if (saving || !reference.trim()) return;
    setSaving(true);
    setError('');
    try {
      await onSave(order, reference.trim());
      setEditing(false);
    } catch (err) {
      setError(err?.message || 'Could not save your payment reference.');
    } finally {
      setSaving(false);
    }
  };

  if (editing) {
    return (
      <form className="ab-shopee-ref-form order-payment-reference" onSubmit={submit}>
        <label>
          Payment reference ({order.paymentMethod})
          <input
            value={reference}
            onChange={(event) => setReference(event.target.value)}
            maxLength={200}
            placeholder="Enter exact GCash / BPI / BDO reference number"
            required
            disabled={saving}
          />
        </label>
        <button type="submit" className="ab-shopee-btn primary" disabled={saving || !reference.trim()}>
          {saving ? 'Saving…' : 'Save reference'}
        </button>
        <button type="button" className="ab-shopee-btn secondary" disabled={saving} onClick={() => setEditing(false)}>
          Cancel
        </button>
        {error && <p className="onboarding-error" style={{ width: '100%', margin: 0 }} role="alert">{error}</p>}
      </form>
    );
  }

  const flagged = Boolean(order.paymentReferenceReview);
  return (
    <div className={'ab-shopee-ref-bar' + (flagged ? ' is-flagged' : '')}>
      <div className="ab-shopee-ref-bar-left">
        {flagged && <FiAlertTriangle size={15} style={{ flexShrink: 0 }} aria-hidden="true" />}
        <span>Ref:</span>
        {order.paymentReference ? (
          <span className="ab-order-ref-code">{order.paymentReference}</span>
        ) : (
          <span className="ab-color-pill amber">Not submitted</span>
        )}
        {flagged && (
          <span role="status">
            <strong>{order.paymentReferenceReview === 'rejected' ? 'Rejected:' : 'Correction requested:'}</strong>{' '}
            {order.paymentReferenceReviewReason}
          </span>
        )}
      </div>
      <button
        type="button"
        className="ab-shopee-ref-btn"
        onClick={() => {
          setReference(order.paymentReference || '');
          setError('');
          setEditing(true);
        }}
      >
        {flagged ? 'Correct reference' : order.paymentReference ? 'Edit reference' : 'Submit reference'}
      </button>
    </div>
  );
}

export default function MyOrders({
  orders = [],
  savedDrafts = [],
  products = null,
  customer = null,
  custody = null,
  onOpenCustody,
  onResumeDraft,
  onDeleteDraft,
  onCancelOrder,
  onSaveReference,
  onBack,
  onNewOrder,
  onReorder
}) {
  const [tab, setTab] = useState('ongoing');
  const [expanded, setExpanded] = useState(null);
  const [reviewOpenId, setReviewOpenId] = useState(null);
  const [receiptOrder, setReceiptOrder] = useState(null);
  const [chatOrder, setChatOrder] = useState(null);
  const [historyFilter, setHistoryFilter] = useState('All');
  const [historySearch, setHistorySearch] = useState('');
  const [cancellingId, setCancellingId] = useState(null);
  const [cancelReason, setCancelReason] = useState(CUSTOMER_CANCEL_REASONS[0]);
  const [cancelNote, setCancelNote] = useState('');
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState('');

  const consolidated = useMemo(() => consolidateOrderHistory(orders), [orders]);
  const ongoing = useMemo(
    () => consolidated.filter((o) => !['Completed', 'Delivered', 'Picked Up', 'Cancelled'].includes(o.status) && !isOrderCancelled(o)),
    [consolidated]
  );
  const historyAll = useMemo(
    () => consolidated.filter((o) => ['Completed', 'Delivered', 'Picked Up', 'Cancelled'].includes(o.status) || isOrderCancelled(o)),
    [consolidated]
  );
  const historyFiltered = useMemo(
    () => historyAll.filter((o) => matchesHistoryProcessFilter(o, historyFilter) && matchesOrderSearch(o, historySearch)),
    [historyAll, historyFilter, historySearch]
  );

  const showing = tab === 'ongoing' ? ongoing : tab === 'history' ? historyFiltered : [];

  const openCancelForm = (order) => {
    setCancellingId(cancellingId === order.id ? null : order.id);
    setCancelReason(CUSTOMER_CANCEL_REASONS[0]);
    setCancelNote('');
    setCancelError('');
  };

  const confirmCancel = async (order) => {
    if (!onCancelOrder || cancelBusy) return;
    setCancelBusy(true);
    setCancelError('');
    try {
      await onCancelOrder(order, cancelReason, cancelNote);
      setCancellingId(null);
      setCancelNote('');
      setTab('history');
    } catch (err) {
      setCancelError(err?.message || 'Could not cancel this order.');
    } finally {
      setCancelBusy(false);
    }
  };

  return (
    <section className="order-screen ab-orders-wide" aria-labelledby="my-orders-title">
      <div className="ab-orders-page-head">
        <div className="order-page-heading" style={{ marginBottom: 0 }}>
          <h1 id="my-orders-title">My Orders</h1>
          <p>Track deliveries, manage saved order drafts, view receipts, or check borrowed bottles.</p>
        </div>

        {custody?.enabled && onOpenCustody && (
          <button
            type="button"
            className={'ab-orders-custody-btn' + (custody.hasActionNeeded ? ' has-alert' : '')}
            onClick={onOpenCustody}
          >
            <FiPackage size={16} aria-hidden="true" />
            <span>
              Borrowed Bottles
              {custody.badgeCount > 0 ? ` (${custody.badgeCount})` : ''}
            </span>
            {custody.hasActionNeeded && (
              <span className="ab-color-pill coral">Return Reminder</span>
            )}
          </button>
        )}
      </div>

      <div className="order-tabs ab-orders-tabs-3" role="tablist" aria-label="Order category">
        <button type="button" role="tab" aria-selected={tab === 'ongoing'} onClick={() => setTab('ongoing')}>
          Ongoing ({ongoing.length})
        </button>
        <button type="button" role="tab" aria-selected={tab === 'drafts'} onClick={() => setTab('drafts')}>
          Saved Drafts ({savedDrafts.length})
        </button>
        <button type="button" role="tab" aria-selected={tab === 'history'} onClick={() => setTab('history')}>
          Order History ({historyAll.length})
        </button>
      </div>

      {tab === 'history' && historyAll.length > 0 && (
        <div style={{ display: 'grid', gap: 8 }}>
          <label className="field-with-icon" style={{ margin: 0 }}>
            <FiSearch aria-hidden="true" />
            <input
              type="search"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="Search by Order Ref (e.g. AB-411086) or item"
              aria-label="Search order history"
            />
          </label>
          <div className="ab-history-filter-bar" role="group" aria-label="Filter order history by process">
            {CUSTOMER_HISTORY_FILTERS.map((chip) => {
              const count = historyAll.filter((o) => matchesHistoryProcessFilter(o, chip)).length;
              return (
                <button
                  key={chip}
                  type="button"
                  className={'ab-history-chip' + (historyFilter === chip ? ' is-active' : '')}
                  onClick={() => setHistoryFilter(chip)}
                >
                  {chip} <span className="tnum">({count})</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* SAVED DRAFTS TAB */}
      {tab === 'drafts' && (
        savedDrafts.length > 0 ? (
          savedDrafts.map((saved) => {
            const pickedEntries = Object.entries(saved.draft?.quantities || {}).filter(([, q]) => Number(q) > 0);
            const firstProd = pickedEntries.length
              ? (resolveDynamicProduct(pickedEntries[0][0], products) || bottleOptions.find((v) => v.id === pickedEntries[0][0]) || resolveProduct(pickedEntries[0][0]))
              : null;
            return (
              <article className="ab-shopee-card" key={saved.id}>
                <div className="ab-shopee-head">
                  <div className="ab-shopee-head-left">
                    <span className="ab-color-pill purple">
                      <FiBookmark size={11} aria-hidden="true" /> Saved Draft
                    </span>
                    <strong className="ab-shopee-order-id">{saved.label || 'Water Order Draft'}</strong>
                  </div>
                  <div className="ab-shopee-head-right">
                    <span className="ab-shopee-delivery-note">Saved {formatShortTimestamp(saved.savedAt)}</span>
                    <span className="ab-shopee-divider" aria-hidden="true" />
                    <span className="ab-shopee-status-text tone-purple">DRAFT</span>
                  </div>
                </div>

                <div className="ab-shopee-body">
                  <div className="ab-shopee-item-row">
                    <div className="ab-shopee-item-main">
                      {firstProd && <ProductVisualBadge product={firstProd} size={52} />}
                      <div className="ab-shopee-item-copy">
                        <strong>{saved.summaryText || 'Water refill items'}</strong>
                        <small>
                          {ownershipLabelFor(saved.draft?.ownership)} · {isDelivery(saved.draft?.service) ? 'Delivery' : 'Station Pickup'} · {saved.itemCount} container(s)
                        </small>
                      </div>
                    </div>
                    <strong className="ab-shopee-item-price tnum">{formatCustomerMoney(saved.subtotal || 0)}</strong>
                  </div>
                </div>

                <div className="ab-shopee-foot">
                  <div className="ab-shopee-foot-bottom">
                    <p className="ab-shopee-helper">Resume anytime to confirm schedule and place your order.</p>
                    <div className="ab-shopee-actions">
                      {onDeleteDraft && (
                        <button type="button" className="ab-shopee-btn danger" onClick={() => onDeleteDraft(saved.id)}>
                          <FiTrash2 size={14} aria-hidden="true" /> Delete
                        </button>
                      )}
                      {onResumeDraft && (
                        <button type="button" className="ab-shopee-btn primary" onClick={() => onResumeDraft(saved)}>
                          Resume Draft <FiArrowRight size={14} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            );
          })
        ) : (
          <div className="order-panel empty-orders">
            <FiBookmark size={28} />
            <h2>No saved drafts yet</h2>
            <p className="panel-hint">Tap &ldquo;Save Draft&rdquo; while creating an order to finish it later.</p>
          </div>
        )
      )}

      {/* ONGOING & ORDER HISTORY SHOPEE-STYLE WIDE HORIZONTAL CARDS */}
      {tab !== 'drafts' && showing.map((order) => {
        const orderRef = getOrderRef(order);
        const amount = orderAmountOf(order);
        const payMethod = getPaymentMethodLabel(order.paymentMethod || 'Cash', isDelivery(order.service || 'delivery'));
        const curStep = stageIndexOf(order);
        const cancelled = isOrderCancelled(order);
        const canSelfCancel = tab === 'ongoing' && canCustomerSelfCancel(order);
        const isCancelOpen = cancellingId === order.id;
        const isTrackingOpen = expanded === order.id;
        const isReviewOpen = reviewOpenId === order.id;
        const canFinancialReview = Boolean(onSaveReference && (order.paymentStatus === 'Paid' || order.paymentStatus === 'Refunded'));
        const showRefBar = Boolean(onSaveReference && !cancelled && order.paymentStatus === 'Pending Verification' && isDigitalPaymentMethod(order.paymentMethod));

        const deliveryNoteTone = cancelled || order.paymentReferenceReview
          ? 'is-danger'
          : order.paymentStatus === 'Pending Verification'
            ? 'is-warn'
            : '';

        const items = Array.isArray(order.items) && order.items.length
          ? order.items
          : [{ sizeId: 'purified_round5', quantity: Number(order.quantity) || 1 }];

        return (
          <article className="ab-shopee-card" key={orderRef || order.id}>
            {/* TOP HEADER BAR — Shopee style: Order Ref + Tag + [Chat] [Receipt] | Delivery/Payment Info | STATUS */}
            <div className="ab-shopee-head">
              <div className="ab-shopee-head-left">
                <strong className="ab-shopee-order-id">Order #{orderRef || order.id}</strong>
                {order.gallonLabel && <span className="gallon-tag">{order.gallonLabel}</span>}
                <button
                  type="button"
                  className="ab-shopee-inline-btn chat"
                  onClick={() => setChatOrder(order)}
                  aria-label={`Chat about order ${orderRef || order.id}`}
                >
                  <FiMessageSquare size={12} aria-hidden="true" /> Chat
                </button>
                <button
                  type="button"
                  className="ab-shopee-inline-btn receipt"
                  onClick={() => setReceiptOrder(order)}
                >
                  <FiFileText size={12} aria-hidden="true" /> Receipt
                </button>
              </div>

              <div className="ab-shopee-head-right">
                <span className={'ab-shopee-delivery-note ' + deliveryNoteTone}>
                  <FiTruck size={13} aria-hidden="true" />
                  {cancelled
                    ? 'Order cancelled'
                    : order.paymentReferenceReview
                      ? 'Payment reference needs action'
                      : `${order.paymentStatus || 'Unpaid'} · ${order.paymentMethod || 'Cash'}`}
                </span>
                <span className="ab-shopee-divider" aria-hidden="true" />
                <span className={'ab-shopee-status-text ' + statusToneFor(order, cancelled)}>
                  {cancelled ? 'Cancelled' : order.status}
                </span>
              </div>
            </div>

            {/* MIDDLE ITEM ROWS — Horizontal Product Thumbnail + Details + Right Price */}
            <div className="ab-shopee-body">
              {items.map((item, idx) => {
                const prod = resolveDynamicProduct(item.sizeId, products) || bottleOptions.find((v) => v.id === item.sizeId) || resolveProduct(item.sizeId);
                const lineAmt = Number(item.lineTotal) || calculateLineTotal(item.sizeId, item.quantity, order.ownership || 'own', order.arrangement || 'refill');
                return (
                  <div className="ab-shopee-item-row" key={`${item.sizeId}-${idx}`}>
                    <div className="ab-shopee-item-main">
                      <ProductVisualBadge product={prod || { id: item.sizeId, name: item.sizeId }} size={52} />
                      <div className="ab-shopee-item-copy">
                        <strong>{prod?.name || prod?.label || item.sizeId}</strong>
                        <small>
                          {ownershipLabelFor(order.ownership)} · {order.service || 'Delivery'} · {formatShortTimestamp(order.createdAt || order.date)}
                        </small>
                        <small className="tnum">× {item.quantity}</small>
                      </div>
                    </div>
                    <strong className="ab-shopee-item-price tnum">{formatCustomerMoney(lineAmt)}</strong>
                  </div>
                );
              })}

              {showRefBar && <PaymentReferenceBar order={order} onSave={onSaveReference} />}
            </div>

            {/* BOTTOM TINTED FOOTER — Order Total + Horizontal Action Buttons */}
            <div className="ab-shopee-foot">
              <div className="ab-shopee-foot-top">
                <span className="ab-shopee-pay-meta">
                  <PaymentMethodIcon method={order.paymentMethod || 'Cash'} size={17} />
                  <span>{payMethod}</span>
                </span>
                <div className="ab-shopee-total">
                  <span>Order Total:</span>
                  <strong className="tabular-money">{formatCustomerMoney(amount)}</strong>
                </div>
              </div>

              <div className="ab-shopee-foot-bottom">
                <p className="ab-shopee-helper">
                  {tab === 'ongoing' ? (
                    canSelfCancel ? (
                      'You can self-cancel while order is still Pending or Confirmed.'
                    ) : (
                      <>
                        <FiLock size={12} aria-hidden="true" /> {getCustomerCancelLockReason(order)}
                      </>
                    )
                  ) : cancelled ? (
                    order.cancelReason ? `Cancelled: ${order.cancelReason}` : 'Cancelled order record.'
                  ) : (
                    'Delivered & recorded. Download your official receipt or reorder anytime.'
                  )}
                </p>

                <div className="ab-shopee-actions">
                  {tab === 'ongoing' && (
                    <>
                      <button
                        type="button"
                        className="ab-shopee-btn primary"
                        onClick={() => setExpanded(isTrackingOpen ? null : order.id)}
                      >
                        <FiTruck size={14} aria-hidden="true" /> {isTrackingOpen ? 'Hide Progress' : 'Track Progress'}
                      </button>
                      {canSelfCancel && (
                        <button
                          type="button"
                          className="ab-shopee-btn danger"
                          onClick={() => openCancelForm(order)}
                        >
                          <FiXCircle size={14} aria-hidden="true" /> Cancel Order
                        </button>
                      )}
                    </>
                  )}

                  {tab === 'history' && (
                    <>
                      <button type="button" className="ab-shopee-btn primary" onClick={() => onReorder(order)}>
                        <FiRefreshCcw size={14} aria-hidden="true" /> {cancelled ? 'Order Again' : 'Order Again'}
                      </button>
                      {canFinancialReview && (
                        <button
                          type="button"
                          className="ab-shopee-btn secondary"
                          onClick={() => setReviewOpenId(isReviewOpen ? null : order.id)}
                        >
                          {isReviewOpen ? 'Hide Review' : 'Refund / Cancel Review'}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* INLINE EXPANDABLE PANELS (only open on demand, keeping cards compact by default) */}
            {isTrackingOpen && tab === 'ongoing' && (
              <div className="ab-shopee-drawer-panel">
                <div className="progress-detail" aria-label={'Tracking for ' + orderRef}>
                  {PROGRESS_STAGES.map((stage, i) => (
                    <div className={'progress-point ' + (curStep >= i ? 'complete' : '')} key={stage}>
                      {curStep >= i ? <FiCheckCircle /> : <FiClock />}
                      <span>{stage}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {isCancelOpen && canSelfCancel && (
              <div className="ab-shopee-drawer-panel">
                <div className="ab-customer-cancel-form" style={{ marginTop: 0 }}>
                  <label style={{ fontSize: 12, fontWeight: 700 }}>
                    Cancellation reason
                    <select
                      className="form-select"
                      style={{ marginTop: 4 }}
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                    >
                      {CUSTOMER_CANCEL_REASONS.map((r) => (
                        <option key={r} value={r}>{r}</option>
                      ))}
                    </select>
                  </label>
                  <label style={{ fontSize: 12, fontWeight: 700 }}>
                    Note (optional)
                    <input
                      className="form-control"
                      style={{ marginTop: 4 }}
                      value={cancelNote}
                      onChange={(e) => setCancelNote(e.target.value)}
                      placeholder="Add a short note if needed"
                    />
                  </label>
                  {cancelError && <p className="onboarding-error" role="alert">{cancelError}</p>}
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                    <button type="button" className="ab-shopee-btn secondary" disabled={cancelBusy} onClick={() => setCancellingId(null)}>
                      Keep Order
                    </button>
                    <button
                      type="button"
                      className="ab-shopee-btn primary"
                      style={{ background: '#b42318', borderColor: '#b42318' }}
                      disabled={cancelBusy}
                      onClick={() => confirmCancel(order)}
                    >
                      <FiXCircle size={14} /> {cancelBusy ? 'Cancelling…' : 'Confirm Cancel'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {isReviewOpen && canFinancialReview && (
              <div className="ab-shopee-drawer-panel">
                <RequestFinancialReview order={order} />
              </div>
            )}
          </article>
        );
      })}

      <OrderChatDrawer
        order={chatOrder}
        senderRole="customer"
        senderName={customer?.fullName || 'Customer'}
        onRequestRedelivery={(ord) => {
          setChatOrder(null);
          onReorder?.(ord);
        }}
        onClose={() => setChatOrder(null)}
      />

      <DigitalReceiptModal
        order={receiptOrder}
        products={products}
        customerFallback={customer}
        onClose={() => setReceiptOrder(null)}
      />

      {tab !== 'drafts' && !showing.length && (
        <div className="order-panel empty-orders">
          <FiShoppingBag size={30} />
          <h2>No matching orders</h2>
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginTop: 4 }}>
        <button type="button" className="btn order-text-back" style={{ margin: 0 }} onClick={onBack}>
          <FiArrowLeft /> Back to Home
        </button>
        <button type="button" className="ab-shopee-btn primary" style={{ minHeight: 44, padding: '0 20px' }} onClick={onNewOrder}>
          New Water Order <FiArrowRight />
        </button>
      </div>
    </section>
  );
}
