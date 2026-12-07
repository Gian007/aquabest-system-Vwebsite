import { useEffect, useMemo, useState } from 'react';
import { FiAlertTriangle, FiBell, FiCheckCircle, FiClock } from 'react-icons/fi';
import PesoIcon from './PesoIcon.jsx';
import { formatMoney } from '../data/managerDemo.js';
import { isOrderCancelled } from '../utils/orderStatusWorkflow.js';

export const DAILY_SUMMARY_PREF_KEY = 'aquabest-daily-summary-pref-v1';

const DEFAULT_PREF = {
  enabled: true,
  scheduleTime: '22:00',
  timezone: 'Asia/Manila',
  recipients: ['manager', 'owner'],
  lastAcknowledgedDate: ''
};

const loadPref = () => {
  try {
    const raw = window.localStorage.getItem(DAILY_SUMMARY_PREF_KEY);
    if (!raw) return DEFAULT_PREF;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? { ...DEFAULT_PREF, ...parsed } : DEFAULT_PREF;
  } catch {
    return DEFAULT_PREF;
  }
};

const savePref = (next) => {
  try {
    window.localStorage.setItem(DAILY_SUMMARY_PREF_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota issues
  }
};

const readClockSnapshot = () => {
  const now = new Date();
  return { todayStr: now.toLocaleDateString('en-CA'), currentHour: now.getHours() };
};

export default function DailySummaryReminderCard({
  orders = [],
  trips = [],
  roleLabel = 'Manager & Admin',
  compact = false,
  onNavigateVerification
}) {
  const [pref, setPref] = useState(loadPref);
  const [previewReport, setPreviewReport] = useState(false);
  const [clockSnap, setClockSnap] = useState(readClockSnapshot);

  useEffect(() => {
    const id = setInterval(() => setClockSnap(readClockSnapshot()), 60000);
    return () => clearInterval(id);
  }, []);

  const { todayStr, currentHour } = clockSnap;
  const isAfterTenPm = currentHour >= 22;

  const summary = useMemo(() => {
    const activeOrders = (Array.isArray(orders) ? orders : []).filter((o) => o && !isOrderCancelled(o));
    const todayOrders = activeOrders.filter((o) => {
      const d = String(o.date || o.business_date || String(o.created_at || o.createdAt || '').slice(0, 10)).slice(0, 10);
      return d === todayStr;
    });
    const todaySales = todayOrders
      .filter((o) => o.paymentStatus === 'Paid' || ['Completed', 'Delivered', 'Picked Up'].includes(o.status))
      .reduce((sum, o) => sum + (Number(o.amount) || 0), 0);
    const todayVerified = todayOrders
      .filter((o) => o.paymentStatus === 'Paid')
      .reduce((sum, o) => sum + (Number(o.amount) || 0), 0);
    const pendingDigitalOrders = activeOrders.filter((o) => o.paymentStatus === 'Pending Verification');
    const unremittedTrips = (Array.isArray(trips) ? trips : []).filter(
      (t) => Number(t.collectedCash || 0) > 0 && t.remittance !== 'Verified'
    );
    const unremittedCodOrders = activeOrders.filter(
      (o) =>
        String(o.paymentMethod || 'Cash').toLowerCase() === 'cash' &&
        o.status === 'Delivered' &&
        o.paymentStatus !== 'Paid'
    );
    const unremittedCodCount = unremittedTrips.length + unremittedCodOrders.length;
    const unremittedCodTotal =
      unremittedTrips.reduce((s, t) => s + (Number(t.collectedCash) || 0), 0) +
      unremittedCodOrders.reduce((s, o) => s + (Number(o.amount) || 0), 0);

    return {
      todayOrderCount: todayOrders.length,
      todaySales,
      todayVerified,
      pendingDigitalCount: pendingDigitalOrders.length,
      pendingDigitalTotal: pendingDigitalOrders.reduce((s, o) => s + (Number(o.amount) || 0), 0),
      unremittedCodCount,
      unremittedCodTotal
    };
  }, [orders, trips, todayStr]);

  const hasPendingChecks = summary.pendingDigitalCount > 0 || summary.unremittedCodCount > 0;
  const acknowledgedToday = pref.lastAcknowledgedDate === todayStr;
  const showOverdueBanner = pref.enabled && hasPendingChecks && (isAfterTenPm || previewReport) && !acknowledgedToday;

  const toggleEnabled = () => {
    const next = { ...pref, enabled: !pref.enabled };
    setPref(next);
    savePref(next);
  };

  const acknowledgeTonight = () => {
    const next = { ...pref, lastAcknowledgedDate: todayStr };
    setPref(next);
    savePref(next);
  };

  return (
    <section
      className={'mgmt-card ab-daily-summary-card' + (showOverdueBanner ? ' has-overdue' : '')}
      aria-label="10:00 PM Daily Summary and Payment Check Reminder"
    >
      <div className="ab-daily-summary-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
          <span className="ab-avatar-badge sm" aria-hidden="true">
            <FiBell size={13} />
          </span>
          <div>
            <strong style={{ display: 'block', fontSize: 14, color: 'var(--a-navy)' }}>
              10:00 PM Daily Summary &amp; Closing Check
            </strong>
            <span className="mgmt-sub">
              Automated daily schedule for {roleLabel} · Asia/Manila (10:00 PM)
            </span>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="ab-table-btn"
            onClick={() => setPreviewReport((v) => !v)}
          >
            <FiClock size={13} aria-hidden="true" /> {previewReport ? 'Hide Preview' : 'Preview 10 PM Report'}
          </button>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 12,
              fontWeight: 700,
              cursor: 'pointer'
            }}
          >
            <input
              type="checkbox"
              checked={pref.enabled}
              onChange={toggleEnabled}
              style={{ width: 16, height: 16, accentColor: '#244ea3' }}
            />
            <span>{pref.enabled ? 'Reminder On' : 'Reminder Off'}</span>
          </label>
        </div>
      </div>

      {showOverdueBanner && (
        <div className="mgmt-notice" role="alert" style={{ margin: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
            <FiAlertTriangle size={15} aria-hidden="true" />
            <strong>10:00 PM Overdue Payment Check:</strong>{' '}
            {summary.pendingDigitalCount} unverified digital payment(s) and {summary.unremittedCodCount} unremitted COD cash record(s) still need review before closing.
          </span>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {onNavigateVerification && (
              <button type="button" className="ab-table-btn primary" onClick={onNavigateVerification}>
                Review Now
              </button>
            )}
            <button type="button" className="ab-table-btn" onClick={acknowledgeTonight}>
              <FiCheckCircle size={13} aria-hidden="true" /> Mark Checked Tonight
            </button>
          </div>
        </div>
      )}

      {(!compact || previewReport) && (
        <div className="ab-cust-metrics" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}>
          <div>
            <small>Today&apos;s Sales ({summary.todayOrderCount} orders)</small>
            <strong className="tnum">{formatMoney(summary.todaySales)}</strong>
          </div>
          <div>
            <small>Verified Collected</small>
            <strong className="tnum" style={{ color: '#0e7a52' }}>{formatMoney(summary.todayVerified)}</strong>
          </div>
          <div>
            <small>Pending Digital Proofs</small>
            <strong className="tnum" style={{ color: summary.pendingDigitalCount > 0 ? '#b42318' : undefined }}>
              {summary.pendingDigitalCount} ({formatMoney(summary.pendingDigitalTotal)})
            </strong>
          </div>
          <div>
            <small>Unremitted COD Cash</small>
            <strong className="tnum" style={{ color: summary.unremittedCodCount > 0 ? '#b42318' : undefined }}>
              {summary.unremittedCodCount} ({formatMoney(summary.unremittedCodTotal)})
            </strong>
          </div>
        </div>
      )}

      {acknowledgedToday && (
        <p className="mgmt-sub" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 5, color: '#0e7a52' }}>
          <FiCheckCircle size={13} aria-hidden="true" /> Tonight&apos;s 10:00 PM closing check acknowledged ({todayStr}).
        </p>
      )}
      {!hasPendingChecks && (
        <p className="mgmt-sub" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <PesoIcon size={13} aria-hidden="true" /> All digital payments and COD remittances are reconciled for today.
        </p>
      )}
    </section>
  );
}
