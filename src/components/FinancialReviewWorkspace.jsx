import { useEffect, useState } from 'react';
import { formatMoney } from '../data/managerDemo.js';
import { formatUserFacingSupabaseError } from '../services/supabaseClient.js';
import { decideFinancialReview, loadFinancialReviews, requestFinancialReview } from '../services/financialReviewService.js';
import './financialReview.css';

const TYPES = { refund: 'Refund review', paid_cancellation: 'Paid cancellation', adjustment: 'Financial adjustment' };

export function RequestFinancialReview({ order, supervisor = false, onSaved }) {
  const orderId = order?.id;
  const [results, setResults] = useState(null);
  const [error, setError] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const show = async () => {
    setError('');
    setStatusMsg('');
    setBusy(true);
    try { setResults(await loadFinancialReviews(orderId)); }
    catch (err) { setError(formatUserFacingSupabaseError(err, 'financial-review-load')); }
    finally { setBusy(false); }
  };

  const submit = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const target = orderId || String(values.get('orderId') || '').trim();
    const reason = String(values.get('reason') || '').trim();
    if (busy) return;
    if (!target) { setError('Enter an Order ID.'); return; }
    if (!reason) { setError('Enter a clear reason for your request.'); return; }
    setError('');
    setStatusMsg('');
    setBusy(true);
    try {
      const amountCents = Math.round(Number(order?.totalAmount ?? order?.amount ?? 0) * 100);
      const result = await requestFinancialReview(target, values.get('kind'), reason, { originalAmountCents: amountCents });
      setResults((previous) => [result, ...(previous || []).filter((record) => record.id !== result.id)]);
      setStatusMsg('Review request submitted. Paid cancellations and refunds are reviewed manually by the station Owner and do not automatically reverse inventory or transfer money.');
      form.reset();
      onSaved?.(result);
    } catch (err) { setError(formatUserFacingSupabaseError(err, 'financial-review-request')); }
    finally { setBusy(false); }
  };

  const eligible = !order || (order.paymentStatus === 'Paid' && order.status !== 'Cancelled');
  return (
    <div className="ab-financial-review">
      {order && results === null && <button type="button" onClick={show} disabled={busy} className="ab-fin-btn">Cancellation or refund review</button>}
      {error && <p className="mgmt-notice" role="alert">{error}</p>}
      {statusMsg && <p className="mgmt-notice" role="status">{statusMsg}</p>}
      {results?.length > 0 && (
        <ul style={{ margin: '8px 0', paddingLeft: 18 }}>
          {results.map((record) => (
            <li key={record.id}>
              <strong>{TYPES[record.kind] || record.kind}</strong> · {record.status}
              {record.credit_cents > 0 ? ` · Recorded credit ${formatMoney(record.credit_cents / 100)}` : ''}
              {record.decision_reason ? ` · ${record.decision_reason}` : ''}
            </li>
          ))}
        </ul>
      )}
      {(supervisor || results) && eligible && (
        <form className="mgmt-field" onSubmit={submit}>
          {supervisor && <label>Order ID <input name="orderId" maxLength={80} placeholder="e.g. AB-411086" required /></label>}
          <label>Review type
            <select name="kind">
              <option value="refund">Refund review</option>
              <option value="paid_cancellation">Paid-order cancellation</option>
              {supervisor && <option value="adjustment">Financial adjustment</option>}
            </select>
          </label>
          <label>Reason <textarea name="reason" rows={2} maxLength={500} placeholder="Explain the issue or cancellation reason" required /></label>
          <button className="ab-fin-btn" type="submit" disabled={busy}>{busy ? 'Submitting…' : 'Submit review request'}</button>
        </form>
      )}
    </div>
  );
}

function ReviewDecisionForm({ row, busy, onDecide }) {
  const [decision, setDecision] = useState('decline');
  const isApprove = decision === 'record';
  const maxAmount = (Number(row.original_amount_cents) || 0) / 100;

  return (
    <form className="mgmt-field" onSubmit={(event) => onDecide(event, row, decision)} style={{ marginTop: 10 }}>
      <label>Decision
        <select name="decision" value={decision} disabled={busy} onChange={(event) => setDecision(event.target.value)}>
          <option value="decline">Decline request</option>
          <option value="record">Record approved manual credit / refund</option>
        </select>
      </label>
      {isApprove && (
        <>
          <label>Actual manual credit (₱, max {formatMoney(maxAmount)})
            <input name="amount" type="number" min="0" max={maxAmount} step="0.01" required disabled={busy} placeholder="0.00" />
          </label>
          <label>Manual receipt or transfer reference (optional)
            <input name="reference" maxLength={200} disabled={busy} placeholder="e.g. GCash / BPI manual refund ref" />
          </label>
        </>
      )}
      <label>Decision reason and fulfillment findings
        <textarea name="reason" rows={2} maxLength={500} required disabled={busy} placeholder="Document physical container check, refund verification, or decline rationale" />
      </label>
      <button type="submit" className="mgmt-btn secondary" disabled={busy}>
        {busy ? 'Saving…' : 'Save Owner decision'}
      </button>
    </form>
  );
}

