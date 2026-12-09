import { useEffect, useRef, useState } from 'react';
import { FiArrowRight, FiBell, FiCheckCircle, FiCheckSquare, FiInbox, FiX } from 'react-icons/fi';
import { BusinessAccountDialog } from '../components/PersonalAccountSettings.jsx';
import ProfileAvatar from '../components/ProfileAvatar.jsx';
import ThemeToggle from '../components/ThemeToggle.jsx';

// Shared header actions with floating pop-up notification panel for Owner/Admin, Manager, and Staff.
export default function ManagementHeaderActions({
  name,
  roleLabel,
  account,
  onProfileUpdated,
  unreadCount = 0,
  onNotifications,
  notices,
  popupOpen = false,
  onTogglePopup,
  onClosePopup,
  onNavigate,
  onMarkRead,
  onMarkAllRead,
  onOpenAll
}) {
  const wrapRef = useRef(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const useBuiltInPopup = Array.isArray(notices) && typeof onTogglePopup === 'function';

  useEffect(() => {
    if (!useBuiltInPopup || !popupOpen) return undefined;
    const onOutside = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        onClosePopup?.();
      }
    };
    const onKey = (e) => {
      if (e.key === 'Escape') onClosePopup?.();
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [useBuiltInPopup, popupOpen, onClosePopup]);

  const handleBellClick = () => {
    if (useBuiltInPopup) onTogglePopup();
    else onNotifications?.();
  };

  return (
    <div className="mgmt-header-actions" ref={wrapRef}>
      {account ? (
        <button type="button" className="mgmt-role-chip ab-account-header" aria-label="My Account"
          title={account.profile?.name || name} onClick={() => setAccountOpen(true)}>
          <ProfileAvatar name={account.profile?.name || name} src={account.avatarUrl} />
          <span className="mgmt-role-chip-label">{roleLabel || name}</span>
        </button>
      ) : (
        <div className="mgmt-role-chip"><span className="mgmt-role-chip-label">{roleLabel || name}</span></div>
      )}
      {accountOpen && <BusinessAccountDialog account={account} onProfileUpdated={onProfileUpdated} onClose={() => setAccountOpen(false)} />}
      <ThemeToggle className="mgmt-icobtn" />
      <div className="mgmt-notif-anchor">
        <button
          type="button"
          className={'mgmt-icobtn' + (popupOpen ? ' active' : '')}
          aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'}
          aria-expanded={useBuiltInPopup ? popupOpen : undefined}
          aria-haspopup={useBuiltInPopup ? 'dialog' : undefined}
          title="Notifications"
          onClick={handleBellClick}
        >
          <FiBell />
          {unreadCount > 0 && (
            <span className="mgmt-icobtn-badge" aria-hidden="true">
              {unreadCount > 9 ? '9+' : unreadCount}
            </span>
          )}
        </button>

        {useBuiltInPopup && popupOpen && (
          <div className="mgmt-notif-popover" role="dialog" aria-label="Notifications">
            <div className="mgmt-notif-pop-head">
              <div className="mgmt-notif-pop-title">
                <strong>Notifications</strong>
                {unreadCount > 0 && <span className="mgmt-notif-pop-count">{unreadCount}</span>}
              </div>
              <button type="button" className="mgmt-notif-pop-close" aria-label="Close notifications" onClick={() => onClosePopup?.()}>
                <FiX />
              </button>
            </div>

            <div className="mgmt-notif-pop-list">
              {notices.length ? (
                notices.slice(0, 20).map((n) => {
                  const Icon = n.icon || FiBell;
                  return (
                    <div key={n.id} className={'mgmt-notif-pop-item ' + (n.read ? 'is-read' : 'is-unread')}>
                      <span className="mgmt-notif-pop-icon" aria-hidden="true"><Icon size={15} /></span>
                      <div className="mgmt-notif-pop-body">
                        <strong className="ab-order-title">{n.title}</strong>
                        <p>{n.description}</p>
                        <button
                          type="button"
                          className="mgmt-notif-pop-link"
                          onClick={() => {
                            onMarkRead?.(n.id);
                            onClosePopup?.();
                            onNavigate?.(n.target);
                          }}
                        >
                          View <FiArrowRight />
                        </button>
                      </div>
                      {!n.read && (
                        <button
                          type="button"
                          className="mgmt-notif-pop-mark"
                          aria-label={`Mark ${n.title} as read`}
                          title="Mark read"
                          onClick={() => onMarkRead?.(n.id)}
                        >
                          <FiCheckCircle size={15} />
                        </button>
                      )}
                    </div>
                  );
                })
              ) : (
                <div className="mgmt-notif-pop-empty">
                  <FiInbox size={22} aria-hidden="true" />
                  <span>All caught up! No urgent alerts right now.</span>
                </div>
              )}
            </div>

            <div className="mgmt-notif-pop-footer">
              <button
                type="button"
                onClick={() => {
                  onClosePopup?.();
                  onOpenAll?.();
                }}
              >
                See all
              </button>
              <button
                type="button"
                disabled={!unreadCount}
                onClick={() => onMarkAllRead?.()}
              >
                <FiCheckSquare /> Mark all read
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
