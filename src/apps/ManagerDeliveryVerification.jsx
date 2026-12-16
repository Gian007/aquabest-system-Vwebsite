import { useEffect, useMemo, useRef, useState } from 'react';
import { FiAlertTriangle, FiCheckCircle, FiCamera, FiSearch, FiX } from 'react-icons/fi';
import { STAFF_DEMO_KEYS } from '../services/staffDemoAdapter.js';
import { managementDataAdapter } from '../services/managementDataAdapter.js';
import { formatUserFacingSupabaseError, supabase } from '../services/supabaseClient.js';
import { getLocalProof } from './staffProofStorage.js';
import { formatMoney, formatOrderTitle, formatShortTimestamp } from '../data/managerDemo.js';
import BottleHandoverPanel from '../components/BottleHandoverPanel.jsx';
import './managerControl.css';
import './managerSimplified.css';
import './managerReview.css';

// Real operational delivery & collection verification (synthetic 10-scenario training bloat removed).
const KEY = 'aquabest-manager-delivery-verification-demo-v1';
const read = (key, fallback) => {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null');
    return value === null ? fallback : value;
  } catch {
    return fallback;
  }
};
const qty = (o) =>
  Number.isFinite(Number(o.quantity)) && o.quantity !== null && o.quantity !== undefined
    ? Number(o.quantity)
    : (o.items || []).reduce((n, i) => n + (Number(i.quantity) || 0), 0);
const numberOrNull = (v) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const when = () => new Date().toLocaleString('en-PH');
const fromReviewRow = row => ({
  result: row.result, issueType: row.issue_type, nextAction: row.next_action, note: row.note,
  reviewer: row.reviewer_name, reviewedAt: new Date(row.reviewed_at).toLocaleString('en-PH')
});
const issueTypes = ['Customer unavailable', 'Incomplete collection', 'Wrong address / unit', 'Incorrect delivery quantity', 'Damaged gallon', 'Required photo unavailable', 'Cash discrepancy', 'Other'];
const nextActions = ['Contact customer', 'Reschedule visit', 'Investigate quantity', 'Arrange correction', 'Request proof', 'Refer to remittance', 'Other'];

function transaction(o) {
  if (o.stage === 'picked' || (o.service === 'Pickup' && !o.collectionRequired)) return 'Pickup';
  if (o.stage === 'collection' || o.stage === 'collectionClaimed' || o.stage === 'collectionTransit' || (o.collectionRequired && !o.collectedAt && o.stage === 'failed')) {
    return 'Collection';
  }
  return 'Delivery';
}

function outcome(o) {
  const type = transaction(o);
  if (o.stage === 'failed') return 'Failed visit';
  if (type === 'Pickup') return 'Customer pickup';
  if (type === 'Collection') return o.collectedAt ? 'Collection recorded' : 'Collection awaiting result';
  return o.stage === 'delivered' ? 'Delivered' : o.collectedAt ? 'Collection recorded' : 'Result recorded';
}

function summary(o) {
  const type = transaction(o);
  const expected = qty(o);
  const collected = numberOrNull(o.collectedQty);
  const delivered = numberOrNull(o.deliveredQty);
  if (type === 'Collection') {
    if (collected === null) {
      return { tone: 'neutral', title: 'Collection quantity not recorded', detail: 'No actual collection count submitted yet.', expected, actual: null, difference: null, actualLabel: 'Collected' };
    }
    const difference = expected - collected;
    if (difference > 0) return { tone: 'issue', title: `${difference} gallon${difference !== 1 ? 's' : ''} not collected`, detail: 'Recorded collection is lower than expected.', expected, actual: collected, difference, actualLabel: 'Collected' };
    if (difference < 0) return { tone: 'issue', title: `${Math.abs(difference)} extra gallon${Math.abs(difference) !== 1 ? 's' : ''} reported`, detail: 'Collected quantity exceeds order quantity.', expected, actual: collected, difference, actualLabel: 'Collected' };
    return { tone: 'good', title: 'Collection quantity matched', detail: 'Actual collection matches the expected gallons.', expected, actual: collected, difference: 0, actualLabel: 'Collected' };
  }
  if (type === 'Pickup') {
    return { tone: 'neutral', title: o.stage === 'picked' ? 'Customer pickup recorded' : 'Pickup result recorded', detail: 'Photo proof is optional for station pickups.', expected, actual: null, difference: null, actualLabel: null };
  }
  if (o.stage === 'failed') {
    return { tone: 'issue', title: 'Delivery attempt unsuccessful', detail: o.issueReason || 'Staff reported an unsuccessful visit.', expected, actual: delivered, difference: delivered === null ? null : expected - delivered, actualLabel: 'Delivered' };
  }
  if (delivered === null) {
    return { tone: 'good', title: 'Delivery marked complete', detail: 'Completed delivery ready for Manager sign-off.', expected, actual: expected, difference: 0, actualLabel: 'Delivered' };
  }
  const difference = expected - delivered;
  return difference === 0
    ? { tone: 'good', title: 'Delivery quantity matched', detail: 'Reported delivered count matches the order.', expected, actual: delivered, difference: 0, actualLabel: 'Delivered' }
    : { tone: 'issue', title: difference > 0 ? `${difference} gallon(s) short` : 'More gallons reported than ordered', detail: 'Reported quantity does not match the order.', expected, actual: delivered, difference, actualLabel: 'Delivered' };
}

