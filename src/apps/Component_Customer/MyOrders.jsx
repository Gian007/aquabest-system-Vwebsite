import { useMemo, useState } from 'react';
import {
  FiArrowLeft, FiArrowRight, FiCheckCircle, FiClock, FiFileText,
  FiLock, FiMessageSquare, FiRefreshCcw, FiSearch, FiShoppingBag, FiTruck, FiXCircle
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
import OrderMetaStrip from '../../components/OrderMetaStrip.jsx';
import OrderChatDrawer from '../../components/OrderChatDrawer.jsx';
import DigitalReceiptModal from '../../components/DigitalReceiptModal.jsx';

function summary(items = [], products = null) {
  return items
    .map(({ sizeId, quantity }) => {
      const b = resolveDynamicProduct(sizeId, products) || bottleOptions.find((v) => v.id === sizeId) || resolveProduct(sizeId);
      return `${quantity} × ${b?.name || b?.label || sizeId}`;
    })
    .join(' · ');
}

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

export default function MyOrders({
  orders = [],
  products = null,
  customer = null,
  onCancelOrder,
  onBack,
  onNewOrder,
  onReorder
}) {
  const [tab, setTab] = useState('ongoing');
  const [expanded, setExpanded] = useState(null);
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

  const showing = tab === 'ongoing' ? ongoing : historyFiltered;

  const openCancelForm = (order) => {
    setCancellingId(order.id);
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
    <section className="order-screen" aria-labelledby="my-orders-title">
      <div className="order-page-heading">
        <h1 id="my-orders-title">My Orders</h1>
        <p>Track active deliveries, check Order References, download offline receipts, or reorder refills.</p>
      </div>
      <div className="order-tabs" role="tablist" aria-label="Order category">
        <button type="button" role="tab" aria-selected={tab === 'ongoing'} onClick={() => setTab('ongoing')}>
          Ongoing ({ongoing.length})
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

      {showing.map((order) => {
        const orderRef = getOrderRef(order);
        const amount = orderAmountOf(order);
        const payMethod = getPaymentMethodLabel(order.paymentMethod || 'Cash', isDelivery(order.service || 'delivery'));
        const curStep = stageIndexOf(order);
        const cancelled = isOrderCancelled(order);
        const canSelfCancel = tab === 'ongoing' && canCustomerSelfCancel(order);
        const isCancelOpen = cancellingId === order.id;

        return (
          <article className="order-panel saved-order-card" key={orderRef || order.id}>
            <div className="saved-order-head">
              <strong>
                Order #{orderRef || order.id}
                {order.gallonLabel && <span className="gallon-tag">{order.gallonLabel}</span>}
              </strong>
              <span
                className={
                  'order-status ' +
                  (cancelled
                    ? 'is-cancelled'
                    : ['Completed', 'Delivered', 'Picked Up'].includes(order.status)
                      ? 'completed'
                      : '')
                }
                style={cancelled ? { background: '#fef2f2', color: '#b42318', border: '1px solid #f9c5c1' } : undefined}
              >
                {cancelled ? 'Cancelled' : order.status}
              </span>
            </div>

            <OrderMetaStrip order={order} />

            <p>{summary(order.items, products)}</p>
            <div className="saved-order-amount-row">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <PaymentMethodIcon method={order.paymentMethod || 'Cash'} size={18} />
                {payMethod}
              </span>
              <strong className="tabular-money">{formatCustomerMoney(amount)}</strong>
            </div>
            <div className="saved-order-meta">
              <FiClock /> {formatShortTimestamp(order.createdAt || order.date)}
            </div>

            {tab === 'ongoing' && (
              <>
                <button
                  type="button"
                  className="btn order-primary"
                  onClick={() => setExpanded(expanded === order.id ? null : order.id)}
                >
                  <FiTruck /> {expanded === order.id ? 'Hide Progress' : 'Track Progress'} <FiArrowRight />
                </button>
                {expanded === order.id && (
                  <div className="progress-detail" aria-label={'Tracking for ' + orderRef}>
                    {PROGRESS_STAGES.map((stage, i) => (
                      <div className={'progress-point ' + (curStep >= i ? 'complete' : '')} key={stage}>
                        {curStep >= i ? <FiCheckCircle /> : <FiClock />}
                        <span>{stage}</span>
                      </div>
                    ))}
                  </div>
                )}

                {onCancelOrder && canSelfCancel && !isCancelOpen && (
                  <button
                    type="button"
                    className="btn order-secondary"
                    style={{ marginTop: 8, color: '#b42318', borderColor: 'rgba(180, 35, 24, 0.35)' }}
                    onClick={() => openCancelForm(order)}
                  >
                    <FiXCircle /> Cancel Order
                  </button>
                )}

                {onCancelOrder && canSelfCancel && isCancelOpen && (
                  <div className="progress-detail" style={{ marginTop: 8, display: 'grid', gap: 8 }}>
                    <strong style={{ color: '#b42318' }}>Cancel Order #{orderRef}</strong>
                    <label style={{ fontSize: 12, fontWeight: 700 }}>
                      Reason for cancellation
                      <select
                        className="form-control"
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
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="btn order-secondary"
                        disabled={cancelBusy}
                        onClick={() => setCancellingId(null)}
                      >
                        Keep Order
                      </button>
                      <button
                        type="button"
                        className="btn order-primary"
                        style={{ background: '#b42318', borderColor: '#b42318' }}
                        disabled={cancelBusy}
                        onClick={() => confirmCancel(order)}
                      >
                        <FiXCircle /> {cancelBusy ? 'Cancelling…' : 'Confirm Cancel'}
                      </button>
                    </div>
                  </div>
                )}

                {!canSelfCancel && (
                  <p className="ab-cancel-lock-note" role="status">
                    <FiLock size={13} aria-hidden="true" style={{ marginRight: 6, verticalAlign: -2 }} />
                    {getCustomerCancelLockReason(order)}
                  </p>
                )}
              </>
            )}

            {tab === 'history' && (
              <button className="btn order-primary" type="button" onClick={() => onReorder(order)}>
                <FiRefreshCcw /> {cancelled ? 'Request Redelivery / Re-order' : 'Order Again'}
              </button>
            )}
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button
                className="btn order-secondary"
                style={{ flex: 1 }}
                type="button"
                onClick={() => setChatOrder(order)}
              >
                <FiMessageSquare /> Order Chat
              </button>
              <button
                className="btn order-secondary"
                style={{ flex: 1 }}
                type="button"
                onClick={() => setReceiptOrder(order)}
              >
                <FiFileText /> Receipt
              </button>
            </div>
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

      {!showing.length && (
        <div className="order-panel empty-orders">
          <FiShoppingBag size={30} />
          <h2>No matching orders</h2>
        </div>
      )}
      <button type="button" className="btn order-primary" onClick={onNewOrder}>
        New Water Order <FiArrowRight />
      </button>
      <button type="button" className="btn order-text-back" onClick={onBack}>
        <FiArrowLeft /> Back to Home
      </button>
    </section>
  );
}
