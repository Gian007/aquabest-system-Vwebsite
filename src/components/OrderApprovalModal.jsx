import { useState } from 'react';
import { FiAlertTriangle, FiCheckCircle, FiShield, FiX, FiXCircle } from 'react-icons/fi';
import { formatMoney, formatOrderTitle, formatShortTimestamp, orderSummary } from '../data/managerDemo.js';
import { formatPaymentMethodLabel } from './PaymentMethodIcons.jsx';
import { computeOrderPaymentSummary } from '../utils/paymentBalance.js';
import { extractVerificationReasons } from '../services/orderVerificationService.js';
import { isDigitalPaymentMethod } from '../services/paymentConfigService.js';
import { formatUserFacingSupabaseError } from '../services/supabaseClient.js';

/**
 * Delegated Order Verification / Approval Modal (Section 4 — For Approval Queue):
 * - Opens after Claim & Review reserves the verification task cleanly.
 * - Shows full order items, customer details, payment breakdown, submitted reference, and flag reasons.
 * - Authorized Staff (`can_approve_orders = true`) or Manager can Approve, Reject, or Escalate.
 * - Unauthorized Staff can inspect details and MUST Escalate to Manager (Approve/Reject blocked).
 * - Order approval NEVER fabricates payment; unverified digital payments remain held until verified.
 */
