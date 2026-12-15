import { useState } from 'react';
import { FiAlertTriangle, FiCheckCircle, FiCreditCard, FiShield, FiXCircle } from 'react-icons/fi';
import { formatMoney, formatOrderTitle } from '../data/managerDemo.js';
import { isDigitalPaymentMethod } from '../services/paymentConfigService.js';
import { isOrderCancelled } from '../utils/orderStatusWorkflow.js';
import { formatPaymentMethodLabel } from './PaymentMethodIcons.jsx';
import { formatUserFacingSupabaseError } from '../services/supabaseClient.js';
import {
  extractVerificationReasons,
  isOrderPendingManagerVerification
} from '../services/orderVerificationService.js';

const needsDigitalPaymentReview = (order) =>
  order.paymentStatus === 'Pending Verification' && !isOrderCancelled(order) && isDigitalPaymentMethod(order.paymentMethod);

const getOrderReference = (order) => String(order?.reference || order?.paymentReference || '').trim();

export default function PaymentVerification({ orders, verifyPayment, reviewReference, reviewFlaggedOrder, openRemittance, isDemo, isOwner = false }) {
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [review, setReview] = useState(null);
  const [flagReview, setFlagReview] = useState(null);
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
      setError(formatUserFacingSupabaseError(err, 'payment-review-save'));
    } finally {
      setBusy('');
    }
  };

  const verify = async (order) => {
    const ref = getOrderReference(order);
    if (busy || !ref) return;
    setError('');
    setStatus('');
    setBusy(order.id);
    try {
      await verifyPayment(order);
      setStatus(`Verified online payment for ${formatOrderTitle(order.customer, order.id)}.`);
    } catch (err) {
      setError(formatUserFacingSupabaseError(err, 'payment-verify'));
    } finally {
      setBusy('');
    }
  };

  const handleFlagDecision = async (order, decision, reason = '') => {
    if (busy || !reviewFlaggedOrder) return;
    if (decision === 'reject' && !reason.trim()) {
      setError('Enter a reason before rejecting a flagged order.');
      return;
    }
    setError('');
    setStatus('');
    setBusy(`flag:${order.id}`);
    try {
      await reviewFlaggedOrder(order, decision, reason.trim());
      setFlagReview(null);
      setStatus(
        decision === 'approve'
          ? `Approved ${formatOrderTitle(order.customer, order.id)} — released to refilling & delivery queue.`
          : `Rejected ${formatOrderTitle(order.customer, order.id)} and logged reason in audit logs.`
      );
    } catch (err) {
      setError(formatUserFacingSupabaseError(err, 'manager-verification-decision'));
    } finally {
      setBusy('');
    }
  };

  const matchesDate = (order) => !date || String(order.date || order.created_at || '').startsWith(date);
  const flaggedForManager = orders.filter((order) => !isOrderCancelled(order) && isOrderPendingManagerVerification(order) && matchesDate(order));
  const pending = orders.filter((order) => needsDigitalPaymentReview(order) && !order.paymentReferenceReview && matchesDate(order));
  const flagged = orders.filter((order) => needsDigitalPaymentReview(order) && Boolean(order.paymentReferenceReview) && matchesDate(order));

  return (
    <section aria-labelledby="payment-verification-title">
      <header className="mgmt-heading">
        <div className="overline">Digital Payment &amp; High-Value Review</div>
        <h1 id="payment-verification-title">Payment &amp; Order Verification</h1>
        <p>{isOwner
          ? 'Verify submitted GCash, BPI, and BDO payments against the customer reference. Admin approval records the full order amount; cash collection and operational changes remain restricted.'
          : 'Approve high-value or anti-spam flagged orders before refilling/dispatch, and verify online payments (GCash, BPI, or BDO) so orders proceed immediately to processing.'}</p>
        {isDemo && <p className="mgmt-sub">Demo mode uses synthetic verification records.</p>}
      </header>
      <div className="mgmt-card payment-verification-toolbar">
        <label>Filter by order date <input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
        {date && <button type="button" className="mgmt-btn secondary" onClick={() => setDate('')}>Clear date</button>}
        <button type="button" className="mgmt-btn secondary" onClick={openRemittance}>Open Cash Remittance</button>
      </div>
      {status && <p className="mgmt-notice" role="status">{status}</p>}
      {error && <p className="mgmt-notice" role="alert">{error}</p>}

      {reviewFlaggedOrder && (
        <div className="mgmt-card" style={{ marginBottom: 14 }}>
          <h2 style={{ fontSize: 15, margin: '0 0 10px', display: 'flex', alignItems: 'center', gap: 6 }}>
            <FiShield size={15} aria-hidden="true" /> Pending Manager Verification — High-Value &amp; Anti-Spam ({flaggedForManager.length})
          </h2>
          {flaggedForManager.length ? flaggedForManager.map((order) => {
            const reasons = extractVerificationReasons(order);
            return (
              <div className="mgmt-row payment-verification-row" key={`mv-${order.id}`}>
                <div>
                  <strong className="mgmt-row-title ab-order-title">{formatOrderTitle(order.customer, order.id)}</strong>
                  <p className="mgmt-sub">
                    <span className="tnum">{formatMoney(order.amount)}</span> · {formatPaymentMethodLabel(order.paymentMethod)} · {order.service || 'Delivery'}
                  </p>
                  <p className="mgmt-sub" style={{ fontWeight: 650, color: '#b45309' }}>
                    {reasons.join(' · ') || 'Flagged for Manager Verification'}
                  </p>
                </div>
                <div className="mgmt-order-actions">
                  <button
                    type="button"
                    className="mgmt-btn"
                    disabled={Boolean(busy)}
                    onClick={() => handleFlagDecision(order, 'approve', 'Verified by Manager')}
                  >
                    <FiCheckCircle aria-hidden="true" /> {busy === `flag:${order.id}` ? 'Saving…' : 'Approve & Dispatch'}
                  </button>
                  <button
                    type="button"
                    className="mgmt-btn secondary"
                    disabled={Boolean(busy)}
                    onClick={() => {
                      setError('');
                      setFlagReview({ order, reason: '' });
                    }}
                  >
                    <FiXCircle aria-hidden="true" /> Reject
                  </button>
                </div>
                {flagReview?.order.id === order.id && (
                  <form
                    className="mgmt-field"
                    style={{ gridColumn: '1 / -1', width: '100%', marginTop: 8 }}
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleFlagDecision(order, 'reject', flagReview.reason);
                    }}
                  >
                    <label htmlFor={`flag-reject-reason-${order.id}`}>Rejection Reason (logged in audit_logs)</label>
                    <textarea
                      id={`flag-reject-reason-${order.id}`}
                      required
                      maxLength={300}
                      value={flagReview.reason}
                      disabled={Boolean(busy)}
                      placeholder="e.g. Suspected duplicate spam order, or customer did not confirm bulk order by phone"
                      onChange={(e) => setFlagReview({ order, reason: e.target.value })}
                    />
                    <div className="mgmt-order-actions">
                      <button type="submit" className="mgmt-btn" disabled={Boolean(busy) || !flagReview.reason.trim()}>
                        Confirm Reject Order
                      </button>
                      <button type="button" className="mgmt-btn secondary" disabled={Boolean(busy)} onClick={() => setFlagReview(null)}>
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
              </div>
            );
          }) : <p className="mgmt-sub">No high-value or anti-spam orders awaiting Manager verification{date ? ' for this date' : ''}.</p>}
        </div>
      )}

      <div className="mgmt-card">
        <h2 style={{ fontSize: 15, margin: '0 0 10px', display: 'flex', alignItems: 'center', gap: 6 }}>
          <FiCreditCard size={15} aria-hidden="true" /> Online Payment Verification ({pending.length})
        </h2>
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
                  <FiCreditCard aria-hidden="true" /> {busy === order.id && !review ? 'Verifying…' : 'Verify Online Payment & Proceed'}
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