export function FinancialReviewWorkspace({ isOwner, isDemo = false, defaultOpen = true, onWrite }) {
  const [reviews, setReviews] = useState(null);
  const [error, setError] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [busy, setBusy] = useState('');
  useEffect(() => {
    let active = true;
    loadFinancialReviews().then((rows) => { if (active) setReviews(rows); })
      .catch((err) => { if (active) { setReviews([]); setError(formatUserFacingSupabaseError(err, 'financial-review-load')); } });
    return () => { active = false; };
  }, []);

  const update = (row) => setReviews((previous) => [row, ...(previous || []).filter((item) => item.id !== row.id)]);
  const decide = async (event, row, decisionValue) => {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const record = decisionValue === 'record';
    const rawAmount = fields.get('amount');
    const maxCents = Number(row.original_amount_cents) || 0;
    let cents = 0;
    if (record) {
      const parsed = Number(rawAmount);
      if (rawAmount === '' || !Number.isFinite(parsed) || parsed < 0) {
        setError('Enter a valid credit or refund amount (₱0.00 or higher).');
        return;
      }
      cents = Math.round(parsed * 100);
      if (cents > maxCents) {
        setError(`Recorded credit cannot exceed the original payment (${formatMoney(maxCents / 100)}).`);
        return;
      }
    }
    const reason = String(fields.get('reason') || '').trim();
    if (!reason) {
      setError('Enter the decision reason and fulfillment findings.');
      return;
    }
    setBusy(row.id);
    setError('');
    setStatusMsg('');
    try {
      const saved = await decideFinancialReview(row.id, record, cents, reason, record ? String(fields.get('reference') || '').trim() : '');
      update(saved);
      setStatusMsg(record ? `Recorded Owner credit of ${formatMoney(cents / 100)} for ${row.order_id}. Original receipt preserved; inventory unchanged.` : `Declined financial review for ${row.order_id}.`);
      await onWrite?.();
    } catch (err) { setError(formatUserFacingSupabaseError(err, 'financial-review-decision')); }
    finally { setBusy(''); }
  };

  const pendingReviews = (reviews || []).filter((r) => r.status === 'Pending');
  const resolvedReviews = (reviews || []).filter((r) => r.status !== 'Pending');

  return (
    <details className="mgmt-card ab-financial-review" open={defaultOpen}>
      <summary style={{ cursor: 'pointer', fontWeight: 750 }}>
        Refund, paid cancellation &amp; adjustment reviews ({reviews ? reviews.length : '…'})
      </summary>
      <p className="mgmt-sub" style={{ marginTop: 8 }}>
        The Owner records manual decisions and refunds already processed outside the app. Original receipts stay intact and stock is not automatically reversed.
        {isDemo ? ' (Demo mode uses synthetic review records.)' : ''}
      </p>
      {statusMsg && <p className="mgmt-notice" role="status">{statusMsg}</p>}
      {error && <p className="mgmt-notice" role="alert">{error}</p>}
      {reviews === null && !error && <p role="status">Loading financial reviews…</p>}
      <details style={{ margin: '10px 0' }}>
        <summary style={{ cursor: 'pointer', fontWeight: 650 }}>Request a financial review</summary>
        <RequestFinancialReview supervisor onSaved={update} />
      </details>
      {reviews !== null && !error && reviews.length === 0 && (
        <p className="mgmt-sub">No pending or resolved refund, paid-cancellation, or financial adjustment records yet.</p>
      )}
      {pendingReviews.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <strong style={{ fontSize: 13.5, display: 'block', marginBottom: 6 }}>Pending Reviews ({pendingReviews.length})</strong>
          {pendingReviews.map((row) => (
            <article className="mgmt-card" key={row.id} style={{ marginTop: 8 }}>
              <strong>{row.order_id} · {TYPES[row.kind] || row.kind} · {row.status}</strong>
              <p className="mgmt-sub">{row.request_reason} · Original payment <span className="tnum">{formatMoney((Number(row.original_amount_cents) || 0) / 100)}</span></p>
              {isOwner ? (
                <ReviewDecisionForm row={row} busy={Boolean(busy)} onDecide={decide} />
              ) : (
                <p className="mgmt-sub">Awaiting Owner review and manual decision.</p>
              )}
            </article>
          ))}
        </div>
      )}
      {resolvedReviews.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <strong style={{ fontSize: 13.5, display: 'block', marginBottom: 6 }}>Resolved History ({resolvedReviews.length})</strong>
          {resolvedReviews.map((row) => (
            <article className="mgmt-card" key={row.id} style={{ marginTop: 8 }}>
              <strong>{row.order_id} · {TYPES[row.kind] || row.kind} · {row.status}</strong>
              <p className="mgmt-sub">{row.request_reason} · Original payment <span className="tnum">{formatMoney((Number(row.original_amount_cents) || 0) / 100)}</span></p>
              <p className="mgmt-sub">
                Recorded credit <strong className="tnum">{formatMoney((Number(row.credit_cents) || 0) / 100)}</strong> · Remaining <strong className="tnum">{formatMoney((Number(row.resulting_amount_cents) || 0) / 100)}</strong>
                {row.manual_reference ? ` · Ref: ${row.manual_reference}` : ''}
                {row.decision_reason ? ` · ${row.decision_reason}` : ''}
              </p>
            </article>
          ))}
        </div>
      )}
    </details>
  );
}