const labelFor = (status) =>
  status === 'verified' ? 'Verified' : status === 'action_required' ? 'Action Required' : status === 'resolved' ? 'Resolved' : 'Pending Review';

export default function ManagerDeliveryVerification({
  managerOrders = [],
  bottleHandoverBatches = [],
  bottleHandoverUnsupported = false,
  onVerifyBottleHandover,
  onRefreshBottleHandovers,
  onNotice
}) {
  const [staffOrders, setStaffOrders] = useState(() => read(STAFF_DEMO_KEYS.orders, []));
  const [reviews, setReviews] = useState(() => {
    const saved = read(KEY, {});
    return Object.fromEntries(
      Object.entries(saved).map(([id, value]) => {
        if (!value || typeof value !== 'object') return [id, { result: 'pending' }];
        if (value.result === 'followup') return [id, { ...value, result: 'action_required', issueType: value.issueType || 'Other', nextAction: value.nextAction || 'Investigate quantity', note: value.note || value.reason || '' }];
        if (value.result === 'reviewed') return [id, { ...value, result: 'verified' }];
        return [id, value];
      })
    );
  });
  const [category, setCategory] = useState('All');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState('');
  const [issueType, setIssueType] = useState('');
  const [nextAction, setNextAction] = useState('');
  const [note, setNote] = useState('');
  const [proof, setProof] = useState('');
  const proofRequest = useRef(0);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (managementDataAdapter.isDemo || !supabase) return;
    let active = true;
    supabase.from('delivery_reviews').select('*').then(({ data, error }) => {
      if (!active) return;
      if (error) { onNotice?.('Unable to load shared delivery reviews.'); return; }
      setReviews(Object.fromEntries(data.map(row => [row.order_id, fromReviewRow(row)])));
    });
    return () => { active = false; };
  }, [onNotice]);
  const [proofMessage, setProofMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const refresh = () => setStaffOrders(read(STAFF_DEMO_KEYS.orders, []));
    window.addEventListener('focus', refresh);
    window.addEventListener('storage', refresh);
    const visible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', visible);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('storage', refresh);
      document.removeEventListener('visibilitychange', visible);
    };
  }, []);

  useEffect(() => () => { if (proof.startsWith('blob:')) URL.revokeObjectURL(proof); }, [proof]);

  const records = useMemo(() => {
    const isApiMode = !managementDataAdapter.isDemo;
    if (isApiMode) {
      const localById = new Map(staffOrders.map((o) => [o.id, o]));
      return managerOrders
        .filter((o) => o.service !== 'Walk-in' && (['Delivered', 'Completed', 'Picked Up', 'Cancelled'].includes(o.status) || o.service === 'Collect & Return (Same Bottles)'))
        .slice(0, 40)
        .map((o) => {
          const local = localById.get(o.id);
          return {
            ...o,
            quantity: qty(o),
            stage: o.status === 'Delivered' ? 'delivered' : ['Completed', 'Picked Up'].includes(o.status) ? 'picked' : o.status === 'Cancelled' ? 'failed' : 'collection',
            collectionRequired: o.service === 'Collect & Return (Same Bottles)',
            deliveredBy: local?.deliveredBy || o.assigned || 'Staff',
            deliveredAt: local?.deliveredAt || o.completed_at || o.date,
            collectedQty: o.actualEmptiesCollected,
            deliveredQty: o.actualDeliveredQty,
            cashCollected: o.actualCashCollected,
            podRecorded: Boolean(o.proofPhotoPath)
          };
        });
    }
    const staffCompleted = staffOrders.filter((o) => ['delivered', 'picked', 'failed'].includes(o.stage) || o.collectedAt || o.issueReason);
    const seen = new Set(staffCompleted.map((o) => o.id));
    const managerRecent = managerOrders
      .filter((o) => o.service !== 'Walk-in' && ['Delivered', 'Completed'].includes(o.status) && !seen.has(o.id))
      .slice(0, 20)
      .map((o) => ({
        ...o,
        quantity: qty(o),
        stage: o.status === 'Delivered' ? 'delivered' : 'picked',
        deliveredBy: o.assigned || 'Staff',
        deliveredAt: o.completed_at || o.date
      }));
    return [...staffCompleted, ...managerRecent];
  }, [staffOrders, managerOrders]);

  const current = records.find((o) => o.id === selected);
  const currentSummary = current ? summary(current) : null;
  const currentReview = current ? reviews[current.id] : null;
  const statusFor = (o) => reviews[o.id]?.result || 'pending';
  const counts = {
    pending: records.filter((o) => statusFor(o) === 'pending').length,
    action_required: records.filter((o) => statusFor(o) === 'action_required').length,
    verified: records.filter((o) => statusFor(o) === 'verified').length,
    resolved: records.filter((o) => statusFor(o) === 'resolved').length
  };

  const filtered = records.filter(
    (o) =>
      (category === 'All' ||
        category === transaction(o) ||
        (category === 'Issues' && (summary(o).tone === 'issue' || o.issueReason || statusFor(o) === 'action_required'))) &&
      [o.id, o.customer, o.gallonLabel, o.address, o.deliveredBy, o.collectedBy, o.releasedBy, o.claimedBy]
        .join(' ')
        .toLowerCase()
        .includes(search.toLowerCase())
  );

  const open = async (o) => {
    const request = ++proofRequest.current;
    setSelected(o.id);
    setIssueType(reviews[o.id]?.issueType || '');
    setNextAction(reviews[o.id]?.nextAction || '');
    setNote(reviews[o.id]?.note || '');
    setError('');
    setLoading(true);
    setProofMessage('');
    setProof((old) => {
      if (old) URL.revokeObjectURL(old);
      return '';
    });
    try {
      if (!managementDataAdapter.isDemo) {
        if (!o.proofPhotoPath) {
          if (request === proofRequest.current) setProofMessage('No shared proof attached to this order.');
          return;
        }
        const { data, error } = await supabase.storage.from('delivery-proofs').createSignedUrl(o.proofPhotoPath, 180);
        if (error || !data?.signedUrl) throw error || new Error('Shared proof unavailable');
        if (request === proofRequest.current) setProof(data.signedUrl);
        return;
      }
      const record = await getLocalProof(o.id);
      if (request !== proofRequest.current) return;
      if (record?.file) setProof(URL.createObjectURL(record.file));
      else setProofMessage('No photo proof is stored on this device for this order.');
    } catch {
      if (request === proofRequest.current) setProofMessage('Could not retrieve photo evidence.');
    } finally {
      if (request === proofRequest.current) setLoading(false);
    }
  };

  const close = () => {
    proofRequest.current += 1;
    setSelected('');
    setError('');
    setProof((old) => {
      if (old) URL.revokeObjectURL(old);
      return '';
    });
  };

  const save = async (result) => {
    if (!current || saving) return;
    if (result === 'action_required' && (!issueType || !nextAction)) {
      setError('Select an issue type and the next action. Notes are optional.');
      return;
    }
    if (result === 'verified') {
      if (current.stage === 'failed' || current.issueReason || currentSummary?.tone === 'issue') {
        setError('This outcome has a Staff-reported issue or quantity mismatch. Record Action Required instead.');
        return;
      }
      if (current.podRecorded && !proof) {
        setError('Staff reported a photo, but it cannot be viewed in this browser. Request proof instead.');
        return;
      }
      if (currentReview?.result === 'action_required') {
        setError('An open issue needs to be resolved before it can be verified.');
        return;
      }
    }
    if (result === 'resolved' && currentReview?.result !== 'action_required') {
      setError('Only an open Action Required record can be marked Resolved.');
      return;
    }
    if (result === 'resolved' && !note.trim()) {
      setError('Explain how the issue was resolved.');
      return;
    }
    const next = {
      ...reviews,
      [current.id]: {
        result,
        issueType: result === 'action_required' ? issueType : currentReview?.issueType || '',
        nextAction: result === 'action_required' ? nextAction : currentReview?.nextAction || '',
        note: note.trim(),
        reviewer: 'Manager',
        reviewedAt: when(),
        sourceStage: current.stage,
        staff: current.deliveredBy || current.collectedBy || current.releasedBy || 'Not recorded'
      }
    };
    if (!managementDataAdapter.isDemo) {
      setSaving(true);
      try {
        const value = next[current.id];
        const { data, error } = await supabase.rpc('review_delivery_v2', {
          p_order_id: current.id, p_result: result, p_issue: value.issueType,
          p_action: value.nextAction, p_note: value.note
        });
        if (error || !data?.order_id) throw new Error(error?.message || 'The server did not acknowledge this review.');
        setReviews(old => ({ ...old, [data.order_id]: fromReviewRow(data) }));
        close();
        onNotice?.('Shared delivery review saved.');
      } catch (error) {
        setError(formatUserFacingSupabaseError(error, 'delivery-review-save'));
      } finally {
        setSaving(false);
      }
      return;
    }
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      setError('Unable to save this review in this browser.');
      return;
    }
    setReviews(next);
    close();
    onNotice(`Order ${current.id} review saved as ${labelFor(result)}.`);
  };

  return (
    <div className="manager-control manager-review">
      <div className="manager-control-title">
        <span>MANAGER CHECKS</span>
        <h1>Delivery Verification</h1>
        <p>Verify completed deliveries, bottle collections, proof photos, and any staff-reported delivery issues.</p>
      </div>
      <div className="manager-control-kpis">
        <div className="manager-control-metric"><div className="manager-control-metric-top">Pending Review</div><strong className="tnum">{counts.pending}</strong></div>
        <div className="manager-control-metric"><div className="manager-control-metric-top">Action Required</div><strong className="tnum">{counts.action_required}</strong></div>
        <div className="manager-control-metric"><div className="manager-control-metric-top">Verified</div><strong className="tnum">{counts.verified}</strong></div>
        <div className="manager-control-metric"><div className="manager-control-metric-top">Resolved</div><strong className="tnum">{counts.resolved}</strong></div>
      </div>
      <label className="manager-control-search">
        <FiSearch />
        <input aria-label="Search review orders" placeholder="Search order, customer or gallon label (e.g. T9-111)" value={search} onChange={(e) => setSearch(e.target.value)} />
      </label>
      <div className="manager-review-tabs" role="group" aria-label="Transaction type">
        {['All', 'Delivery', 'Collection', 'Pickup', 'Issues'].map((t) => (
          <button type="button" key={t} className={category === t ? 'active' : ''} onClick={() => setCategory(t)}>{t}</button>
        ))}
      </div>
      {filtered.length ? (
        filtered.map((o) => {
          const info = summary(o);
          const review = reviews[o.id];
          return (
            <article className="manager-control-panel manager-review-card" key={o.id}>
              <div className="manager-control-order-head">
                <strong className="ab-order-title" title={`${o.id} · ${o.customer}`}>
                  {formatOrderTitle(o.customer, o.id)}
                </strong>
                <span className={'manager-control-tag ' + (review?.result === 'verified' || review?.result === 'resolved' ? 'ok' : review?.result === 'action_required' ? 'danger' : '')}>
                  {labelFor(statusFor(o))}
                </span>
              </div>
              {o.gallonLabel && (
                <div className="gallon-tag-row">
                  <span className="gallon-tag">{o.gallonLabel}</span>
                </div>
              )}
              <p className="manager-control-help">
                {transaction(o)} · {o.address || o.gallonLabel || 'Station record'} · {o.deliveredBy || o.collectedBy || o.releasedBy || 'Staff'}
              </p>
              <div className={'manager-review-summary ' + info.tone}>
                <strong>{info.tone === 'issue' ? <FiAlertTriangle /> : info.tone === 'good' ? <FiCheckCircle /> : null}{info.title}</strong>
                <small>{info.detail}</small>
              </div>
              {info.actualLabel && (
                <div className="manager-control-compare">
                  <div><span>Expected</span><strong className="tnum">{info.expected}</strong></div>
                  <div><span>{info.actualLabel}</span><strong className="tnum">{info.actual ?? 'Not reported'}</strong></div>
                  <div><span>Difference</span><strong className="tnum">{info.difference === null ? '—' : Math.abs(info.difference)}</strong></div>
                </div>
              )}
              {review?.result === 'action_required' && (
                <div className="manager-review-action-summary">
                  <strong>{review.issueType}</strong>
                  <small>Next: {review.nextAction}</small>
                </div>
              )}
              <p className="manager-control-help">Reported {formatShortTimestamp(o.deliveredAt || o.collectedAt || o.releasedAt || o.failedAt)}</p>
              <button type="button" className="manager-control-secondary" onClick={() => open(o)}>
                {review ? 'View / Update Review' : 'Review Order'}
              </button>
            </article>
          );
        })
      ) : (
        <div className="manager-control-panel">
          <p className="manager-control-empty">No matching delivery or collection records yet.</p>
        </div>
      )}

      {current && (
        <div className="manager-simple-overlay" role="presentation" onClick={close}>
          <section className="manager-simple-sheet manager-review-sheet" role="dialog" aria-modal="true" aria-label="Review order" onClick={(e) => e.stopPropagation()}>
            <div className="manager-control-order-head">
              <h2>Review {current.id}</h2>
              <button type="button" className="manager-control-secondary" onClick={close}><FiX /> Close</button>
            </div>
            <p>
              <strong>{current.customer}</strong>
              {current.gallonLabel ? ` · Label: ${current.gallonLabel}` : ''}
              {current.address ? ` · ${current.address}` : ''}
            </p>
            <p>{transaction(current)} · {outcome(current)} · Staff: {current.deliveredBy || current.collectedBy || current.releasedBy || 'Not recorded'}</p>
            <p>Reported time: {current.deliveredAt || current.collectedAt || current.releasedAt || current.failedAt || 'Not recorded'}</p>
            <div className={'manager-review-summary ' + currentSummary.tone}>
              <strong>{currentSummary.tone === 'issue' ? <FiAlertTriangle /> : null}{currentSummary.title}</strong>
              <small>{currentSummary.detail}</small>
            </div>
            {currentSummary.actualLabel && (
              <div className="manager-control-compare">
                <div><span>Expected</span><strong className="tnum">{currentSummary.expected}</strong></div>
                <div><span>{currentSummary.actualLabel}</span><strong className="tnum">{currentSummary.actual ?? 'Not reported'}</strong></div>
                <div><span>Difference</span><strong className="tnum">{currentSummary.difference === null ? '—' : Math.abs(currentSummary.difference)}</strong></div>
              </div>
            )}
            {transaction(current) === 'Delivery' && (
              <p className="manager-control-help">COD reported: {current.cashCollected == null ? 'Not recorded' : formatMoney(current.cashCollected)} · Cash handover is confirmed in Cash Remittance.</p>
            )}
            {current.issueReason && (
              <div className="manager-review-action-summary">
                <strong>Staff reported:</strong>
                <small>{current.issueReason}</small>
              </div>
            )}
            <div className="manager-review-photo">
              <strong><FiCamera /> {transaction(current) === 'Pickup' ? 'Supporting photo (optional)' : 'Photo evidence'}</strong>
              {loading ? <p>Loading photo proof…</p> : proof ? <img src={proof} alt={'Staff evidence for ' + current.id} /> : <p>{proofMessage || 'No photo stored on this device.'}</p>}
            </div>
            {currentReview && (
              <div className="manager-review-action-summary">
                <strong>Previous: {labelFor(currentReview.result)}</strong>
                <small>{currentReview.issueType ? `${currentReview.issueType} · ` : ''}{currentReview.nextAction ? `${currentReview.nextAction} · ` : ''}{currentReview.note || 'No extra note'} · {currentReview.reviewedAt}</small>
              </div>
            )}
            <div className="manager-review-issue-fields">
              <h3>Issue &amp; Next Action</h3>
              <label className="manager-control-field">
                <span>Issue type</span>
                <select value={issueType} onChange={(e) => setIssueType(e.target.value)}>
                  <option value="">Select the problem</option>
                  {issueTypes.map((x) => <option key={x}>{x}</option>)}
                </select>
              </label>
              <label className="manager-control-field">
                <span>Next action</span>
                <select value={nextAction} onChange={(e) => setNextAction(e.target.value)}>
                  <option value="">Select what should happen</option>
                  {nextActions.map((x) => <option key={x}>{x}</option>)}
                </select>
              </label>
              <label className="manager-control-field">
                <span>Additional notes / resolution</span>
                <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional issue detail; required when resolving an existing issue" />
              </label>
            </div>
            {error && <p className="manager-control-error" role="alert">{error}</p>}
            <div className="manager-review-actions">
              <button type="button" className="manager-control-secondary" onClick={() => save('action_required')}><FiAlertTriangle /> Action Required</button>
              {currentReview?.result === 'action_required' ? (
                <button type="button" className="manager-control-primary" onClick={() => save('resolved')}><FiCheckCircle /> Mark Resolved</button>
              ) : (
                <button type="button" className="manager-control-primary" disabled={loading} onClick={() => save('verified')}><FiCheckCircle /> Verify Record</button>
              )}
            </div>
          </section>
        </div>
      )}

      <BottleHandoverPanel
        batches={bottleHandoverBatches}
        unsupported={bottleHandoverUnsupported}
        role="manager"
        onVerifyHandover={onVerifyBottleHandover}
        onRefresh={onRefreshBottleHandovers}
      />
    </div>
  );
}
