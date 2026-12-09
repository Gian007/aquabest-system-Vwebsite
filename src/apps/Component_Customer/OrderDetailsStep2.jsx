import { useEffect, useMemo, useState } from 'react';
import { FiArrowLeft, FiArrowRight, FiBookmark, FiCalendar, FiClock, FiCreditCard, FiMapPin, FiPhone, FiTag, FiTruck, FiUser } from 'react-icons/fi';
import { calculateOrderTotal, formatCustomerMoney, isDelivery } from './orderData.js';
import { formatPhoneE164PH, normalizePhonePH } from '../../services/customerAuth.js';
import {
  computeAutoDeliveryFee,
  loadDeliveryFeeConfig,
  loadLocalDeliveryFeeConfig,
  subscribeDeliveryFeeConfig
} from '../../services/deliveryFeeService.js';
import PaymentMethodSelector from '../../components/PaymentMethodSelector.jsx';
import { formatPaymentMethodLabel } from '../../components/PaymentMethodIcons.jsx';
import PhonePHInput from '../../components/PhonePHInput.jsx';
import { supabase, supabaseConfigured } from '../../services/supabaseClient.js';
import SmartAddressFields from '../../components/SmartAddressFields.jsx';
import { validateStructuredAddress } from '../../utils/stationMapConfig.js';

function describeDeliveryQuoteError(error) {
  const message = String(error?.message || '');
  const code = String(error?.code || '');
  if (code === 'PGRST202' || /schema cache|could not find the function.*quote_order_delivery/i.test(message)) {
    return 'Delivery quote is not installed in Supabase yet. Apply the pending database migrations, then retry.';
  }
  return message || 'Could not retrieve the delivery quote.';
}

