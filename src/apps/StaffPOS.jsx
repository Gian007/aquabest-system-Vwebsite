import { useEffect, useState } from 'react';
import { FiArrowRight, FiCheckCircle, FiCloudOff, FiFileText, FiMinus, FiPlus, FiSave, FiTruck, FiX } from 'react-icons/fi';
import { BOTTLE_OWNERSHIP_CHOICES, bottleOptions } from './Component_Customer/orderData.js';
import { formatMoney } from '../data/managerDemo.js';
import { deduplicateCatalogProducts, getDynamicUnitPrice } from '../services/productCatalogService.js';
import PaymentMethodSelector from '../components/PaymentMethodSelector.jsx';
import PhonePHInput from '../components/PhonePHInput.jsx';
import ProductVisualBadge from '../components/ProductVisualBadge.jsx';
import { WATER_TYPE_OPTIONS, computeDefaultBottlePrice, inferWaterType } from '../data/officialProductCatalog.js';
import EmployeeDeliveryQuote from '../components/EmployeeDeliveryQuote.jsx';
import { managementDataAdapter } from '../services/managementDataAdapter.js';
import { isDigitalPaymentMethod } from '../services/paymentConfigService.js';
import { generateShortOrderId } from '../utils/shortIds.js';
import CustomRefillSelectorCard from '../components/CustomRefillSelectorCard.jsx';
import { describeCustomRefillItem } from '../services/customRefillService.js';

const Field = ({ label, children }) => (
  <div className="mgmt-field">
    <label>{label}</label>
    {children}
  </div>
);
const Section = ({ title }) => (
  <div className="mgmt-section-title">
    <h2>{title}</h2>
  </div>
);

function QuantityEditor({ value, onSet, label }) {
  const [draft, setDraft] = useState(String(value ?? 0));
  useEffect(() => {
    setDraft(String(value ?? 0));
  }, [value]);
  const edit = (raw) => {
    if (!/^[0-9]{0,2}$/.test(raw)) return;
    setDraft(raw);
    if (raw !== '') onSet(Math.min(99, Number(raw)));
  };
  const finish = () => {
    const number = draft === '' ? 0 : Math.min(99, Number(draft));
    setDraft(String(number));
    onSet(number);
  };
  return (
    <input
      className="staffapp-qty-edit"
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      maxLength={2}
      aria-label={'Quantity for ' + label}
      value={draft}
      onFocus={(e) => e.target.select()}
      onChange={(e) => edit(e.target.value)}
      onBlur={finish}
    />
  );
}

export const initialStaffSale = () => ({
  orderId: generateShortOrderId(),
  source: 'Walk-in',
  customer: '',
  gallonLabel: '',
  ownership: 'own',
  service: 'Walk-in',
  phone: '',
  address: '',
  deliveryWindow: 'Afternoon (1 PM–5 PM)',
  deliveryFee: 0,
  quantities: {
    purified_round5: 0,
    purified_slim5: 0,
    alkaline5: 0,
    ayala_commercial5: 0
  },
  customRefills: [],
  paymentMethod: 'Cash',
  paymentStatus: 'Paid',
  reference: '',
  notes: ''
});

