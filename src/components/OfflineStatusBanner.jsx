import { useEffect, useRef, useState } from 'react';
import { FiCheckCircle, FiCloudOff, FiRefreshCw, FiWifi } from 'react-icons/fi';
import {
  detectEffectiveOnlineStatus,
  getPendingOutboxCount
} from '../services/offlineOutbox.js';

export default function OfflineStatusBanner({
  online,
  degraded = false,
  backendError = '',
  onOnlineChange,
  onReconnectSync,
  compact = false
}) {
  const [pendingCount, setPendingCount] = useState(() => getPendingOutboxCount());
  const [syncing, setSyncing] = useState(false);
  const [lastSyncNote, setLastSyncNote] = useState('');
  const prevOnlineRef = useRef(online);

  useEffect(() => {
    const syncOutboxCount = () => setPendingCount(getPendingOutboxCount());
    window.addEventListener('aquabest-outbox-updated', syncOutboxCount);
    window.addEventListener('storage', syncOutboxCount);
    return () => {
      window.removeEventListener('aquabest-outbox-updated', syncOutboxCount);
      window.removeEventListener('storage', syncOutboxCount);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const probe = async () => {
      const status = await detectEffectiveOnlineStatus();
      if (!active) return;
      onOnlineChange?.(status.online);
    };

    const handleOnline = () => {
      probe();
    };
    const handleOffline = () => {
      onOnlineChange?.(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    probe();
    const interval = setInterval(probe, 15000);
    return () => {
      active = false;
      clearInterval(interval);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [onOnlineChange]);

  // Auto-flush Offline Outbox the moment connectivity returns
  useEffect(() => {
    const wasOffline = prevOnlineRef.current === false;
    prevOnlineRef.current = online;
    const pending = getPendingOutboxCount();
    if (online && (wasOffline || pending > 0) && onReconnectSync && !syncing) {
      let cancelled = false;
      setSyncing(true);
      Promise.resolve(onReconnectSync())
        .then((result) => {
          if (cancelled) return;
          setPendingCount(getPendingOutboxCount());
          if (result && result.syncedCount > 0) {
            setLastSyncNote(`Auto-merged ${result.syncedCount} offline task(s)`);
            setTimeout(() => setLastSyncNote(''), 6000);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setSyncing(false);
        });
      return () => {
        cancelled = true;
      };
    }
    return undefined;
  }, [online, onReconnectSync, syncing]);

  if (!online) {
    return (
      <div className="ab-connectivity-banner is-offline" role="status" aria-live="polite">
        <div className="ab-connectivity-main">
          <FiCloudOff aria-hidden="true" />
          <div>
            <strong>Offline Mode — My Tasks Only</strong>
            {!compact && (
              <small>
                Shared Queues are read-only to prevent double-claims. Complete your claimed My Tasks —{' '}
                {pendingCount > 0
                  ? `${pendingCount} completion(s) queued for auto-merge on reconnect.`
                  : 'updates will auto-sync on reconnect.'}
              </small>
            )}
          </div>
        </div>
        {pendingCount > 0 && <span className="ab-outbox-badge">{pendingCount} queued</span>}
      </div>
    );
  }

  if (syncing) {
    return (
      <div className="ab-connectivity-banner is-syncing" role="status" aria-live="polite">
        <div className="ab-connectivity-main">
          <FiRefreshCw className="ab-spin" aria-hidden="true" />
          <div>
            <strong>Reconnected — Syncing {pendingCount || 1} offline task(s)…</strong>
          </div>
        </div>
      </div>
    );
  }

  if (degraded || backendError) {
    return (
      <div className="ab-connectivity-banner is-offline" role="alert" aria-live="polite">
        <div className="ab-connectivity-main">
          <FiCloudOff aria-hidden="true" />
          <div>
            <strong>Sync Incomplete — Action Needed</strong>
            {!compact && <small>Some station records could not be synchronized. Retry when the connection stabilizes.</small>}
          </div>
        </div>
        {onReconnectSync && (
          <button type="button" className="ab-sync-now-btn" onClick={() => onReconnectSync?.()}>
            Retry
          </button>
        )}
      </div>
    );
  }

  // A healthy connection is the normal state, so keep the workspace clear.
  // Show queued tasks or the completion message outside of active sync.
  if (syncing || (!lastSyncNote && pendingCount === 0)) return null;

  return (
    <div className="ab-connectivity-banner is-online" role="status" aria-live="polite">
      <div className="ab-connectivity-main">
        {lastSyncNote ? <FiCheckCircle aria-hidden="true" /> : <FiWifi aria-hidden="true" />}
        <strong>
          {lastSyncNote
            ? lastSyncNote
            : `${pendingCount} offline task(s) waiting to sync`}
        </strong>
      </div>
      {pendingCount > 0 && (
        <button
          type="button"
          className="ab-sync-now-btn"
          onClick={() => onReconnectSync?.()}
        >
          Sync {pendingCount} pending
        </button>
      )}
    </div>
  );
}