export default function OrderDetailsStep2({ draft, updateDraft, onSaveDraft, onBack, onNext, verifiedPhone, products = null }) {
  const [minDate] = useState(() => new Date().toLocaleDateString('en-CA'));
  const [quoteState, setQuoteState] = useState(null);
  const [quoteRetry, setQuoteRetry] = useState(0);
  const [feeConfig, setFeeConfig] = useState(() => loadLocalDeliveryFeeConfig());
  const delivery = isDelivery(draft.service);
  const details = draft.details;
  const paymentMethod = formatPaymentMethodLabel(draft.paymentMethod || 'Cash');
  const paymentReference = draft.paymentReference || '';

  useEffect(() => {
    let active = true;
    loadDeliveryFeeConfig().then((cfg) => {
      if (active && cfg) setFeeConfig(cfg);
    });
    const unsub = subscribeDeliveryFeeConfig((cfg) => {
      if (active && cfg) setFeeConfig(cfg);
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const autoFee = useMemo(
    () =>
      computeAutoDeliveryFee({
        isDeliveryOrder: delivery,
        locationType: details.locationType || 'other',
        address: details.address || '',
        barangay: details.barangay || 'Fairview',
        latitude: details.latitude ?? null,
        longitude: details.longitude ?? null,
        config: feeConfig
      }),
    [delivery, details.locationType, details.address, details.barangay, details.latitude, details.longitude, feeConfig]
  );

  const quoteLatitude = details.latitude;
  const quoteLongitude = details.longitude;
  const fulfillment = draft.service === 'pickup-return' ? 'Collect & Return (Same Bottles)' : 'Delivery';
  const quoteKey = JSON.stringify([fulfillment, quoteLatitude, quoteLongitude, quoteRetry]);
  const useServerQuote = delivery && supabaseConfigured && import.meta.env.VITE_DATA_MODE !== 'demo';
  const hasPin = quoteLatitude != null && quoteLongitude != null;
  useEffect(() => {
    if (!useServerQuote || !hasPin) return;
    let active = true;
    supabase.rpc('quote_order_delivery', { p_service: fulfillment, p_lat: quoteLatitude, p_lon: quoteLongitude }).then(({ data, error }) => {
      if (!active) return;
      setQuoteState({
        key: quoteKey,
        amount: data?.fee_cents,
        distance: data?.distance_km,
        error: error ? describeDeliveryQuoteError(error) : ''
      });
    }, () => {
      if (active) setQuoteState({ key: quoteKey, error: 'Could not retrieve the delivery quote.' });
    });
    return () => { active = false; };
  }, [fulfillment, hasPin, quoteKey, quoteLatitude, quoteLongitude, useServerQuote]);
  const currentQuote = quoteState?.key === quoteKey ? quoteState : null;
  const quoteReady = Number.isInteger(currentQuote?.amount);
  const deliveryFee = useServerQuote ? (quoteReady ? currentQuote.amount / 100 : 0) : delivery ? autoFee.fee : 0;
  const setDetail = (key, value) => updateDraft({ details: { ...details, [key]: value } });

  const accountPhoneFormatted = formatPhoneE164PH(verifiedPhone) || '';
  const activePhoneValue = details.phone || accountPhoneFormatted || verifiedPhone || '';
  const normalizedPhone = normalizePhonePH(activePhoneValue);
  const phoneDiffersFromAccount =
    Boolean(accountPhoneFormatted) &&
    Boolean(formatPhoneE164PH(activePhoneValue)) &&
    formatPhoneE164PH(activePhoneValue) !== accountPhoneFormatted;

  const addressValidationError = delivery
    ? validateStructuredAddress({ ...details, street: details.address })
    : '';
  const valid =
    details.name.trim() &&
    Boolean(normalizedPhone) &&
    details.date &&
    details.time &&
    Boolean(paymentMethod) &&
    (!delivery || !addressValidationError) && (!useServerQuote || quoteReady);
  const change = (key) => (event) => setDetail(key, event.target.value);

  const handleSubmit = (event) => {
    event.preventDefault();
    if (!valid) return;
    const cleanPhone = formatPhoneE164PH(activePhoneValue) || activePhoneValue;
    updateDraft({
      deliveryFee,
      deliveryDistanceKm: useServerQuote ? currentQuote.distance : autoFee.distanceKm,
      deliveryFeeBreakdown: useServerQuote ? 'Station delivery quote' : autoFee.breakdown,
      details: {
        ...details,
        phone: cleanPhone
      }
    });
    onNext();
  };

  return (
    <form className="order-screen" onSubmit={handleSubmit} aria-labelledby="order-details-title">
      <div className="order-page-heading">
        <span className="order-step-pill">Step 2 of 3</span>
        <h1 id="order-details-title">Order Details</h1>
        <p>{delivery ? 'Confirm your delivery address, pin distance fee, contact, schedule, and payment.' : 'Confirm your pickup schedule, contact, gallon label, and payment.'}</p>
      </div>

      {useServerQuote && !quoteReady && (
        <div className="order-notice" role={currentQuote?.error ? 'alert' : 'status'}>
          <span>{!hasPin ? 'Pin the delivery location to calculate the fee.' : currentQuote?.error || 'Calculating delivery fee…'}</span>
          {hasPin && currentQuote?.error && (
            <button type="button" onClick={() => setQuoteRetry((n) => n + 1)}>Retry quote</button>
          )}
        </div>
      )}

      {delivery && (
        <div className="order-panel">
          <h2><FiMapPin /> Delivery address &amp; map pin</h2>
          <SmartAddressFields
            idPrefix="order-step2"
            showGallonLabel={false}
            value={{
              locationType: details.locationType || 'other',
              tower: details.tower || '',
              floorNo: details.floorNo || '',
              unitNo: details.unitNo || '',
              businessName: details.businessName || '',
              buildingArea: details.buildingArea || '',
              deliveryInstructions: details.deliveryInstructions || '',
              street: details.address || '',
              barangay: details.barangay || 'Fairview',
              city: details.city || 'Quezon City',
              landmark: details.landmark || '',
              gallonLabel: details.gallonLabel || '',
              latitude: details.latitude ?? null,
              longitude: details.longitude ?? null
            }}
            onChange={(nextAddr) => {
              const nextFee = computeAutoDeliveryFee({
                isDeliveryOrder: true,
                locationType: nextAddr.locationType,
                address: nextAddr.street || '',
                barangay: nextAddr.barangay || 'Fairview',
                latitude: nextAddr.latitude ?? null,
                longitude: nextAddr.longitude ?? null,
                config: feeConfig
              });
              updateDraft({
                details: {
                  ...details,
                  locationType: nextAddr.locationType,
                  tower: nextAddr.tower || '',
                  floorNo: nextAddr.floorNo || '',
                  unitNo: nextAddr.unitNo || '',
                  businessName: nextAddr.businessName || '',
                  buildingArea: nextAddr.buildingArea || '',
                  deliveryInstructions: nextAddr.deliveryInstructions || '',
                  address: nextAddr.street || '',
                  barangay: nextAddr.barangay || 'Fairview',
                  city: nextAddr.city || 'Quezon City',
                  landmark: nextAddr.landmark || '',
                  gallonLabel: details.gallonLabel || nextAddr.gallonLabel || '',
                  latitude: nextAddr.latitude ?? null,
                  longitude: nextAddr.longitude ?? null
                },
                deliveryFee: nextFee.fee,
                deliveryDistanceKm: nextFee.distanceKm,
                deliveryFeeBreakdown: nextFee.breakdown
              });
            }}
          />

          {/* Automatic Pin-to-Store Delivery Fee Display (Replaces Manual Dropdown) */}
          <div
            className={
              'ab-auto-fee-card' +
              (autoFee.needsPin ? ' needs-pin' : autoFee.isFree ? ' is-free' : '')
            }
            role="status"
            aria-live="polite"
          >
            <div className="ab-auto-fee-head">
              <span className="ab-auto-fee-title">
                <FiTruck size={15} aria-hidden="true" />
                <span>{useServerQuote ? 'Station delivery quote' : autoFee.zoneLabel}</span>
              </span>
              <span className="ab-auto-fee-badge tnum">
                {useServerQuote && !quoteReady
                  ? 'Quote pending'
                  : (!useServerQuote && autoFee.needsPin)
                    ? 'Pin Required'
                  : deliveryFee > 0
                    ? `Delivery Fee: ${formatCustomerMoney(deliveryFee)}`
                    : 'Free Delivery (₱0)'}
              </span>
            </div>
            <p className="ab-auto-fee-breakdown tnum">{useServerQuote ? (quoteReady ? 'Calculated by the station for this pin.' : 'Confirm your address and pin to continue.') : autoFee.breakdown}</p>
          </div>
        </div>
      )}

      <div className="order-panel">
        <h2><FiUser /> Contact &amp; gallon label</h2>
        <label htmlFor="recipient">Recipient / customer name</label>
        <input id="recipient" className="form-control" value={details.name} onChange={change('name')} required maxLength={80} autoComplete="name" placeholder="Full name" />

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 10 }}>
          <label htmlFor="phone" style={{ margin: 0 }}>
            <FiPhone /> Philippine mobile number
          </label>
          {phoneDiffersFromAccount && (
            <button
              type="button"
              className="onboarding-forgot-link"
              style={{ fontSize: 12 }}
              onClick={() => setDetail('phone', accountPhoneFormatted)}
            >
              Use account mobile ({accountPhoneFormatted})
            </button>
          )}
        </div>
        <PhonePHInput
          id="phone"
          value={activePhoneValue}
          onChange={(nextPhone) => setDetail('phone', nextPhone)}
          required
          showStatus
        />

        <label htmlFor="order-gallon-label" style={{ marginTop: 10 }}><FiTag /> Gallon label / unit tag (optional)</label>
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
            <input id="schedule-date" type="date" className="form-control" value={details.date} onChange={change('date')} required min={minDate} />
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
          amount={calculateOrderTotal(draft.quantities, draft.ownership, draft.arrangement, deliveryFee, products)}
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

      <div className="order-actions" style={onSaveDraft ? { gridTemplateColumns: 'auto auto minmax(0, 1fr)' } : undefined}>
        <button type="button" className="btn order-secondary" onClick={onBack}><FiArrowLeft /> Back</button>
        {onSaveDraft && (
          <button type="button" className="ab-save-draft-btn" onClick={onSaveDraft}>
            <FiBookmark size={15} aria-hidden="true" /> Save Draft
          </button>
        )}
        <button type="submit" className="btn order-primary" disabled={!valid}>Continue to Review <FiArrowRight /></button>
      </div>
    </form>
  );
}
