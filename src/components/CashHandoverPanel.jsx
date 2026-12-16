import { useMemo, useState } from 'react';
import { FiAlertTriangle, FiCheckCircle, FiChevronDown, FiChevronUp } from 'react-icons/fi';
import PesoIcon from './PesoIcon.jsx';
import { formatMoney, formatOrderTitle, formatShortTimestamp } from '../data/managerDemo.js';
import { formatUserFacingSupabaseError } from '../services/supabaseClient.js';

/**
 * Grouped Automated Cash Handover Workspace (Phases D1-D7 & G2):
 * - Hydrates authoritative `cash_handover_batches` alongside order-level `cash_remittances`.
 * - Manager MUST explicitly enter the physically counted cash amount (never pre-filled to expected cash!).
 * - Automatically calculates live variance (`counted - expected`) and requires a documented reason for discrepancies.
 * - Owner/Admin views persisted expected, reported, counted, variance, reviewer, and audit timestamp read-only.
 */
export default function CashHandoverPanel({
  orders = [],
  remittances = [],
  batches = [],
  isOwner = false,
  onVerifyGroup,
  onDateFilterChange
}) {
  const [expandedKey, setExpandedKey] = useState('');
  const [countedByKey, setCountedByKey] = useState({});
  const [reasonByKey, setReasonByKey] = useState({});
  const [discrepancyKey, setDiscrepancyKey] = useState('');
  const [busyKey, setBusyKey] = useState('');
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [dateFilter, setDateFilter] = useState('');

  const handleDateChange = (nextDate) => {
    setDateFilter(nextDate);
    onDateFilterChange?.(nextDate);
  };

  const groups = useMemo(() => {
    const orderById = new Map();
    (Array.isArray(orders) ? orders : []).forEach((o) => {
      if (o?.id) orderById.set(o.id, o);
    });

    const batchById = new Map();
    (Array.isArray(batches) ? batches : []).forEach((b) => {
      if (b?.id) batchById.set(b.id, b);
    });

    const remitByOrder = new Map();
    (Array.isArray(remittances) ? remittances : []).forEach((r) => {
      const oid = r?.order_id || r?.orderId;
      if (oid) remitByOrder.set(oid, r);
    });

    const bucketMap = new Map();

    // 1. Seed authoritative server cash_handover_batches first so verified history & discrepancies always render accurately
    for (const batch of batchById.values()) {
      const bDate = String(batch.business_date || '').slice(0, 10);
      if (dateFilter && bDate !== dateFilter) continue;
      bucketMap.set(batch.id, {
        key: batch.id,
        batchId: batch.id,
        batchSequence: Number(batch.batch_sequence || 1),
        tripId: batch.trip_id || null,
        staffName: batch.staff_name || 'Assigned Staff',
        businessDate: bDate,
        expectedCents: Number(batch.expected_cash_cents || 0),
        reportedCents: Number(batch.staff_reported_cash_cents ?? batch.expected_cash_cents ?? 0),
        persistedCountedCents: batch.counted_cash_cents != null ? Number(batch.counted_cash_cents) : null,
        persistedDiffCents: batch.difference_cents != null ? Number(batch.difference_cents) : null,
        persistedStatus: batch.status || 'Pending',
        reviewerName: batch.reviewer_name || '',
        verifiedAt: batch.verified_at || null,
        reviewNote: batch.review_note || '',
        orderCountMeta: Number(batch.order_count || 0),
        orders: [],
        statuses: new Set([batch.status || 'Pending']),
        fromAuthoritativeBatch: true
      });
    }

    // 2. Attach order-level remittances (both batched and legacy unbatched)
    const attachedOrderIds = new Set();
    for (const remit of (Array.isArray(remittances) ? remittances : [])) {
      const oid = remit?.order_id || remit?.orderId;
      if (!oid) continue;
      const bDate = String(remit.business_date || String(remit.created_at || '').slice(0, 10)).slice(0, 10);
      if (dateFilter && bDate !== dateFilter) continue;
      const ord = orderById.get(oid) || {
        id: oid,
        customer: remit.customer || 'Delivered Order',
        paymentMethod: 'Cash',
        amount: Number(remit.expected_cash_cents || 0) / 100
      };
      const groupKey = remit.batch_id || `${remit.staff_name || 'Assigned Staff'}::${remit.trip_id || 'daily'}::${bDate}`;
      const expectedCents = Math.max(0, Number(remit.expected_cash_cents || 0));
      const reportedCents = Math.max(0, Number(remit.staff_declared_cash_cents ?? remit.expected_cash_cents ?? 0));

      if (!bucketMap.has(groupKey)) {
        bucketMap.set(groupKey, {
          key: groupKey,
          batchId: remit.batch_id || null,
          batchSequence: 1,
          tripId: remit.trip_id || null,
          staffName: remit.staff_name || ord.assigned || ord.deliveredBy || 'Assigned Staff',
          businessDate: bDate,
          expectedCents: 0,
          reportedCents: 0,
          persistedCountedCents: null,
          persistedDiffCents: null,
          persistedStatus: '',
          reviewerName: remit.reviewer_name || '',
          verifiedAt: remit.verified_at || null,
          reviewNote: remit.review_note || '',
          orderCountMeta: 0,
          orders: [],
          statuses: new Set(),
          fromAuthoritativeBatch: false
        });
      }

      const bucket = bucketMap.get(groupKey);
      if (!bucket.fromAuthoritativeBatch) {
        bucket.expectedCents += expectedCents;
        bucket.reportedCents += reportedCents;
        if (remit.remitted_cash_cents != null) {
          bucket.persistedCountedCents = (bucket.persistedCountedCents ?? 0) + Math.max(0, Number(remit.remitted_cash_cents));
        }
        if (remit.reviewer_name && !bucket.reviewerName) bucket.reviewerName = remit.reviewer_name;
        if (remit.verified_at && !bucket.verifiedAt) bucket.verifiedAt = remit.verified_at;
        if (remit.review_note && !bucket.reviewNote) bucket.reviewNote = remit.review_note;
      }
      bucket.orders.push({ order: ord, cashPhp: expectedCents / 100, remit });
      bucket.statuses.add(remit.status || 'Pending');
      attachedOrderIds.add(oid);
    }

    // 3. Fallback for demo mode / unremitted delivered cash orders not yet in cash_remittances
    const cashDeliveredOrders = (Array.isArray(orders) ? orders : []).filter((o) => {
      if (!o || attachedOrderIds.has(o.id) || String(o.status || '') !== 'Delivered') return false;
      const cash = Number(o.actualCashCollected ?? o.cashCollected ?? (String(o.paymentMethod || '').toLowerCase() === 'cash' ? o.amount : 0)) || 0;
      return cash > 0;
    });

    for (const ord of cashDeliveredOrders) {
      const remit = remitByOrder.get(ord.id);
      const businessDate =
        remit?.business_date ||
        String(ord.completed_at || ord.completedAtISO || ord.date || '').slice(0, 10) ||
        new Date().toLocaleDateString('en-CA');
      if (dateFilter && businessDate !== dateFilter) continue;

      const staffName = remit?.staff_name || ord.assigned || ord.deliveredBy || 'Assigned Staff';
      const tripId = remit?.trip_id || ord.tripId || null;
      const groupKey = `${staffName}::${tripId || 'daily'}::${businessDate}`;
      const cashCents = Math.round((Number(ord.actualCashCollected ?? ord.cashCollected ?? ord.amount) || 0) * 100);

      if (!bucketMap.has(groupKey)) {
        bucketMap.set(groupKey, {
          key: groupKey,
          batchId: null,
          batchSequence: 1,
          tripId,
          staffName,
          businessDate,
          expectedCents: 0,
          reportedCents: 0,
          persistedCountedCents: ord.remittanceCountedCents ?? null,
          persistedDiffCents: null,
          persistedStatus: '',
          reviewerName: ord.remittanceVerifiedBy || '',
          verifiedAt: ord.remittanceVerifiedAt || null,
          reviewNote: ord.remittanceReviewNote || '',
          orderCountMeta: 0,
          orders: [],
          statuses: new Set(),
          fromAuthoritativeBatch: false
        });
      }
      const bucket = bucketMap.get(groupKey);
      if (!bucket.fromAuthoritativeBatch) {
        bucket.expectedCents += Math.max(0, cashCents);
        bucket.reportedCents += Math.max(0, cashCents);
      }
      bucket.orders.push({ order: ord, cashPhp: cashCents / 100, remit: null });
      bucket.statuses.add(ord.remittance || 'Pending');
    }

    return [...bucketMap.values()]
      .map((g) => {
        const statuses = [...g.statuses];
        const status = g.fromAuthoritativeBatch
          ? g.persistedStatus
          : statuses.some((s) => ['Discrepancy', 'Rejected', 'Escalated'].includes(s))
            ? 'Discrepancy'
            : statuses.every((s) => s === 'Verified')
              ? 'Verified'
              : 'Pending';

        const persistedVarianceCents =
          g.persistedDiffCents != null
            ? g.persistedDiffCents
            : g.persistedCountedCents != null
              ? g.persistedCountedCents - g.expectedCents
              : null;

        return {
          ...g,
          orderCount: Math.max(g.orders.length, g.orderCountMeta || 0),
          expectedPhp: g.expectedCents / 100,
          reportedPhp: g.reportedCents / 100,
          persistedCountedPhp: g.persistedCountedCents != null ? g.persistedCountedCents / 100 : null,
          persistedVariancePhp: persistedVarianceCents != null ? persistedVarianceCents / 100 : null,
          status
        };
      })
      .sort((a, b) => {
        const rank = (s) => (['Discrepancy', 'Escalated'].includes(s) ? 0 : s === 'Pending' ? 1 : 2);
        return rank(a.status) - rank(b.status) || b.businessDate.localeCompare(a.businessDate) || (b.batchSequence - a.batchSequence);
      });
  }, [orders, remittances, batches, dateFilter]);

  const totals = useMemo(() => {
    let expected = 0;
    let verified = 0;
    let pending = 0;
    let discrepancies = 0;
    groups.forEach((g) => {
      expected += g.expectedPhp;
      if (g.status === 'Verified') verified += g.persistedCountedPhp ?? g.expectedPhp;
      else if (['Discrepancy', 'Escalated'].includes(g.status)) discrepancies += 1;
      else pending += g.expectedPhp;
    });
    return { expected, verified, pending, discrepancies };
  }, [groups]);

  const handleConfirm = async (group, forceDiscrepancy = false) => {
    if (isOwner || !onVerifyGroup || busyKey) return;
    const rawInput = countedByKey[group.key];
    // Phase D2: Require explicit physical cash count — NEVER silently default to expected cash!
    if (rawInput === undefined || String(rawInput).trim() === '') {
      setError('Enter the exact physical cash amount counted before confirming handover.');
      return;
    }
    const countedPhp = Number(rawInput);
    if (!Number.isFinite(countedPhp) || countedPhp < 0) {
      setError('Enter a valid non-negative physical cash amount.');
      return;
    }
    const countedCents = Math.round(countedPhp * 100);
    const diffCents = countedCents - group.expectedCents;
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
        countedCents,
        reason,
        reportDiscrepancy: isDiscrepancy
      });
      setDiscrepancyKey('');
      setFeedback(
        isDiscrepancy
          ? `Discrepancy flagged for ${group.staffName} (${group.businessDate}) — Counted ${formatMoney(countedPhp)} vs Expected ${formatMoney(group.expectedPhp)}.`
          : `Confirmed physical cash handover of ${formatMoney(countedPhp)} from ${group.staffName} (${group.orderCount} order${group.orderCount === 1 ? '' : 's'}).`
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
          <input type="date" value={dateFilter} onChange={(e) => handleDateChange(e.target.value)} />
        </label>
        {dateFilter && (
          <button type="button" className="mgmt-btn secondary" onClick={() => handleDateChange('')}>
            All Dates
          </button>
        )}
        <span className="mgmt-sub" style={{ marginLeft: 'auto' }}>
          {isOwner
            ? 'Read-only Owner oversight — showing persisted Manager counts and actual variances.'
            : 'Auto-recorded on delivery completion. Physically count received cash and enter the exact amount.'}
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
            const rawCounted = countedByKey[group.key] ?? '';
            const hasTypedCount = String(rawCounted).trim() !== '' && Number.isFinite(Number(rawCounted));
            const liveCountedPhp = hasTypedCount ? Number(rawCounted) : null;
            const liveDiffPhp = liveCountedPhp != null
              ? Math.round((liveCountedPhp - group.expectedPhp) * 100) / 100
              : group.persistedVariancePhp;
            const isExpanded = expandedKey === group.key;
            const showDiscrepancyInput =
              discrepancyKey === group.key || (liveCountedPhp != null && liveDiffPhp !== 0);

            return (
              <article className="mgmt-card" key={group.key}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <div>
                    <strong style={{ fontSize: 15, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <PesoIcon aria-hidden="true" /> Cash Handover — {group.staffName}
                      {group.tripId ? ` · Trip ${String(group.tripId).slice(0, 8)}` : ' · Direct Delivery'}
                      {group.batchSequence > 1 ? ` · Batch #${group.batchSequence}` : ''}
                    </strong>
                    <p className="mgmt-sub" style={{ margin: '3px 0 0' }}>
                      Business Date: <strong className="tnum">{group.businessDate}</strong> · Orders: <strong className="tnum">{group.orderCount}</strong>
                      {group.reviewerName && group.verifiedAt
                        ? ` · Reviewed by ${group.reviewerName} (${formatShortTimestamp(group.verifiedAt)})`
                        : ''}
                    </p>
                  </div>
                  <span
                    className={
                      'mgmt-pill ' +
                      (group.status === 'Verified' ? 'ok' : ['Discrepancy', 'Escalated'].includes(group.status) ? 'warn' : '')
                    }
                  >
                    {group.status === 'Verified'
                      ? 'Verified'
                      : ['Discrepancy', 'Escalated'].includes(group.status)
                        ? 'Discrepancy Flagged'
                        : 'Awaiting Physical Count'}
                  </span>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))',
                    gap: 10,
                    marginTop: 12,
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: 'var(--a-surface-subtle, rgba(16, 42, 92, 0.04))'
                  }}
                >
                  <div>
                    <small className="mgmt-sub">Expected Cash</small>
                    <strong className="tnum" style={{ display: 'block' }}>{formatMoney(group.expectedPhp)}</strong>
                  </div>
                  <div>
                    <small className="mgmt-sub">Staff Reported</small>
                    <strong className="tnum" style={{ display: 'block' }}>{formatMoney(group.reportedPhp)}</strong>
                  </div>
                  <div>
                    <small className="mgmt-sub">Actual Counted Cash</small>
                    {!isOwner && group.status !== 'Verified' ? (
                      <input
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="0.01"
                        className="form-control tnum"
                        placeholder="Enter counted ₱"
                        aria-label={`Actual counted cash for ${group.staffName}`}
                        value={rawCounted}
                        onChange={(e) => {
                          setError('');
                          setCountedByKey((prev) => ({ ...prev, [group.key]: e.target.value }));
                        }}
                        style={{ marginTop: 2, padding: '6px 8px', minHeight: 36 }}
                      />
                    ) : (
                      <strong className="tnum" style={{ display: 'block' }}>
                        {group.persistedCountedPhp != null ? formatMoney(group.persistedCountedPhp) : 'Pending physical count'}
                      </strong>
                    )}
                  </div>
                  <div>
                    <small className="mgmt-sub">Variance</small>
                    <strong
                      className="tnum"
                      style={{
                        display: 'block',
                        color: liveDiffPhp == null ? undefined : liveDiffPhp === 0 ? '#047857' : '#b91c1c'
                      }}
                    >
                      {liveDiffPhp == null
                        ? 'Enter count'
                        : liveDiffPhp === 0
                          ? '₱0 (Exact)'
                          : `${liveDiffPhp > 0 ? '+' : '-'}${formatMoney(Math.abs(liveDiffPhp))}`}
                    </strong>
                  </div>
                </div>

                {!isOwner && group.status !== 'Verified' && showDiscrepancyInput && (
                  <div className="mgmt-field" style={{ marginTop: 10 }}>
                    <label htmlFor={`discrepancy-reason-${group.key}`}>
                      Discrepancy Reason (required whenever variance ≠ ₱0)
                    </label>
                    <textarea
                      id={`discrepancy-reason-${group.key}`}
                      rows={2}
                      maxLength={500}
                      value={reasonByKey[group.key] || ''}
                      onChange={(e) => setReasonByKey((prev) => ({ ...prev, [group.key]: e.target.value }))}
                      placeholder="e.g. Short by ₱30 during physical count; rider verifying change pouch"
                    />
                  </div>
                )}

                {group.reviewNote && (
                  <p className="mgmt-sub" style={{ marginTop: 8 }}>
                    <strong>Review note:</strong> {group.reviewNote}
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
                          if (String(reasonByKey[group.key] || '').trim() && hasTypedCount) {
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
                    {group.orders.length > 0 ? group.orders.map(({ order: ord, cashPhp }) => (
                      <div key={ord.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 13 }}>
                        <span>
                          <strong>{formatOrderTitle(ord.customer, ord.id)}</strong> · {ord.paymentMethod || 'Cash'}
                          {Number(ord.downPaymentRequired || 0) > 0 ? ' (Remaining balance)' : ''}
                        </span>
                        <strong className="tnum">{formatMoney(cashPhp)}</strong>
                      </div>
                    )) : (
                      <p className="mgmt-sub" style={{ margin: 0 }}>Linked order breakdown unavailable for archived batch.</p>
                    )}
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