export default function OrderApprovalModal({
  order,
  canApprove = false,
  actorName = 'Staff',
  actorRole = 'staff',
  onClose,
  onSubmitDecision
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  if (!order) return null;

  const reasons = extractVerificationReasons(order);
  const paySummary = computeOrderPaymentSummary(order);
  const isDigital = isDigitalPaymentMethod(order.paymentMethod);
  const submittedRef = String(order.reference || order.paymentReference || '').trim();
  const paymentVerified = !isDigital || paySummary.isFullyPaid || (paySummary.isPartiallyPaid && paySummary.amountPaid >= paySummary.requiredDownPayment);

  const submit = async (decision) => {
    if (busy || !onSubmitDecision) return;
    if ((decision === 'approve' || decision === 'reject') && !canApprove) {
      setError('Your account is not authorized to directly approve or reject flagged orders. Please escalate to a Manager.');
      return;
    }
    const cleanReason = reason.trim();
    if ((decision === 'reject' || decision === 'escalate') && !cleanReason) {
      setError(
        decision === 'escalate'
          ? 'Enter a note explaining why this order is being escalated to Manager.'
          : 'Enter a documented reason before rejecting this order.'
      );
      return;
    }
    setBusy(decision);
    setError('');
    try {
      await onSubmitDecision(order, decision, cleanReason);
      setReason('');
      onClose?.();
    } catch (err) {
      setError(formatUserFacingSupabaseError(err, 'order-approval-decision'));
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="mgmt-drawer" role="presentation" onClick={onClose}>
      <section
        className="mgmt-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={`Order verification review for ${order.id}`}
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 580 }}
      >
        <div className="mgmt-sheet-head">
          <div>
            <small className="mgmt-sub" style={{ textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              For Approval · Delegated Verification
            </small>
            <h2 style={{ margin: '2px 0 0', display: 'flex', alignItems: 'center', gap: 6 }}>
              <FiShield size={18} aria-hidden="true" /> {formatOrderTitle(order.customer, order.id)}
            </h2>
          </div>
          <button type="button" className="mgmt-icobtn" aria-label="Close review modal" onClick={onClose}>
            <FiX />
          </button>
        </div>

        <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
          <div className="mgmt-card" style={{ padding: '10px 12px', background: 'rgba(245, 158, 11, 0.1)', border: '1px solid rgba(217, 119, 6, 0.35)' }}>
            <strong style={{ fontSize: 13, color: '#92400e', display: 'block', marginBottom: 4 }}>
              Verification Trigger(s)
            </strong>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5 }}>
              {(reasons.length ? reasons : ['Flagged for high-value or anti-spam order verification']).map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
            {order.verificationClaimedByName && (
              <small className="mgmt-sub" style={{ display: 'block', marginTop: 6 }}>
                Claimed for review by <strong>{order.verificationClaimedByName}</strong>
                {order.verificationClaimedAt ? ` · ${formatShortTimestamp(order.verificationClaimedAt)}` : ''}
              </small>
            )}
          </div>

          <div className="mgmt-card" style={{ padding: '10px 12px', display: 'grid', gap: 6, fontSize: 13 }}>
            <div><strong>Customer:</strong> {order.customer} {order.phone ? `· ${order.phone}` : ''}</div>
            <div><strong>Service:</strong> {order.service || 'Delivery'} {order.preferredDeliveryDate ? `· Scheduled: ${order.preferredDeliveryDate}` : ''}</div>
            <div><strong>Address:</strong> {order.address || 'Station Pickup'}</div>
            <div><strong>Items:</strong> {Array.isArray(order.items) && order.items.length ? orderSummary(order.items) : `${Number(order.quantity) || 1} container(s)`}</div>
            {order.notes && <div><strong>Order Notes:</strong> {order.notes}</div>}
          </div>

          <div className="mgmt-card" style={{ padding: '10px 12px', display: 'grid', gap: 4, fontSize: 13 }}>
            <strong>Payment Summary (Separate from Approval)</strong>
            <div className="tnum" style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              <span>Method: <strong>{formatPaymentMethodLabel(order.paymentMethod)}</strong></span>
              <span>Status: <strong>{order.paymentStatus || paySummary.paymentStatus}</strong></span>
              <span>Total: <strong>{formatMoney(paySummary.totalAmount)}</strong></span>
              <span>Paid: <strong>{formatMoney(paySummary.amountPaid)}</strong></span>
              <span>Remaining: <strong>{formatMoney(paySummary.remainingBalance)}</strong></span>
            </div>
            {submittedRef && (
              <div style={{ marginTop: 4 }}>
                Submitted Reference: <code className="tnum" style={{ fontWeight: 700, padding: '2px 6px', borderRadius: 6, background: 'rgba(15,23,42,0.06)' }}>{submittedRef}</code>
              </div>
            )}
            <small className="mgmt-sub" style={{ marginTop: 4 }}>
              {paymentVerified
                ? 'Payment requirement is satisfied — approving will release this order directly into the Staff operational queue.'
                : 'Electronic payment is NOT verified yet — approving this order will NEVER fabricate payment; it will remain in Needs Payment Review until payment is verified.'}
            </small>
          </div>

          <div className="mgmt-field">
            <label htmlFor="order-approval-reason">
              Reviewer Note / Reason {canApprove ? '(required for Reject or Escalate; optional for Approve)' : '(required to Escalate to Manager)'}
            </label>
            <textarea
              id="order-approval-reason"
              rows={2}
              maxLength={300}
              value={reason}
              disabled={Boolean(busy)}
              onChange={(e) => {
                setError('');
                setReason(e.target.value);
              }}
              placeholder={
                canApprove
                  ? 'e.g. Verified customer identity & order details via phone'
                  : 'e.g. High-value order exceeds Staff authority; escalating to Manager for approval'
              }
            />
          </div>

          {!canApprove && (
            <p className="mgmt-notice" role="status" style={{ margin: 0 }}>
              Manager approval required — your account ({actorName} · {actorRole}) does not have delegated order-approval authority (`can_approve_orders`). Use <strong>Escalate to Manager</strong> below.
            </p>
          )}

          {error && <p className="mgmt-notice" role="alert" style={{ margin: 0 }}>{error}</p>}

          <div className="mgmt-order-actions" style={{ marginTop: 4 }}>
            {canApprove && (
              <>
                <button
                  type="button"
                  className="mgmt-btn"
                  disabled={Boolean(busy)}
                  onClick={() => submit('approve')}
                >
                  <FiCheckCircle aria-hidden="true" /> {busy === 'approve' ? 'Approving…' : 'Approve Order'}
                </button>
                <button
                  type="button"
                  className="mgmt-btn secondary"
                  disabled={Boolean(busy)}
                  onClick={() => submit('reject')}
                >
                  <FiXCircle aria-hidden="true" /> {busy === 'reject' ? 'Rejecting…' : 'Reject Order'}
                </button>
              </>
            )}
            <button
              type="button"
              className={canApprove ? 'mgmt-btn secondary' : 'mgmt-btn'}
              disabled={Boolean(busy)}
              onClick={() => submit('escalate')}
            >
              <FiAlertTriangle aria-hidden="true" /> {busy === 'escalate' ? 'Escalating…' : 'Escalate to Manager'}
            </button>
            <button type="button" className="mgmt-btn secondary" disabled={Boolean(busy)} onClick={onClose}>
              Cancel
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
