import { useMemo, useState } from 'react';
import { FiBell, FiClipboard, FiDroplet, FiPackage, FiCheck, FiCheckCircle, FiArrowRight, FiInbox, FiMessageSquare } from 'react-icons/fi';
import { formatOrderTitle, resolveProduct } from '../data/managerDemo.js';

export default function ManagementNotifications({
  isStaff,
  isOwner = false,
  currentUserId,
  orders = [],
  stock = [],
  rolloverAlerts = [],
  chatNotifications = [],
  onMarkNotificationRead,
  onNavigate
}) {
  const [readIds, setReadIds] = useState([]);
  const [filter, setFilter] = useState('unread');

  const notices = useMemo(() => {
    const list = [];
    if (isStaff) {
      orders
        .filter((o) => o.assignedUserId === currentUserId && ['Confirmed', 'Preparing'].includes(o.status))
        .forEach((o) => {
          list.push({
            id: 'refill-' + o.id,
            category: 'Refill',
            title: o.status === 'Preparing' ? 'Refill in progress' : 'Refill task assigned',
            description: `${formatOrderTitle(o.customer, o.id)}${o.gallonLabel ? ` · ${o.gallonLabel}` : ''} · ${(o.items || []).reduce((n, i) => n + i.quantity, 0)} container(s)`,
            target: 'queue',
            icon: FiDroplet,
          });
        });
      orders
        .filter((o) => o.assignedUserId === currentUserId && o.status === 'Ready')
        .forEach((o) => {
          list.push({
            id: 'ready-' + o.id,
            category: 'Orders',
            title: 'Order ready for handover',
            description: `${formatOrderTitle(o.customer, o.id)} · Preparation completed`,
            target: 'orders',
            icon: FiClipboard,
          });
        });
    } else {
      if (!isOwner) {
        (Array.isArray(rolloverAlerts) ? rolloverAlerts : [])
          .filter((a) => a.alertStatus === 'notified_pending_queue')
          .forEach((a) => {
            list.push({
              id: 'rollover-' + a.orderRef,
              category: 'Rollover Queue',
              title: 'Admin flagged unfinished order for queueing',
              description: `${formatOrderTitle(a.customer, a.orderRef)}${a.gallonLabel ? ` · ${a.gallonLabel}` : ''}${a.daysOverdue > 0 ? ` · Carried over ${a.daysOverdue}d` : ''} · Requested by ${a.actorName || 'Admin'}`,
              target: 'queue',
              icon: FiBell,
            });
          });
      }
      orders
        .filter((o) => o.source === 'Online' && o.status === 'Pending Confirmation')
        .forEach((o) => {
          list.push({
            id: 'pending-' + o.id,
            category: 'Orders',
            title: 'Online order needs confirmation',
            description: `${formatOrderTitle(o.customer, o.id)}${o.gallonLabel ? ` · ${o.gallonLabel}` : ''} · Review order details`,
            target: 'orders',
            icon: FiClipboard,
          });
        });
      orders
        .filter((o) => o.status === 'Ready' && o.service !== 'Walk-in')
        .forEach((o) => {
          list.push({
            id: 'dispatch-' + o.id,
            category: 'Delivery',
            title: 'Order ready for dispatch',
            description: `${formatOrderTitle(o.customer, o.id)} · Assign or review delivery`,
            target: 'queue',
            icon: FiDroplet,
          });
        });
    }

    stock
      .filter((s) => s.quantity < s.minimum)
      .forEach((s) => {
        const product = resolveProduct(s.id);
        const label = product ? `${product.label} (${product.shape})` : s.id;
        list.push({
          id: 'stock-' + s.id,
          category: 'Inventory',
          title: 'Low bottle stock',
          description: `${label} · ${s.quantity} remaining (minimum ${s.minimum})`,
          target: 'inventory',
          icon: FiPackage,
        });
      });

    (Array.isArray(chatNotifications) ? chatNotifications : []).forEach((notice) => {
      list.push({
        id: notice.id,
        category: 'Customer Messages',
        title: notice.title || 'Customer sent a message',
        description: notice.message || '',
        target: 'orders',
        icon: FiMessageSquare,
        serverRead: Boolean(notice.read)
      });
    });

    return list.map((notice) => ({ ...notice, recipientUserId: currentUserId })).filter((notice) => notice.recipientUserId === currentUserId);
  }, [isStaff, isOwner, currentUserId, orders, stock, rolloverAlerts, chatNotifications]);

  const isRead = (notice) => notice.serverRead || readIds.includes(notice.id);
  const unread = notices.filter((n) => !isRead(n)).length;
  const visible = filter === 'unread' ? notices.filter((n) => !isRead(n)) : notices;
  const read = (id) => {
    setReadIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    onMarkNotificationRead?.(id);
  };

  return (
    <section className="mgmt-notification-page">
      <div className="mgmt-heading">
        <div className="overline">Activity Center</div>
        <h1>Notifications</h1>
        <p>{isStaff ? 'Your refill tasks and stock alerts.' : 'Order requests, dispatch reminders and inventory alerts.'}</p>
      </div>
      <div className="mgmt-notification-toolbar">
        <div className="mgmt-notification-tabs" role="group" aria-label="Notification filter">
          <button type="button" className={filter === 'unread' ? 'active' : ''} aria-pressed={filter === 'unread'} onClick={() => setFilter('unread')}>
            Unread <span>{unread}</span>
          </button>
          <button type="button" className={filter === 'all' ? 'active' : ''} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
            All <span>{notices.length}</span>
          </button>
        </div>
        <button
          type="button"
          className="mgmt-notification-markall"
          disabled={!unread}
          onClick={() => notices.filter((n) => !isRead(n)).forEach((n) => read(n.id))}
        >
          <FiCheckCircle /> Mark all read
        </button>
      </div>
      {visible.length === 0 ? (
        <div className="mgmt-notification-empty">
          <FiInbox size={32} />
          <h2>{filter === 'unread' ? 'All caught up!' : 'No notifications yet'}</h2>
          <p>{filter === 'unread' ? 'No unread alerts. Switch to All to review previous notifications.' : 'New alerts will appear here as orders and stock change.'}</p>
        </div>
      ) : (
        <div className="mgmt-notification-list">
          {visible.map((n) => {
            const Icon = n.icon;
            const seen = isRead(n);
            return (
              <article className={'mgmt-notification-card ' + (seen ? 'is-read' : '')} key={n.id}>
                <div className="mgmt-notification-icon"><Icon /></div>
                <div className="mgmt-notification-content">
                  <div className="mgmt-notification-kicker">
                    <span>{n.category}</span>
                    {!seen && <span className="mgmt-unread-dot" aria-label="Unread" />}
                  </div>
                  <h2>{n.title}</h2>
                  <p>{n.description}</p>
                  <div className="mgmt-notification-actions">
                    <button type="button" className="mgmt-notification-open" onClick={() => { read(n.id); onNavigate(n.target); }}>
                      View details <FiArrowRight />
                    </button>
                    {!seen && (
                      <button type="button" className="mgmt-notification-read" onClick={() => read(n.id)}>
                        <FiCheck /> Mark read
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
      <p className="mgmt-demo"><FiBell /> Notifications update directly from active AquaBest orders and container stock thresholds.</p>
    </section>
  );
}
