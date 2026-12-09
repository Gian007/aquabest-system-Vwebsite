import { FiAlertTriangle, FiCheckCircle, FiClock, FiInfo, FiRefreshCw, FiWifiOff } from 'react-icons/fi';
import './roleUiPrimitives.css';

const SYNC_META = {
  saved: {
    icon: FiCheckCircle,
    label: 'Saved to server',
    tone: 'is-saved',
    role: 'status'
  },
  pending: {
    icon: FiClock,
    label: 'Pending server confirmation',
    tone: 'is-pending',
    role: 'status'
  },
  offline: {
    icon: FiWifiOff,
    label: 'Queued locally (offline)',
    tone: 'is-offline',
    role: 'status'
  },
  failed: {
    icon: FiAlertTriangle,
    label: 'Not saved — retry required',
    tone: 'is-failed',
    role: 'alert'
  }
};

/**
 * Presentational server-acknowledgment badge/banner ready for Codex's I06/I08/I09 contracts.
 * Distinguishes saved, pending, offline-queued, and failed states without fabricating success.
 */
export function SyncStatusBadge({ status = 'pending', message = '', onRetry = null, retrying = false }) {
  const meta = SYNC_META[status] || SYNC_META.pending;
  const Icon = meta.icon;
  return (
    <div className={`ab-sync-badge ${meta.tone}`} role={meta.role} aria-live={meta.role === 'alert' ? 'assertive' : 'polite'}>
      <Icon size={15} aria-hidden="true" className="ab-sync-badge-icon" />
      <span className="ab-sync-badge-copy">
        <strong>{meta.label}</strong>
        {message ? <small>{message}</small> : null}
      </span>
      {status === 'failed' && typeof onRetry === 'function' && (
        <button type="button" className="ab-sync-retry-btn" onClick={onRetry} disabled={retrying}>
          <FiRefreshCw size={13} aria-hidden="true" />
          <span>{retrying ? 'Retrying…' : 'Retry'}</span>
        </button>
      )}
    </div>
  );
}

/**
 * Concise contextual role guidance strip (I11 / FEATURE_COMPLETENESS_MATRIX).
 * Intended for checkout, Staff count/COD handover, Manager verification, and Owner settings.
 */
export function RoleGuidanceCallout({ title, children, tone = 'info' }) {
  const Icon = tone === 'warn' ? FiAlertTriangle : FiInfo;
  return (
    <aside className={`ab-role-guidance is-${tone}`} aria-label={title || 'Operational guidance'}>
      <Icon size={16} aria-hidden="true" className="ab-role-guidance-icon" />
      <div className="ab-role-guidance-body">
        {title ? <strong>{title}</strong> : null}
        <div>{children}</div>
      </div>
    </aside>
  );
}

/**
 * Distinct accessible state panel for empty, loading, partial-data, and error states.
 */
export function OperationalStateCard({
  variant = 'empty',
  title,
  description,
  actionLabel = '',
  onAction = null
}) {
  const isError = variant === 'error';
  const Icon = isError ? FiAlertTriangle : variant === 'loading' ? FiClock : FiInfo;
  return (
    <div className={`ab-state-card is-${variant}`} role={isError ? 'alert' : 'status'}>
      <Icon size={20} aria-hidden="true" className="ab-state-card-icon" />
      <div className="ab-state-card-copy">
        <strong>{title}</strong>
        {description ? <p>{description}</p> : null}
      </div>
      {actionLabel && typeof onAction === 'function' && (
        <button type="button" className="ab-state-card-btn" onClick={onAction}>
          {actionLabel}
        </button>
      )}
    </div>
  );
}
