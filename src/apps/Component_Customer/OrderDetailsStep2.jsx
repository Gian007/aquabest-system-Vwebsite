import { FiArrowLeft, FiArrowRight, FiCalendar, FiClock, FiCreditCard, FiMapPin, FiPhone, FiTag, FiTruck, FiUser } from 'react-icons/fi';
import { calculateOrderTotal, isDelivery } from './orderData.js';
import { normalizePhonePH } from '../../services/customerAuth.js';
import PaymentMethodSelector from '../../components/PaymentMethodSelector.jsx';
import { formatPaymentMethodLabel } from '../../components/PaymentMethodIcons.jsx';
import CustomerLocationPinPicker from '../../components/CustomerLocationPinPicker.jsx';

export default function OrderDetailsStep2({ draft, updateDraft, onBack, onNext, verifiedPhone }) {
  const delivery = isDelivery(draft.service);
  const details = draft.details;
  const paymentMethod = formatPaymentMethodLabel(draft.paymentMethod || 'Cash');
  const paymentReference = draft.paymentReference || '';
  const deliveryFee = delivery ? Number(draft.deliveryFee || 0) : 0;
  const setDetail = (key, value) => updateDraft({ details: { ...details, [key]: value } });
  const normalizedPhone = normalizePhonePH(verifiedPhone || details.phone);
  const valid =
    details.name.trim() &&
    Boolean(normalizedPhone) &&
    details.date &&
    details.time &&
    Boolean(paymentMethod) &&
    (!delivery || (details.address.trim() && details.barangay.trim()));
  const change = (key) => (event) => setDetail(key, event.target.value);

  return (
    <form className="order-screen" onSubmit={(event) => { event.preventDefault(); if (valid) onNext(); }} aria-labelledby="order-details-title">
      <div className="order-page-heading">
        <span className="order-step-pill">Step 2 of 3</span>
        <h1 id="order-details-title">Order Details</h1>
        <p>{delivery ? 'Confirm your delivery address, gallon label, schedule, and payment.' : 'Confirm your pickup schedule, gallon label, and payment.'}</p>
      </div>

      {delivery && (
        <div className="order-panel">
          <h2><FiMapPin /> Delivery address &amp; zone</h2>
          <label htmlFor="street">House / unit / tower and street</label>
          <input id="street" className="form-control" value={details.address} onChange={change('address')} required maxLength={150} placeholder="e.g. Tower 9 Unit 111, Trees Residences or Blk 4 Lot 12 Milan" />
          <label htmlFor="barangay">Barangay / subdivision</label>
          <input id="barangay" className="form-control" value={details.barangay} onChange={change('barangay')} required maxLength={80} placeholder="Fairview, Quezon City" />
          <label htmlFor="landmark">Landmark (optional)</label>
          <input id="landmark" className="form-control" value={details.landmark} onChange={change('landmark')} maxLength={120} placeholder="Nearby lobby, gate, or landmark" />

          <CustomerLocationPinPicker
            latitude={details.latitude}
            longitude={details.longitude}
            onChange={(lat, lng) => updateDraft({ details: { ...details, latitude: lat, longitude: lng } })}
          />

          <div className="delivery-zone-box">
            <label htmlFor="delivery-zone"><FiTruck aria-hidden="true" /> Delivery area fee</label>
            <select
              id="delivery-zone"
              className="form-select"
              value={String(deliveryFee)}
              onChange={(e) => updateDraft({ deliveryFee: Number(e.target.value) || 0 })}
            >
              <option value="0">Milan Residenze / Trees Residences / Ayala Fairview — Free Delivery (₱0)</option>
              <option value="20">Distant Subdivision / Outside Immediate Fairview — Optional Delivery Fee (+₱20)</option>
            </select>
          </div>
        </div>
      )}

      <div className="order-panel">
        <h2><FiUser /> Contact &amp; gallon label</h2>
        <label htmlFor="recipient">Recipient / customer name</label>
        <input id="recipient" className="form-control" value={details.name} onChange={change('name')} required maxLength={80} autoComplete="name" placeholder="Full name" />

        <label htmlFor="phone"><FiPhone /> Philippine mobile number</label>
        <input id="phone" className="form-control" type="tel" value={verifiedPhone || details.phone} readOnly aria-readonly="true" />

        <label htmlFor="order-gallon-label"><FiTag /> Gallon label / unit tag (optional)</label>
        <input
          id="order-gallon-label"
          className="form-control"
          value={details.gallonLabel || ''}
          onChange={change('gallonLabel')}
          maxLength={40}
          placeholder="e.g. T9-111, Blk 4 Lot 12 Milan, Ayala — BDO"
        />
        <small className="panel-hint">Printed on your station ticket so your exact containers never get mixed up.</small>
      </div>

      <div className="order-panel">
        <h2><FiCalendar /> Preferred {delivery ? 'delivery' : 'pickup'} schedule</h2>
        <div className="schedule-grid">
          <div>
            <label htmlFor="schedule-date">Preferred date</label>
            <input id="schedule-date" type="date" className="form-control" value={details.date} onChange={change('date')} required min={new Date().toLocaleDateString('en-CA')} />
          </div>
          <div>
            <label htmlFor="schedule-time"><FiClock /> Time window</label>
            <select id="schedule-time" className="form-select" value={details.time} onChange={change('time')} required>
              <option value="">Select time</option>
              <option value="Morning (9 AM–12 PM)">Morning (9 AM–12 PM)</option>
              <option value="Afternoon (1 PM–5 PM)">Afternoon (1 PM–5 PM)</option>
            </select>
          </div>
        </div>
        <small className="panel-hint">Milan Residenze delivery windows: Morning (9 AM–12 PM) and Afternoon (1 PM–5 PM).</small>
      </div>

      <div className="order-panel">
        <h2><FiCreditCard /> Payment method</h2>
        <p className="panel-hint">
          Select Cash, GCash, BPI, or BDO. Digital payments open the official station QR &amp; account sheet and record as Pending Verification until confirmed by station management.
        </p>
        <PaymentMethodSelector
          value={paymentMethod}
          mode={delivery ? 'delivery' : 'pickup'}
          amount={calculateOrderTotal(draft.quantities, draft.ownership, draft.arrangement, draft.deliveryFee)}
          reference={paymentReference}
          onReferenceChange={(ref) => updateDraft({ paymentReference: ref })}
          onChange={(methodLabel) =>
            updateDraft({
              paymentMethod: methodLabel,
              paymentReference: methodLabel === 'Cash' ? '' : paymentReference
            })
          }
        />
      </div>

      <div className="order-panel">
        <h2>Additional instructions <small>(Optional)</small></h2>
        <textarea className="form-control" rows={3} maxLength={250} value={details.notes} onChange={change('notes')} placeholder="Gate code, lobby instructions, or special requests" />
      </div>

      <div className="order-actions">
        <button type="button" className="btn order-secondary" onClick={onBack}><FiArrowLeft /> Back</button>
        <button type="submit" className="btn order-primary" disabled={!valid}>Continue to Review <FiArrowRight /></button>
      </div>
    </form>
  );
}
