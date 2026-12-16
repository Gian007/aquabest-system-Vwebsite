import { useEffect, useMemo, useState } from 'react';
import { FiAlertTriangle, FiCheckCircle, FiCreditCard, FiEye, FiShield, FiXCircle } from 'react-icons/fi';
import { formatMoney, formatOrderTitle, formatShortTimestamp } from '../data/managerDemo.js';
import { isDigitalPaymentMethod, loadPaymentConfigs, normalizePaymentMethodKey } from '../services/paymentConfigService.js';
import { isOrderCancelled } from '../utils/orderStatusWorkflow.js';
import { computeOrderPaymentSummary } from '../utils/paymentBalance.js';
import { formatPaymentMethodLabel } from './PaymentMethodIcons.jsx';
import ProfileAvatar from './ProfileAvatar.jsx';
import UnifiedOrderDetailModal from './UnifiedOrderDetailModal.jsx';
import { formatUserFacingSupabaseError } from '../services/supabaseClient.js';
import {
  extractVerificationReasons,
  isOrderPendingManagerVerification
} from '../services/orderVerificationService.js';

const needsDigitalPaymentReview = (order) =>
  order.paymentStatus === 'Pending Verification' && !isOrderCancelled(order) && isDigitalPaymentMethod(order.paymentMethod);

const getOrderReference = (order) => String(order?.reference || order?.paymentReference || '').trim();

const getPaymentDestinationLabel = (order, configs) => {
  const snap = order?.paymentAccountSnapshot || order?.payment_account_snapshot || null;
  const methodKey = normalizePaymentMethodKey(order?.paymentMethod || order?.payment_method || 'cash');
  const cfg = configs?.[methodKey] || null;
  const acctName = String(snap?.accountName || cfg?.accountName || '').trim();
  const acctNum = String(snap?.accountNumber || cfg?.accountNumber || '').trim();
  if (acctName && acctNum) return `${acctName} (${acctNum})`;
  if (acctNum) return acctNum;
  if (acctName) return acctName;
  return 'Station configured receiving account';
};

