import { useState } from 'react';
import { FiAlertTriangle, FiCreditCard } from 'react-icons/fi';
import { formatMoney, formatOrderTitle } from '../data/managerDemo.js';
import { isDigitalPaymentMethod } from '../services/paymentConfigService.js';
import { isOrderCancelled } from '../utils/orderStatusWorkflow.js';
import { formatPaymentMethodLabel } from './PaymentMethodIcons.jsx';

const needsDigitalPaymentReview = (order) =>
  order.paymentStatus === 'Pending Verification' && !isOrderCancelled(order) && isDigitalPaymentMethod(order.paymentMethod);

const getOrderReference = (order) => String(order?.reference || order?.paymentReference || '').trim();

export default function PaymentVerification({ orders, verifyPayment, reviewReference, openRemittance, isDemo }) {
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [review, setReview] = useState(null);
  const [status, setStatus] = useState('');

  const decide = async (event) => {
    event.preventDefault();
    if (busy || !review?.reason.trim()) return;
    setError('');
    setStatus('');
    setBusy(review.order.id);
    try {
      await reviewReference(review.order, review.decision, review.reason.trim());
      setReview(null);
      setStatus(
        review.decision === 'needs_correction'
          ? 'Returned reference for customer correction.'
          : 'Payment reference rejected and recorded.'
      );
    } catch (err) {
      setError(err?.message || 'Could not save this review.');
    } finally {
      setBusy('');
    }
  };

  const matchesDate = (order) => !date || String(order.date || order.createdAt || '').slice(0, 10) === date;
  const pending = orders.filter((order) => needsDigitalPaymentReview(order) && !order.paymentReferenceReview && matchesDate(order));
  const flagged = orders.filter((order) => needsDigitalPaymentReview(order) && Boolean(order.paymentReferenceReview) && matchesDate(order));

  const verify = async (order) => {
    const ref = getOrderReference(order);
    if (busy || !ref) return;
    setError('');
    setStatus('');
    setBusy(order.id);
    try {
      await verifyPayment(order);
      setStatus(`Verified ${formatPaymentMethodLabel(order.paymentMethod)} payment (${ref}) for ${order.id}.`);
    } catch (err) {
      setError(err?.message || 'Could not verify payment.');
    } finally {
      setBusy('');
    }
  };

  return (
    <section aria-labelledby="payment-verification-title">
      <header className="mgmt-heading">
        <div className="overline">Digital Payment Review</div>
        <h1 id="payment-verification-title">Payment Verification</h1>
        <p>Match the submitted reference and exact amount to a received GCash, BPI, or BDO transfer before verifying. AquaBest never auto-transfers money.</p>
        {isDemo && <p className="mgmt-sub">Demo mode uses synthetic payment verification records.</p>}
      </header>
      <div className="mgmt-card payment-verification-toolbar">
        <label>Filter by order date <input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
        {date && <button type="button" className="mgmt-btn secondary" onClick={() => setDate('')}>Clear date</button>}
        <button type="button" className="mgmt-btn secondary" onClick={openRemittance}>Open Cash Remittance</button>
      </div>
      {status && <p className="mgmt-notice" role="status">{status}</p>}
      {error && <p className="mgmt-notice" role="alert">{error}</p>}
      <div className="mgmt-card">
        {pending.length ? pending.map((order) => {
          const ref = getOrderReference(order);
          return (
            <div className="mgmt-row payment-verification-row" key={order.id}>
              <div>
                <strong className="mgmt-row-title ab-order-title">{formatOrderTitle(order.customer, order.id)}</strong>
                <p className="mgmt-sub">{formatPaymentMethodLabel(order.paymentMethod)} · <span className="tnum">{formatMoney(order.amount)}</span></p>
                <p className="mgmt-sub payment-verification-reference">{ref ? 'Payment reference: ' + ref : 'Awaiting customer reference'}</p>
              </div>
              <div className="mgmt-order-actions">
                <button type="button" className="mgmt-btn secondary" disabled={Boolean(busy) || !ref || Boolean(review)} onClick={() => verify(order)}>
                  <FiCreditCard aria-hidden="true" /> {busy === order.id && !review ? 'Verifying…' : 'Verify received payment'}
                </button>
                {reviewReference && ref && (
                  <button type="button" className="mgmt-btn secondary" disabled={Boolean(busy)} onClick={() => {
                    setError('');
                    setReview({ order, reason: '', decision: 'needs_correction' });
                  }}>Review problem</button>
                )}
              </div>
              {review?.order.id === order.id && (
                <form className="mgmt-field" onSubmit={decide} style={{ gridColumn: '1 / -1', width: '100%', marginTop: 8 }}>
                  <label htmlFor="payment-reference-decision">Decision</label>
                  <select id="payment-reference-decision" value={review.decision} disabled={Boolean(busy)}
                    onChange={(event) => setReview({ ...review, decision: event.target.value })}>
                    {(order.source === 'Online' || isDemo) && <option value="needs_correction">Return for customer correction</option>}
                    <option value="rejected">Reject reference</option>
                  </select>
                  <label htmlFor="payment-reference-reason">Reason</label>
                  <textarea id="payment-reference-reason" required maxLength={500} value={review.reason} disabled={Boolean(busy)}
                    placeholder="e.g. Reference number not found on station GCash statement, or amount mismatch"
                    onChange={(event) => setReview({ ...review, reason: event.target.value })} />
                  <div className="mgmt-order-actions">
                    <button type="submit" className="mgmt-btn" disabled={Boolean(busy) || !review.reason.trim()}>Save review</button>
                    <button type="button" className="mgmt-btn secondary" disabled={Boolean(busy)} onClick={() => setReview(null)}>Cancel review</button>
                  </div>
                </form>
              )}
            </div>
          );
        }) : <p className="mgmt-sub">No digital payments awaiting verification{date ? ' for this date' : ''}.</p>}
      </div>

      {flagged.length > 0 && (
        <div className="mgmt-card" style={{ marginTop: 14 }}>
          <h2 style={{ fontSize: 15, margin: '0 0 10px', display: 'flex', alignItems: 'center', gap: 6 }}>
            <FiAlertTriangle size={15} aria-hidden="true" /> Returned / Rejected References ({flagged.length})
          </h2>
          {flagged.map((order) => (
            <div className="mgmt-row payment-verification-row" key={`flagged-${order.id}`}>
              <div>
                <strong className="mgmt-row-title ab-order-title">{formatOrderTitle(order.customer, order.id)}</strong>
                <p className="mgmt-sub">{formatPaymentMethodLabel(order.paymentMethod)} · <span className="tnum">{formatMoney(order.amount)}</span> · Ref: {getOrderReference(order) || 'None'}</p>
                <p className="mgmt-sub">
                  <strong>{order.paymentReferenceReview === 'rejected' ? 'Rejected' : 'Correction requested'}:</strong>{' '}
                  {order.paymentReferenceReviewReason || 'Awaiting updated customer submission.'}
                </p>
              </div>
              <span className="mgmt-pill warn">{order.paymentReferenceReview === 'rejected' ? 'Rejected' : 'Awaiting Correction'}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
