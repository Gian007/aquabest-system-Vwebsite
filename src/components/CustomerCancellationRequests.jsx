import { useState } from 'react';
import { formatShortTimestamp } from '../data/managerDemo.js';

export default function CustomerCancellationRequests({ orders = [], onReview }) {
  const pending = (Array.isArray(orders) ? orders : []).filter((order) => order?.cancellationRequestStatus === 'Pending');
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  if (!pending.length) return null;

  const review = async (order, decision) => {
    if (busyId || !onReview) return;
    setBusyId(order.id);
    setError('');
    try {
      await onReview(order, decision);
    } catch (err) {
      setError(err?.message || 'Could not save this cancellation review. Refresh and try again.');
    } finally {
      setBusyId('');
    }
  };

  return (
    <section className="mgmt-card" aria-label="Customer cancellation requests" style={{ marginBottom: 14, borderColor: 'rgba(245, 158, 11, .55)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <strong>Customer cancellation requests ({pending.length})</strong>
        <span className="mgmt-sub">Review before an order is marked cancelled.</span>
      </div>
      {error && <p role="alert" style={{ color: '#fca5a5', margin: '8px 0 0' }}>{error}</p>}
      <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
        {pending.map((order) => (
          <article key={order.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: 11, border: '1px solid var(--border, #303842)', borderRadius: 10 }}>
            <div>
              <strong>{order.customer || 'Customer'} · {order.orderNumber || order.id}</strong>
              <div className="mgmt-sub">Requested {formatShortTimestamp(order.cancellationRequestedAt || order.updated_at || order.created_at)}</div>
              <div>{order.cancellationRequestReason || 'Customer requested cancellation'}{order.cancellationRequestNote ? ` · ${order.cancellationRequestNote}` : ''}</div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="mgmt-btn secondary" disabled={Boolean(busyId)} onClick={() => review(order, 'reject')}>{busyId === order.id ? 'Saving…' : 'Decline'}</button>
              <button type="button" className="mgmt-btn" disabled={Boolean(busyId)} onClick={() => review(order, 'approve')}>{busyId === order.id ? 'Saving…' : 'Approve cancellation'}</button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