export default function PaymentVerification({ orders, customers = [], verifyPayment, reviewReference, reviewFlaggedOrder, openRemittance, isDemo, isOwner = false }) {
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [review, setReview] = useState(null);
  const [flagReview, setFlagReview] = useState(null);
  const [detailOrder, setDetailOrder] = useState(null);
  const [status, setStatus] = useState('');
  const [paymentConfigs, setPaymentConfigs] = useState(null);

  const customerAvatarByKey = useMemo(() => {
    const map = new Map();
    (Array.isArray(customers) ? customers : []).forEach((c) => {
      if (!c?.avatarUrl) return;
      if (c.id) map.set(`id:${c.id}`, c.avatarUrl);
      if (c.name) map.set(`name:${String(c.name).trim().toLowerCase()}`, c.avatarUrl);
    });
    return map;
  }, [customers]);

  const resolveCustomerAvatar = (order) =>
    order?.customerAvatarUrl ||
    (order?.customerId ? customerAvatarByKey.get(`id:${order.customerId}`) : '') ||
    (order?.customer ? customerAvatarByKey.get(`name:${String(order.customer).trim().toLowerCase()}`) : '') ||
    '';

  useEffect(() => {
    let active = true;
    loadPaymentConfigs().then((loaded) => {
      if (active) setPaymentConfigs(loaded);
    }).catch(() => {});
    return () => { active = false; };
  }, []);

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
          ? `Approved ${formatOrderTitle(order.customer, order.id)} — released to preparation & delivery queue.`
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
          ? 'Verify submitted GCash, BPI, and BDO payments against the customer reference, expected amount, and receiving account. Admin approval is strictly for electronic payment verification; cash collection and operational changes remain restricted.'
          : 'Approve high-value or anti-spam flagged orders before preparation/dispatch, and verify online payments (GCash, BPI, or BDO) so eligible orders proceed automatically to the operations queue.'}</p>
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
          const paySummary = computeOrderPaymentSummary(order);
          const isDownPayment =
            String(order.paymentOption || order.payment_option || '') === 'down_payment' &&
            paySummary.requiredDownPayment > 0 &&
            paySummary.requiredDownPayment < paySummary.totalAmount;
          const expectedNow = isDownPayment ? paySummary.requiredDownPayment : paySummary.totalAmount;
          const remainingAfterVerify = isDownPayment
            ? Math.max(0, paySummary.totalAmount - paySummary.requiredDownPayment)
            : 0;
          const destination = getPaymentDestinationLabel(order, paymentConfigs);
          const customerAvatar = resolveCustomerAvatar(order);
          return (
            <div className="mgmt-row payment-verification-row" key={order.id}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                <ProfileAvatar
                  name={order.customer || 'Customer'}
                  src={customerAvatar}
                  className="ab-avatar-badge"
                />
                <div>
                  <strong className="mgmt-row-title ab-order-title">{formatOrderTitle(order.customer, order.id)}</strong>
                  <p className="mgmt-sub">
                    Order Date: <strong className="tnum">{formatShortTimestamp(order.created_at || order.createdAt || order.date)}</strong> ·{' '}
                    <strong>{formatPaymentMethodLabel(order.paymentMethod)}</strong> ·{' '}
                    <span className="tnum">
                      Expected now: <strong>{formatMoney(expectedNow)}</strong>
                      {isDownPayment
                        ? ` (Down Payment of ${formatMoney(paySummary.totalAmount)} · ${formatMoney(remainingAfterVerify)} balance on delivery)`
                        : ' (Full Payment)'}
                    </span>
                  </p>
                  <p className="mgmt-sub payment-verification-reference">
                    {ref ? (
                      <>
                        Submitted reference:{' '}
                        <code
                          className="tnum"
                          style={{
                            fontWeight: 800,
                            fontSize: 13.5,
                            padding: '2px 8px',
                            borderRadius: 6,
                            background: 'rgba(36, 78, 163, 0.1)',
                            color: 'var(--a-navy, #102a5c)',
                            letterSpacing: '0.02em'
                          }}
                        >
                          {ref}
                        </code>
                      </>
                    ) : (
                      'Awaiting customer payment reference'
                    )}
                  </p>
                  <p className="mgmt-sub">
                    Receiving account: <strong>{destination}</strong> · Status: <strong>{order.paymentStatus || 'Pending Verification'}</strong>
                  </p>
                  <p className="mgmt-sub" style={{ fontSize: 11.5, opacity: 0.85 }}>
                    Match reference number, exact amount, and receiving account against actual bank/e-wallet records before confirming.
                  </p>
                </div>
              </div>
              <div className="mgmt-order-actions">
                <button
                  type="button"
                  className="mgmt-btn secondary"
                  onClick={() => setDetailOrder(order)}
                >
                  <FiEye aria-hidden="true" /> View Details
                </button>
                <button type="button" className="mgmt-btn" disabled={Boolean(busy) || !ref || Boolean(review)} onClick={() => verify(order)}>
                  <FiCheckCircle aria-hidden="true" />{' '}
                  {busy === order.id && !review
                    ? 'Verifying…'
                    : isDownPayment
                      ? 'Confirm Down Payment Received'
                      : 'Confirm Payment Received'}
                </button>
                {reviewReference && ref && (
                  <>
                    {(order.source === 'Online' || isDemo) && (
                      <button type="button" className="mgmt-btn secondary" disabled={Boolean(busy)} onClick={() => {
                        setError('');
                        setReview({ order, reason: '', decision: 'needs_correction' });
                      }}>Request Correction</button>
                    )}
                    <button type="button" className="mgmt-btn secondary" disabled={Boolean(busy)} onClick={() => {
                      setError('');
                      setReview({ order, reason: '', decision: 'rejected' });
                    }}>Reject Payment Reference</button>
                  </>
                )}
              </div>
              {review?.order.id === order.id && (
                <form className="mgmt-field" onSubmit={decide} style={{ gridColumn: '1 / -1', width: '100%', marginTop: 8 }}>
                  <label htmlFor="payment-reference-decision">Review Decision</label>
                  <select id="payment-reference-decision" value={review.decision} disabled={Boolean(busy)}
                    onChange={(event) => setReview({ ...review, decision: event.target.value })}>
                    {(order.source === 'Online' || isDemo) && <option value="needs_correction">Request Correction (return to customer)</option>}
                    <option value="rejected">Reject Payment Reference</option>
                  </select>
                  <label htmlFor="payment-reference-reason">Reason (recorded in audit log &amp; visible to customer)</label>
                  <textarea id="payment-reference-reason" required maxLength={500} value={review.reason} disabled={Boolean(busy)}
                    placeholder="e.g. Reference number not found on station GCash statement, or amount mismatch"
                    onChange={(event) => setReview({ ...review, reason: event.target.value })} />
                  <div className="mgmt-order-actions">
                    <button type="submit" className="mgmt-btn" disabled={Boolean(busy) || !review.reason.trim()}>
                      {review.decision === 'needs_correction' ? 'Send Correction Request' : 'Confirm Rejection'}
                    </button>
                    <button type="button" className="mgmt-btn secondary" disabled={Boolean(busy)} onClick={() => setReview(null)}>Cancel</button>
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
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                <ProfileAvatar name={order.customer || 'Customer'} src={resolveCustomerAvatar(order)} className="ab-avatar-badge" />
                <div>
                  <strong className="mgmt-row-title ab-order-title">{formatOrderTitle(order.customer, order.id)}</strong>
                  <p className="mgmt-sub">{formatPaymentMethodLabel(order.paymentMethod)} · <span className="tnum">{formatMoney(order.amount)}</span> · Ref: {getOrderReference(order) || 'None'}</p>
                  <p className="mgmt-sub">
                    <strong>{order.paymentReferenceReview === 'rejected' ? 'Rejected' : 'Correction requested'}:</strong>{' '}
                    {order.paymentReferenceReviewReason || 'Awaiting updated customer submission.'}
                  </p>
                </div>
              </div>
              <div className="mgmt-order-actions">
                <button type="button" className="mgmt-btn secondary" onClick={() => setDetailOrder(order)}>
                  <FiEye aria-hidden="true" /> View Details
                </button>
                <span className="mgmt-pill warn">{order.paymentReferenceReview === 'rejected' ? 'Rejected' : 'Awaiting Correction'}</span>
              </div>
            </div>
          ))}
        </div>
      )}

      <UnifiedOrderDetailModal
        order={detailOrder}
        readOnly
        isDemo={isDemo}
        actorRole={isOwner ? 'owner' : 'manager'}
        onClose={() => setDetailOrder(null)}
      />
    </section>
  );
}
