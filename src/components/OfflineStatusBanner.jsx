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
  compact = false,
  outboxEnabled = true
}) {
  const [pendingCount, setPendingCount] = useState(() => outboxEnabled ? getPendingOutboxCount() : 0);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncNote, setLastSyncNote] = useState('');
  const prevOnlineRef = useRef(online);
  const syncInFlightRef = useRef(false);
  const onReconnectSyncRef = useRef(onReconnectSync);
  useEffect(() => {
    onReconnectSyncRef.current = onReconnectSync;
  }, [onReconnectSync]);

  useEffect(() => {
    const syncOutboxCount = () => setPendingCount(outboxEnabled ? getPendingOutboxCount() : 0);
    window.addEventListener('aquabest-outbox-updated', syncOutboxCount);
    window.addEventListener('storage', syncOutboxCount);
    return () => {
      window.removeEventListener('aquabest-outbox-updated', syncOutboxCount);
      window.removeEventListener('storage', syncOutboxCount);
    };
  }, [outboxEnabled]);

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
    const pending = outboxEnabled ? getPendingOutboxCount() : 0;
    if (online && outboxEnabled && (wasOffline || pending > 0) && onReconnectSyncRef.current && !syncInFlightRef.current) {
      syncInFlightRef.current = true;
      setSyncing(true);
      Promise.resolve().then(() => onReconnectSyncRef.current?.())
        .then((result) => {
          setPendingCount(outboxEnabled ? getPendingOutboxCount() : 0);
          if (result?.failedCount > 0) {
            setLastSyncNote(`${result.failedCount} task(s) could not sync. Check the staff sign-in and task assignment, then retry.`);
          }
          if (result && result.syncedCount > 0) {
            setLastSyncNote(`Auto-merged ${result.syncedCount} offline task(s)`);
            setTimeout(() => setLastSyncNote(''), 6000);
          }
        })
        .catch(() => {
          setPendingCount(outboxEnabled ? getPendingOutboxCount() : 0);
          setLastSyncNote('Some offline tasks could not sync. Check the staff sign-in and retry.');
        })
        .finally(() => {
          syncInFlightRef.current = false;
          setSyncing(false);
        });
    }
    return undefined;
  }, [online, outboxEnabled]);

  if (!online) {
    return (
      <div className="ab-connectivity-banner is-offline" role="status" aria-live="polite">
        <div className="ab-connectivity-main">
          <FiCloudOff aria-hidden="true" />
          <div>
            <strong>{outboxEnabled ? 'Offline Mode — My Tasks Only' : 'Connection unavailable'}</strong>
            {!compact && (
              <small>
                {outboxEnabled
                  ? <>Shared Queues are read-only to prevent double-claims. Complete your claimed My Tasks — {pendingCount > 0
                    ? `${pendingCount} completion(s) queued for auto-merge on reconnect.`
                    : 'updates will auto-sync on reconnect.'}</>
                  : 'Shared workspace updates will resume when the connection returns.'}
              </small>
            )}
          </div>
        </div>
        {outboxEnabled && pendingCount > 0 && <span className="ab-outbox-badge">{pendingCount} queued</span>}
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
