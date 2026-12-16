import { Fragment, useEffect, useMemo, useState } from 'react';
import { FiAlertCircle, FiArrowRight, FiBell, FiCalendar, FiCamera, FiCheckCircle, FiClipboard, FiClock, FiDroplet, FiFileText, FiMapPin, FiMessageSquare, FiPackage, FiSearch, FiTruck, FiUsers, FiChevronDown, FiCheck, FiFilter, FiX, FiXCircle } from 'react-icons/fi';
import PesoIcon from '../components/PesoIcon.jsx';
import OrderMetaStrip from '../components/OrderMetaStrip.jsx';
import DailySummaryReminderCard from '../components/DailySummaryReminderCard.jsx';
import OrderChatDrawer from '../components/OrderChatDrawer.jsx';
import { formatMoney, formatOrderTitle, formatShortTimestamp, orderSummary } from '../data/managerDemo.js';
import { STAFF_DEMO_KEYS } from '../services/staffDemoAdapter.js';
import { managementDataAdapter } from '../services/managementDataAdapter.js';
import { getManagerChatAttentionMap, subscribeOrderChat } from '../services/orderChatService.js';
import {
  fetchBottleCollectionTasks,
  isActiveCollectionQueueTask,
  loadBottleCollectionTasks,
  subscribeBottleCollection,
  verifyBottleCollectionReturn
} from '../services/bottleCollectionService.js';
import { saveLocalProof } from './staffProofStorage.js';
import { formatPaymentMethodLabel } from '../components/PaymentMethodIcons.jsx';
import OrderLocationMapModal from '../components/OrderLocationMapModal.jsx';
import DigitalReceiptModal from '../components/DigitalReceiptModal.jsx';
import UnifiedOrderDetailModal from '../components/UnifiedOrderDetailModal.jsx';
import ProfileAvatar from '../components/ProfileAvatar.jsx';
import { isDigitalPaymentMethod } from '../services/paymentConfigService.js';
import { isInstantWalkInOrder, isWalkInOrder } from '../utils/orderOrigin.js';
import {
  acknowledgeRolloverAlert,
  fetchRolloverAlerts,
  getRolloverAlertForOrder,
  loadRolloverAlerts,
  notifyManagerToQueue,
  subscribeRolloverAlerts
} from '../services/rolloverAlertService.js';
import {
  CANCEL_DELIVERY_REASONS,
  DEFAULT_CANCEL_REASON,
  buildCancellationNote,
  buildDailyRiderTally,
  collectUnfinishedRolloverItems,
  extractPreferredDeliveryDate,
  getCarryOverAgeDays,
  getExactCodAmount,
  getOrderRef,
  isActiveOperationalOrder,
  isActiveQueueOrder,
  isFutureScheduledOrder,
  isOrderCancelled,
  isUnfinishedCarriedOverOrder,
  unifiedStatusToStaffStage
} from '../utils/orderStatusWorkflow.js';
import './managerControl.css';
import './staffOperations.css';
import { isOrderPendingManagerVerification } from '../services/orderVerificationService.js';
import './managerSimplified.css';
import './desktopEnterprise.css';
import { buildWelcomeGreeting } from '../utils/portalLabels.js';
import { sortOperationalQueueWithRushFairness } from '../utils/rushQueuePriority.js';
import {
  loadDeliveryFeeConfig,
  loadLocalDeliveryFeeConfig,
  setManagerRushAvailability,
  subscribeDeliveryFeeConfig
} from '../services/deliveryFeeService.js';

