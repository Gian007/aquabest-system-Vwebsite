import { useMemo, useState } from 'react';
import { FiAlertTriangle, FiCheckCircle, FiPackage, FiPlus } from 'react-icons/fi';
import { formatShortTimestamp } from '../data/managerDemo.js';
import { formatUserFacingSupabaseError } from '../services/supabaseClient.js';

const OWNERSHIP_OPTIONS = [
  {
    id: 'station_loan_return',
    label: 'Station Loan Return (Borrowed Bottles)',
    hint: 'Verified good bottles restock into station inventory; missing bottles stay a Staff discrepancy without charging the customer.'
  },
  {
    id: 'station_empty_collection',
    label: 'Station Empty Collection (Delivery Empties)',
    hint: 'Empty station-owned containers returned from a delivery route; only physically verified good bottles restock.'
  },
  {
    id: 'customer_owned_refill',
    label: 'Customer-Owned Bottles (Held for Refill)',
    hint: 'Temporarily held for customer refill — NEVER added to station-owned saleable inventory.'
  }
];

const OWNERSHIP_LABEL = Object.fromEntries(OWNERSHIP_OPTIONS.map((o) => [o.id, o.label]));

const BOTTLE_TYPES = [
  { id: '5gal_round', label: '5-Gallon Round', productId: 'purified_round5' },
  { id: '5gal_slim', label: '5-Gallon Slim', productId: 'purified_slim5' },
  { id: '5gal_alkaline', label: '5-Gallon Alkaline', productId: 'alkaline5' },
  { id: '5gal_commercial', label: '5-Gallon Commercial', productId: 'ayala_commercial5' }
];

