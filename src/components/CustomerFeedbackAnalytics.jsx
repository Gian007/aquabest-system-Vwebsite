import { useEffect, useMemo, useState } from 'react';
import { FiMessageSquare, FiStar } from 'react-icons/fi';
import {
  CUSTOMER_REVIEWS_EVENT,
  computeCustomerReviewAnalytics,
  loadCustomerOrderReviews
} from '../services/customerReviewService.js';

/**
 * Manager & Owner Customer Feedback Analytics (PART 7.4).
 * Never fabricates ratings when there are zero reviews; respects privacy by showing order ref & service context only.
 */
export default function CustomerFeedbackAnalytics({ isDemo = false }) {
  const [reviews, setReviews] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [serviceType, setServiceType] = useState('All');
  const [staffName, setStaffName] = useState('All');

  useEffect(() => {
    let active = true;
    const fetchAll = async () => {
      setLoading(true);
      setLoadError('');
      try {
        const list = await loadCustomerOrderReviews({ isDemo, throwOnError: true });
        if (active) setReviews(list);
      } catch (err) {
        if (active) {
          setReviews([]);
          setLoadError(err?.message || 'Could not load customer feedback from the station server.');
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    fetchAll();
    const onUpdated = () => fetchAll();
    window.addEventListener(CUSTOMER_REVIEWS_EVENT, onUpdated);
    return () => {
      active = false;
      window.removeEventListener(CUSTOMER_REVIEWS_EVENT, onUpdated);
    };
  }, [isDemo, reloadTick]);

  const analytics = useMemo(
    () => computeCustomerReviewAnalytics(reviews, { startDate, endDate, serviceType, staffName }),
    [reviews, startDate, endDate, serviceType, staffName]
  );

  const fmtAvg = (val) => (val == null ? 'No reviews yet' : `${val.toFixed(2)} / 5 ★`);

  return (
    <section aria-label="Customer Feedback Analytics" style={{ display: 'grid', gap: 14 }}>
      <div className="mgmt-card payment-verification-toolbar">
        <label>
          From <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </label>
        <label>
          To <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
        </label>
        <label>
          Service{' '}
          <select value={serviceType} onChange={(e) => setServiceType(e.target.value)}>
            <option value="All">All Services</option>
            {analytics.serviceOptions.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </label>
        <label>
          Staff{' '}
          <select value={staffName} onChange={(e) => setStaffName(e.target.value)}>
            <option value="All">All Staff</option>
            {analytics.staffOptions.map((st) => (
              <option key={st} value={st}>{st}</option>
            ))}
          </select>
        </label>
        {(startDate || endDate || serviceType !== 'All' || staffName !== 'All') && (
          <button
            type="button"
            className="mgmt-btn secondary"
            onClick={() => {
              setStartDate('');
              setEndDate('');
              setServiceType('All');
              setStaffName('All');
            }}
          >
            Reset Filters
          </button>
        )}
      </div>

      <div className="mgmt-kpi-grid">
        <div className="mgmt-card">
          <small className="mgmt-sub">Overall Average</small>
          <strong className="tnum" style={{ fontSize: 20, display: 'block', marginTop: 4 }}>{fmtAvg(analytics.overallAverage)}</strong>
          <small className="mgmt-sub tnum">{analytics.totalReviews} total review{analytics.totalReviews === 1 ? '' : 's'}</small>
        </div>
        <div className="mgmt-card">
          <small className="mgmt-sub">Delivery Service</small>
          <strong className="tnum" style={{ fontSize: 20, display: 'block', marginTop: 4 }}>{fmtAvg(analytics.avgDelivery)}</strong>
        </div>
        <div className="mgmt-card">
          <small className="mgmt-sub">Water Quality</small>
          <strong className="tnum" style={{ fontSize: 20, display: 'block', marginTop: 4 }}>{fmtAvg(analytics.avgWaterQuality)}</strong>
        </div>
        <div className="mgmt-card">
          <small className="mgmt-sub">Staff Service</small>
          <strong className="tnum" style={{ fontSize: 20, display: 'block', marginTop: 4 }}>{fmtAvg(analytics.avgStaffService)}</strong>
        </div>
      </div>

      {loadError && (
        <div className="mgmt-notice" role="alert" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <span>{loadError}</span>
          <button type="button" className="mgmt-btn secondary" onClick={() => setReloadTick((t) => t + 1)}>Retry</button>
        </div>
      )}

      <div className="mgmt-card">
        <h2 style={{ fontSize: 15, margin: '0 0 10px', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <FiStar size={15} aria-hidden="true" /> Rating Distribution
        </h2>
        {loading ? (
          <p className="mgmt-sub">Loading customer feedback…</p>
        ) : loadError ? (
          <p className="mgmt-sub" style={{ margin: 0 }}>Unable to load ratings right now. Retry above.</p>
        ) : analytics.totalReviews === 0 ? (
          <p className="mgmt-sub" style={{ margin: 0 }}>
            No customer reviews submitted yet for this filter. Ratings appear automatically after customers rate completed orders.
          </p>
        ) : (
          <div style={{ display: 'grid', gap: 8 }}>
            {[5, 4, 3, 2, 1].map((star) => {
              const count = analytics.distribution[star] || 0;
              const pct = analytics.totalReviews > 0 ? Math.round((count / analytics.totalReviews) * 100) : 0;
              return (
                <div key={star} style={{ display: 'grid', gridTemplateColumns: '64px 1fr 72px', alignItems: 'center', gap: 10, fontSize: 13 }}>
                  <strong className="tnum">{star} ★</strong>
                  <div style={{ height: 10, borderRadius: 999, background: 'var(--a-surface-subtle, #e2e8f0)', overflow: 'hidden' }}>
                    <div style={{ width: `${pct}%`, height: '100%', background: '#f59e0b', borderRadius: 999 }} />
                  </div>
                  <span className="tnum mgmt-sub" style={{ textAlign: 'right' }}>{count} ({pct}%)</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="mgmt-card">
        <h2 style={{ fontSize: 15, margin: '0 0 10px', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <FiMessageSquare size={15} aria-hidden="true" /> Recent Customer Comments ({analytics.recentComments.length})
        </h2>
        {analytics.recentComments.length === 0 ? (
          <p className="mgmt-sub" style={{ margin: 0 }}>No written customer comments yet.</p>
        ) : (
          <div style={{ display: 'grid', gap: 10 }}>
            {analytics.recentComments.map((rev) => (
              <article
                key={rev.id}
                style={{
                  padding: '10px 12px',
                  borderRadius: 10,
                  border: '1px solid var(--a-line, #e2e8f0)'
                }}
              >
                <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 6, fontSize: 12.5 }}>
                  <strong>Order {rev.orderId} · {rev.serviceType}</strong>
                  <span className="mgmt-sub tnum">{rev.businessDate} · Staff: {rev.assignedStaffName}</span>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 12, marginTop: 4 }} className="tnum">
                  <span>Delivery: <strong>{rev.deliveryRating}/5</strong></span>
                  <span>Water: <strong>{rev.waterQualityRating}/5</strong></span>
                  <span>Staff: <strong>{rev.staffServiceRating}/5</strong></span>
                </div>
                <p style={{ margin: '6px 0 0', fontSize: 13 }}>&ldquo;{rev.comment}&rdquo;</p>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