// Unified Manager Workspace (consolidates Dashboard, Operations Queue, Trips & Pickups, Staff Monitoring, and Cash Remittance).
const REMIT_KEY = 'aquabest-manager-remittance-v2';
const readList = (key) => {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};
const readObj = (key) => {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
};
const writeJson = (key, data) => {
  try {
    localStorage.setItem(key, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
};
const dateLabel = () => new Date().toLocaleString('en-PH');
const quantity = (o) => Number(o.quantity) || ((o.items || []).reduce((n, x) => n + (Number(x.quantity) || 0), 0));
const STATUS = {
  waiting: 'Awaiting Confirmation',
  collection: 'Pending Collection',
  collectionClaimed: 'Collecting',
  collectionTransit: 'Returning to Station',
  pending: 'Pending Preparation',
  refilling: 'Preparing',
  ready: 'Ready for Delivery',
  pickup: 'Ready for Pickup',
  delivery: 'Delivery Claimed',
  out: 'Out for Delivery',
  delivered: 'Delivered',
  picked: 'Picked Up',
  walkin_completed: 'Completed (Walk-in)',
  cancelled: 'Cancelled',
  failed: 'Needs Attention'
};
const roleLabelFor = (role) => ({
  owner: 'Admin',
  manager: 'Manager',
  staff: 'Staff',
  delivery: 'Staff (Delivery)'
})[String(role || '').trim().toLowerCase()] || 'Employee';
const group = (stage) =>
  stage === 'waiting'
    ? 'Waiting'
    : ['collection', 'collectionClaimed', 'collectionTransit'].includes(stage)
      ? 'Collection'
      : ['pending', 'refilling'].includes(stage)
        ? 'Refill'
        : ['ready', 'delivery', 'out'].includes(stage)
          ? 'Delivery'
          : stage === 'pickup'
            ? 'Pickup'
            : ['delivered', 'picked', 'walkin_completed'].includes(stage)
              ? 'Completed'
              : 'Issues';
const isFinished = (o) => ['delivered', 'picked', 'walkin_completed', 'cancelled'].includes(o.stage) || isOrderCancelled(o);
const fromManager = (o) => {
  const isCollectReturn = o.service === 'Collect & Return (Same Bottles)';
  const isPickup = o.service === 'Drop-off for Later Pickup' || o.service === 'Pickup';
  const cancelled = isOrderCancelled(o);
  const heldForManager = !cancelled && isOrderPendingManagerVerification(o);
  const stage = cancelled
    ? 'cancelled'
    : heldForManager || o.status === 'Pending Confirmation'
      ? 'waiting'
      : o.status === 'Confirmed'
        ? (isCollectReturn && !(Number(o.actualEmptiesCollected) > 0) ? 'collection' : 'pending')
        : o.status === 'Preparing'
          ? 'refilling'
          : o.status === 'Ready'
            ? (isPickup ? 'pickup' : 'ready')
            : o.status === 'Out for Delivery'
              ? 'out'
              : o.status === 'Delivered'
                ? 'delivered'
                : o.status === 'Completed'
                  ? (isInstantWalkInOrder(o) ? 'walkin_completed' : 'picked')
                  : 'pending';
  return {
    ...o,
    status: cancelled ? 'Cancelled' : o.status,
    sourceWorkspace: 'manager',
    collectionRequired: isCollectReturn,
    quantity: quantity(o),
    stage
  };
};
const matchesIsoDate = (raw, targetDate) => {
  if (!targetDate || targetDate === 'all') return true;
  const str = String(raw || '').trim();
  if (!str) return false;
  if (str.startsWith(targetDate)) return true;
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.toLocaleDateString('en-CA') === targetDate;
};
const dateNum = (val) => {
  const n = Date.parse(val || '');
  return Number.isFinite(n) ? n : 0;
};
const Metric = ({ label, value, Icon }) => (
  <div className="manager-control-metric">
    <div className="manager-control-metric-top">
      <span>{label}</span>
      <Icon />
    </div>
    <strong className="tnum">{value}</strong>
  </div>
);

export default function ManagerSimplified({
  page,
  go,
  orders = [],
  trips: workspaceTrips = [],
  stock = [],
  remittances = [],
  employees = [],
  onOpenOrder,
  onChangeOrder,
  onVerifyDigitalPayment,
  onFinishManagerRefill,
  onAcknowledgeRemittance,
  onRecordBottleReturnStockIn,
  onReorderToPos,
  onNotice,
  isOwner = false,
  displayName = '',
  readOnly = false
}) {
  const canEditOperations = !readOnly;
  const isApiMode = !managementDataAdapter.isDemo;
  const [staffOrders, setStaffOrders] = useState(() => (isApiMode ? [] : readList(STAFF_DEMO_KEYS.orders)));
  const [staffTrips, setStaffTrips] = useState(() => (isApiMode ? [] : readList(STAFF_DEMO_KEYS.trips)));
  const [remitLedger, setRemitLedger] = useState(() => readObj(REMIT_KEY));
  const [remitNotes, setRemitNotes] = useState({});
  const [remitCashInputs, setRemitCashInputs] = useState({});
  const [staffTask, setStaffTask] = useState('');
  const [confirmRefill, setConfirmRefill] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('All');
  const [queueCategoryOpen, setQueueCategoryOpen] = useState(false);
  const [queueFilterOpen, setQueueFilterOpen] = useState(false);
  const [queueStatus, setQueueStatus] = useState('all');
  const [queueSort, setQueueSort] = useState('oldest');
  const [person, setPerson] = useState('');
  const [history, setHistory] = useState(() => readList('aquabest-manager-refill-activity-v2'));
  const [savedCompletionEvents, setSavedCompletionEvents] = useState([]);
  const actor = isOwner ? 'Admin' : 'Manager';
  const [ownerAction, setOwnerAction] = useState(null);
  const [mapOrder, setMapOrder] = useState(null);
  const [ownerCollectionQty, setOwnerCollectionQty] = useState('');
  const [ownerCollectionCondition, setOwnerCollectionCondition] = useState('Good');
  const [ownerActionError, setOwnerActionError] = useState('');
  const [ownerDeliveryPhoto, setOwnerDeliveryPhoto] = useState(null);
  const [ownerDeliveryRemarks, setOwnerDeliveryRemarks] = useState('');
  const [ownerCancelReason, setOwnerCancelReason] = useState(DEFAULT_CANCEL_REASON);
  const [ownerCancelNote, setOwnerCancelNote] = useState('');
  const [ownerDeliverySaving, setOwnerDeliverySaving] = useState(false);
  const [receiptOrder, setReceiptOrder] = useState(null);
  const [chatOrder, setChatOrder] = useState(null);
  const [chatTick, setChatTick] = useState(0);
  const [todayStr] = useState(() => new Date().toLocaleDateString('en-CA'));
  const [tripsDate, setTripsDate] = useState(() => new Date().toLocaleDateString('en-CA'));
  const [bottleTasks, setBottleTasks] = useState(() => loadBottleCollectionTasks());
  const [bottleReturnQtys, setBottleReturnQtys] = useState({});
  const [bottleShortageNotes, setBottleShortageNotes] = useState({});
  const [verifyingBottleId, setVerifyingBottleId] = useState('');
  const [rolloverAlerts, setRolloverAlerts] = useState(() => loadRolloverAlerts());
  const [notifyingRolloverRef, setNotifyingRolloverRef] = useState('');

  useEffect(() => {
    if (page !== 'staff' || !isApiMode) {
      setSavedCompletionEvents([]);
      return undefined;
    }

    let active = true;
    const loadCompletionEvents = async () => {
      try {
        const logs = await managementDataAdapter.loadAuditLogs({ orders, employees });
        if (!active) return;
        const completions = (Array.isArray(logs) ? logs : [])
          .filter((entry) => entry.source === 'supabase' && entry.entityType === 'order' && /(?:refill|delivery|pickup|collection).*completed|completed.*(?:refill|delivery|pickup|collection)/i.test(entry.action || ''))
          .map((entry) => {
            const order = orders.find((item) => String(item.id) === String(entry.entityId));
            const detail = entry.details && typeof entry.details === 'object' ? entry.details : {};
            const action = /refill/i.test(entry.action) ? 'Preparation completed'
              : /delivery/i.test(entry.action) ? 'Delivery completed'
                : /pickup/i.test(entry.action) ? 'Pickup completed' : 'Collection completed';
            return {
              id: entry.id,
              orderId: entry.entityId,
              employee: String(entry.actorName || '').trim(),
              action,
              quantity: Number(detail.quantity || order?.quantity) || (order ? quantity(order) : 0),
              at: entry.createdAt || ''
            };
          });
        setSavedCompletionEvents(completions);
      } catch {
        if (active) setSavedCompletionEvents([]);
      }
    };

    loadCompletionEvents();
    const timer = window.setInterval(loadCompletionEvents, 30000);
    const onFocus = () => loadCompletionEvents();
    window.addEventListener('focus', onFocus);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [page, isApiMode, orders, employees]);

  useEffect(() => subscribeOrderChat(() => setChatTick((n) => n + 1)), []);
  useEffect(() => {
    let active = true;
    fetchRolloverAlerts().then((rows) => {
      if (active) setRolloverAlerts(rows);
    });
    const unsub = subscribeRolloverAlerts(() => {
      if (active) setRolloverAlerts(loadRolloverAlerts());
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);
  useEffect(() => {
    let active = true;
    fetchBottleCollectionTasks().then((rows) => {
      if (active) setBottleTasks(rows);
    });
    const unsub = subscribeBottleCollection(() => {
      if (active) setBottleTasks(loadBottleCollectionTasks());
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const handleManagerVerifyBottleReturn = async (task) => {
    if (!task || verifyingBottleId) return;
    const rawQty = bottleReturnQtys[task.id] !== undefined ? bottleReturnQtys[task.id] : String(task.remainingQty);
    setVerifyingBottleId(task.id);
    try {
      const res = await verifyBottleCollectionReturn({
        taskId: task.id,
        returnedQty: Number(rawQty),
        shortageNote: bottleShortageNotes[task.id] || '',
        verifiedBy: actor,
        onStockIn: onRecordBottleReturnStockIn
      });
      setBottleTasks(loadBottleCollectionTasks());
      onNotice?.(
        res.duplicatePrevented
          ? 'Return already verified — duplicate stock-in prevented.'
          : res.shortageNotice ||
              `Verified ${rawQty} returned bottle(s) for ${task.customerName} and stocked into inventory.`
      );
    } catch (err) {
      onNotice?.(err?.message || 'Could not verify bottle return.');
    } finally {
      setVerifyingBottleId('');
    }
  };

  const handleAdminNotifyManagerRollover = async (item) => {
    if (!item || notifyingRolloverRef) return;
    const ref = item.orderRef || getOrderRef(item);
    setNotifyingRolloverRef(ref);
    try {
      const res = await notifyManagerToQueue({
        orderId: item.id,
        orderRef: ref,
        customer: item.customer,
        gallonLabel: item.gallonLabel,
        service: item.service,
        status: item.status,
        orderDate: item.orderDate,
        daysOverdue: item.daysOverdue,
        actorName: actor
      });
      setRolloverAlerts(loadRolloverAlerts());
      onNotice?.(
        res.alreadyNotified
          ? `Manager was already notified about ${ref} — waiting for queue action.`
          : `Manager notified to queue unfinished order ${ref} (${item.customer}).`
      );
    } catch (err) {
      onNotice?.(err?.message || 'Could not notify Manager.');
    } finally {
      setNotifyingRolloverRef('');
    }
  };

  const handleManagerAcknowledgeRollover = async (item) => {
    const ref = item.orderRef || getOrderRef(item);
    await acknowledgeRolloverAlert({ orderRef: ref, actorName: actor, markQueued: true });
    setRolloverAlerts(loadRolloverAlerts());
    onNotice?.(`Marked ${ref} (${item.customer}) as queued for today's operations.`);
    if (item.rawOrder) {
      openOrder(item.rawOrder);
    } else {
      go('queue');
    }
  };

  const refresh = () => {
    if (isApiMode) return;
    setStaffOrders(readList(STAFF_DEMO_KEYS.orders));
    setStaffTrips(readList(STAFF_DEMO_KEYS.trips));
    setRemitLedger(readObj(REMIT_KEY));
  };

  useEffect(() => {
    if (isApiMode) return undefined;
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
  }, [isApiMode]);

  // In API Mode, central backend orders are the single source of truth across all devices.
  // In Demo Mode, merge non-walk-in Manager orders with browser-local Staff queue.
  const allOpsOrders = useMemo(() => {
    if (isApiMode) {
      const localById = new Map(staffOrders.map((o) => [o.id, o]));
      return orders
        .filter((o) => !isInstantWalkInOrder(o))
        .slice(0, 120)
        .map((o) => {
          const base = fromManager(o);
          const local = localById.get(o.id);
          return local
            ? {
                ...base,
                collectedQty: local.collectedQty ?? base.collectedQty,
                deliveredQty: local.deliveredQty ?? base.deliveredQty,
                cashCollected: local.cashCollected ?? base.cashCollected,
                podRecorded: local.podRecorded ?? base.podRecorded,
                proofStorage: local.proofStorage ?? base.proofStorage
              }
            : base;
        });
    }
    const staffMapped = staffOrders
      .filter((o) => isActiveQueueOrder(o))
      .map((o) => ({ ...o, sourceWorkspace: 'staff' }));
    const staffIds = new Set(staffMapped.map((o) => o.id));
    const managerMapped = orders
      .filter((o) => isActiveQueueOrder(o) && !staffIds.has(o.id))
      .slice(0, 60)
      .map(fromManager);
    return [...staffMapped, ...managerMapped];
  }, [staffOrders, orders, isApiMode]);

  // Strict Queue vs. History separation: Operations Queue ONLY includes active/in-progress orders (never Delivered/Completed/Cancelled)
  const queue = useMemo(
    () => allOpsOrders.filter((o) => isActiveOperationalOrder(o)),
    [allOpsOrders]
  );
  const scheduledFutureQueue = useMemo(
    () => queue.filter((o) => isFutureScheduledOrder(o, todayStr)),
    [queue, todayStr]
  );
  const [rushPolicy, setRushPolicy] = useState(() => loadLocalDeliveryFeeConfig());
  const [rushToggleBusy, setRushToggleBusy] = useState(false);
  useEffect(() => {
    let active = true;
    loadDeliveryFeeConfig().then((cfg) => {
      if (active && cfg) setRushPolicy(cfg);
    });
    const unsub = subscribeDeliveryFeeConfig((cfg) => {
      if (active && cfg) setRushPolicy(cfg);
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const todayActiveQueue = useMemo(
    () =>
      sortOperationalQueueWithRushFairness(
        queue.filter((o) => !isFutureScheduledOrder(o, todayStr)),
        { standardDirection: 'oldest' }
      ),
    [queue, todayStr]
  );

  const selectedTask = allOpsOrders.find((o) => o.id === staffTask);
  const pending = todayActiveQueue;
  const issues = allOpsOrders.filter((o) => !isOrderCancelled(o) && (o.stage === 'failed' || o.issueReason || o.issue));

  const chatAttentionMap = useMemo(() => {
    void chatTick;
    return getManagerChatAttentionMap(queue);
  }, [queue, chatTick]);

  const unfinishedRolloverItems = useMemo(
    () => collectUnfinishedRolloverItems({ orders: allOpsOrders, trips: workspaceTrips, todayStr }),
    [allOpsOrders, workspaceTrips, todayStr]
  );

  const renderRolloverPanel = () => {
    if (!unfinishedRolloverItems.length) return null;
    return (
      <section className="manager-control-panel" aria-label="Unfinished End-of-Day Carried-Over Tasks" style={{ marginBottom: 14 }}>
        <div className="manager-control-order-head" style={{ flexWrap: 'wrap', gap: 8 }}>
          <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 14, color: 'var(--a-navy)' }}>
            <FiClock size={15} aria-hidden="true" />
            Unfinished / Carried-Over Tasks ({unfinishedRolloverItems.length})
          </strong>
          <span className="manager-control-tag danger">End-of-Day Rollover</span>
        </div>
        <p className="manager-control-help" style={{ margin: '0 0 8px' }}>
          Open orders or incomplete trip stops from previous days stay visible here until queued, completed, or cancelled.
        </p>
        <div style={{ display: 'grid', gap: 8 }}>
          {unfinishedRolloverItems.map((item) => {
            const alert = getRolloverAlertForOrder(rolloverAlerts, item.orderRef);
            const isNotified = alert?.alertStatus === 'notified_pending_queue';
            const isQueuedAck = alert?.alertStatus === 'queued';
            return (
              <div
                key={item.orderRef}
                style={{
                  padding: '10px 12px',
                  borderRadius: 12,
                  border: '1px solid var(--a-line, #d9e2ec)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  flexWrap: 'wrap'
                }}
              >
                <div style={{ minWidth: 0, flex: '1 1 240px', display: 'grid', gap: 3 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <strong className="ab-order-title">{formatOrderTitle(item.customer, item.orderRef)}</strong>
                    {item.gallonLabel && <span className="gallon-tag">{item.gallonLabel}</span>}
                    <span className="mgmt-pill warn">
                      {item.daysOverdue > 0
                        ? `Carried over · ${item.daysOverdue}d ago (${item.orderDate})`
                        : item.status}
                    </span>
                    {isNotified && (
                      <span className="mgmt-pill" title={`Notified ${formatShortTimestamp(alert.notifiedAt)}`}>
                        Manager Notified · Needs Queueing
                      </span>
                    )}
                    {isQueuedAck && (
                      <span className="mgmt-pill ok">Queued for Action</span>
                    )}
                  </div>
                  <small className="mgmt-sub">
                    {item.service} · Status: <strong>{item.status}</strong>
                    {item.assigned ? ` · ${item.assigned}` : ''}
                    {item.address ? ` · ${item.address}` : ''}
                    {item.failureReason ? ` · Note: ${item.failureReason}` : ''}
                  </small>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  {item.rawOrder && (
                    <button type="button" className="ab-table-btn" onClick={() => openOrder(item.rawOrder)}>
                      Details
                    </button>
                  )}
                  {isOwner ? (
                    <button
                      type="button"
                      className={'ab-table-btn' + (isNotified ? '' : ' primary')}
                      disabled={isNotified || notifyingRolloverRef === item.orderRef}
                      onClick={() => handleAdminNotifyManagerRollover(item)}
                      title={
                        isNotified
                          ? `Manager notified ${formatShortTimestamp(alert.notifiedAt)} (duplicate alerts prevented)`
                          : 'Notify Manager to queue and schedule this unfinished item'
                      }
                    >
                      <FiBell size={13} aria-hidden="true" />{' '}
                      {notifyingRolloverRef === item.orderRef
                        ? 'Notifying…'
                        : isNotified
                          ? 'Manager Notified'
                          : 'Notify Manager to Queue'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={'ab-table-btn' + (isNotified ? ' primary' : '')}
                      onClick={() => handleManagerAcknowledgeRollover(item)}
                    >
                      <FiCheckCircle size={13} aria-hidden="true" />{' '}
                      {isQueuedAck ? 'Open Queued Task' : 'Queue & Schedule Now'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    );
  };

  const filtered = (filter === 'Scheduled'
    ? scheduledFutureQueue
    : filter === 'Issues'
      ? issues
      : todayActiveQueue
  )
    .filter(
      (o) =>
        (filter === 'All' || filter === 'Scheduled' || filter === 'Issues' || group(o.stage) === filter) &&
        (queueStatus === 'all' ||
          (queueStatus === 'available' && ['waiting', 'collection', 'pending', 'ready', 'pickup'].includes(o.stage) && !o.claimedBy) ||
          (queueStatus === 'inprogress' && ['collectionClaimed', 'collectionTransit', 'refilling', 'delivery', 'out'].includes(o.stage))) &&
        [o.id, o.customer, o.gallonLabel, o.address, o.claimedBy, o.refilledBy, o.deliveredBy, o.source]
          .join(' ')
          .toLowerCase()
          .includes(query.toLowerCase())
    )
    .sort((a, b) => {
      const x = Date.parse(a.createdAtISO || a.date || a.createdAt || '') || 0;
      const y = Date.parse(b.createdAtISO || b.date || b.createdAt || '') || 0;
      return queueSort === 'newest' ? y - x : x - y;
    });

  const queueCategories = [
    { id: 'All', label: 'Active Today', Icon: FiClipboard },
    { id: 'Collection', label: 'Collect', Icon: FiPackage },
    { id: 'Refill', label: 'Refill', Icon: FiDroplet },
    { id: 'Delivery', label: 'Delivery', Icon: FiTruck },
    { id: 'Pickup', label: 'Pickup', Icon: FiCheckCircle },
    { id: 'Waiting', label: 'Awaiting Confirmation', Icon: FiClipboard },
    { id: 'Scheduled', label: 'Scheduled / Future', Icon: FiCalendar },
    { id: 'Issues', label: 'Issues', Icon: FiAlertCircle }
  ];

  const categoryCount = (id) =>
    id === 'All'
      ? todayActiveQueue.length
      : id === 'Scheduled'
        ? scheduledFutureQueue.length
        : id === 'Issues'
          ? issues.length
          : todayActiveQueue.filter((o) => group(o.stage) === id).length;
  const chosenCategory = queueCategories.find((x) => x.id === filter) || queueCategories[0];
  const openQueueCategory = () => {
    setQueueCategoryOpen((v) => !v);
    setQueueFilterOpen(false);
  };
  const openQueueFilter = () => {
    setQueueFilterOpen((v) => !v);
    setQueueCategoryOpen(false);
  };
  const paymentBadge = (o) => {
    const mode = o.service === 'Pickup' || o.service === 'Drop-off for Later Pickup' ? 'Pickup' : 'Delivery';
    const methodLabel = formatPaymentMethodLabel(o.paymentMethod || 'Cash');
    const pay = o.paymentStatus === 'Paid' ? 'Paid' : methodLabel === 'Cash' ? 'COD' : methodLabel;
    return `${pay} · ${mode}`;
  };
  const assigned = (o) => o.claimedBy || o.deliveredBy || o.collectedBy || o.refilledBy || o.assigned || 'Unassigned';
  const openOrder = (o) => {
    if (o.sourceWorkspace === 'manager') {
      onOpenOrder(o);
      return;
    }
    setStaffTask(o.id);
  };

  const saveStaffOrder = (id, patch, message) => {
    const latest = readList(STAFF_DEMO_KEYS.orders);
    const current = latest.find((x) => x.id === id);
    if (!current) {
      onNotice('This task is no longer available. Refresh the queue.');
      refresh();
      return false;
    }
    const next = latest.map((x) => (x.id === id ? { ...x, ...patch, updatedAt: dateLabel() } : x));
    if (!writeJson(STAFF_DEMO_KEYS.orders, next)) {
      onNotice('Unable to save this change in the current browser.');
      return false;
    }
    setStaffOrders(next);
    if (message) onNotice(message);
    return true;
  };

  const saveTaskDetails = ({ order, unifiedStatus, assigned: nextAssignedValue, workflowType }) => {
    if (!canEditOperations || !order) return;
    const nextStage = unifiedStatusToStaffStage(unifiedStatus, workflowType);
    const nextAssigned = nextAssignedValue || 'Unassigned';
    const nextClaimedBy = nextAssigned === 'Unassigned' ? null : nextAssigned;
    const nowText = dateLabel();
    const patch = {
      stage: nextStage,
      assigned: nextAssigned,
      claimedBy: ['ready', 'pickup', 'delivered', 'picked'].includes(nextStage) && nextAssigned === 'Unassigned'
        ? null
        : nextClaimedBy
    };
    if (['ready', 'pickup'].includes(nextStage) && !order.refillCompletedAt) {
      patch.refilledBy = nextClaimedBy || actor;
      patch.refillCompletedAt = nowText;
      patch.refillCompletedAtISO = new Date().toISOString();
    }
    if (nextStage === 'delivered') {
      if (!order.deliveredAt) {
        patch.deliveredBy = nextClaimedBy || actor;
        patch.deliveredAt = nowText;
      }
      if (order.paymentStatus !== 'Paid') {
        patch.paymentStatus = 'Paid';
        patch.cashCollected = Number(order.amount) || 0;
      }
    }
    if (nextStage === 'picked') {
      if (!order.releasedAt) {
        patch.releasedBy = nextClaimedBy || actor;
        patch.releasedAt = nowText;
      }
      if (order.paymentStatus !== 'Paid') {
        patch.paymentStatus = 'Paid';
        patch.cashCollected = Number(order.amount) || 0;
      }
    }

    const ok = saveStaffOrder(
      order.id,
      patch,
      `Updated ${formatOrderTitle(order.customer, order.id)} to ${unifiedStatus} (${nextAssigned}).`
    );
    if (!ok) return;

    const activity = {
      id: `${Date.now()}-${order.id}`,
      orderId: order.id,
      employee: actor,
      action: `Status updated to ${unifiedStatus}`,
      quantity: quantity(order),
      at: nowText
    };
    setHistory((prev) => {
      const next = [activity, ...prev].slice(0, 120);
      writeJson('aquabest-manager-refill-activity-v2', next);
      return next;
    });
    managementDataAdapter.recordAuditEvent?.({
      category: 'Operations',
      action: 'task_updated',
      entityType: 'order',
      entityId: order.id,
      description: `Updated ${formatOrderTitle(order.customer, order.id)} status to ${unifiedStatus} · Assigned: ${nextAssigned}`,
      actorName: actor,
      actorRole: isOwner ? 'owner' : 'manager'
    });
    setStaffTask('');
  };

  const markStaffTaskPaid = (order) => {
    if (!canEditOperations || !order) return;
    const ok = saveStaffOrder(
      order.id,
      { paymentStatus: 'Paid' },
      `Payment marked Paid for ${order.id}.`
    );
    if (!ok) return;
    managementDataAdapter.recordAuditEvent?.({
      category: 'Payments',
      action: 'payment_marked_paid',
      entityType: 'order',
      entityId: order.id,
      description: `Marked payment Paid for ${formatOrderTitle(order.customer, order.id)} (${formatMoney(order.amount || 0)})`,
      actorName: actor,
      actorRole: isOwner ? 'owner' : 'manager'
    });
    setStaffTask('');
  };

  const finishRefill = () => {
    const o = queue.find((x) => x.id === confirmRefill);
    if (!o || !['pending', 'refilling'].includes(o.stage)) return;
    if (o.sourceWorkspace === 'manager') {
      onFinishManagerRefill(o.id, actor);
    } else if (
      !saveStaffOrder(
        o.id,
        {
          stage: o.service === 'Pickup' ? 'pickup' : 'ready',
          claimedBy: null,
          refilledBy: actor,
          refillCompletedAt: dateLabel(),
          refillCompletedAtISO: new Date().toISOString()
        },
        `${actor} marked preparation completed for ${o.id}.`
      )
    ) {
      return;
    }
    const activity = { id: `${Date.now()}-${o.id}`, orderId: o.id, employee: actor, action: 'Preparation completed', quantity: quantity(o), at: dateLabel() };
    setHistory((prev) => {
      const next = [activity, ...prev].slice(0, 120);
      writeJson('aquabest-manager-refill-activity-v2', next);
      return next;
    });
    setConfirmRefill('');
    setStaffTask('');
  };

  const openOwnerCollection = (o, mode) => {
    if (!isOwner || o.sourceWorkspace !== 'staff' || (mode === 'site' ? o.stage !== 'collectionClaimed' : o.stage !== 'collectionTransit')) return;
    setOwnerAction({ id: o.id, type: mode === 'site' ? 'collectionSite' : 'collectionStation' });
    setOwnerCollectionQty(String(mode === 'site' ? quantity(o) : (o.collectedQty ?? quantity(o))));
    setOwnerCollectionCondition(o.containerCondition || 'Good');
    setOwnerActionError('');
  };
  const saveOwnerCollection = () => {
    const o = queue.find((x) => x.id === ownerAction?.id);
    const value = Number(ownerCollectionQty);
    if (!isOwner || !o || o.sourceWorkspace !== 'staff') return;
    if (!Number.isInteger(value) || value !== quantity(o)) {
      setOwnerActionError('The quantity must match the expected gallons.');
      return;
    }
    if (ownerAction.type === 'collectionSite') {
      if (saveStaffOrder(o.id, { stage: 'collectionTransit', collectedQty: value, containerCondition: ownerCollectionCondition, collectedAt: dateLabel() }, 'Collection recorded. Return containers to station.')) {
        setOwnerAction(null);
      }
      return;
    }
    if (value !== Number(o.collectedQty)) {
      setOwnerActionError('The quantity received at the station must match the collection record.');
      return;
    }
    if (saveStaffOrder(o.id, { stage: 'pending', claimedBy: null, receivedAtStation: dateLabel(), stationReceivedQty: value, containerCondition: ownerCollectionCondition }, 'Containers received at station. Order moved to Preparation Queue.')) {
      setOwnerAction(null);
    }
  };
  const dispatchOwnerDelivery = (o) => {
    if (!isOwner || o.sourceWorkspace !== 'staff' || o.stage !== 'delivery') return;
    const latestOrders = readList(STAFF_DEMO_KEYS.orders);
    const latestTrips = readList(STAFF_DEMO_KEYS.trips);
    const active = latestTrips.find((t) => t.status === 'active');
    const tripId = active?.id || `TRIP-${Date.now()}`;
    const nextTrips = active
      ? latestTrips.map((t) => (t.id === tripId ? { ...t, orderIds: [...new Set([...(t.orderIds || []), o.id])] } : t))
      : [...latestTrips, { id: tripId, orderIds: [o.id], startedAt: new Date().toISOString(), status: 'active' }];
    const nextOrders = latestOrders.map((x) => (x.id === o.id ? { ...x, stage: 'out', tripId, dispatchedAt: dateLabel(), updatedAt: dateLabel() } : x));
    if (!writeJson(STAFF_DEMO_KEYS.trips, nextTrips) || !writeJson(STAFF_DEMO_KEYS.orders, nextOrders)) {
      onNotice('Could not save delivery trip.');
      return;
    }
    setStaffTrips(nextTrips);
    setStaffOrders(nextOrders);
    onNotice('Delivery started. Capture photo proof and cash record on handover.');
  };
  const openOwnerDelivery = (o) => {
    if (!isOwner || o.sourceWorkspace !== 'staff' || o.stage !== 'out') return;
    setOwnerAction({ id: o.id, type: 'delivery' });
    setOwnerDeliveryPhoto(null);
    setOwnerDeliveryRemarks('');
    setOwnerActionError('');
  };
  const openOwnerCancel = (o) => {
    if (!canEditOperations) return;
    setOwnerAction({ id: o.id, type: 'cancel' });
    setOwnerCancelReason(DEFAULT_CANCEL_REASON);
    setOwnerCancelNote('');
    setOwnerActionError('');
  };
  const cancelQueueOrder = async (ord, reason = DEFAULT_CANCEL_REASON, note = '') => {
    if (!ord) return;
    const cleanReason = String(reason || DEFAULT_CANCEL_REASON).trim() || DEFAULT_CANCEL_REASON;
    const nowIso = new Date().toISOString();
    const mergedNotes = buildCancellationNote(ord.notes, cleanReason, note, actor);
    if (isApiMode) {
      await onChangeOrder(ord.id, { status: 'Cancelled', cancelReason: cleanReason, cancelNote: note });
    } else if (ord.sourceWorkspace === 'manager' && onChangeOrder) {
      await onChangeOrder(ord.id, {
        status: 'Cancelled',
        notes: mergedNotes,
        actualCashCollected: 0,
        cancelReason: cleanReason,
        cancelledBy: actor,
        cancelledAt: nowIso
      });
    } else {
      saveStaffOrder(
        ord.id,
        {
          stage: 'failed',
          status: 'Cancelled',
          issueReason: cleanReason,
          cancelReason: cleanReason,
          cancelledBy: actor,
          cancelledAt: dateLabel(),
          failedAt: dateLabel(),
          cashCollected: 0,
          remittance: 'Cancelled / No Cash',
          notes: mergedNotes
        },
        `Order ${ord.id} cancelled (${cleanReason}).`
      );
    }
    setStaffTask('');
    setOwnerAction(null);
    onNotice(`Order ${ord.id} cancelled (${cleanReason}).`);
  };
  const saveOwnerCancel = async () => {
    const o = queue.find((x) => x.id === ownerAction?.id);
    if (!o) return;
    setOwnerDeliverySaving(true);
    setOwnerActionError('');
    try {
      await cancelQueueOrder(o, ownerCancelReason, ownerCancelNote);
    } catch (err) {
      setOwnerActionError(err?.message || 'Could not cancel order.');
    } finally {
      setOwnerDeliverySaving(false);
    }
  };
  const saveOwnerDelivery = async () => {
    const o = queue.find((x) => x.id === ownerAction?.id);
    if (!o || o.sourceWorkspace !== 'staff' || o.stage !== 'out') return;
    if (!ownerDeliveryPhoto) {
      setOwnerActionError('Choose a delivery photo before completion.');
      return;
    }
    const cash = getExactCodAmount(o);
    setOwnerDeliverySaving(true);
    setOwnerActionError('');
    try {
      await saveLocalProof(o.id, ownerDeliveryPhoto);
      try {
        await managementDataAdapter.updateOrder(o.id, {
          status: 'Delivered',
          paymentStatus: cash > 0 ? 'Paid' : o.paymentStatus,
          actualCashCollected: cash,
          notes: ownerDeliveryRemarks ? `${o.notes ? `${o.notes} | ` : ''}POD: ${ownerDeliveryRemarks}` : o.notes
        });
      } catch {
        // Retain local completion when offline or local-only task
      }
      const latest = readList(STAFF_DEMO_KEYS.orders);
      const next = latest.map((x) =>
        x.id === o.id
          ? { ...x, stage: 'delivered', status: 'Delivered', deliveredBy: actor, deliveredAt: dateLabel(), cashCollected: cash, podRecorded: true, proofStorage: 'indexeddb', proofSavedAt: new Date().toISOString(), remarks: ownerDeliveryRemarks, remittance: cash > 0 ? 'Awaiting Remittance' : 'Prepaid / No Cash', updatedAt: dateLabel() }
          : x
      );
      if (!writeJson(STAFF_DEMO_KEYS.orders, next)) {
        setOwnerActionError('Could not save delivery update.');
        return;
      }
      setStaffOrders(next);
      setOwnerAction(null);
      onNotice(`Delivery completed with photo proof (${formatMoney(cash)} exact COD recorded).`);
    } catch (err) {
      setOwnerActionError(err?.message || 'Could not save delivery proof.');
    } finally {
      setOwnerDeliverySaving(false);
    }
  };
  const reportOwnerDeliveryIssue = (o) => {
    if (!isOwner || o.sourceWorkspace !== 'staff' || o.stage !== 'out') return;
    const reason = window.prompt('What happened with this delivery?');
    if (!reason || !reason.trim()) return;
    saveStaffOrder(o.id, { stage: 'failed', issueReason: reason.trim(), failedAt: dateLabel() }, `Delivery issue recorded for ${o.id}.`);
  };
  const confirmOwnerPickup = (o) => {
    if (!isOwner || o.sourceWorkspace !== 'staff' || o.stage !== 'pickup') return;
    if (!window.confirm(`Confirm that the customer picked up ${o.id}?`)) return;
    saveStaffOrder(o.id, { stage: 'picked', releasedBy: actor, releasedAt: dateLabel() }, `Customer pickup confirmed for ${o.id}.`);
  };

  const [sharedRemittances, setSharedRemittances] = useState([]);
  useEffect(() => {
    if (!isApiMode || page !== 'remittance') return;
    let active = true;
    const load = () => managementDataAdapter.loadCashRemittances().then(rows => {
      if (active) setSharedRemittances(rows);
    }, error => { if (active) onNotice(error.message); });
    load();
    const refresh = setInterval(load, 10000);
    return () => { active = false; clearInterval(refresh); };
  }, [isApiMode, onNotice, page]);

  // Unified Cash Remittance records (combines delivered Staff COD orders + workspace trips awaiting remittance)
  const remittanceItems = useMemo(() => {
    if (isApiMode) return sharedRemittances.map(row => ({
      id: row.id, orderId: row.order_id, tripId: row.trip_id, sourceType: 'shared',
      staffName: row.staff_name, customer: 'COD handover', at: row.business_date,
      expectedCash: row.expected_cash_cents / 100, submittedCash: row.staff_declared_cash_cents / 100,
      status: row.status, ownerReviewRequired: row.owner_review_required, followupNote: row.followup_note, saved: row.verified_at ? { countedCash: row.remitted_cash_cents / 100,
        verifiedBy: row.reviewer_name, verifiedAt: row.verified_at, note: row.review_note } : null
    }));
    const fromStaffCod = staffOrders
      .filter((o) => o.stage === 'delivered' && Number(o.cashCollected || 0) > 0)
      .map((o) => ({
        id: `STAFF-${o.id}`,
        orderId: o.id,
        sourceType: 'staff',
        staffName: o.deliveredBy || 'Staff',
        customer: o.customer,
        gallonLabel: o.gallonLabel || '',
        expectedCash: Number(o.amount) || Number(o.cashCollected) || 0,
        submittedCash: Number(o.cashCollected) || 0,
        status: remitLedger[`STAFF-${o.id}`]?.status || (o.remittance === 'Verified' ? 'Verified' : o.remittance === 'Submitted to Manager' ? 'Submitted' : 'Awaiting Remittance'),
        at: o.deliveredAt || o.updatedAt || 'Today'
      }));
    const fromTrips = workspaceTrips
      .filter((t) => Number(t.collectedCash || 0) > 0)
      .map((t) => ({
        id: `TRIP-${t.id}`,
        tripId: t.id,
        orderId: t.orderId,
        sourceType: 'trip',
        staffName: t.driver || 'Staff',
        customer: t.customer,
        gallonLabel: t.gallonLabel || '',
        expectedCash: Number(t.amount) || Number(t.collectedCash) || 0,
        submittedCash: Number(t.collectedCash) || 0,
        status: remitLedger[`TRIP-${t.id}`]?.status || (t.remittance === 'Verified' ? 'Verified' : 'Awaiting Remittance'),
        at: t.date || 'Recent'
      }));
    return [...fromStaffCod, ...fromTrips];
  }, [staffOrders, workspaceTrips, remitLedger, isApiMode, sharedRemittances]);

  const followUpRemittance = async (item, action) => {
    const reason = (remitNotes[item.id] || '').trim();
    if (!reason) { onNotice('Enter the reason before saving the handover review.'); return; }
    try {
      const row = await managementDataAdapter.recordRemittanceFollowup(item.id, item.status, action, reason);
      setSharedRemittances(old => old.map(record => record.id === row.id ? row : record));
      setRemitNotes(previous => ({ ...previous, [item.id]: '' }));
      onNotice('Handover response saved.');
    } catch (error) {
      onNotice(error.message);
    }
  };

  const confirmRemittance = async (item, decision) => {
    if (isApiMode && !String(remitCashInputs[item.id] ?? '').trim()) {
      onNotice('Enter the actual cash counted before verifying.');
      return;
    }
    const received = remitCashInputs[item.id] !== undefined && remitCashInputs[item.id] !== '' ? Number(remitCashInputs[item.id]) : item.submittedCash;
    if (!Number.isFinite(received) || received < 0) {
      onNotice('Enter a valid non-negative cash amount counted.');
      return;
    }
    if (isApiMode) {
      try {
        const row = await managementDataAdapter.reviewCashRemittance(item.id, Math.round(received * 100),
          (remitNotes[item.id] || '').trim(), decision === 'Discrepancy Flagged');
        setSharedRemittances(old => old.map(record => record.id === row.id ? row : record));
        onNotice('Cash review saved as ' + row.status + '.');
      } catch (error) {
        onNotice(error.message);
      }
      return;
    }
    const nextLedger = {
      ...remitLedger,
      [item.id]: {
        status: decision,
        countedCash: received,
        note: (remitNotes[item.id] || '').trim(),
        verifiedBy: actor,
        verifiedAt: dateLabel()
      }
    };
    writeJson(REMIT_KEY, nextLedger);
    setRemitLedger(nextLedger);
    if (item.sourceType === 'staff') {
      saveStaffOrder(item.orderId, { remittance: decision, remittanceVerifiedAt: dateLabel() });
    } else if (item.sourceType === 'trip' && onAcknowledgeRemittance) {
      onAcknowledgeRemittance(item.tripId, decision);
    }
    onNotice(`Cash remittance for ${item.orderId} marked ${decision} (${formatMoney(received)} counted).`);
  };

  const events = useMemo(() => {
    const work = allOpsOrders.flatMap((o) =>
      [
        o.collectedAt ? { id: `${o.id}-collected`, employee: o.collectedBy || o.claimedBy || 'Staff', action: 'Collected containers', orderId: o.id, quantity: Number(o.collectedQty) || quantity(o), at: o.collectedAt } : null,
        o.refillCompletedAt ? { id: `${o.id}-refilled`, employee: o.refilledBy || 'Staff', action: 'Preparation completed', orderId: o.id, quantity: quantity(o), at: o.refillCompletedAt } : null,
        o.deliveredAt ? { id: `${o.id}-delivered`, employee: o.deliveredBy || o.assigned || 'Staff', action: 'Delivery completed', orderId: o.id, quantity: quantity(o), at: o.deliveredAt } : null,
        o.releasedAt ? { id: `${o.id}-released`, employee: o.releasedBy || 'Staff', action: 'Pickup completed', orderId: o.id, quantity: quantity(o), at: o.releasedAt } : null
      ].filter(Boolean)
    );
    const localEvents = history.filter((x) => !work.some((e) => e.orderId === x.orderId && e.action === x.action));
    const knownEvents = new Set([...work, ...localEvents].map((event) => `${event.orderId}|${event.action}|${event.employee}`));
    const persistedEvents = savedCompletionEvents.filter((event) => !knownEvents.has(`${event.orderId}|${event.action}|${event.employee}`));
    return [...work, ...localEvents, ...persistedEvents].sort((a, b) => dateNum(b.at) - dateNum(a.at));
  }, [allOpsOrders, history, savedCompletionEvents]);

  const people = useMemo(() => {
    return [...new Set(employees
      .filter((employee) => ['staff', 'delivery'].includes(String(employee.primaryRole || employee.role || '').toLowerCase())
        && (employee.active === true || String(employee.status || '').toLowerCase() === 'active'))
      .map((employee) => employee.fullName || employee.name || [employee.firstName, employee.lastName].filter(Boolean).join(' '))
      .filter((name) => name && !['Staff A', 'Staff B'].includes(name)))];
  }, [employees]);
  const employeeRolesByName = useMemo(() => new Map(
    employees.map((employee) => [
      String(employee.fullName || employee.name || '').trim().toLowerCase(),
      employee.primaryRole || employee.role
    ])
  ), [employees]);
  const employeeProfilesByName = useMemo(() => new Map(
    employees.map((employee) => [
      String(employee.fullName || employee.name || '').trim().toLowerCase(),
      employee
    ])
  ), [employees]);
  const renderEmployeeAvatar = (name, sizeClass = '') => {
    const avatarUrl = employeeProfilesByName.get(String(name || '').trim().toLowerCase())?.avatarUrl || '';
    return (
      <ProfileAvatar
        name={name}
        src={avatarUrl}
        className={'ab-avatar-badge' + (sizeClass ? ` ${sizeClass}` : '')}
      />
    );
  };

  const staffTasks = (name) => queue.filter((o) => assigned(o) === name && !isFinished(o) && o.stage !== 'failed');
  const personEvents = (name) => events.filter((x) => String(x.employee || '').trim().toLowerCase() === String(name || '').trim().toLowerCase());
  const completedTodayCount = (name) => {
    const fromEvents = personEvents(name).filter((x) => x.action.includes('completed') && matchesIsoDate(x.at, todayStr)).length;
    const fromDelivered = allOpsOrders.filter(
      (o) => !isOrderCancelled(o) && o.stage === 'delivered' && (o.deliveredBy === name || o.assigned === name) && matchesIsoDate(o.completed_at || o.deliveredAt || o.date, todayStr)
    ).length;
    return Math.max(fromEvents, fromDelivered);
  };

  const allPickups = allOpsOrders.filter((o) => !isOrderCancelled(o) && (o.collectionRequired || ['collection', 'collectionClaimed', 'collectionTransit'].includes(o.stage)));
  const pickups = allPickups.filter((o) => matchesIsoDate(o.collectedAt || o.date || o.created_at || o.createdAt, tripsDate));
  const pickupExpected = pickups.reduce((n, o) => n + quantity(o), 0);
  const pickupActual = pickups.reduce((n, o) => n + (o.collectedQty == null ? 0 : Number(o.collectedQty) || 0), 0);
  const trips = staffTrips
    .filter((t) => matchesIsoDate(t.startedAt || t.date, tripsDate))
    .map((t) => ({ ...t, orders: allOpsOrders.filter((o) => o.tripId === t.id || (Array.isArray(t.orderIds) && t.orderIds.includes(o.id))) }));
  const filteredWorkspaceTrips = workspaceTrips.filter((t) => matchesIsoDate(t.date || t.startedAt, tripsDate));
  const deliveredOrdersForDate = allOpsOrders.filter(
    (o) => !isOrderCancelled(o) && o.stage === 'delivered' && matchesIsoDate(o.completed_at || o.deliveredAt || o.date || o.created_at, tripsDate)
  );
  const dailyRiderTally = useMemo(
    () => buildDailyRiderTally(allOpsOrders, workspaceTrips, tripsDate),
    [allOpsOrders, workspaceTrips, tripsDate]
  );

  const confirmOnlineOrder = (o) => {
    if (!onChangeOrder) return;
    onChangeOrder(o.id, { status: 'Confirmed', assigned: o.assigned || 'Unassigned' });
    onNotice(`Order ${formatOrderTitle(o.customer, o.id)} confirmed and queued.`);
  };

  const cards = (list, empty) => (
    <div className="manager-simple-cards staffapp manager-staff-queue">
      {list.length ? (
        list.map((o) => {
          const isHistoryCard = isFinished(o);
          const isCarriedOver = !isHistoryCard && isUnfinishedCarriedOverOrder(o, todayStr);
          const carryAge = isCarriedOver ? getCarryOverAgeDays(o, todayStr) : 0;
          const cardRolloverAlert = isCarriedOver ? getRolloverAlertForOrder(rolloverAlerts, getOrderRef(o)) : null;
          const cardAlreadyNotified = cardRolloverAlert?.alertStatus === 'notified_pending_queue';
          return (
          <article
            className={
              isHistoryCard
                ? 'staffapp-order manager-staff-order ab-history-card'
                : 'staffapp-order manager-staff-order staffapp-type-' + (group(o.stage) === 'Collection' ? 'collection' : group(o.stage) === 'Refill' ? 'refill' : group(o.stage) === 'Pickup' ? 'pickup' : 'delivery') + ' manager-simple-' + group(o.stage).toLowerCase()
            }
            key={o.id}
          >
            <div className="staffapp-compact-row staffapp-compact-head">
              <div className="staffapp-compact-identity">
                <strong className="ab-order-title" title={`${o.id} · ${o.customer}`}>
                  {formatOrderTitle(o.customer, o.id)}
                </strong>
              </div>
              <span className="staffapp-payment-badge" title={paymentBadge(o)}>{paymentBadge(o)}</span>
            </div>
            {o.gallonLabel && (
              <div className="gallon-tag-row">
                <span className="gallon-tag">{o.gallonLabel}</span>
              </div>
            )}
            <OrderMetaStrip order={o} compact />
            <div className="staffapp-compact-row staffapp-compact-meta">
              <span>{o.items ? orderSummary(o.items) : `${quantity(o)} gallons`} · {o.address || o.service || 'Station'}</span>
              <span>{formatShortTimestamp(o.created_at || o.createdAt || o.date)}</span>
            </div>
            <div className="manager-staff-state" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <small>{STATUS[o.stage] || o.stage} · {assigned(o)}</small>
              {isCarriedOver && (
                <span className="mgmt-pill warn" style={{ fontSize: 10.5 }}>
                  <FiClock size={10} aria-hidden="true" />{' '}
                  {carryAge > 0 ? `Carried over · ${carryAge}d` : 'Unfinished / Carry-over'}
                </span>
              )}
              {cardAlreadyNotified && (
                <span className="mgmt-pill" style={{ fontSize: 10.5 }}>
                  {isOwner ? 'Manager Notified' : 'Admin Flagged · Needs Queueing'}
                </span>
              )}
              {isFutureScheduledOrder(o, todayStr) && (
                <span className="ab-activity-pill is-loyal">
                  <FiCalendar size={11} aria-hidden="true" /> Scheduled: {extractPreferredDeliveryDate(o)}
                </span>
              )}
              {chatAttentionMap.has(o.id) && (
                <span className="ab-chat-alert-badge">
                  <span className="ab-red-dot" aria-hidden="true" />
                  {chatAttentionMap.get(o.id)?.hasRescheduleRequest
                    ? 'Reschedule request'
                    : chatAttentionMap.get(o.id)?.isUnclaimed
                      ? 'Unclaimed · Customer msg'
                      : 'Unread customer msg'}
                </span>
              )}
            </div>
            <div className={'staffapp-compact-row staffapp-compact-actions' + (isHistoryCard ? ' is-history-actions' : '')}>
              {isHistoryCard ? (
                <>
                  <button type="button" className="staffapp-secondary" onClick={() => openOrder(o)}>Details <FiChevronDown /></button>
                  <button type="button" className="staffapp-secondary" onClick={() => setReceiptOrder(o)}>
                    <FiFileText /> Receipt
                  </button>
                </>
              ) : (
                <>
                  {!isWalkInOrder(o) && (
                    <button type="button" className="staffapp-secondary" onClick={() => setChatOrder(o)}>
                      <FiMessageSquare /> Chat {chatAttentionMap.has(o.id) && <span className="ab-red-dot" aria-hidden="true" />}
                    </button>
                  )}
                  <button type="button" className="staffapp-secondary" onClick={() => setReceiptOrder(o)}>
                    <FiFileText /> Receipt
                  </button>
                  {(o.service !== 'Walk-in' || o.address || o.latitude != null) && (
                    <button type="button" className="staffapp-secondary ab-map-trigger-btn" onClick={() => setMapOrder(o)} title="View map, route & contact info">
                      <FiMapPin /> Map
                    </button>
                  )}
                  <button type="button" className="staffapp-secondary" onClick={() => openOrder(o)}>Details <FiChevronDown /></button>
                  {isOwner && isCarriedOver && (
                    <button
                      type="button"
                      className="staffapp-secondary"
                      disabled={cardAlreadyNotified || notifyingRolloverRef === getOrderRef(o)}
                      onClick={() =>
                        handleAdminNotifyManagerRollover({
                          id: o.id,
                          orderRef: getOrderRef(o),
                          customer: o.customer,
                          gallonLabel: o.gallonLabel,
                          service: o.service,
                          status: STATUS[o.stage] || o.status || o.stage,
                          orderDate: o.date || '',
                          daysOverdue: carryAge,
                          rawOrder: o
                        })
                      }
                      title={cardAlreadyNotified ? 'Manager already notified' : 'Notify Manager to queue this carried-over order'}
                    >
                      <FiBell /> {cardAlreadyNotified ? 'Manager Notified' : 'Notify Manager'}
                    </button>
                  )}
                </>
              )}
              {!isOwner && o.stage === 'waiting' && o.sourceWorkspace === 'manager' && onChangeOrder && (
                isDigitalPaymentMethod(o.paymentMethod) && o.paymentStatus === 'Pending Verification' ? (
                  <button type="button" className="staffapp-primary" onClick={() => go('approvals')}>
                    Verify Online Payment
                  </button>
                ) : (
                  <button type="button" className="staffapp-primary" onClick={() => confirmOnlineOrder(o)}>
                    Proceed to Processing
                  </button>
                )
              )}
              {!isOwner && canEditOperations && ['pending', 'refilling'].includes(o.stage) && (
                <button type="button" className="staffapp-primary" onClick={() => setConfirmRefill(o.id)}>Mark as Prepared</button>
              )}
            </div>
          </article>
          );
        })
      ) : (
        <p className="manager-control-empty">{empty}</p>
      )}
    </div>
  );

  return (
    <div className="manager-control manager-simple">
      {page === 'dashboard' && (() => {
        const ordersTodayCount = allOpsOrders.filter((o) => matchesIsoDate(o.date || o.created_at || o.createdAt, todayStr)).length;
        const waitingCount = queue.filter((o) => ['waiting', 'collection', 'pending'].includes(o.stage)).length;
        const inProgressCount = queue.filter((o) => ['collectionClaimed', 'collectionTransit', 'refilling', 'delivery', 'out'].includes(o.stage)).length;
        const carriedOverCount = queue.filter((o) => isUnfinishedCarriedOverOrder(o, todayStr)).length;
        const deliveredTodayCount = allOpsOrders.filter(
          (o) => !isOrderCancelled(o) && ['delivered', 'picked', 'walkin_completed'].includes(o.stage) && matchesIsoDate(o.completed_at || o.deliveredAt || o.date, todayStr)
        ).length;
        const pendingPayVerifyCount = orders.filter(
          (o) => !isOrderCancelled(o) && (o.paymentStatus === 'Pending Verification' || isOrderPendingManagerVerification(o))
        ).length;
        const pendingCashHandoverCount = Array.isArray(remittances) && remittances.length > 0
          ? remittances.filter((r) => String(r.status || '').toLowerCase() !== 'verified').length
          : orders.filter(
              (o) => !isOrderCancelled(o) && ['Delivered', 'Completed'].includes(o.status) && Number(o.actualCashCollected ?? o.cashCollected ?? 0) > 0 && String(o.remittance || '').toLowerCase() !== 'verified'
            ).length;
        const lowInventoryCount = (Array.isArray(stock) ? stock : []).filter(
          (item) => Number(item?.quantity ?? 0) <= Number(item?.minimum ?? item?.min ?? 10)
        ).length;

        return (
        <>
          <div className="manager-control-title">
            <span>{isOwner ? 'ADMIN WORKSPACE' : 'MANAGER WORKSPACE'}</span>
            <h1>Good day, {displayName || (isOwner ? 'Admin' : 'Manager')}</h1>
            <p>{buildWelcomeGreeting(displayName, isOwner ? 'owner' : 'manager')} · Live station overview for orders, deliveries, payments, cash handovers, and stock.</p>
          </div>
          <div className="manager-control-kpis">
            <button type="button" className="manager-control-metric" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => go('queue')}>
              <div className="manager-control-metric-top"><span>Orders Today</span><FiClipboard /></div>
              <strong className="tnum">{ordersTodayCount}</strong>
            </button>
            <button type="button" className="manager-control-metric" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => go('queue')}>
              <div className="manager-control-metric-top"><span>Waiting Orders</span><FiClock /></div>
              <strong className="tnum">{waitingCount}</strong>
            </button>
            <button type="button" className="manager-control-metric" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => go('queue')}>
              <div className="manager-control-metric-top"><span>In Progress</span><FiDroplet /></div>
              <strong className="tnum">{inProgressCount}</strong>
            </button>
            <button type="button" className="manager-control-metric" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => go('queue')}>
              <div className="manager-control-metric-top"><span>Carried Over</span><FiAlertCircle /></div>
              <strong className="tnum">{carriedOverCount}</strong>
            </button>
            <button type="button" className="manager-control-metric" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => go('orders')}>
              <div className="manager-control-metric-top"><span>Delivered Today</span><FiCheckCircle /></div>
              <strong className="tnum">{deliveredTodayCount}</strong>
            </button>
            <button type="button" className="manager-control-metric" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => go('approvals')}>
              <div className="manager-control-metric-top"><span>Pending Payment Verification</span><PesoIcon /></div>
              <strong className="tnum">{pendingPayVerifyCount}</strong>
            </button>
            <button type="button" className="manager-control-metric" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => go('remittance')}>
              <div className="manager-control-metric-top"><span>Cash Handover Pending</span><FiTruck /></div>
              <strong className="tnum">{pendingCashHandoverCount}</strong>
            </button>
            <button type="button" className="manager-control-metric" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => go('verification')}>
              <div className="manager-control-metric-top"><span>Delivery Issues</span><FiAlertCircle /></div>
              <strong className="tnum">{issues.length}</strong>
            </button>
            <button type="button" className="manager-control-metric" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => go('inventory')}>
              <div className="manager-control-metric-top"><span>Low Inventory Alerts</span><FiPackage /></div>
              <strong className="tnum">{lowInventoryCount}</strong>
            </button>
          </div>
          <div className="manager-control-actions">
            <button type="button" onClick={() => go('queue')}><FiClipboard /> Orders Workspace <FiArrowRight /></button>
            <button type="button" onClick={() => go('collections')}><FiTruck /> Delivery Operations <FiArrowRight /></button>
            <button type="button" onClick={() => go('approvals')}><FiCheckCircle /> Payment Verification <FiArrowRight /></button>
            <button type="button" onClick={() => go('remittance')}><PesoIcon /> Cash Handover <FiArrowRight /></button>
            <button type="button" onClick={() => go('staff')}><FiUsers /> Team Workload <FiArrowRight /></button>
            <button type="button" onClick={() => go('inventory')}><FiPackage /> Inventory &amp; Bottles <FiArrowRight /></button>
          </div>
          {renderRolloverPanel()}
          {chatAttentionMap.size > 0 && (
            <div className="mgmt-notice" role="status" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                <span className="ab-red-dot" aria-hidden="true" />
                <strong>{chatAttentionMap.size} customer order message{chatAttentionMap.size === 1 ? '' : 's'}</strong> need attention (unanswered or unclaimed).
              </span>
              <button
                type="button"
                className="ab-table-btn primary"
                onClick={() => {
                  const firstEntry = [...chatAttentionMap.values()][0];
                  if (firstEntry?.order) setChatOrder(firstEntry.order);
                }}
              >
                <FiMessageSquare size={13} aria-hidden="true" /> Open Latest Chat
              </button>
            </div>
          )}
          <DailySummaryReminderCard
            orders={orders}
            trips={workspaceTrips}
            roleLabel={isOwner ? 'Owner / Admin & Manager' : 'Manager & Admin'}
            compact
            onNavigateVerification={() => go('approvals')}
          />
          {issues.length > 0 && (
            <div className="manager-dash-section">
              <h2>Requires Attention</h2>
              {cards(issues.slice(0, 3), '')}
            </div>
          )}
          <div className="manager-dash-section">
            <div className="manager-control-sectionhead">
              <h2>Today&apos;s Operations</h2>
              <button type="button" onClick={() => go('queue')}>View All <FiArrowRight /></button>
            </div>
            {cards(pending.slice(0, 5), 'No active tasks in today\'s operations queue.')}
          </div>
        </>
        );
      })()}

      {page === 'queue' && (
        <section className="manager-queue-page staffapp">
          <div className="staffapp-title manager-queue-title">
            <div>
              <h1>Operations Queue</h1>
              <p>Active orders only (Collection, Preparation, Ready, Out for Delivery). Delivered and Cancelled orders move immediately to Orders &amp; History.</p>
            </div>
            <button type="button" className="ab-table-btn" onClick={() => go('orders')}>
              Completed &amp; Cancelled History <FiArrowRight size={13} aria-hidden="true" />
            </button>
          </div>
          {renderRolloverPanel()}
          {chatAttentionMap.size > 0 && (
            <div className="mgmt-notice" role="status" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                <span className="ab-red-dot" aria-hidden="true" />
                <strong>{chatAttentionMap.size} order chat{chatAttentionMap.size === 1 ? '' : 's'}</strong> have unanswered customer messages or reschedule requests.
              </span>
              <button
                type="button"
                className="ab-table-btn primary"
                onClick={() => {
                  const first = [...chatAttentionMap.values()][0];
                  if (first?.order) setChatOrder(first.order);
                }}
              >
                <FiMessageSquare size={13} aria-hidden="true" /> Open Chat
              </button>
            </div>
          )}
          {scheduledFutureQueue.length > 0 && filter !== 'Scheduled' && (
            <div className="ab-trips-toolbar" style={{ marginBottom: 4 }}>
              <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--a-navy)', display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                <FiCalendar size={14} aria-hidden="true" />
                {scheduledFutureQueue.length} future-dated order{scheduledFutureQueue.length === 1 ? '' : 's'} grouped separately from today&apos;s active queue.
              </span>
              <button type="button" className="ab-table-btn" onClick={() => setFilter('Scheduled')}>
                View Scheduled ({scheduledFutureQueue.length})
              </button>
            </div>
          )}
          {!isOwner && rushPolicy.rush_order_enabled && (
            <div className="ab-trips-toolbar" style={{ marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
              <span style={{ fontSize: 12.5, fontWeight: 700, color: rushPolicy.rush_temporarily_paused ? '#b45309' : 'var(--a-navy)' }}>
                {rushPolicy.rush_temporarily_paused
                  ? `Rush Orders Temporarily Paused (${rushPolicy.rush_pause_reason || 'capacity control'})`
                  : `Rush Orders Active (${rushPolicy.rush_order_fee_mode === 'fixed' ? formatMoney(rushPolicy.rush_order_fee || 0) : `${rushPolicy.rush_order_percent ?? 10}% subtotal`} · verified orders only)`}
              </span>
              <button
                type="button"
                className="ab-table-btn"
                disabled={rushToggleBusy}
                onClick={async () => {
                  setRushToggleBusy(true);
                  try {
                    const nextPaused = !rushPolicy.rush_temporarily_paused;
                    const res = await setManagerRushAvailability(nextPaused, {
                      reason: nextPaused ? 'Station / rider capacity temporarily full.' : '',
                      actorName: displayName || 'Manager'
                    });
                    setRushPolicy(res.config);
                    onNotice?.(
                      nextPaused
                        ? 'Rush Order availability temporarily paused for new customer orders.'
                        : 'Rush Order availability resumed for new customer orders.'
                    );
                  } finally {
                    setRushToggleBusy(false);
                  }
                }}
              >
                {rushToggleBusy
                  ? 'Updating…'
                  : rushPolicy.rush_temporarily_paused
                    ? 'Resume Rush Orders'
                    : 'Temporarily Pause Rush'}
              </button>
            </div>
          )}
          <div className="staffapp-filter-controls">
            <div className="staffapp-category-wrap">
              <button type="button" className="staffapp-category-trigger" aria-expanded={queueCategoryOpen} aria-haspopup="listbox" onClick={openQueueCategory}>
                <chosenCategory.Icon aria-hidden="true" />
                <span className="staffapp-category-name">{chosenCategory.label} ({categoryCount(chosenCategory.id)})</span>
                <FiChevronDown className="staffapp-category-chevron" aria-hidden="true" />
              </button>
              {queueCategoryOpen && (
                <div className="staffapp-category-menu" role="listbox" aria-label="Select work category">
                  {queueCategories.map((c) => (
                    <button
                      type="button"
                      role="option"
                      aria-selected={filter === c.id}
                      key={c.id}
                      onClick={() => {
                        setFilter(c.id);
                        setQueueCategoryOpen(false);
                        setQuery('');
                        setQueueStatus('all');
                      }}
                    >
                      <c.Icon aria-hidden="true" />
                      <span>{c.label}</span>
                      <span className="staffapp-category-option-count">{categoryCount(c.id)}</span>
                      {filter === c.id && <FiCheck aria-label="Selected" />}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button type="button" className="staffapp-filter-trigger" aria-expanded={queueFilterOpen} onClick={openQueueFilter}>
              <FiFilter aria-hidden="true" /> Filter{(queueStatus !== 'all' || queueSort !== 'oldest') && <span className="manager-queue-filter-dot" aria-label="Filters active" />}
            </button>
          </div>
          {queueFilterOpen && (
            <div className="manager-queue-filter-panel">
              <div className="manager-queue-filter-heading">
                <strong>Filter &amp; Sort</strong>
                <button type="button" aria-label="Close filters" onClick={() => setQueueFilterOpen(false)}><FiX /></button>
              </div>
              <label>
                Status
                <select value={queueStatus} onChange={(e) => setQueueStatus(e.target.value)}>
                  <option value="all">All active statuses</option>
                  <option value="available">Available / Unclaimed</option>
                  <option value="inprogress">In progress</option>
                </select>
              </label>
              <label>
                Order
                <select value={queueSort} onChange={(e) => setQueueSort(e.target.value)}>
                  <option value="oldest">Oldest first</option>
                  <option value="newest">Newest first</option>
                </select>
              </label>
              <div className="manager-queue-filter-actions">
                <button type="button" onClick={() => { setQueueStatus('all'); setQueueSort('oldest'); }}>Reset</button>
                <button type="button" onClick={() => setQueueFilterOpen(false)}>Apply</button>
              </div>
            </div>
          )}
          <label className="staffapp-search">
            <FiSearch />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search order, customer, gallon label or address" aria-label="Search orders" />
          </label>
          <div className="manager-queue-results">{cards(filtered, 'No matching orders. Try another queue or search.')}</div>
        </section>
      )}

      {page === 'remittance' && (
        <>
          <div className="manager-control-title">
            <span>CASH HANDOVER</span>
            <h1>Cash Remittance</h1>
            <p>Count physical COD cash handed over by delivery staff and verify it against delivered order totals.</p>
          </div>
          <DailySummaryReminderCard
            orders={orders}
            trips={workspaceTrips}
            roleLabel="Manager & Admin"
          />
          <div className="manager-control-kpis">
            <Metric label="Awaiting Check" value={remittanceItems.filter((i) => i.status !== 'Verified').length} Icon={PesoIcon} />
            <Metric label="Pending Cash" value={formatMoney(remittanceItems.filter((i) => i.status !== 'Verified').reduce((s, i) => s + i.submittedCash, 0))} Icon={FiTruck} />
            <Metric label="Verified Handover" value={formatMoney(remittanceItems.filter((i) => i.status === 'Verified').reduce((s, i) => s + (i.saved?.countedCash ?? remitLedger[i.id]?.countedCash ?? i.submittedCash), 0))} Icon={FiCheckCircle} />
          </div>
          {remittanceItems.length ? (
            remittanceItems.map((item) => {
              const saved = item.saved ?? remitLedger[item.id];
              const isVerified = item.status === 'Verified';
              const waitingForStaff = ['Correction Requested','Rejected'].includes(item.status);
              const canCount = !isOwner && !waitingForStaff;
              return (
                <article className="manager-control-panel" key={item.id}>
                  <div className="manager-control-order-head">
                    <strong className="ab-order-title" title={`${item.orderId} · ${item.customer}`}>
                      {formatOrderTitle(item.customer, item.orderId)}
                    </strong>
                    <span className={'manager-control-tag ' + (isVerified ? 'ok' : 'danger')}>{item.status}</span>
                  </div>
                  {item.gallonLabel && (
                    <div className="gallon-tag-row">
                      <span className="gallon-tag">{item.gallonLabel}</span>
                    </div>
                  )}
                  <p className="manager-control-help">Rider: {item.staffName} · Reported: {item.at}</p>
                  <div className="manager-control-compare">
                    <div><span>Expected COD</span><strong className="tnum">{formatMoney(item.expectedCash)}</strong></div>
                    <div><span>Staff Reported</span><strong className="tnum">{formatMoney(item.submittedCash)}</strong></div>
                    <div><span>Counted</span><strong className="tnum">{saved ? formatMoney(saved.countedCash) : 'Pending'}</strong></div>
                  </div>
                  {item.followupNote && <p className="manager-control-help">Latest handover note {item.followupNote}</p>}
                  {!isVerified ? (
                    <div className="mgmt-formgrid" style={{ marginTop: 10 }}>
                      <label className="manager-control-field">
                        <span>Physical cash counted (₱)</span>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={remitCashInputs[item.id] ?? (isApiMode ? '' : String(item.submittedCash))}
                          disabled={!canCount}
                          onChange={(e) => setRemitCashInputs((p) => ({ ...p, [item.id]: e.target.value }))}
                        />
                      </label>
                      <label className="manager-control-field">
                        <span>Manager note (optional)</span>
                        <input
                          value={remitNotes[item.id] || ''}
                          onChange={(e) => setRemitNotes((p) => ({ ...p, [item.id]: e.target.value }))}
                          placeholder="Discrepancy or handover note"
                          maxLength={500}
                        />
                      </label>
                      <div className="manager-review-actions" style={{ gridColumn: '1 / -1' }}>
                        <button type="button" className="manager-control-primary" disabled={!canCount} onClick={() => confirmRemittance(item, 'Verified')}>
                          <FiCheckCircle /> Verify Cash Received
                        </button>
                        <button type="button" className="manager-control-secondary" disabled={!canCount} onClick={() => confirmRemittance(item, 'Discrepancy Flagged')}>
                          <FiAlertCircle /> Flag Discrepancy
                        </button>
                        {isApiMode && <>
                          <button type="button" className="manager-control-secondary" onClick={() => followUpRemittance(item, 'findings')}>Save findings</button>
                          {(!item.ownerReviewRequired || isOwner) && <>
                            <button type="button" className="manager-control-secondary" onClick={() => followUpRemittance(item, 'request_correction')}>Request correction</button>
                            <button type="button" className="manager-control-secondary" onClick={() => followUpRemittance(item, 'reject')}>Reject handover</button>
                          </>}
                          {item.status === 'Discrepancy' && !item.ownerReviewRequired && (
                            <button type="button" className="manager-control-secondary" onClick={() => followUpRemittance(item, 'escalate')}>Escalate to Owner</button>
                          )}
                        </>}
                      </div>
                    </div>
                  ) : (
                    <p className="manager-control-help" style={{ marginTop: 8 }}>
                      Verified by {saved?.verifiedBy || actor} on {saved?.verifiedAt || 'recorded'}{saved?.note ? ` · ${saved.note}` : ''}.
                    </p>
                  )}
                </article>
              );
            })
          ) : (
            <div className="manager-control-panel">
              <p className="manager-control-empty">No COD cash remittances awaiting verification right now.</p>
            </div>
          )}
        </>
      )}

      {page === 'collections' && (
        <>
          <div className="manager-control-title">
            <span>{isOwner ? 'ADMIN OPERATIONS' : 'DELIVERY OPERATIONS'}</span>
            <h1>Trips &amp; Pickups</h1>
            <p>Review daily rider deliveries, customer bottle collections, and who handled each stop.</p>
          </div>

          <div className="ab-trips-toolbar">
            <div className="ab-trips-date-controls">
              <strong style={{ fontSize: 13, color: 'var(--a-navy)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <FiCalendar size={14} aria-hidden="true" /> Filter by Date:
              </strong>
              <button
                type="button"
                className={'ab-table-btn' + (tripsDate === todayStr ? ' primary' : '')}
                onClick={() => setTripsDate(todayStr)}
              >
                Today
              </button>
              <input
                type="date"
                aria-label="Filter trips and pickups by date"
                value={tripsDate === 'all' ? '' : tripsDate}
                onChange={(e) => setTripsDate(e.target.value || 'all')}
              />
              <button
                type="button"
                className={'ab-table-btn' + (tripsDate === 'all' ? ' primary' : '')}
                onClick={() => setTripsDate('all')}
              >
                All Dates
              </button>
            </div>
            <span className="mgmt-sub">
              Showing: <strong>{tripsDate === 'all' ? 'All recorded dates' : tripsDate === todayStr ? `Today (${todayStr})` : tripsDate}</strong>
            </span>
          </div>

          <div className="manager-control-kpis">
            <Metric label="Pickup Orders" value={pickups.length} Icon={FiClipboard} />
            <Metric label="Expected Gallons" value={pickupExpected} Icon={FiPackage} />
            <Metric label="Collected Recorded" value={pickupActual} Icon={FiCheckCircle} />
            <Metric label="Delivered Stops" value={deliveredOrdersForDate.length + filteredWorkspaceTrips.filter((t) => t.status === 'Delivered').length} Icon={FiTruck} />
          </div>

          {renderRolloverPanel()}

          <h2>Daily Rider Delivery Tally</h2>
          {dailyRiderTally.length ? (
            <div className="ab-rider-tally-grid">
              {dailyRiderTally.map((r) => (
                <div className="ab-rider-tally-card" key={r.name}>
                  {renderEmployeeAvatar(r.name)}
                  <div>
                    <strong>{r.name}</strong>
                    <small className="tnum">{r.gallons} gallons delivered</small>
                  </div>
                  <div className="ab-rider-tally-count">
                    <strong className="tnum">{r.deliveries}</strong>
                    <small>{r.deliveries === 1 ? 'delivery' : 'deliveries'}</small>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="manager-control-panel">
              <p className="manager-control-empty">No completed rider deliveries recorded for {tripsDate === 'all' ? 'any date yet' : tripsDate}.</p>
            </div>
          )}

          <h2>Delivery Trips &amp; Completed Stops</h2>
          {trips.length ? (
            trips.slice().reverse().map((t) => (
              <article className="manager-control-panel" key={t.id}>
                <div className="manager-control-order-head">
                  <strong>{t.name || t.id}</strong>
                  <span className="manager-control-tag">{t.status || 'Trip'}</span>
                </div>
                <p className="manager-control-help">
                  {t.orders.length} linked stops · {t.orders.filter((o) => o.stage === 'delivered').length} delivered · {t.orders.filter((o) => o.stage === 'failed').length} with issues
                </p>
                {t.orders.map((o) => {
                  const handler = o.deliveredBy || o.claimedBy || o.assigned || 'Unassigned';
                  return (
                    <div className="manager-simple-triprow" key={o.id}>
                      <span>
                        {o.customer}{o.gallonLabel ? ` (${o.gallonLabel})` : ''} · {quantity(o)} gal ·{' '}
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, verticalAlign: 'middle' }}>
                          {renderEmployeeAvatar(handler, 'sm')}
                          <strong>{handler}</strong>
                        </span>
                      </span>
                      <strong>{STATUS[o.stage] || o.stage}</strong>
                    </div>
                  );
                })}
              </article>
            ))
          ) : filteredWorkspaceTrips.length || deliveredOrdersForDate.length ? (
            <>
              {filteredWorkspaceTrips.map((t) => {
                const rider = t.driver || 'Unassigned';
                return (
                  <article className="manager-control-panel" key={t.id}>
                    <div className="manager-control-order-head">
                      <strong className="ab-order-title" title={`${t.id} · ${t.customer}`}>{formatOrderTitle(t.customer, t.orderId || t.id)}</strong>
                      <span className="manager-control-tag">{t.status}</span>
                    </div>
                    {t.gallonLabel && (
                      <div className="gallon-tag-row">
                        <span className="gallon-tag">{t.gallonLabel}</span>
                      </div>
                    )}
                    <p className="manager-control-help" style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                      {renderEmployeeAvatar(rider, 'sm')}
                      <strong>Delivered by: {rider}</strong>
                      <span>· {t.items} · {t.address}</span>
                    </p>
                    {t.failureReason && <p className="manager-control-reason">{t.failureReason}</p>}
                  </article>
                );
              })}
              {deliveredOrdersForDate
                .filter((o) => !filteredWorkspaceTrips.some((t) => t.orderId === o.id))
                .map((o) => {
                  const rider = o.deliveredBy || o.claimedBy || o.assigned || 'Unassigned';
                  return (
                    <article className="manager-control-panel" key={`del-${o.id}`}>
                      <div className="manager-control-order-head">
                        <strong className="ab-order-title" title={`${o.id} · ${o.customer}`}>{formatOrderTitle(o.customer, o.id)}</strong>
                        <span className="manager-control-tag ok">Delivered</span>
                      </div>
                      {o.gallonLabel && (
                        <div className="gallon-tag-row">
                          <span className="gallon-tag">{o.gallonLabel}</span>
                        </div>
                      )}
                      <p className="manager-control-help" style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                        {renderEmployeeAvatar(rider, 'sm')}
                        <strong>Delivered by: {rider}</strong>
                        <span>· {orderSummary(o.items)} · {o.address || o.service}</span>
                      </p>
                    </article>
                  );
                })}
            </>
          ) : (
            <div className="manager-control-panel">
              <p className="manager-control-empty">No trips or deliveries recorded for this date.</p>
            </div>
          )}

          <h2>Borrowed Bottle Collection Queue (Collect-Only)</h2>
          {bottleTasks.filter((t) => isActiveCollectionQueueTask(t)).length ? (
            bottleTasks
              .filter((t) => isActiveCollectionQueueTask(t))
              .map((task) => (
                <article className="manager-control-panel" key={task.id}>
                  <div className="manager-control-order-head">
                    <strong className="ab-order-title">{task.customerName} · {task.id}</strong>
                    <span className="manager-control-tag danger">{task.status}</span>
                  </div>
                  {task.gallonLabel && (
                    <div className="gallon-tag-row">
                      <span className="gallon-tag">{task.gallonLabel}</span>
                    </div>
                  )}
                  {(task.customerReplyNote || task.preferredWindow) && (
                    <p className="manager-control-help" style={{ margin: '4px 0 8px' }}>
                      Confirmed pickup{task.preferredWindow ? ` · ${task.preferredWindow}` : ''}
                      {task.customerReplyNote ? ` — ${task.customerReplyNote}` : ''}
                    </p>
                  )}
                  <div className="manager-control-compare">
                    <div><span>Expected</span><strong className="tnum">{task.expectedQty}</strong></div>
                    <div><span>Verified Returned</span><strong className="tnum">{task.returnedQty}</strong></div>
                    <div><span>Remaining Balance</span><strong className="tnum">{task.remainingQty}</strong></div>
                  </div>
                  {task.shortageNote && <p className="manager-control-reason">Shortage note: {task.shortageNote}</p>}
                  <div className="mgmt-formgrid" style={{ marginTop: 10 }}>
                    <label className="manager-control-field">
                      <span>Returned bottles to stock in (0–{task.remainingQty})</span>
                      <input
                        type="number"
                        min="0"
                        max={task.remainingQty}
                        step="1"
                        value={bottleReturnQtys[task.id] ?? String(task.remainingQty)}
                        onChange={(e) => setBottleReturnQtys((p) => ({ ...p, [task.id]: e.target.value }))}
                      />
                    </label>
                    <label className="manager-control-field">
                      <span>Shortage / return note (optional)</span>
                      <input
                        value={bottleShortageNotes[task.id] || ''}
                        onChange={(e) => setBottleShortageNotes((p) => ({ ...p, [task.id]: e.target.value }))}
                        placeholder="Record partial return or missing container reason"
                      />
                    </label>
                    <div className="manager-review-actions" style={{ gridColumn: '1 / -1' }}>
                      <button
                        type="button"
                        className="manager-control-primary"
                        disabled={verifyingBottleId === task.id}
                        onClick={() => handleManagerVerifyBottleReturn(task)}
                      >
                        <FiCheckCircle /> {verifyingBottleId === task.id ? 'Verifying…' : 'Verify Return & Stock In'}
                      </button>
                    </div>
                  </div>
                </article>
              ))
          ) : (
            <div className="manager-control-panel">
              <p className="manager-control-empty">No pending Collect-Only borrowed bottle retrieval tasks. Queue one from Customers &amp; Borrowed Bottles.</p>
            </div>
          )}

          <h2>Customer Collection Results</h2>
          {pickups.length ? (
            pickups.map((o) => {
              const handler = o.collectedBy || o.claimedBy || o.assigned || 'Unassigned';
              return (
                <article className="manager-control-panel" key={o.id}>
                  <div className="manager-control-order-head">
                    <strong className="ab-order-title" title={`${o.id} · ${o.customer}`}>{formatOrderTitle(o.customer, o.id)}</strong>
                    <span className="manager-control-tag">{STATUS[o.stage] || o.stage}</span>
                  </div>
                  {o.gallonLabel && (
                    <div className="gallon-tag-row">
                      <span className="gallon-tag">{o.gallonLabel}</span>
                    </div>
                  )}
                  <p className="manager-control-help" style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                    {renderEmployeeAvatar(handler, 'sm')}
                    <strong>Handled by: {handler}</strong>
                    <span>· {o.address || 'Address not recorded'}</span>
                  </p>
                  <div className="manager-control-compare">
                    <div><span>Expected</span><strong className="tnum">{quantity(o)}</strong></div>
                    <div><span>Collected</span><strong className="tnum">{o.collectedQty ?? '—'}</strong></div>
                    <div><span>Difference</span><strong className="tnum">{o.collectedQty == null ? '—' : quantity(o) - Number(o.collectedQty)}</strong></div>
                  </div>
                  {o.issueReason && <p className="manager-control-reason">{o.issueReason}</p>}
                </article>
              );
            })
          ) : (
            <p className="manager-control-empty">No collection tasks recorded for this date.</p>
          )}
        </>
      )}

      {page === 'staff' && (
        <>
          <div className="manager-control-title">
            <span>{isOwner ? 'ADMIN TEAM VIEW' : 'TEAM COORDINATION'}</span>
            <h1>Staff Monitoring</h1>
            <p>Active workload, completed refills and deliveries today, and issues per operations staff member.</p>
          </div>

          {/* Desktop (>= 1024px) structured team monitoring table */}
          <div className="ab-desktop-only">
            {people.length ? (
              <div className="ab-table-card">
                <table className="ab-data-table">
                  <thead>
                    <tr>
                      <th>Staff Member</th>
                      <th>Role</th>
                      <th>In Progress</th>
                      <th>Completed Today</th>
                      <th>Issues</th>
                      <th style={{ textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {people.map((name) => {
                      const activeTasks = staffTasks(name);
                      const completedToday = completedTodayCount(name);
                      const totalCompleted = personEvents(name).filter((x) => x.action.includes('completed')).length;
                      const staffIssueCount = issues.filter((o) => assigned(o) === name).length;
                      const expanded = person === name;
                      return (
                        <Fragment key={name}>
                          <tr>
                            <td>
                              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                                {renderEmployeeAvatar(name)}
                                <strong>{name}</strong>
                              </div>
                            </td>
                            <td>
                              <span className="manager-control-tag">{roleLabelFor(employeeRolesByName.get(name.trim().toLowerCase()))}</span>
                            </td>
                            <td className="tnum"><strong>{activeTasks.length}</strong></td>
                            <td className="tnum">
                              <strong>{completedToday}</strong>
                              <span className="mgmt-sub" style={{ marginLeft: 6 }}>({totalCompleted} total)</span>
                            </td>
                            <td className="tnum">
                              <strong style={{ color: staffIssueCount > 0 ? '#b42318' : undefined }}>{staffIssueCount}</strong>
                            </td>
                            <td>
                              <div className="ab-table-actions">
                                <button
                                  type="button"
                                  className={'ab-table-btn' + (expanded ? ' primary' : '')}
                                  onClick={() => setPerson(expanded ? '' : name)}
                                >
                                  {expanded ? 'Hide Activity' : 'View Activity'} <FiArrowRight size={13} aria-hidden="true" />
                                </button>
                              </div>
                            </td>
                          </tr>
                          {expanded && (
                            <tr>
                              <td colSpan={6} style={{ background: 'transparent' }}>
                                <div className="manager-simple-activity" style={{ borderTop: 0, paddingTop: 4 }}>
                                  <h3>Current Tasks ({activeTasks.length})</h3>
                                  {activeTasks.length ? activeTasks.map((o) => (
                                    <p key={o.id}>{formatOrderTitle(o.customer, o.id)} · {STATUS[o.stage] || o.stage}</p>
                                  )) : <p>No currently active tasks.</p>}
                                  <h3>Completed &amp; Recent Activity ({personEvents(name).length})</h3>
                                  {personEvents(name).length ? personEvents(name).slice(0, 12).map((e) => (
                                    <p key={e.id}><FiCheckCircle /> <span>{e.action} · {e.orderId} · {e.quantity} gal <small>{e.at}</small></span></p>
                                  )) : <p>No recorded history yet.</p>}
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="manager-control-empty">No active employee accounts are available to monitor.</p>
            )}
          </div>

          {/* Mobile (< 1024px) stacked staff cards preserved intact */}
          <div className="ab-mobile-only">
            {people.length ? people.map((name) => (
              <article className="manager-control-panel manager-simple-person" key={name}>
                <div className="manager-control-order-head">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                    {renderEmployeeAvatar(name)}
                    <strong>{name}</strong>
                  </span>
                  <span className="manager-control-tag">{roleLabelFor(employeeRolesByName.get(name.trim().toLowerCase()))}</span>
                </div>
                <div className="manager-simple-person-stats">
                  <div><strong className="tnum">{staffTasks(name).length}</strong><small>In progress</small></div>
                  <div><strong className="tnum">{completedTodayCount(name)}</strong><small>Completed today</small></div>
                  <div><strong className="tnum">{issues.filter((o) => assigned(o) === name).length}</strong><small>Issues</small></div>
                </div>
                <button type="button" className="manager-control-secondary" onClick={() => setPerson(person === name ? '' : name)}>
                  {person === name ? 'Hide Activity' : 'View Activity'} <FiArrowRight />
                </button>
                {person === name && (
                  <div className="manager-simple-activity">
                    <h3>Current Tasks</h3>
                    {staffTasks(name).length ? staffTasks(name).map((o) => <p key={o.id}>{formatOrderTitle(o.customer, o.id)} · {STATUS[o.stage] || o.stage}</p>) : <p>No currently active tasks.</p>}
                    <h3>Completed &amp; Recent Activity</h3>
                    {personEvents(name).length ? personEvents(name).map((e) => <p key={e.id}><FiCheckCircle /> <span>{e.action} · {e.orderId} · {e.quantity} gal<small>{e.at}</small></span></p>) : <p>No recorded history yet.</p>}
                  </div>
                )}
              </article>
            )) : <p className="manager-control-empty">No active employee accounts are available to monitor.</p>}
          </div>
        </>
      )}

      {confirmRefill && (
        <div className="manager-simple-overlay" onClick={() => setConfirmRefill('')} role="presentation">
          <section className="manager-simple-sheet" role="dialog" aria-modal="true" aria-label="Preparation Details" onClick={(e) => e.stopPropagation()}>
            <div className="manager-control-order-head">
              <h2>Preparation Details</h2>
              <button type="button" className="manager-control-secondary" onClick={() => setConfirmRefill('')}>Close</button>
            </div>
            <p>Confirm that all containers for <strong>{queue.find((x) => x.id === confirmRefill)?.customer}</strong> are prepared, sealed, and ready for the next stage.</p>
            <button type="button" className="manager-control-primary" onClick={finishRefill}>Mark as Prepared</button>
          </section>
        </div>
      )}

      <UnifiedOrderDetailModal
        order={selectedTask}
        personnelOptions={people}
        readOnly={!canEditOperations}
        actorName={displayName || (isOwner ? 'Owner / Admin' : 'Manager')}
        actorRole={isOwner ? 'owner' : 'manager'}
        isDemo={!isApiMode}
        onClose={() => setStaffTask('')}
        onSave={saveTaskDetails}
        onMarkPaid={isApiMode ? undefined : markStaffTaskPaid}
        onVerifyDigitalPayment={onVerifyDigitalPayment ? async (order) => {
          await onVerifyDigitalPayment(order);
          setStaffTask('');
        } : undefined}
        onCancelOrder={cancelQueueOrder}
        onOpenMap={setMapOrder}
        onBottleChanged={(ord, res) => {
          onNotice?.(`Bottle updated on ${ord.id}: ${res.changeEntry.oldBottleId} → ${res.changeEntry.newBottleId} (${res.changeEntry.reason}).`);
        }}
      />

      {ownerAction && (
        <div className="manager-simple-overlay" role="presentation" onClick={() => { if (!ownerDeliverySaving) setOwnerAction(null); }}>
          <section className="manager-simple-sheet" role="dialog" aria-modal="true" aria-label="Task confirmation" onClick={(e) => e.stopPropagation()}>
            <div className="manager-control-order-head">
              <h2>
                {ownerAction.type === 'collectionSite'
                  ? 'Confirm Customer Collection'
                  : ownerAction.type === 'collectionStation'
                    ? 'Confirm Return to Station'
                    : ownerAction.type === 'cancel'
                      ? 'Cancel Delivery Order'
                      : 'Confirm Delivery'}
              </h2>
              <button type="button" className="manager-control-secondary" disabled={ownerDeliverySaving} onClick={() => setOwnerAction(null)}>Close</button>
            </div>
            <p><strong>{queue.find((x) => x.id === ownerAction.id)?.id} · {queue.find((x) => x.id === ownerAction.id)?.customer}</strong></p>
            {ownerAction.type === 'cancel' ? (
              <>
                <p className="manager-control-help">Cancel this order when no one is available to receive the delivery.</p>
                <label className="manager-control-field">
                  <span>Cancellation reason</span>
                  <select value={ownerCancelReason} onChange={(e) => setOwnerCancelReason(e.target.value)}>
                    {CANCEL_DELIVERY_REASONS.map((r) => (
                      <option key={r} value={r}>{r}</option>
                    ))}
                  </select>
                </label>
                <label className="manager-control-field">
                  <span>Note (optional)</span>
                  <textarea value={ownerCancelNote} onChange={(e) => setOwnerCancelNote(e.target.value)} placeholder="e.g., No one answered at gate or phone" />
                </label>
                {ownerActionError && <p className="manager-control-error" role="alert">{ownerActionError}</p>}
                <button
                  type="button"
                  className="manager-control-primary"
                  style={{ background: '#b42318', borderColor: '#b42318' }}
                  disabled={ownerDeliverySaving}
                  onClick={saveOwnerCancel}
                >
                  <FiXCircle /> {ownerDeliverySaving ? 'Cancelling…' : 'Confirm Cancel Order'}
                </button>
              </>
            ) : ownerAction.type.startsWith('collection') ? (
              <>
                <label className="manager-control-field">
                  <span>{ownerAction.type === 'collectionSite' ? 'Gallons collected from customer' : 'Gallons received at station'}</span>
                  <input type="number" min="0" step="1" inputMode="numeric" value={ownerCollectionQty} onChange={(e) => { setOwnerCollectionQty(e.target.value); setOwnerActionError(''); }} />
                </label>
                <label className="manager-control-field">
                  <span>Container condition</span>
                  <select value={ownerCollectionCondition} onChange={(e) => setOwnerCollectionCondition(e.target.value)}>
                    <option>Good</option>
                    <option>Damaged</option>
                    <option>Needs Cleaning</option>
                  </select>
                </label>
                {ownerActionError && <p className="manager-control-error" role="alert">{ownerActionError}</p>}
                <button type="button" className="manager-control-primary" onClick={saveOwnerCollection}>
                  {ownerAction.type === 'collectionSite' ? 'Save Collection & Return to Station' : 'Confirm Received at Station'}
                </button>
              </>
            ) : (
              <>
                <label className="manager-control-field">
                  <span>Delivery photo (required)</span>
                  <input type="file" accept="image/*" capture="environment" onChange={(e) => { setOwnerDeliveryPhoto(e.target.files?.[0] || null); setOwnerActionError(''); }} />
                </label>
                {(() => {
                  const target = queue.find((x) => x.id === ownerAction.id);
                  const exactCash = getExactCodAmount(target);
                  return (
                    <div className="staffapp-cod-helper" role="status">
                      <span>
                        {exactCash === 0
                          ? `Prepaid (${formatPaymentMethodLabel(target?.paymentMethod || 'Cash')})`
                          : 'COD Cash to Collect (Exact Amount)'}
                      </span>
                      <strong className="is-exact tnum">{formatMoney(exactCash)}</strong>
                    </div>
                  );
                })()}
                <label className="manager-control-field">
                  <span>Delivery note (optional)</span>
                  <textarea value={ownerDeliveryRemarks} onChange={(e) => setOwnerDeliveryRemarks(e.target.value)} placeholder="Customer handover or delivery note" />
                </label>
                {ownerActionError && <p className="manager-control-error" role="alert">{ownerActionError}</p>}
                <button type="button" className="manager-control-primary" disabled={ownerDeliverySaving} onClick={saveOwnerDelivery}>
                  {ownerDeliverySaving ? 'Saving proof…' : 'Save Photo & Confirm Delivery'}
                </button>
                <button
                  type="button"
                  className="manager-control-secondary"
                  style={{ width: '100%', marginTop: 8, color: '#b42318', borderColor: 'rgba(180, 35, 24, 0.35)' }}
                  disabled={ownerDeliverySaving}
                  onClick={() => {
                    const target = queue.find((x) => x.id === ownerAction.id);
                    if (target) openOwnerCancel(target);
                  }}
                >
                  <FiXCircle /> Cancel Order (No Receiver / Unavailable)
                </button>
              </>
            )}
          </section>
        </div>
      )}
      <DigitalReceiptModal order={receiptOrder} onClose={() => setReceiptOrder(null)} />
      <OrderLocationMapModal order={mapOrder} onClose={() => setMapOrder(null)} />
      <OrderChatDrawer
        order={chatOrder}
        senderRole={isOwner ? 'owner' : 'manager'}
        senderName={actor}
        onClose={() => setChatOrder(null)}
        onReschedule={(ord, nextDate) => {
          if (ord.sourceWorkspace === 'manager' && onChangeOrder) {
            onChangeOrder(ord.id, {
              preferredDeliveryDate: nextDate,
              rescheduleRequestedDate: nextDate,
              notes: `${ord.notes ? `${ord.notes} | ` : ''}Rescheduled to ${nextDate}`
            });
          } else {
            saveStaffOrder(ord.id, {
              preferredDeliveryDate: nextDate,
              rescheduleRequestedDate: nextDate,
              notes: `${ord.notes ? `${ord.notes} | ` : ''}Rescheduled to ${nextDate}`
            });
          }
          onNotice(`Order ${ord.id} rescheduled to ${nextDate} (moved to Scheduled / Future).`);
        }}
        onRequestRedelivery={(ord) => {
          setChatOrder(null);
          onReorderToPos?.(ord);
        }}
      />
    </div>
  );
}
