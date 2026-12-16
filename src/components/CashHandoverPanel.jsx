import { useMemo, useState } from 'react';
import { FiAlertTriangle, FiCheckCircle, FiChevronDown, FiChevronUp } from 'react-icons/fi';
import PesoIcon from './PesoIcon.jsx';
import { formatMoney, formatOrderTitle } from '../data/managerDemo.js';
import { formatUserFacingSupabaseError } from '../services/supabaseClient.js';

/**
 * Grouped Automated Cash Handover Workspace (PART 5):
 * - Automatically groups delivered cash-collection orders by Employee + Trip + Business Date.
 * - Manager confirms physical cash receipt ("Confirm Received") or flags variance ("Report Discrepancy")
 *   with automatic difference calculation and required discrepancy reason.
 * - Owner/Admin sees read-only daily collections, outstanding handovers, verified totals, and discrepancies.
 */
export default function CashHandoverPanel({
  orders = [],
  remittances = [],
  isOwner = false,
  onVerifyGroup
}) {
  const [expandedKey, setExpandedKey] = useState('');
  const [countedByKey, setCountedByKey] = useState({});
  const [reasonByKey, setReasonByKey] = useState({});
  const [discrepancyKey, setDiscrepancyKey] = useState('');
  const [busyKey, setBusyKey] = useState('');
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [dateFilter, setDateFilter] = useState('');

  const groups = useMemo(() => {
    const remitByOrder = new Map();
    (Array.isArray(remittances) ? remittances : []).forEach((r) => {
      if (r?.order_id) remitByOrder.set(r.order_id, r);
      if (r?.orderId) remitByOrder.set(r.orderId, r);
    });

    const cashDeliveredOrders = (Array.isArray(orders) ? orders : []).filter((o) => {
      if (!o || String(o.status || '') !== 'Delivered') return false;
      const cash = Number(o.actualCashCollected ?? o.cashCollected ?? (String(o.paymentMethod || '').toLowerCase() === 'cash' ? o.amount : 0)) || 0;
      return cash > 0;
    });

    const bucketMap = new Map();
    for (const ord of cashDeliveredOrders) {
      const remit = remitByOrder.get(ord.id);
      const businessDate =
        remit?.business_date ||
        String(ord.completed_at || ord.completedAtISO || ord.date || '').slice(0, 10) ||
        new Date().toLocaleDateString('en-CA');
      if (dateFilter && businessDate !== dateFilter) continue;

      const staffName = remit?.staff_name || ord.assigned || ord.deliveredBy || 'Assigned Staff';
      const tripId = remit?.trip_id || ord.tripId || null;
      const batchId = remit?.batch_id || null;
      const groupKey = batchId || `${staffName}::${tripId || 'daily'}::${businessDate}`;
      const cashCents = Math.round(
        (remit?.expected_cash_cents != null
          ? Number(remit.expected_cash_cents)
          : Math.round((Number(ord.actualCashCollected ?? ord.cashCollected ?? ord.amount) || 0) * 100))
      );

      if (!bucketMap.has(groupKey)) {
        bucketMap.set(groupKey, {
          key: groupKey,
          batchId,
          tripId,
          staffName,
          businessDate,
          expectedCents: 0,
          remittedCents: 0,
          orders: [],
          statuses: new Set(),
          reviewNote: remit?.review_note || ''
        });
      }
      const bucket = bucketMap.get(groupKey);
      bucket.expectedCents += Math.max(0, cashCents);
      if (remit?.remitted_cash_cents != null) {
        bucket.remittedCents += Math.max(0, Number(remit.remitted_cash_cents));
      }
      bucket.orders.push({
        order: ord,
        cashPhp: cashCents / 100,
        remit
      });
      bucket.statuses.add(remit?.status || ord.remittance || 'Pending');
      if (remit?.review_note && !bucket.reviewNote) bucket.reviewNote = remit.review_note;
    }

    return [...bucketMap.values()]
      .map((g) => {
        const statuses = [...g.statuses];
        const status = statuses.some((s) => ['Discrepancy', 'Rejected', 'Escalated'].includes(s))
          ? 'Discrepancy'
          : statuses.every((s) => s === 'Verified')
            ? 'Verified'
            : 'Pending';
        return {
          ...g,
          expectedPhp: g.expectedCents / 100,
          remittedPhp: g.remittedCents / 100,
          status
        };
      })
      .sort((a, b) => {
        const rank = (s) => (s === 'Discrepancy' ? 0 : s === 'Pending' ? 1 : 2);
        return rank(a.status) - rank(b.status) || b.businessDate.localeCompare(a.businessDate);
      });
  }, [orders, remittances, dateFilter]);

  const totals = useMemo(() => {
    let expected = 0;
    let verified = 0;
    let pending = 0;
    let discrepancies = 0;
    groups.forEach((g) => {
      expected += g.expectedPhp;
      if (g.status === 'Verified') verified += g.expectedPhp;
      else if (g.status === 'Discrepancy') discrepancies += 1;
      else pending += g.expectedPhp;
    });
    return { expected, verified, pending, discrepancies };
  }, [groups]);

  const handleConfirm = async (group, forceDiscrepancy = false) => {
    if (isOwner || !onVerifyGroup || busyKey) return;
    const rawInput = countedByKey[group.key] !== undefined ? countedByKey[group.key] : String(group.expectedPhp);
    const countedPhp = Number(rawInput);
    if (!Number.isFinite(countedPhp) || countedPhp < 0) {
      setError('Enter a valid physically counted cash amount.');
      return;
    }
    const diffCents = Math.round(countedPhp * 100) - group.expectedCents;
    const isDiscrepancy = forceDiscrepancy || diffCents !== 0;
    const reason = String(reasonByKey[group.key] || '').trim();
    if (isDiscrepancy && !reason) {
      setDiscrepancyKey(group.key);
      setError(`Enter a documented reason for the ${formatMoney(Math.abs(diffCents) / 100)} cash discrepancy.`);
      return;
    }
    setBusyKey(group.key);
    setError('');
    setFeedback('');
    try {
      await onVerifyGroup(group, {
        countedCents: Math.round(countedPhp * 100),
        reason,
        reportDiscrepancy: isDiscrepancy
      });
      setDiscrepancyKey('');
      setFeedback(
        isDiscrepancy
          ? `Discrepancy flagged for ${group.staffName} (${group.businessDate}) and logged in audit trail.`
          : `Confirmed physical cash handover of ${formatMoney(countedPhp)} from ${group.staffName} (${group.orders.length} order${group.orders.length === 1 ? '' : 's'}).`
      );
    } catch (err) {
      setError(formatUserFacingSupabaseError(err, 'cash-handover-verify'));
    } finally {
      setBusyKey('');
    }
  };

  return (
    <section aria-label="Grouped Cash Handover Reconciliation">
      <div className="mgmt-kpi-grid" style={{ marginBottom: 14 }}>
        <div className="mgmt-card">
          <small className="mgmt-sub">Expected Cash Collections</small>
          <strong className="tnum" style={{ fontSize: 20, display: 'block', marginTop: 4 }}>{formatMoney(totals.expected)}</strong>
        </div>
        <div className="mgmt-card">
          <small className="mgmt-sub">Awaiting Handover Confirmation</small>
          <strong className="tnum" style={{ fontSize: 20, display: 'block', marginTop: 4, color: totals.pending > 0 ? '#b45309' : undefined }}>{formatMoney(totals.pending)}</strong>
        </div>
        <div className="mgmt-card">
          <small className="mgmt-sub">Verified Physical Cash</small>
          <strong className="tnum" style={{ fontSize: 20, display: 'block', marginTop: 4, color: '#047857' }}>{formatMoney(totals.verified)}</strong>
        </div>
        <div className="mgmt-card">
          <small className="mgmt-sub">Discrepancies Flagged</small>
          <strong className="tnum" style={{ fontSize: 20, display: 'block', marginTop: 4, color: totals.discrepancies > 0 ? '#b91c1c' : undefined }}>{totals.discrepancies}</strong>
        </div>
      </div>

      <div className="mgmt-card payment-verification-toolbar" style={{ marginBottom: 14 }}>
        <label>
          Business Date{' '}
          <input type="date" value={dateFilter} onChange={(e) => setDateFilter(e.target.value)} />
        </label>
        {dateFilter && (
          <button type="button" className="mgmt-btn secondary" onClick={() => setDateFilter('')}>
            All Dates
          </button>
        )}
        <span className="mgmt-sub" style={{ marginLeft: 'auto' }}>
          {isOwner
            ? 'Read-only Owner oversight — Manager verifies physical cash receipt.'
            : 'Auto-recorded on delivery completion. Count physical cash before confirming.'}
        </span>
      </div>

      {feedback && <p className="mgmt-notice" role="status">{feedback}</p>}
      {error && <p className="mgmt-notice" role="alert">{error}</p>}

      {groups.length === 0 ? (
        <div className="mgmt-card">
          <p className="mgmt-sub" style={{ margin: 0 }}>
            No delivered cash-collection handovers recorded{dateFilter ? ` for ${dateFilter}` : ''}. Fully prepaid online orders do not generate cash handovers.
          </p>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          {groups.map((group) => {
            const rawCounted = countedByKey[group.key] !== undefined ? countedByKey[group.key] : String(group.expectedPhp);
            const countedNum = Number(rawCounted);
            const diffPhp = Number.isFinite(countedNum) ? Math.round((countedNum - group.expectedPhp) * 100) / 100 : 0;
            const isExpanded = expandedKey === group.key;
            const showDiscrepancyInput = discrepancyKey === group.key || diffPhp !== 0;

            return (
              <article className="mgmt-card" key={group.key}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <div>
                    <strong style={{ fontSize: 15, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <PesoIcon aria-hidden="true" /> Cash Handover — {group.staffName}
                      {group.tripId ? ` · Trip ${String(group.tripId).slice(0, 8)}` : ''}
                    </strong>
                    <p className="mgmt-sub" style={{ margin: '3px 0 0' }}>
                      Business Date: <strong className="tnum">{group.businessDate}</strong> · Orders: <strong className="tnum">{group.orders.length}</strong>
                    </p>
                  </div>
                  <span
                    className={
                      'mgmt-pill ' +
                      (group.status === 'Verified' ? 'ok' : group.status === 'Discrepancy' ? 'warn' : '')
                    }
                  >
                    {group.status === 'Verified' ? 'Verified' : group.status === 'Discrepancy' ? 'Discrepancy Flagged' : 'Awaiting Confirmation'}
                  </span>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                    gap: 10,
                    marginTop: 12,
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: 'var(--a-surface-subtle, rgba(16, 42, 92, 0.04))'
                  }}
                >
                  <div>
                    <small className="mgmt-sub">Orders</small>
                    <strong className="tnum" style={{ display: 'block' }}>{group.orders.length}</strong>
                  </div>
                  <div>
                    <small className="mgmt-sub">Expected Cash</small>
                    <strong className="tnum" style={{ display: 'block' }}>{formatMoney(group.expectedPhp)}</strong>
                  </div>
                  <div>
                    <small className="mgmt-sub">Actual Counted Cash</small>
                    {!isOwner && group.status !== 'Verified' ? (
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className="form-control tnum"
                        aria-label={`Actual counted cash for ${group.staffName}`}
                        value={rawCounted}
                        onChange={(e) => {
                          setError('');
                          setCountedByKey((prev) => ({ ...prev, [group.key]: e.target.value }));
                        }}
                        style={{ marginTop: 2, padding: '4px 8px', height: 32 }}
                      />
                    ) : (
                      <strong className="tnum" style={{ display: 'block' }}>
                        {group.status === 'Verified' ? formatMoney(group.remittedPhp || group.expectedPhp) : 'Pending count'}
                      </strong>
                    )}
                  </div>
                  <div>
                    <small className="mgmt-sub">Difference</small>
                    <strong
                      className="tnum"
                      style={{
                        display: 'block',
                        color: diffPhp === 0 ? '#047857' : '#b91c1c'
                      }}
                    >
                      {diffPhp === 0 ? '₱0' : `${diffPhp > 0 ? '+' : '-'}${formatMoney(Math.abs(diffPhp))}`}
                    </strong>
                  </div>
                </div>

                {!isOwner && group.status !== 'Verified' && showDiscrepancyInput && (
                  <div className="mgmt-field" style={{ marginTop: 10 }}>
                    <label htmlFor={`discrepancy-reason-${group.key}`}>
                      Discrepancy Reason (required whenever difference ≠ ₱0)
                    </label>
                    <textarea
                      id={`discrepancy-reason-${group.key}`}
                      rows={2}
                      maxLength={500}
                      value={reasonByKey[group.key] || ''}
                      onChange={(e) => setReasonByKey((prev) => ({ ...prev, [group.key]: e.target.value }))}
                      placeholder="e.g. Short by ₱50 during physical count; rider checking change pouch"
                    />
                  </div>
                )}

                {group.reviewNote && (
                  <p className="mgmt-sub" style={{ marginTop: 8 }}>
                    <strong>Last review note:</strong> {group.reviewNote}
                  </p>
                )}

                <div className="mgmt-order-actions" style={{ marginTop: 12 }}>
                  <button
                    type="button"
                    className="mgmt-btn secondary"
                    onClick={() => setExpandedKey(isExpanded ? '' : group.key)}
                  >
                    {isExpanded ? <FiChevronUp aria-hidden="true" /> : <FiChevronDown aria-hidden="true" />}{' '}
                    {isExpanded ? 'Hide Orders' : `Inspect ${group.orders.length} Order${group.orders.length === 1 ? '' : 's'}`}
                  </button>
                  {!isOwner && group.status !== 'Verified' && (
                    <>
                      <button
                        type="button"
                        className="mgmt-btn"
                        disabled={Boolean(busyKey)}
                        onClick={() => handleConfirm(group, false)}
                      >
                        <FiCheckCircle aria-hidden="true" /> {busyKey === group.key ? 'Saving…' : 'Confirm Received'}
                      </button>
                      <button
                        type="button"
                        className="mgmt-btn secondary"
                        disabled={Boolean(busyKey)}
                        onClick={() => {
                          setDiscrepancyKey(group.key);
                          if (String(reasonByKey[group.key] || '').trim()) {
                            handleConfirm(group, true);
                          }
                        }}
                      >
                        <FiAlertTriangle aria-hidden="true" /> Report Discrepancy
                      </button>
                    </>
                  )}
                </div>

                {isExpanded && (
                  <div style={{ marginTop: 10, borderTop: '1px solid var(--a-line, #e2e8f0)', paddingTop: 10, display: 'grid', gap: 6 }}>
                    {group.orders.map(({ order: ord, cashPhp }) => (
                      <div key={ord.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 13 }}>
                        <span>
                          <strong>{formatOrderTitle(ord.customer, ord.id)}</strong> · {ord.paymentMethod || 'Cash'}
                          {Number(ord.downPaymentRequired || 0) > 0 ? ' (Remaining balance)' : ''}
                        </span>
                        <strong className="tnum">{formatMoney(cashPhp)}</strong>
                      </div>
                    ))}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