export default function StaffPOS({
  sale,
  products = null,
  onChange,
  onSave,
  onClear,
  saving = false,
  online = true,
  lastCompletedSale = null,
  onOpenDestination,
  onViewReceipt,
  onDismissLastSale
}) {
  const [posWaterFilter, setPosWaterFilter] = useState('All');
  const catalog = deduplicateCatalogProducts(Array.isArray(products) && products.length ? products : bottleOptions);
  const isWalkInSource = sale.source === 'Walk-in';
  const isInstantWalkIn = isWalkInSource && (!sale.service || sale.service === 'Walk-in');
  const isCounterDropoffDelivery = isWalkInSource && sale.service === 'Drop-off for Delivery';
  const isCounterDropoffPickup = isWalkInSource && sale.service === 'Drop-off for Later Pickup';
  const needsDeliveryFields = !isInstantWalkIn && sale.service !== 'Drop-off for Later Pickup';
  const isDigital = isDigitalPaymentMethod(sale.paymentMethod);

  const handleSourceChange = (nextSource) => {
    onChange((prev) => {
      const nextService =
        nextSource === 'Walk-in'
          ? 'Walk-in'
          : (prev.service === 'Walk-in' || prev.service === 'Drop-off for Delivery' ? 'Delivery' : prev.service);
      const instant = nextSource === 'Walk-in' && nextService === 'Walk-in';
      return {
        ...prev,
        source: nextSource,
        service: nextService,
        paymentStatus: isDigitalPaymentMethod(prev.paymentMethod)
          ? 'Pending Verification'
          : instant
            ? 'Paid'
            : 'Unpaid',
        deliveryFee: instant ? 0 : prev.deliveryFee
      };
    });
  };

  const handleServiceChange = (nextService) => {
    onChange((prev) => {
      const instant = prev.source === 'Walk-in' && nextService === 'Walk-in';
      return {
        ...prev,
        service: nextService,
        paymentStatus: isDigitalPaymentMethod(prev.paymentMethod)
          ? 'Pending Verification'
          : instant
            ? 'Paid'
            : prev.paymentStatus,
        deliveryFee: instant || nextService === 'Drop-off for Later Pickup' ? 0 : prev.deliveryFee
      };
    });
  };

  const handlePaymentMethodChange = (methodLabel) => {
    const digital = isDigitalPaymentMethod(methodLabel);
    onChange((prev) => {
      const instant = prev.source === 'Walk-in' && (!prev.service || prev.service === 'Walk-in');
      return {
        ...prev,
        paymentMethod: methodLabel,
        // Strict Payment Status Rule: Digital methods NEVER auto-mark Paid
        paymentStatus: digital ? 'Pending Verification' : (instant ? 'Paid' : 'Unpaid'),
        reference: digital ? prev.reference : ''
      };
    });
  };

  const change = (key, value) =>
    onChange((prev) => ({
      ...prev,
      [key]: value,
      ...(key === 'ownership' && value !== 'own' ? { customRefills: [] } : {})
    }));
  const quantity = (id, delta) =>
    onChange((prev) => ({
      ...prev,
      quantities: { ...prev.quantities, [id]: Math.max(0, Math.min(99, (prev.quantities[id] || 0) + delta)) }
    }));
  const setQuantity = (id, value) =>
    onChange((prev) => ({
      ...prev,
      quantities: { ...prev.quantities, [id]: Math.max(0, Math.min(99, Number(value) || 0)) }
    }));

  const arrangement = sale.ownership === 'sold' ? 'purchase' : sale.ownership === 'lent' ? 'returnable' : 'refill';
  const customRefills = sale.ownership === 'own' && Array.isArray(sale.customRefills) ? sale.customRefills : [];
  const customQty = customRefills.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
  const customSubtotal = Math.round(customRefills.reduce((sum, item) => sum + (Number(item.lineTotal) || 0) * 100, 0)) / 100;
  const qty = Object.values(sale.quantities).reduce((a, b) => a + (Number(b) || 0), 0) + customQty;
  const itemsSubtotal =
    catalog.reduce(
      (sum, p) => sum + (Number(sale.quantities[p.id]) || 0) * getDynamicUnitPrice(p.id, sale.ownership, arrangement, catalog),
      0
    ) + customSubtotal;
  const deliveryFee = !needsDeliveryFields ? 0 : Math.max(0, Number(sale.deliveryFee) || 0);
  const total = itemsSubtotal + (qty > 0 ? deliveryFee : 0);

  return (
    <div className="staffapp-pos">
      {lastCompletedSale && (
        <section className="ab-pos-receipt-card" role="status" aria-live="polite">
          <div className="ab-pos-receipt-head">
            <div className="ab-pos-receipt-title">
              <FiCheckCircle size={18} aria-hidden="true" />
              <div>
                <strong>{lastCompletedSale.headline}</strong>
                <small>
                  Order <span className="tnum">{lastCompletedSale.id}</span> · {lastCompletedSale.customer} ·{' '}
                  <span className="tnum">{formatMoney(lastCompletedSale.amount)}</span> ({lastCompletedSale.paymentMethod})
                </small>
              </div>
            </div>
            {onDismissLastSale && (
              <button type="button" className="ab-pos-receipt-close" aria-label="Dismiss confirmation" onClick={onDismissLastSale}>
                <FiX size={16} />
              </button>
            )}
          </div>
          <p className="ab-pos-receipt-dest">
            Saved under: <strong>{lastCompletedSale.destinationLabel}</strong>
          </p>
          <div className="ab-pos-receipt-actions">
            {onOpenDestination && (
              <button
                type="button"
                className="mgmt-btn"
                onClick={() => onOpenDestination(lastCompletedSale.primaryTarget)}
              >
                {lastCompletedSale.primaryButtonLabel} <FiArrowRight size={14} aria-hidden="true" />
              </button>
            )}
            {onViewReceipt && lastCompletedSale.order && (
              <button
                type="button"
                className="mgmt-btn secondary"
                onClick={() => onViewReceipt(lastCompletedSale.order)}
              >
                <FiFileText size={14} aria-hidden="true" /> View &amp; Download Receipt
              </button>
            )}
            {onOpenDestination && lastCompletedSale.secondaryTarget && (
              <button
                type="button"
                className="mgmt-btn secondary"
                onClick={() => onOpenDestination(lastCompletedSale.secondaryTarget)}
              >
                {lastCompletedSale.secondaryButtonLabel} <FiArrowRight size={14} aria-hidden="true" />
              </button>
            )}
          </div>
        </section>
      )}

      <div className="mgmt-card">
        <Section title="1. Transaction &amp; Customer" />
        <div className="mgmt-formgrid">
          <Field label="Order Source">
            <select aria-label="Order Source" value={sale.source} onChange={(e) => handleSourceChange(e.target.value)}>
              {['Walk-in', 'Messenger', 'Phone'].map((x) => (
                <option key={x} value={x}>{x}</option>
              ))}
            </select>
          </Field>
          <Field label="Customer Name">
            <input
              aria-label="Customer Name"
              value={sale.customer}
              onChange={(e) => change('customer', e.target.value)}
              placeholder={isInstantWalkIn ? 'Optional for instant counter sale' : 'Customer / commercial contact name'}
            />
          </Field>
          <Field label="Gallon Label / Unit Tag">
            <input
              aria-label="Gallon Label"
              value={sale.gallonLabel || ''}
              onChange={(e) => change('gallonLabel', e.target.value)}
              placeholder="e.g. T9-111, Blk 4 Lot 12 Milan, Ayala — BDO"
            />
          </Field>
          <Field label="Bottle Ownership">
            <select aria-label="Bottle Ownership" value={sale.ownership} onChange={(e) => change('ownership', e.target.value)}>
              {BOTTLE_OWNERSHIP_CHOICES.map((opt) => (
                <option key={opt.id} value={opt.id}>{opt.label}</option>
              ))}
            </select>
          </Field>

          {isWalkInSource ? (
            <Field label="Counter Fulfillment Option">
              <select
                aria-label="Counter Fulfillment Option"
                value={sale.service || 'Walk-in'}
                onChange={(e) => handleServiceChange(e.target.value)}
              >
                <option value="Walk-in">Instant Counter Sale (Customer takes water now)</option>
                <option value="Drop-off for Delivery">Leave Container at Counter → Deliver Later</option>
                <option value="Drop-off for Later Pickup">Leave Container at Counter → Pick Up Later</option>
              </select>
            </Field>
          ) : (
            <Field label="Fulfillment Workflow">
              <select aria-label="Fulfillment Workflow" value={sale.service} onChange={(e) => handleServiceChange(e.target.value)}>
                <option value="Delivery">Delivery</option>
                <option value="Collect & Return (Same Bottles)">Collect &amp; Return (Same Bottles)</option>
                <option value="Drop-off for Later Pickup">Drop-off for Later Pickup</option>
              </select>
            </Field>
          )}
        </div>

        {isInstantWalkIn ? (
          <div className="walkin-instant-pill" role="status">
            <FiCheckCircle aria-hidden="true" />
            <span>
              <strong>Instant Counter Sale:</strong> Completes immediately and goes straight to <strong>Completed History</strong> (skips Pending Refill queue). Need to refill and deliver later? Switch <em>Counter Fulfillment Option</em> above to <strong>Leave Container at Counter → Deliver Later</strong>.
            </span>
          </div>
        ) : isCounterDropoffDelivery ? (
          <div className="walkin-queue-pill" role="status">
            <FiTruck aria-hidden="true" />
            <span>
              <strong>Counter Drop-off → Later Delivery:</strong> Container stays at the station and routes into <strong>Pending Refill → Ready for Delivery → Delivery Trip</strong>.
            </span>
          </div>
        ) : isCounterDropoffPickup ? (
          <div className="walkin-queue-pill" role="status">
            <FiCheckCircle aria-hidden="true" />
            <span>
              <strong>Counter Drop-off → Later Pickup:</strong> Container stays at the station and routes into <strong>Pending Refill → Ready for Pickup</strong>.
            </span>
          </div>
        ) : (
          <div className="walkin-queue-pill" role="status">
            <FiTruck aria-hidden="true" />
            <span>
              <strong>Fulfillment Queue Order:</strong> Routes into{' '}
              <strong>
                {sale.service === 'Collect & Return (Same Bottles)'
                  ? 'Pending Collection → Refill → Delivery'
                  : sale.service === 'Drop-off for Later Pickup'
                    ? 'Pending Refill → Ready for Pickup'
                    : 'Pending Refill → Ready for Delivery'}
              </strong>.
            </span>
          </div>
        )}

        {!isInstantWalkIn && (
          <div className="mgmt-formgrid" style={{ marginTop: 10 }}>
            <Field label={sale.service === 'Collect & Return (Same Bottles)' ? 'Customer Phone (required)' : 'Customer Phone'}>
              <PhonePHInput id="staff-pos-customer-phone" value={sale.phone || ''} onChange={(value) => change('phone', value)} required={sale.service === 'Collect & Return (Same Bottles)'} showStatus />
            </Field>
            {needsDeliveryFields && (
              <Field label={isCounterDropoffDelivery || sale.service === 'Collect & Return (Same Bottles)' ? 'Delivery Address (required)' : 'Delivery Address'}>
                <input value={sale.address || ''} onChange={(e) => change('address', e.target.value)} placeholder="Tower/Unit, Milan Residenze / Trees Residences / Subdivision" />
              </Field>
            )}
            {isCounterDropoffDelivery && (
              <Field label="Preferred Delivery Window">
                <select value={sale.deliveryWindow || 'Afternoon (1 PM–5 PM)'} onChange={(e) => change('deliveryWindow', e.target.value)}>
                  <option value="Morning (9 AM–12 PM)">Morning (9 AM–12 PM)</option>
                  <option value="Afternoon (1 PM–5 PM)">Afternoon (1 PM–5 PM)</option>
                  <option value="Next Open Business Day">Next Open Business Day</option>
                </select>
              </Field>
            )}
            {needsDeliveryFields && !managementDataAdapter.isDemo && <EmployeeDeliveryQuote sale={sale} setSale={onChange} />}
            {needsDeliveryFields && managementDataAdapter.isDemo && (
              <Field label="Optional Delivery Fee (₱ · Distant Subdivision)">
                <input
                  type="number"
                  min="0"
                  step="5"
                  inputMode="numeric"
                  value={sale.deliveryFee ?? 0}
                  onChange={(e) => change('deliveryFee', Math.max(0, Number(e.target.value) || 0))}
                  placeholder="0 (Free nearby)"
                />
              </Field>
            )}
          </div>
        )}
      </div>

      <div className="mgmt-card" style={{ marginTop: 12 }}>
        <Section title="2. Select Water &amp; Quantities" />
        <p className="mgmt-sub">
          {sale.ownership === 'sold'
            ? 'Refill with Bottle (New Bottle + Water) rates applied dynamically per water type & container size.'
            : sale.ownership === 'lent'
              ? 'Store-Owned Lent rates applied (Refill Only price; container logged as With Customer).'
              : 'Customer-Owned Refill Only rates applied per water type & container size.'}
        </p>
        <div className="ab-history-filter-bar" role="group" aria-label="Select Staff POS water type" style={{ marginBottom: 10 }}>
          {['All', ...WATER_TYPE_OPTIONS].map((wt) => {
            const shortLabel = wt === 'All' ? 'All' : wt.replace(/\s+Water$/i, '');
            const typeQty =
              wt === 'All'
                ? catalog.reduce((sum, p) => sum + (Number(sale.quantities[p.id]) || 0), 0)
                : catalog
                    .filter((p) => inferWaterType(p.name, p.waterType) === wt)
                    .reduce((sum, p) => sum + (Number(sale.quantities[p.id]) || 0), 0);
            return (
              <button
                key={wt}
                type="button"
                className={'ab-history-chip' + (posWaterFilter === wt ? ' is-active' : '')}
                aria-pressed={posWaterFilter === wt}
                onClick={() => setPosWaterFilter(wt)}
              >
                <span>{shortLabel}</span>
                {typeQty > 0 && (
                  <strong className="tnum" style={{ marginLeft: 6, fontSize: 11, opacity: 0.92 }}>
                    ({typeQty})
                  </strong>
                )}
              </button>
            );
          })}
        </div>
        {(() => {
          const otherSelected =
            posWaterFilter === 'All'
              ? []
              : catalog.filter(
                  (p) => (Number(sale.quantities[p.id]) || 0) > 0 && inferWaterType(p.name, p.waterType) !== posWaterFilter
                );
          return otherSelected.length > 0 ? (
            <p className="mgmt-sub" style={{ margin: '0 0 8px' }}>
              Also in cart:{' '}
              <strong>{otherSelected.map((p) => `${sale.quantities[p.id]}× ${p.name}`).join(' · ')}</strong>
            </p>
          ) : null;
        })()}
        {catalog
          .filter((p) => posWaterFilter === 'All' || inferWaterType(p.name, p.waterType) === posWaterFilter)
          .map((p) => {
            const unitPrice = getDynamicUnitPrice(p.id, sale.ownership, arrangement, catalog);
            const bottlePrice =
              p.bottlePrice != null && Number.isFinite(Number(p.bottlePrice))
                ? Number(p.bottlePrice)
                : computeDefaultBottlePrice(p.purchasePrice, p.price);
            const displaySize = p.sizeLabel || p.containerType || p.shape;
            return (
              <div className="mgmt-product" key={p.id}>
                <ProductVisualBadge product={p} size={54} />
                <div className="mgmt-product-info">
                  <strong>
                    {p.id === 'ayala_commercial5' ? p.name : displaySize}{' '}
                    <span style={{ fontWeight: 600, fontSize: 11.5, opacity: 0.72 }}>· {inferWaterType(p.name, p.waterType)}</span>
                  </strong>
                  <small>
                    <strong className="tnum">{formatMoney(unitPrice)}</strong>
                    {' '}· <span className="tnum">Bottle: {formatMoney(bottlePrice)}</span>
                  </small>
                </div>
                <div className="mgmt-qty">
                  <button type="button" onClick={() => quantity(p.id, -1)} disabled={!sale.quantities[p.id]} aria-label={'Remove ' + p.name}>
                    <FiMinus />
                  </button>
                  <QuantityEditor value={sale.quantities[p.id] || 0} label={p.name} onSet={(value) => setQuantity(p.id, value)} />
                  <button type="button" onClick={() => quantity(p.id, 1)} aria-label={'Add ' + p.name}>
                    <FiPlus />
                  </button>
                </div>
              </div>
            );
          })}
        <CustomRefillSelectorCard
          ownership={sale.ownership}
          items={customRefills}
          idPrefix="staff-pos-custom-refill"
          compact
          onChange={(nextCustom) => onChange((prev) => ({ ...prev, customRefills: nextCustom }))}
        />
      </div>

      <div className="mgmt-card" style={{ marginTop: 12 }}>
        <Section title="3. Payment" />
        <Field label="Payment Method (4 Fixed AquaBest Methods)">
          <PaymentMethodSelector
            value={sale.paymentMethod}
            mode="pos"
            amount={total}
            reference={sale.reference}
            onReferenceChange={(ref) => change('reference', ref)}
            onChange={handlePaymentMethodChange}
            disabled={saving}
          />
        </Field>
        <div className="mgmt-formgrid" style={{ marginTop: 10 }}>
          <Field label="Payment Status">
            {isDigital ? (
              <input
                aria-label="Payment Status"
                value="Pending Verification"
                readOnly
                disabled
              />
            ) : (
              <select aria-label="Payment Status" value={sale.paymentStatus} onChange={(e) => change('paymentStatus', e.target.value)}>
                <option value="Paid">Paid</option>
                <option value="Unpaid">Unpaid</option>
              </select>
            )}
          </Field>
          <Field label="Internal Note">
            <input placeholder="Special request or delivery note" value={sale.notes} onChange={(e) => change('notes', e.target.value)} />
          </Field>
        </div>
      </div>

      <div className="mgmt-summary" style={{ marginTop: 12 }}>
        <strong>Transaction Summary</strong>
        {catalog
          .filter((p) => (sale.quantities[p.id] || 0) > 0)
          .map((p) => {
            const unitPrice = getDynamicUnitPrice(p.id, sale.ownership, arrangement, catalog);
            const label =
              p.containerType && p.name.toLowerCase().includes(String(p.containerType).toLowerCase())
                ? p.name
                : `${p.name}${p.containerType ? ` · ${p.containerType}` : ''}`;
            return (
              <div key={p.id}>
                <span>{label} × {sale.quantities[p.id]}</span>
                <b className="tnum">{formatMoney(sale.quantities[p.id] * unitPrice)}</b>
              </div>
            );
          })}
        {customRefills.map((item, idx) => {
          const desc = describeCustomRefillItem(item);
          return (
            <div key={`${item.sizeId}-${item.customCapacityLiters}-${idx}`}>
              <span>{desc.compactSummary}</span>
              <b className="tnum">{formatMoney(item.lineTotal)}</b>
            </div>
          );
        })}
        {deliveryFee > 0 && qty > 0 && (
          <div>
            <span>Delivery Fee (Distant Subdivision)</span>
            <b className="tnum">{formatMoney(deliveryFee)}</b>
          </div>
        )}
        <div className="total">
          <span>Total Amount</span>
          <strong className="tnum">{formatMoney(total)}</strong>
        </div>
      </div>

      <div className="staffapp-pos-actions">
        <button type="button" className="mgmt-btn secondary" onClick={onClear} disabled={saving}>Clear</button>
        <button type="button" className="staffapp-pos-submit" disabled={!qty || saving || !online} onClick={onSave}>
          {!online ? (
            <><FiCloudOff aria-hidden="true" /> Offline (POS Disabled)</>
          ) : (
            <><FiSave aria-hidden="true" /> {saving ? 'Saving…' : isInstantWalkIn ? 'Complete Walk-in Sale' : isCounterDropoffDelivery ? 'Queue Drop-off for Delivery' : 'Submit to Queue'}</>
          )}
        </button>
      </div>
    </div>
  );
}
