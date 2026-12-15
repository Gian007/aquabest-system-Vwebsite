import { FiAlertTriangle, FiArrowLeft, FiBookmark, FiCheckCircle, FiClipboard, FiCreditCard, FiEdit2, FiMapPin, FiTruck } from 'react-icons/fi';
import {
  bottleOptions,
  countBottles,
  serviceOptions,
  isDelivery,
  getPaymentMethodLabel,
  formatCustomerMoney
} from './orderData.js';
import { getDynamicUnitPrice } from '../../services/productCatalogService.js';
import { PaymentMethodIcon } from '../../components/PaymentMethodIcons.jsx';
import ProductVisualBadge from '../../components/ProductVisualBadge.jsx';
import { describeCustomRefillItem } from '../../services/customRefillService.js';

export default function ReviewOrderStep3({
  draft,
  products = null,
  canPlaceOrder = true,
  submitting = false,
  onSaveDraft,
  onVerifyEmail,
  onBack,
  onEditWater,
  onEditDetails,
  onPlaceOrder
}) {
  const catalog = Array.isArray(products) && products.length ? products : bottleOptions;
  const arrangement = draft.ownership === 'sold' ? 'purchase' : draft.ownership === 'lent' ? 'returnable' : 'refill';
  const customRefills = draft.ownership === 'own' && Array.isArray(draft.customRefills) ? draft.customRefills : [];
  const customQty = customRefills.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
  const customSubtotal = Math.round(customRefills.reduce((sum, item) => sum + (Number(item.lineTotal) || 0) * 100, 0)) / 100;
  const total = countBottles(draft.quantities) + customQty;
  const delivery = isDelivery(draft.service);
  const deliveryFee = delivery ? Math.max(0, Number(draft.deliveryFee || 0)) : 0;
  const isRush = Boolean(draft.isRush);
  const rushFee = delivery && isRush ? Math.max(0, Number(draft.rushFee || 0)) : 0;
  const pickedItems = catalog.filter((item) => (draft.quantities[item.id] || 0) > 0);
  const itemsSubtotal =
    pickedItems.reduce(
      (sum, item) => sum + (Number(draft.quantities[item.id]) || 0) * getDynamicUnitPrice(item.id, draft.ownership, arrangement, catalog),
      0
    ) + customSubtotal;
  const totalAmount = itemsSubtotal + (itemsSubtotal > 0 ? deliveryFee + rushFee : 0);
  const downPaymentRequired = Math.min(totalAmount, Math.max(0, Number(draft.downPaymentRequired || 0)));
  const remainingAfterDown = Math.max(0, totalAmount - downPaymentRequired);
  const availableServices = serviceOptions[draft.ownership] || serviceOptions.own;
  const selectedService = availableServices.find((s) => s.id === draft.service);
  const paymentLabel = getPaymentMethodLabel(draft.paymentMethod || 'Cash', delivery);

  return (
    <section className="order-screen" aria-labelledby="review-title">
      <div className="order-page-heading">
        <span className="order-step-pill">Step 3 of 3</span>
        <h1 id="review-title">Review &amp; Place Order</h1>
        <p>Confirm your water items, gallon label, schedule, and total before submitting.</p>
      </div>

      {!canPlaceOrder && (
        <div className="order-verify-blocker" role="alert">
          <FiAlertTriangle size={20} aria-hidden="true" />
          <div>
            <strong>Email verification required</strong>
            <p>Unverified accounts cannot place delivery orders. Verify your email address to submit this order.</p>
            {onVerifyEmail && (
              <button type="button" className="btn order-primary" onClick={onVerifyEmail}>
                Verify Email Now
              </button>
            )}
          </div>
        </div>
      )}

      <div className="order-panel">
        <div className="panel-title-row">
          <h2><FiClipboard /> Order items</h2>
          <button type="button" onClick={onEditWater} className="edit-link"><FiEdit2 /> Edit</button>
        </div>
        {pickedItems.map((item) => {
          const qty = draft.quantities[item.id];
          const unitPrice = getDynamicUnitPrice(item.id, draft.ownership, arrangement, catalog);
          const lineTotal = qty * unitPrice;
          return (
            <div className="review-item" key={item.id}>
              <ProductVisualBadge product={item} size={46} />
              <span>
                <strong>
                  {item.containerType && item.name.toLowerCase().includes(String(item.containerType).toLowerCase())
                    ? item.name
                    : `${item.name}${item.containerType ? ` · ${item.containerType}` : ''}`}
                </strong>
                <small>
                  {draft.ownership === 'own'
                    ? 'Customer-owned container (refill)'
                    : draft.ownership === 'sold'
                      ? 'Store-owned new bottle + water'
                      : 'Store-owned lent container'}
                </small>
                <small className="review-unit-calc tabular-money">{formatCustomerMoney(unitPrice)} × {qty}</small>
              </span>
              <div className="review-item-right">
                <strong className="tabular-money">{formatCustomerMoney(lineTotal)}</strong>
                <small>× {qty}</small>
              </div>
            </div>
          );
        })}
        {customRefills.map((item, idx) => {
          const desc = describeCustomRefillItem(item);
          return (
            <div className="review-item" key={`${item.sizeId}-${item.customCapacityLiters}-${idx}`}>
              <ProductVisualBadge product={{ waterType: item.waterType, sizeLabel: 'Custom' }} size={46} />
              <span>
                <strong>{desc.title}</strong>
                <small>{desc.subtitle}</small>
                <small className="tabular-money">{desc.capacityLine} · {desc.quantityLine}</small>
                <small className="review-unit-calc tabular-money">
                  {desc.volumeLine}{desc.rateLine ? ` · ${desc.rateLine}` : ''}
                </small>
              </span>
              <div className="review-item-right">
                <strong className="tabular-money">{formatCustomerMoney(item.lineTotal)}</strong>
                <small>× {item.quantity}</small>
              </div>
            </div>
          );
        })}
        <div className="review-count"><span>Total containers</span><strong className="tabular-money">{total}</strong></div>
        {delivery && (
          <div className="review-count">
            <span>
              Delivery fee
              {draft.deliveryDistanceKm != null ? ` (${Number(draft.deliveryDistanceKm).toFixed(2)} km)` : ''}
            </span>
            <strong className="tabular-money">
              {deliveryFee > 0 ? formatCustomerMoney(deliveryFee) : 'Free (₱0)'}
            </strong>
          </div>
        )}
        {delivery && isRush && (
          <div className="review-count">
            <span>Priority Handling</span>
            <strong className="tabular-money" style={{ color: '#b91c1c' }}>
              RUSH ORDER {rushFee > 0 ? `(+${formatCustomerMoney(rushFee)})` : ''}
            </strong>
          </div>
        )}
        <div className="review-total-amount"><span>Total Amount</span><strong className="tabular-money">{formatCustomerMoney(totalAmount)}</strong></div>
      </div>

      <div className="order-panel">
        <div className="panel-title-row">
          <h2><FiTruck /> Fulfillment method</h2>
          <button type="button" className="edit-link" onClick={onEditWater}><FiEdit2 /> Edit</button>
        </div>
        <strong>{selectedService?.name}</strong>
        <p className="panel-hint">{selectedService?.detail}</p>
      </div>

      <div className="order-panel">
        <div className="panel-title-row">
          <h2><FiMapPin /> {delivery ? 'Delivery details' : 'Pickup details'}</h2>
          <button type="button" className="edit-link" onClick={onEditDetails}><FiEdit2 /> Edit</button>
        </div>
        {delivery && (
          <>
            <p>{draft.details.address}, {draft.details.barangay}{draft.details.landmark ? `, ${draft.details.landmark}` : ''}</p>
            {draft.details.latitude != null && draft.details.longitude != null && (
              <p className="panel-hint tnum">
                Map Pin Saved: {Number(draft.details.latitude).toFixed(5)}, {Number(draft.details.longitude).toFixed(5)}
              </p>
            )}
          </>
        )}
        <p>{draft.details.name} · {draft.details.phone}</p>
        {draft.details.gallonLabel && <p>Gallon Label: <strong>{draft.details.gallonLabel}</strong></p>}
        <p>Schedule: {draft.details.date} · {draft.details.time}</p>
        {draft.details.notes && <p>Notes: {draft.details.notes}</p>}
      </div>

      <div className="order-panel order-price-panel">
        <div className="panel-title-row">
          <h2><FiCreditCard /> Charges &amp; payment</h2>
          <button type="button" className="edit-link" onClick={onEditDetails}><FiEdit2 /> Edit</button>
        </div>
        <div className="review-payment-summary">
          <div>
            <span>Payment Plan</span>
            <strong>
              {delivery
                ? draft.paymentOption === 'down_payment' && downPaymentRequired > 0
                  ? `Electronic Down Payment (${draft.downPaymentPercent ? `${draft.downPaymentPercent}%` : 'Required'}) + Balance on Delivery`
                  : 'Full Electronic Payment'
                : String(draft.paymentMethod || 'Cash').toLowerCase() === 'cash'
                  ? 'Pay Upon Pickup (Station Counter)'
                  : 'Full Electronic Payment'}
            </strong>
          </div>
          <div>
            <span>Payment Method</span>
            <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <PaymentMethodIcon method={draft.paymentMethod || 'Cash'} size={18} />
              {paymentLabel}
            </strong>
          </div>
          {draft.paymentReference && <div><span>Reference</span><strong>{draft.paymentReference}</strong></div>}
          <div>
            <span>
              Delivery Fee
              {delivery && draft.deliveryDistanceKm != null ? ` (${Number(draft.deliveryDistanceKm).toFixed(2)} km)` : ''}
            </span>
            <strong className="tabular-money">{deliveryFee > 0 ? formatCustomerMoney(deliveryFee) : 'Free (₱0)'}</strong>
          </div>
          {delivery && draft.deliveryFeeBreakdown && (
            <div style={{ fontSize: 12, opacity: 0.78 }}>
              <span>Distance Breakdown</span>
              <span className="tnum" style={{ textAlign: 'right' }}>{draft.deliveryFeeBreakdown}</span>
            </div>
          )}
          {delivery && isRush && (
            <div>
              <span>Rush Priority Fee {draft.rushFeePercent ? `(${draft.rushFeePercent}% of subtotal)` : ''}</span>
              <strong className="tabular-money">{rushFee > 0 ? formatCustomerMoney(rushFee) : 'Included (₱0)'}</strong>
            </div>
          )}
          <div><span>Total Payable</span><strong className="tabular-money">{formatCustomerMoney(totalAmount)}</strong></div>
          {delivery && downPaymentRequired > 0 && (
            <>
              <div><span>Required Electronic Down Payment</span><strong className="tabular-money">{formatCustomerMoney(downPaymentRequired)}</strong></div>
              <div><span>Remaining Balance on Delivery</span><strong className="tabular-money">{formatCustomerMoney(remainingAfterDown)}</strong></div>
            </>
          )}
        </div>
        <p className="panel-hint" style={{ marginTop: 10, marginBottom: 0 }}>
          {String(draft.paymentMethod || 'Cash').toLowerCase() === 'cash'
            ? delivery
              ? 'Pay exact cash to the AquaBest rider upon delivery handover.'
              : 'Pay directly at the Milan Residenze station counter upon pickup.'
            : 'Submitting an order does not automatically transfer money. Unverified payment references are not counted as collected funds; once authorized station personnel verify your payment, your order automatically enters the preparation queue.'}
        </p>
      </div>

      <div className="order-actions" style={onSaveDraft ? { gridTemplateColumns: 'auto auto minmax(0, 1fr)' } : undefined}>
        <button type="button" className="btn order-secondary" onClick={onBack}><FiArrowLeft /> Back</button>
        {onSaveDraft && (
          <button type="button" className="ab-save-draft-btn" disabled={submitting} onClick={onSaveDraft}>
            <FiBookmark size={15} aria-hidden="true" /> Save Draft
          </button>
        )}
        <button
          type="button"
          className="btn order-primary"
          disabled={!canPlaceOrder || submitting}
          onClick={onPlaceOrder}
        >
          {submitting ? 'Submitting Order…' : 'Place Water Order'} <FiCheckCircle />
        </button>
      </div>
    </section>
  );
}