export default function BottleHandoverPanel({
  batches = [],
  unsupported = false,
  role = 'manager', // 'staff' | 'manager' | 'owner'
  onSubmitHandover,
  onVerifyHandover,
  onRefresh
}) {
  const isStaff = role === 'staff';
  const isOwner = role === 'owner';
  const isManager = role === 'manager';

  const [dateFilter, setDateFilter] = useState('');
  const [showSubmitForm, setShowSubmitForm] = useState(false);
  const [ownership, setOwnership] = useState('station_loan_return');
  const [bottleType, setBottleType] = useState('5gal_round');
  const [reportedQty, setReportedQty] = useState('1');
  const [reportedDamagedQty, setReportedDamagedQty] = useState('0');
  const [reportedIdsText, setReportedIdsText] = useState('');
  const [orderId, setOrderId] = useState('');
  const [staffNote, setStaffNote] = useState('');

  const [verifiedInputs, setVerifiedInputs] = useState({});
  const [damagedInputs, setDamagedInputs] = useState({});
  const [notesInputs, setNotesInputs] = useState({});
  const [busyKey, setBusyKey] = useState('');
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  const filtered = useMemo(() => {
    const list = Array.isArray(batches) ? batches : [];
    return list
      .filter((b) => !dateFilter || String(b.business_date || b.created_at || '').startsWith(dateFilter))
      .sort((a, b) => {
        const rank = (s) => (s === 'Discrepancy' ? 0 : s === 'Pending' ? 1 : 2);
        return rank(a.status) - rank(b.status) || String(b.created_at || '').localeCompare(String(a.created_at || ''));
      });
  }, [batches, dateFilter]);

  const summary = useMemo(() => {
    let reported = 0;
    let verified = 0;
    let missing = 0;
    let damaged = 0;
    filtered.forEach((b) => {
      reported += Number(b.reported_qty || 0);
      if (b.verified_qty != null) {
        verified += Number(b.verified_qty || 0);
        missing += Math.max(0, Number(b.reported_qty || 0) - Number(b.verified_qty || 0));
      }
      damaged += Number(b.verified_damaged_qty ?? b.reported_damaged_qty ?? 0);
    });
    return { reported, verified, missing, damaged };
  }, [filtered]);

  const handleStaffSubmit = async (e) => {
    e.preventDefault();
    if (!onSubmitHandover || busyKey) return;
    const qty = Math.floor(Number(reportedQty));
    const dmg = Math.floor(Number(reportedDamagedQty || 0));
    if (!Number.isInteger(qty) || qty < 1) {
      setError('Enter a valid reported bottle count (at least 1).');
      return;
    }
    if (!Number.isInteger(dmg) || dmg < 0 || dmg > qty) {
      setError('Damaged bottle count must be between 0 and the reported count.');
      return;
    }
    const typeObj = BOTTLE_TYPES.find((t) => t.id === bottleType) || BOTTLE_TYPES[0];
    const parsedIds = reportedIdsText
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    setBusyKey('submit');
    setError('');
    setFeedback('');
    try {
      await onSubmitHandover({
        bottleOwnership: ownership,
        bottleType: typeObj.id,
        productId: typeObj.productId,
        reportedQty: qty,
        reportedDamagedQty: dmg,
        reportedBottleIds: parsedIds,
        orderId: orderId.trim() || null,
        note: staffNote.trim()
      });
      setReportedQty('1');
      setReportedDamagedQty('0');
      setReportedIdsText('');
      setOrderId('');
      setStaffNote('');
      setShowSubmitForm(false);
      setFeedback(`Submitted ${qty} collected bottle(s) for independent Manager physical handover verification.`);
      onRefresh?.();
    } catch (err) {
      setError(formatUserFacingSupabaseError(err, 'bottle-handover-submit'));
    } finally {
      setBusyKey('');
    }
  };

  const handleManagerVerify = async (batch, forceDiscrepancy = false) => {
    if (!isManager || !onVerifyHandover || busyKey) return;
    const rawCount = verifiedInputs[batch.id];
    if (rawCount === undefined || String(rawCount).trim() === '') {
      setError('Enter the exact number of bottles physically received before confirming.');
      return;
    }
    const vQty = Math.floor(Number(rawCount));
    const vDmg = Math.floor(Number(damagedInputs[batch.id] ?? batch.reported_damaged_qty ?? 0));
    if (!Number.isInteger(vQty) || vQty < 0 || vQty > Number(batch.reported_qty || 0)) {
      setError(`Physically verified count must be between 0 and ${batch.reported_qty}.`);
      return;
    }
    if (!Number.isInteger(vDmg) || vDmg < 0 || vDmg > vQty) {
      setError(`Damaged count must be between 0 and physically verified count (${vQty}).`);
      return;
    }
    const missingQty = Number(batch.reported_qty || 0) - vQty;
    const isDiscrepancy = forceDiscrepancy || missingQty > 0 || vDmg > 0;
    const note = String(notesInputs[batch.id] || '').trim();
    if (isDiscrepancy && !note) {
      setError(`Document the discrepancy (${missingQty} missing, ${vDmg} damaged) before saving.`);
      return;
    }
    setBusyKey(batch.id);
    setError('');
    setFeedback('');
    try {
      await onVerifyHandover({
        batchId: batch.id,
        verifiedQty: vQty,
        verifiedDamagedQty: vDmg,
        note,
        reportDiscrepancy: isDiscrepancy
      });
      setFeedback(
        isDiscrepancy
          ? `Verified ${vQty} physically received bottle(s) and recorded ${missingQty} missing / ${vDmg} damaged as a Staff discrepancy (customer NOT charged; nonexistent bottles NOT stocked in).`
          : `Confirmed physical receipt of ${vQty} bottle(s) from ${batch.staff_name}.`
      );
      onRefresh?.();
    } catch (err) {
      setError(formatUserFacingSupabaseError(err, 'bottle-handover-verify'));
    } finally {
      setBusyKey('');
    }
  };

  return (
    <section aria-label="Physical Bottle Handover Reconciliation" style={{ display: 'grid', gap: 12, marginTop: 14 }}>
      <div className="mgmt-card">
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div>
            <h2 style={{ fontSize: 15, margin: 0, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <FiPackage size={16} aria-hidden="true" /> Physical Bottle Handover Reconciliation
            </h2>
            <p className="mgmt-sub" style={{ margin: '4px 0 0' }}>
              {isOwner
                ? 'Read-only oversight of verified physical bottle handovers and Staff-to-Station discrepancies.'
                : isStaff
                  ? 'Record collected bottles handed back to the station. Manager independently counts physical containers.'
                  : 'Independently count bottles physically received from Staff. Customer-owned refill jugs never enter saleable stock, and missing bottles are tracked strictly as Staff discrepancies.'}
            </p>
          </div>
          {isStaff && onSubmitHandover && (
            <button type="button" className="mgmt-btn" onClick={() => setShowSubmitForm((v) => !v)}>
              <FiPlus aria-hidden="true" /> {showSubmitForm ? 'Close Form' : 'Submit Bottle Handover'}
            </button>
          )}
        </div>

        <div className="mgmt-kpi-grid" style={{ marginTop: 12 }}>
          <div className="mgmt-card" style={{ padding: '10px 12px' }}>
            <small className="mgmt-sub">Reported Collected</small>
            <strong className="tnum" style={{ fontSize: 18, display: 'block' }}>{summary.reported}</strong>
          </div>
          <div className="mgmt-card" style={{ padding: '10px 12px' }}>
            <small className="mgmt-sub">Physically Verified</small>
            <strong className="tnum" style={{ fontSize: 18, display: 'block', color: '#047857' }}>{summary.verified}</strong>
          </div>
          <div className="mgmt-card" style={{ padding: '10px 12px' }}>
            <small className="mgmt-sub">Missing (Discrepancy)</small>
            <strong className="tnum" style={{ fontSize: 18, display: 'block', color: summary.missing > 0 ? '#b91c1c' : undefined }}>{summary.missing}</strong>
          </div>
          <div className="mgmt-card" style={{ padding: '10px 12px' }}>
            <small className="mgmt-sub">Damaged / Quarantined</small>
            <strong className="tnum" style={{ fontSize: 18, display: 'block', color: summary.damaged > 0 ? '#b45309' : undefined }}>{summary.damaged}</strong>
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginTop: 10 }}>
          <label className="mgmt-sub">
            Business Date{' '}
            <input type="date" value={dateFilter} onChange={(e) => setDateFilter(e.target.value)} />
          </label>
          {dateFilter && (
            <button type="button" className="mgmt-btn secondary" onClick={() => setDateFilter('')}>
              All Dates
            </button>
          )}
        </div>
      </div>

      {unsupported && (
        <p className="mgmt-notice" role="status">
          Physical bottle handover reconciliation table (`bottle_handover_batches`) requires applying prepared migration <code>202612170003_physical_bottle_handover_reconciliation.sql</code>.
        </p>
      )}
      {feedback && <p className="mgmt-notice" role="status">{feedback}</p>}
      {error && <p className="mgmt-notice" role="alert">{error}</p>}

      {isStaff && showSubmitForm && (
        <form className="mgmt-card" onSubmit={handleStaffSubmit} style={{ display: 'grid', gap: 10 }}>
          <strong style={{ fontSize: 14 }}>Record Collected Bottle Handover</strong>
          <div className="mgmt-formgrid">
            <label className="mgmt-field">
              <span>Ownership &amp; Custody Classification</span>
              <select value={ownership} onChange={(e) => setOwnership(e.target.value)}>
                {OWNERSHIP_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>{opt.label}</option>
                ))}
              </select>
            </label>
            <label className="mgmt-field">
              <span>Bottle Type</span>
              <select value={bottleType} onChange={(e) => setBottleType(e.target.value)}>
                {BOTTLE_TYPES.map((t) => (
                  <option key={t.id} value={t.id}>{t.label}</option>
                ))}
              </select>
            </label>
            <label className="mgmt-field">
              <span>Reported Collected Qty</span>
              <input type="number" min="1" max="500" value={reportedQty} onChange={(e) => setReportedQty(e.target.value)} required />
            </label>
            <label className="mgmt-field">
              <span>Reported Damaged Qty</span>
              <input type="number" min="0" max={reportedQty || 500} value={reportedDamagedQty} onChange={(e) => setReportedDamagedQty(e.target.value)} />
            </label>
            <label className="mgmt-field">
              <span>Bottle IDs (comma-separated, optional)</span>
              <input value={reportedIdsText} onChange={(e) => setReportedIdsText(e.target.value)} placeholder="e.g. AB-5G-014, AB-5G-022" />
            </label>
            <label className="mgmt-field">
              <span>Related Order Ref (optional)</span>
              <input value={orderId} onChange={(e) => setOrderId(e.target.value)} placeholder="e.g. AB-411086" />
            </label>
          </div>
          <label className="mgmt-field">
            <span>Handover Note (optional)</span>
            <input value={staffNote} maxLength={500} onChange={(e) => setStaffNote(e.target.value)} placeholder="Any damaged cap, missing label, or route note" />
          </label>
          <p className="mgmt-sub" style={{ margin: 0 }}>
            {OWNERSHIP_OPTIONS.find((o) => o.id === ownership)?.hint}
          </p>
          <div>
            <button type="submit" className="mgmt-btn" disabled={busyKey === 'submit'}>
              {busyKey === 'submit' ? 'Submitting…' : 'Submit Collected Bottles for Manager Count'}
            </button>
          </div>
        </form>
      )}

      {filtered.length === 0 ? (
        <div className="mgmt-card">
          <p className="mgmt-sub" style={{ margin: 0 }}>
            No physical bottle handovers recorded{dateFilter ? ` for ${dateFilter}` : ''}.
          </p>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 10 }}>
          {filtered.map((batch) => {
            const rawV = verifiedInputs[batch.id];
            const parsedV = rawV !== undefined && rawV !== '' ? Math.floor(Number(rawV)) : null;
            const liveMissing = parsedV != null && Number.isFinite(parsedV)
              ? Math.max(0, Number(batch.reported_qty || 0) - parsedV)
              : (batch.missing_qty ?? null);
            const liveDamaged = Number(damagedInputs[batch.id] ?? batch.verified_damaged_qty ?? batch.reported_damaged_qty ?? 0);
            const needsNote = (liveMissing != null && liveMissing > 0) || liveDamaged > 0;
            const ids = Array.isArray(batch.reported_bottle_ids) ? batch.reported_bottle_ids : [];

            return (
              <article className="mgmt-card" key={batch.id}>
                <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                  <div>
                    <strong style={{ fontSize: 14.5 }}>
                      {batch.staff_name || 'Assigned Staff'} · {OWNERSHIP_LABEL[batch.bottle_ownership] || batch.bottle_ownership}
                    </strong>
                    <p className="mgmt-sub" style={{ margin: '2px 0 0' }}>
                      Date: <strong className="tnum">{batch.business_date}</strong> · Type: <strong>{batch.bottle_type}</strong>
                      {batch.trip_id ? ` · Trip ${String(batch.trip_id).slice(0, 8)}` : ''}
                      {batch.order_id ? ` · Order ${batch.order_id}` : ''}
                    </p>
                  </div>
                  <span className={'mgmt-pill ' + (batch.status === 'Verified' ? 'ok' : batch.status === 'Discrepancy' ? 'warn' : '')}>
                    {batch.status === 'Verified' ? 'Verified' : batch.status === 'Discrepancy' ? 'Discrepancy Flagged' : 'Awaiting Physical Count'}
                  </span>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(125px, 1fr))',
                    gap: 8,
                    marginTop: 10,
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: 'var(--a-surface-subtle, rgba(16, 42, 92, 0.04))'
                  }}
                >
                  <div>
                    <small className="mgmt-sub">Staff Reported</small>
                    <strong className="tnum" style={{ display: 'block' }}>{batch.reported_qty} bottle(s)</strong>
                  </div>
                  <div>
                    <small className="mgmt-sub">Physically Received</small>
                    {isManager && batch.status !== 'Verified' ? (
                      <input
                        type="number"
                        min="0"
                        max={batch.reported_qty}
                        placeholder="Enter count"
                        aria-label={`Physically received bottles from ${batch.staff_name}`}
                        value={rawV ?? ''}
                        onChange={(e) => {
                          setError('');
                          setVerifiedInputs((p) => ({ ...p, [batch.id]: e.target.value }));
                        }}
                        style={{ width: '100%', padding: '4px 8px', height: 32 }}
                      />
                    ) : (
                      <strong className="tnum" style={{ display: 'block' }}>
                        {batch.verified_qty != null ? `${batch.verified_qty} bottle(s)` : 'Pending count'}
                      </strong>
                    )}
                  </div>
                  <div>
                    <small className="mgmt-sub">Missing / Diff</small>
                    <strong className="tnum" style={{ display: 'block', color: (liveMissing || 0) > 0 ? '#b91c1c' : '#047857' }}>
                      {liveMissing == null ? '—' : liveMissing === 0 ? '0' : `-${liveMissing} missing`}
                    </strong>
                  </div>
                  <div>
                    <small className="mgmt-sub">Damaged</small>
                    {isManager && batch.status !== 'Verified' ? (
                      <input
                        type="number"
                        min="0"
                        max={parsedV ?? batch.reported_qty}
                        aria-label={`Damaged bottles from ${batch.staff_name}`}
                        value={damagedInputs[batch.id] ?? String(batch.reported_damaged_qty || 0)}
                        onChange={(e) => {
                          setError('');
                          setDamagedInputs((p) => ({ ...p, [batch.id]: e.target.value }));
                        }}
                        style={{ width: '100%', padding: '4px 8px', height: 32 }}
                      />
                    ) : (
                      <strong className="tnum" style={{ display: 'block' }}>{batch.verified_damaged_qty ?? batch.reported_damaged_qty ?? 0}</strong>
                    )}
                  </div>
                  <div>
                    <small className="mgmt-sub">Condition / Stock-In</small>
                    <strong style={{ display: 'block', fontSize: 12.5 }}>
                      {batch.condition_summary || 'Good'} · {batch.bottle_ownership === 'customer_owned_refill' ? 'Customer Refill (No Stock-In)' : batch.stock_in_applied ? 'Restocked' : 'Pending'}
                    </strong>
                  </div>
                </div>

                {ids.length > 0 && (
                  <p className="mgmt-sub" style={{ marginTop: 8 }}>
                    <strong>Bottle IDs:</strong> <code>{ids.join(', ')}</code>
                  </p>
                )}
                {batch.staff_note && (
                  <p className="mgmt-sub" style={{ marginTop: 4 }}>
                    <strong>Staff note:</strong> {batch.staff_note}
                  </p>
                )}
                {batch.verified_at && (
                  <p className="mgmt-sub" style={{ marginTop: 4 }}>
                    Reviewed by <strong>{batch.reviewer_name || 'Manager'}</strong> on {formatShortTimestamp(batch.verified_at)}
                    {batch.discrepancy_note ? ` — ${batch.discrepancy_note}` : ''}
                  </p>
                )}

                {isManager && batch.status !== 'Verified' && (
                  <>
                    <div className="mgmt-field" style={{ marginTop: 8 }}>
                      <label htmlFor={`bottle-note-${batch.id}`}>
                        Verification / Discrepancy Note {needsNote ? '(required for missing or damaged bottles)' : '(optional)'}
                      </label>
                      <input
                        id={`bottle-note-${batch.id}`}
                        maxLength={500}
                        value={notesInputs[batch.id] || ''}
                        onChange={(e) => setNotesInputs((p) => ({ ...p, [batch.id]: e.target.value }))}
                        placeholder="e.g. Received 9 of 10 bottles physically; 1 missing bottle under Staff follow-up"
                      />
                    </div>
                    <div className="mgmt-order-actions" style={{ marginTop: 8 }}>
                      <button
                        type="button"
                        className="mgmt-btn"
                        disabled={Boolean(busyKey)}
                        onClick={() => handleManagerVerify(batch, false)}
                      >
                        <FiCheckCircle aria-hidden="true" /> {busyKey === batch.id ? 'Saving…' : 'Confirm Physical Count'}
                      </button>
                      <button
                        type="button"
                        className="mgmt-btn secondary"
                        disabled={Boolean(busyKey)}
                        onClick={() => handleManagerVerify(batch, true)}
                      >
                        <FiAlertTriangle aria-hidden="true" /> Flag Discrepancy
                      </button>
                    </div>
                  </>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
