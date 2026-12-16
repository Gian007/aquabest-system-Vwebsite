import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FiActivity, FiAlertTriangle, FiBell, FiCalendar, FiCamera, FiCheck, FiCheckCircle, FiChevronDown, FiChevronRight, FiChevronsLeft, FiChevronsRight, FiClipboard,
  FiDroplet, FiHome, FiLogOut, FiMapPin, FiSearch, FiShield, FiShoppingCart, FiTruck, FiX,
  FiSettings, FiMenu, FiArrowLeft, FiArrowUp, FiArrowDown, FiPlus, FiPackage, FiArrowRight,
  FiTarget, FiFilter, FiTrash2, FiList, FiCheckSquare, FiUsers, FiRefreshCw, FiXCircle, FiFileText, FiMessageSquare
} from 'react-icons/fi';
import logo from '../assets/AquaBest logo.png';
import { usePersonalProfile } from '../hooks/usePersonalProfile.js';
import { isWalkInOrder } from '../utils/orderOrigin.js';
import { sortOperationalQueueWithRushFairness } from '../utils/rushQueuePriority.js';
import {
  canOperatePos,
  loadEmployeePermissionsMap,
  loadLocalEmployeePermissionsMap,
  resolveEmployeePermissions,
  subscribeEmployeePermissions
} from '../services/rbacPermissionsService.js';
import ManagementHeaderActions from './ManagementHeaderActions.jsx';
import StaffPOS, { initialStaffSale } from './StaffPOS.jsx';
import { deliveryQuoteKey } from '../services/deliveryFeeService.js';
import StaffTripWorkspace from './StaffTripWorkspace.jsx';
import OrderLocationMapModal from '../components/OrderLocationMapModal.jsx';
import DigitalReceiptModal from '../components/DigitalReceiptModal.jsx';
import ChangeBottleModal from '../components/ChangeBottleModal.jsx';
import OrderChatDrawer from '../components/OrderChatDrawer.jsx';
import CustomerCancellationRequests from '../components/CustomerCancellationRequests.jsx';
import OrderMetaStrip from '../components/OrderMetaStrip.jsx';
import CustomerDirectory from './CustomerDirectory.jsx';
import BottleHandoverPanel from '../components/BottleHandoverPanel.jsx';
import OrderApprovalModal from '../components/OrderApprovalModal.jsx';
import { clearOfflineOutboxOnLogout } from '../services/offlineOutbox.js';
import { saveLocalProof, getLocalProof } from './staffProofStorage.js';
import { AQUABEST_PRODUCTS, INITIAL_LENT_ASSETS, formatMoney, formatOrderTitle, formatShortTimestamp, resolveProduct } from '../data/managerDemo.js';
import {
  fetchLiveProducts,
  getCachedProducts,
  getDynamicUnitPrice,
  resolveDynamicProduct,
  subscribeProductCatalog
} from '../services/productCatalogService.js';
import { STAFF_DEMO_KEYS, loadStaffDemo, saveStaffDemo } from '../services/staffDemoAdapter.js';
import { isDispenserAsset } from '../services/supabaseDataAdapter.js';
import { managementDataAdapter } from '../services/managementDataAdapter.js';
import { acknowledgeStaffCustomerMessageNotifications, fetchStaffCustomerMessageNotifications } from '../services/orderChatService.js';
import { useSmartScrollNav } from '../hooks/useSmartScrollNav.js';
import { useSidebarLayout } from '../hooks/useSidebarLayout.js';
import {
  cancelRefillOverdueWarning,
  consumeLaunchTarget,
  fireBatchCutoffWarning,
  fireTaskAssignedNotification,
  scheduleRefillOverdueWarning,
  syncNativeWidget,
  triggerHaptic
} from '../services/nativeBridge.js';
import {
  describeOrderBottlesForStaff,
  getOrderBottleChanges
} from '../services/bottleCustodyService.js';
import { formatShortBottleId, formatShortOrderId } from '../utils/shortIds.js';
import {
  ORDER_VERIFICATION_EVENT,
  extractVerificationReasons,
  isOrderPendingManagerVerification,
  reviewFlaggedOrderVerification
} from '../services/orderVerificationService.js';
import {
  AUTO_CANCEL_ACTOR,
  AUTO_CANCEL_REASON,
  isOrderEligibleForEightPmAutoCancel
} from '../utils/deliveryScheduleCutoffs.js';
import { formatPaymentMethodLabel } from '../components/PaymentMethodIcons.jsx';
import { isDigitalPaymentMethod } from '../services/paymentConfigService.js';
import OfflineStatusBanner from '../components/OfflineStatusBanner.jsx';
import { makeClientEventId } from '../services/offlineOutbox.js';
import { normalizePhonePH } from '../services/customerAuth.js';
import { formatUserFacingSupabaseError } from '../services/supabaseClient.js';
import {
  CANCEL_DELIVERY_REASONS,
  DEFAULT_CANCEL_REASON,
  HISTORY_PROCESS_FILTERS,
  buildCancellationNote,
  consolidateOrderHistory,
  getExactCodAmount,
  getOrderProcessSteps,
  isOrderCancelled,
  matchesHistoryProcessFilter,
  matchesOrderSearch
} from '../utils/orderStatusWorkflow.js';
import { buildWelcomeGreeting } from '../utils/portalLabels.js';
import { isOrderEligibleForFulfillment } from '../utils/paymentReferenceValidation.js';
import { computeOrderPaymentSummary } from '../utils/paymentBalance.js';
import './managementWeb.css';
import './staffOperations.css';

const blobToDataUrl = (file) =>
  new Promise((resolve) => {
    if (!file || typeof FileReader === 'undefined') return resolve('');
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });

// Normalizes camera/gallery images (including oversized mobile photos or HEIC/empty MIME) into clean JPEG data URLs
const normalizeProofPhotoToDataUrl = async (file) => {
  if (!file) return '';
  const mime = String(file.type || '').toLowerCase();
  const allowedMimes = ['image/jpeg', 'image/png', 'image/webp'];
  const needsTranscode = !allowedMimes.includes(mime) || Number(file.size || 0) > 2.5 * 1024 * 1024;
  if (!needsTranscode || typeof document === 'undefined' || typeof Image === 'undefined') {
    const raw = await blobToDataUrl(file);
    if (raw.startsWith('data:image/jpeg') || raw.startsWith('data:image/png') || raw.startsWith('data:image/webp')) {
      return raw;
    }
    return raw;
  }
  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = objectUrl;
      });
      const maxDim = 1600;
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const width = Math.max(1, Math.round((img.naturalWidth || 800) * scale));
      const height = Math.max(1, Math.round((img.naturalHeight || 600) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return blobToDataUrl(file);
      ctx.drawImage(img, 0, 0, width, height);
      return canvas.toDataURL('image/jpeg', 0.85);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return blobToDataUrl(file);
  }
};

const {
  orders: STORE_KEY,
  settings: SETTINGS_KEY,
  notifications: NOTIFICATIONS_KEY,
  notificationPrefs: NOTIFICATION_PREFS_KEY,
  trips: TRIPS_KEY
} = STAFF_DEMO_KEYS;

const readTrips = () => {
  const v = loadStaffDemo(TRIPS_KEY, []);
  return Array.isArray(v) ? v : [];
};
const notificationTypes = [
  { id: 'orders', label: 'New orders and queue changes' },
  { id: 'collection', label: 'Collection updates' },
  { id: 'refill', label: 'Preparation updates' },
  { id: 'delivery', label: 'Delivery and pickup updates' }
];
const notificationType = (message) =>
  /collect|container.*station/i.test(message) ? 'collection' : /refill|prepar/i.test(message) ? 'refill' : /deliver|pickup|remittance|trip/i.test(message) ? 'delivery' : 'orders';
const scopedNotificationKey = (key, userId) => `${key}:${userId || 'unassigned'}`;
const readNotificationPrefs = (userId) => {
  try {
    return { orders: true, collection: true, refill: true, delivery: true, ...loadStaffDemo(scopedNotificationKey(NOTIFICATION_PREFS_KEY, userId), {}) };
  } catch {
    return { orders: true, collection: true, refill: true, delivery: true };
  }
};
const compactCount = (n) => (n > 99 ? '99+' : String(n));
const readNotifications = (userId) => {
  const n = loadStaffDemo(scopedNotificationKey(NOTIFICATIONS_KEY, userId), []);
  return Array.isArray(n) ? n.filter((entry) => entry?.recipientUserId === userId) : [];
};

const widgetCatalog = [
  { id: 'active', label: 'Active Task Pin' },
  { id: 'quick', label: 'Quick Walk-in POS' },
  { id: 'urgent', label: 'Urgent Queue Preview' },
  { id: 'shift', label: 'Shift Progress Snapshot' }
];
const defaultSettings = {
  widgets: [
    { id: 'active', enabled: true },
    { id: 'quick', enabled: true },
    { id: 'urgent', enabled: true },
    { id: 'shift', enabled: false }
  ],
  previewCount: 2,
  dailyTarget: 40,
  shortcuts: [
    { id: 'purified_round5', label: 'Purified Round', quantity: 1 },
    { id: 'purified_slim5', label: 'Purified Slim', quantity: 1 },
    { id: 'alkaline5', label: 'Alkaline 5G', quantity: 1 },
    { id: 'ayala_commercial5', label: 'Ayala 5G ×2', quantity: 2 }
  ]
};
const readSettings = () => {
  try {
    const found = loadStaffDemo(SETTINGS_KEY, null);
    if (!found) return defaultSettings;
    const validShortcuts = Array.isArray(found.shortcuts)
      ? found.shortcuts.filter((v) => AQUABEST_PRODUCTS.some((p) => p.id === v.id)).slice(0, 4)
      : [];
    return {
      ...defaultSettings,
      ...found,
      widgets: [
        ...(Array.isArray(found.widgets) ? found.widgets.filter((v) => widgetCatalog.some((w) => w.id === v.id)) : []),
        ...defaultSettings.widgets.filter((v) => !found.widgets?.some((w) => w.id === v.id))
      ],
      shortcuts: validShortcuts.length ? validShortcuts : defaultSettings.shortcuts
    };
  } catch {
    return defaultSettings;
  }
};

const elapsed = (o, clock) => {
  const entered = o.createdAtISO ? new Date(o.createdAtISO) : new Date();
  if (!o.createdAtISO && o.createdAt) {
    const m = o.createdAt.match(/(\d+):(\d+)\s*(AM|PM)/i);
    if (m) entered.setHours((Number(m[1]) % 12) + (m[3].toUpperCase() === 'PM' ? 12 : 0), Number(m[2]), 0, 0);
  }
  const mins = Math.max(0, Math.floor((clock - entered.getTime()) / 60000));
  return { mins, label: mins < 60 ? `${mins}m ago` : `${Math.floor(mins / 60)}h ${mins % 60}m ago` };
};
const orderItems = (o) =>
  (o.items?.length ? o.items : [{ sizeId: 'purified_round5', quantity: o.quantity || 1 }])
    .map((item) => {
      const p = resolveProduct(item.sizeId);
      return `${item.quantity} × ${p ? p.label : item.sizeId}`;
    })
    .join(' · ');
const quickProductImage = (id, products = null) => {
  const found = resolveDynamicProduct(id, products);
  return found?.displayImage || found?.image || '';
};
const activeType = (o) =>
  ['collectionClaimed', 'collectionTransit'].includes(o.stage) ? 'collection' : o.stage === 'refilling' ? 'refill' : ['delivery', 'out'].includes(o.stage) ? 'delivery' : 'pickup';
const activeTypeLabel = (o) =>
  activeType(o) === 'collection' ? 'Collect' : activeType(o) === 'refill' ? 'Refill' : activeType(o) === 'delivery' ? 'Delivery' : 'Pickup';
const getOrderQuantity = (o) => (o.items?.length ? o.items.reduce((sum, item) => sum + Number(item.quantity || 0), 0) : Number(o.quantity || 0));
const badgeText = (o) => {
  const mode = o.service === 'Pickup' || o.service === 'Drop-off for Later Pickup' ? 'Pickup' : o.service === 'Walk-in' ? 'Walk-in' : 'Delivery';
  const methodLabel = formatPaymentMethodLabel(o.paymentMethod || 'Cash');
  const pay = o.paymentStatus === 'Paid' ? 'Paid' : methodLabel === 'Cash' ? 'COD' : methodLabel;
  return `${pay} · ${mode}`;
};

// Verified Milan Residenze / Trees Residences / Ayala Fairview seed queue (NO Walk-in counter sales queued!)
const seed = [
  { id: 'AB-3011', customer: 'Liza Navarro', gallonLabel: 'T9-111', phone: '09170001001', source: 'Messenger', items: [{ sizeId: 'purified_round5', quantity: 3 }], quantity: 3, service: 'Delivery', address: 'Tower 9 Unit 111, Trees Residences, Fairview', latitude: 14.7284, longitude: 121.0623, notes: 'Call lobby guard on arrival.', amount: 135, stage: 'pending', claimedBy: null, paymentMethod: 'Cash', paymentStatus: 'Unpaid', createdAt: '10:12 AM' },
  { id: 'AB-3012', customer: 'Ayala Fairview — BDO Branch', gallonLabel: 'Ayala — BDO', phone: '09170001003', source: 'Phone', items: [{ sizeId: 'ayala_commercial5', quantity: 4 }], quantity: 4, service: 'Delivery', address: 'G/F Ayala Fairview Terraces, QC', latitude: 14.7343, longitude: 121.0575, notes: 'Commercial pantry delivery.', amount: 180, stage: 'ready', claimedBy: null, paymentMethod: 'Cash', paymentStatus: 'Unpaid', createdAt: '10:18 AM' },
  { id: 'AB-3013', customer: 'Grace Soriano', gallonLabel: 'Blk 4 Lot 12 Milan', phone: '09170001004', source: 'Online', items: [{ sizeId: 'alkaline5', quantity: 2 }], quantity: 2, service: 'Delivery', address: 'Blk 4 Lot 12, Milan Residenze, Fairview', latitude: 14.7269, longitude: 121.0616, notes: 'Leave inside covered gate.', amount: 130, stage: 'ready', claimedBy: null, paymentMethod: 'Cash', paymentStatus: 'Unpaid', createdAt: '10:21 AM' },
  { id: 'AB-3014', customer: 'Dante Pascual', gallonLabel: 'T4-508', phone: '09170001002', source: 'Messenger', items: [{ sizeId: 'purified_slim5', quantity: 2 }], quantity: 2, service: 'Pickup', address: '', notes: 'Dropped off empties earlier — collecting at 4 PM.', amount: 90, stage: 'pickup', claimedBy: null, paymentMethod: 'Cash', paymentStatus: 'Unpaid', createdAt: '10:23 AM' },
  { id: 'AB-3015', customer: 'Arnel Ocampo', gallonLabel: 'T2-304', phone: '09170001006', source: 'Messenger', items: [{ sizeId: 'purified_round5', quantity: 2 }], quantity: 2, service: 'Delivery', address: 'Tower 2 Unit 304, Trees Residences, Fairview', latitude: 14.7279, longitude: 121.0619, notes: 'Collect and return same 2 labeled T2-304 gallons.', amount: 90, stage: 'collection', claimedBy: null, collectionRequired: true, paymentMethod: 'Cash', paymentStatus: 'Unpaid', createdAt: '10:25 AM' }
];
const read = () => {
  const value = loadStaffDemo(STORE_KEY, null);
  if (!Array.isArray(value) || value.some((o) => o.id === 'AB-1024')) {
    saveStaffDemo(STORE_KEY, seed);
    return seed;
  }
  return value;
};
const labels = {
  collection: 'Pending Collection',
  collectionClaimed: 'Collection Claimed',
  collectionTransit: 'Returning to Station',
  manager_review: 'Pending Manager Verification',
  pending: 'Pending Preparation',
  refilling: 'Preparing',
  ready: 'Ready for Delivery',
  pickup: 'Ready for Pickup',
  delivery: 'Delivery Claimed',
  out: 'Out for Delivery',
  delivered: 'Delivered',
  picked: 'Picked Up',
  walkin_completed: 'Completed (Walk-in Counter)',
  failed: 'Delivery Issue'
};
const now = () => new Date().toLocaleString('en-PH');
const localToday = () => new Date().toLocaleDateString('en-CA');
const completedDateOf = (order) => {
  const value = order.completedAtISO || order.completed_at || order.cancelledAt || order.business_date || order.date || order.createdAtISO || order.created_at || '';
  if (!value) return '';
  const str = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime()) ? str.slice(0, 10) : parsed.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
};

export default function StaffOperations({ onLogout, onSessionUpdate, staffSession }) {
  const currentStaffId = staffSession?.username || 'staff';
  const currentUserId = staffSession?.userId || '';
  const account = usePersonalProfile(currentUserId);
  const staffDisplayName = account.profile?.name || staffSession?.label || 'Staff';
  const isApiMode = !managementDataAdapter.isDemo;
  const [orders, setOrders] = useState(() => (isApiMode ? [] : read()));
  const [trips, setTrips] = useState(() => (isApiMode ? [] : readTrips()));
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine !== false);
  const [notifications, setNotifications] = useState(() => readNotifications(currentUserId));
  const [notificationPrefs, setNotificationPrefs] = useState(() => readNotificationPrefs(currentUserId));
  const [mapOrder, setMapOrder] = useState(null);
  const [notificationOpen, setNotificationOpen] = useState(false);
  const [notificationView, setNotificationView] = useState('list');
  const [toast, setToast] = useState(null);
  const [collectionForm, setCollectionForm] = useState(null);
  const [collectionQty, setCollectionQty] = useState('');
  const [collectionCondition, setCollectionCondition] = useState('Good');
  const [collectionError, setCollectionError] = useState('');
  const [settings, setSettings] = useState(readSettings);
  const [sale, setSale] = useState(initialStaffSale);
  const [savingSale, setSavingSale] = useState(false);
  const [clock, setClock] = useState(Date.now());
  const [dragging, setDragging] = useState(null);
  const [page, setPage] = useState('home');
  const [openGroups, setOpenGroups] = useState({ ops: true, records: true, workspace: true });
  const [prevPage, setPrevPage] = useState('home');
  const [lastCompletedSale, setLastCompletedSale] = useState(null);
  const [unseenCompletedCount, setUnseenCompletedCount] = useState(0);
  const [recentDelivered, setRecentDelivered] = useState(null);
  const [requestedTasksTab, setRequestedTasksTab] = useState(null);
  const [tab, setTab] = useState('all');
  const [taskFilter, setTaskFilter] = useState('all');
  const [historyFilter, setHistoryFilter] = useState('All');
  const [historyDate, setHistoryDate] = useState('');
  const [historyDateOpen, setHistoryDateOpen] = useState(false);
  const [approvalOrder, setApprovalOrder] = useState(null);
  const [claimingApprovalId, setClaimingApprovalId] = useState('');
  const [myActivityEvents, setMyActivityEvents] = useState([]);
  const [myActivityLoading, setMyActivityLoading] = useState(false);
  const [myActivityError, setMyActivityError] = useState('');
  const [bottleHandoverBatches, setBottleHandoverBatches] = useState([]);
  const [bottleHandoverUnsupported, setBottleHandoverUnsupported] = useState(false);

  const staffOwnerContext = useMemo(
    () => ({
      authUserId: currentUserId || '',
      employeeId: staffSession?.employeeId || ''
    }),
    [currentUserId, staffSession?.employeeId]
  );

  const completeStaffTaskWithOwner = (event) =>
    managementDataAdapter.completeMyTaskWithOfflineSupport({
      ...event,
      ownerAuthUserId: staffOwnerContext.authUserId,
      ownerEmployeeId: staffOwnerContext.employeeId
    });

  const handleStaffLogout = () => {
    clearOfflineOutboxOnLogout(staffOwnerContext);
    onLogout?.();
  };

  const refreshMyBottleHandovers = async () => {
    if (!isApiMode) return;
    try {
      const res = await managementDataAdapter.loadBottleHandoverBatches?.({ limit: 100 });
      if (res) {
        setBottleHandoverBatches(Array.isArray(res.batches) ? res.batches : []);
        setBottleHandoverUnsupported(Boolean(res.unsupported));
      }
    } catch {
      // Non-blocking
    }
  };

  useEffect(() => {
    if (page !== 'tasks' || !isApiMode) return undefined;
    refreshMyBottleHandovers();
    return undefined;
  }, [page, isApiMode]);

  useEffect(() => {
    if (page !== 'history' || !isApiMode) return undefined;
    let active = true;
    setMyActivityLoading(true);
    setMyActivityError('');
    managementDataAdapter.listMyStaffActivityHistory?.(80)
      .then((rows) => {
        if (active) setMyActivityEvents(Array.isArray(rows) ? rows : []);
      })
      .catch((err) => {
        if (active) {
          setMyActivityEvents([]);
          setMyActivityError(formatUserFacingSupabaseError(err, 'staff-activity-history'));
        }
      })
      .finally(() => {
        if (active) setMyActivityLoading(false);
      });
    return () => { active = false; };
  }, [page, isApiMode]);
  const [search, setSearch] = useState('');
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [sortOrder, setSortOrder] = useState('oldest');
  const [stageFilter, setStageFilter] = useState('all');
  const [draftSort, setDraftSort] = useState('oldest');
  const [draftStage, setDraftStage] = useState('all');
  const [selected, setSelected] = useState([]);
  const [selectedCollection, setSelectedCollection] = useState([]);
  const [detail, setDetail] = useState(null);
  const [notice, setNotice] = useState('');
  const [photo, setPhoto] = useState(null);
  const [proofSaving, setProofSaving] = useState(false);
  const [proofPreview, setProofPreview] = useState(null);
  const [proofError, setProofError] = useState('');
  const [remarks, setRemarks] = useState('');
  const [cameraOrder, setCameraOrder] = useState(null);
  const [cancelTargetId, setCancelTargetId] = useState(null);
  const [cancelReason, setCancelReason] = useState(DEFAULT_CANCEL_REASON);
  const [cancelNote, setCancelNote] = useState('');
  const [cancellingOrder, setCancellingOrder] = useState(false);
  const [receiptOrder, setReceiptOrder] = useState(null);
  const [chatOrder, setChatOrder] = useState(null);
  const [changeBottleState, setChangeBottleState] = useState(null); // { order, currentBottleId }
  const [bottleSyncTick, setBottleSyncTick] = useState(0);
  const [liveProducts, setLiveProducts] = useState(() => getCachedProducts({ activeOnly: true }));
  const remoteMessageNotificationIds = useRef(new Set());
  const remoteMessageNotificationSnapshotReady = useRef(false);
  const notifiedCancellationRequests = useRef(new Set());

  useEffect(() => {
    let active = true;
    fetchLiveProducts({ activeOnly: true }).then((rows) => {
      if (active && Array.isArray(rows) && rows.length) setLiveProducts(rows);
    });
    const unsub = subscribeProductCatalog(
      (rows) => {
        if (active && Array.isArray(rows) && rows.length) setLiveProducts(rows);
      },
      { activeOnly: true }
    );
    return () => {
      active = false;
      unsub();
    };
  }, []);
  const cameraRef = useRef(null);
  const galleryRef = useRef(null);
  const touchStart = useRef(null);
  const seenAssignmentsRef = useRef(new Set());
  const batchWarnedRef = useRef(new Set());
  const overdueWarnedRef = useRef(new Set());
  const tripMutationRef = useRef(false);
  const [customers, setCustomers] = useState([]);
  const [lentAssets, setLentAssets] = useState(() => managementDataAdapter.isDemo ? INITIAL_LENT_ASSETS.filter((asset) => !isDispenserAsset(asset)) : []);

  useEffect(() => {
    if (!isApiMode && !saveStaffDemo(STORE_KEY, orders)) setNotice('Browser storage is unavailable; changes may not persist.');
  }, [orders, isApiMode]);

  useEffect(() => {
    if (isApiMode) return undefined;
    const enforceCutoff = () => {
      setOrders((prev) => {
        let changed = false;
        const next = prev.map((o) => {
          if (!isOrderEligibleForEightPmAutoCancel(o)) return o;
          changed = true;
          return {
            ...o,
            stage: 'failed',
            status: 'Cancelled',
            cancelReason: AUTO_CANCEL_REASON,
            cancelledBy: AUTO_CANCEL_ACTOR,
            cancelledAt: new Date().toISOString(),
            issueReason: AUTO_CANCEL_REASON,
            notes: buildCancellationNote(o.notes, AUTO_CANCEL_REASON, 'Order was not processed before 8:00 PM', AUTO_CANCEL_ACTOR)
          };
        });
        return changed ? next : prev;
      });
    };
    enforceCutoff();
    const timer = setInterval(enforceCutoff, 60000);
    return () => clearInterval(timer);
  }, [isApiMode]);

  // In API Mode, hydrate Staff Queues live from the central backend & poll every 5 seconds
  useEffect(() => {
    if (!isApiMode) return undefined;
    const syncFromApi = async () => {
      try {
        // Phase C2: Staff 5s browser polling is strictly read-only — never triggers station-wide EOD mutations.
        const ws = await managementDataAdapter.loadWorkspace();
        let remittanceByOrder = new Map();
        try {
          const shared = await managementDataAdapter.loadCashRemittances();
          remittanceByOrder = new Map(shared.map(row => [row.order_id, row]));
        } catch (error) {
          setNotice(prev => prev || formatUserFacingSupabaseError(error, 'staff-remittance-load'));
        }
        if (ws?.backendError) {
          setNotice((prev) => prev || formatUserFacingSupabaseError(ws.backendError, 'staff-workspace-sync'));
        }
        if (Array.isArray(ws?.customers)) setCustomers(ws.customers);
        if (Array.isArray(ws?.lentAssets)) setLentAssets(ws.lentAssets.filter((asset) => !isDispenserAsset(asset)));
        if (Array.isArray(ws?.trips)) {
          const myTrips = staffSession?.employeeId
            ? ws.trips.filter((trip) => String(trip.assignedEmployeeId || '') === String(staffSession.employeeId))
            : [];
          setTrips(myTrips);
        }
        if (!Array.isArray(ws?.orders)) return;
        setOrders((prev) => {
          const localById = new Map(prev.map((o) => [o.id, o]));
          const isFirstLoad = seenAssignmentsRef.current.size === 0 && prev.length === 0;
          return ws.orders.map((o) => {
            const existing = localById.get(o.id);
            const isWalkIn = o.source === 'Walk-in' || o.service === 'Walk-in';
            const collectionRequired = o.service === 'Collect & Return (Same Bottles)';
            const isPickup = o.service === 'Drop-off for Later Pickup' || o.service === 'Pickup';
            const cancelled = isOrderCancelled(o);
            const heldForManager = !cancelled && isOrderPendingManagerVerification(o);
            let stage = 'pending';
            if (cancelled) stage = 'failed';
            else if (heldForManager) stage = 'manager_review';
            else if (isWalkIn && o.status === 'Completed') stage = 'walkin_completed';
            else if (o.status === 'Delivered') stage = 'delivered';
            else if (o.status === 'Picked Up') stage = 'picked';
            else if (o.status === 'Completed') stage = isPickup ? 'picked' : 'delivered';
            else if (o.status === 'Out for Delivery') stage = 'out';
            else if (o.status === 'Ready') stage = isPickup ? 'pickup' : (o.staffTaskKind === 'delivery' || o.assignedEmployeeId || o.assignedUserId) ? 'delivery' : 'ready';
            else if (o.status === 'Preparing') stage = 'refilling';
            else if (o.staffTaskKind === 'collection') stage = Number(o.actualEmptiesCollected) > 0 ? 'collectionTransit' : 'collectionClaimed';
            else if (collectionRequired && ['Pending Confirmation', 'Confirmed'].includes(o.status) && !(Number(o.actualEmptiesCollected) > 0)) stage = 'collection';
            else stage = 'pending';

            const resolvedStage = stage;
            const assignedStaff = o.assigned && !['Unassigned', 'Station Counter'].includes(o.assigned) ? o.assigned : null;
            const assignmentMatchesCurrentStaff = Boolean(
              (staffSession?.employeeId && String(o.assignedEmployeeId || '') === String(staffSession.employeeId)) ||
              (currentUserId && o.assignedUserId === currentUserId) ||
              (!isApiMode && assignedStaff && assignedStaff.toLowerCase() === currentStaffId.toLowerCase())
            );
            const resolvedClaimedBy = assignmentMatchesCurrentStaff
              ? currentStaffId
              : (['refilling', 'out', 'collectionClaimed', 'collectionTransit', 'delivery'].includes(stage) ? assignedStaff : null);

            const isAssignedToMe =
              assignmentMatchesCurrentStaff &&
              !['walkin_completed', 'delivered', 'picked', 'failed'].includes(resolvedStage);
            const assignKey = `${o.id}:${assignedStaff}:${resolvedStage}`;
            if (isAssignedToMe && !seenAssignmentsRef.current.has(assignKey)) {
              seenAssignmentsRef.current.add(assignKey);
              if (!isFirstLoad) {
                fireTaskAssignedNotification({ ...o, stage: resolvedStage });
                notify(`New task assigned to you: ${formatOrderTitle(o.customer, o.id)}`);
              }
            }

            return {
              ...(existing || {}),
              id: o.id,
              customer: o.customer,
              gallonLabel: o.gallonLabel || '',
              source: o.source,
              // Preserve authoritative fulfillment service type (especially 'Collect & Return (Same Bottles)')
              service: o.service || (isWalkIn ? 'Walk-in' : isPickup ? 'Pickup' : 'Delivery'),
              collectionRequired,
              collectedQty: o.actualEmptiesCollected ?? existing?.collectedQty,
              items: o.items || [],
              quantity: (o.items || []).reduce((n, it) => n + (Number(it.quantity) || 0), 0),
              amount: o.amount,
              phone: o.phone || existing?.phone || '',
              address: o.address || o.notes || '',
              latitude: o.latitude ?? existing?.latitude ?? null,
              longitude: o.longitude ?? existing?.longitude ?? null,
              tripId: o.tripId || existing?.tripId || null,
              assignedUserId: o.assignedUserId || null,
              assignedEmployeeId: o.assignedEmployeeId || null,
              customerUserId: o.customerUserId || null,
              notes: o.notes || '',
              status: cancelled ? 'Cancelled' : o.status,
              ownership: o.ownership || existing?.ownership || 'own',
              assignedBottleIds: Array.isArray(o.assignedBottleIds) ? o.assignedBottleIds : (existing?.assignedBottleIds || []),
              bottleChanges: Array.isArray(o.bottleChanges) ? o.bottleChanges : (existing?.bottleChanges || []),
              requiresManagerVerification: Boolean(o.requiresManagerVerification),
              managerVerificationStatus: o.managerVerificationStatus || '',
              manager_verification_status: o.managerVerificationStatus || '',
              managerVerificationReasons: Array.isArray(o.managerVerificationReasons) ? o.managerVerificationReasons : [],
              managerVerifiedBy: o.managerVerifiedBy || '',
              managerVerifiedAt: o.managerVerifiedAt || null,
              verificationClaimedBy: o.verificationClaimedBy || null,
              verificationClaimedByName: o.verificationClaimedByName || '',
              verificationClaimedAt: o.verificationClaimedAt || null,
              carriedOverAt: o.carriedOverAt || null,
              carriedOverDays: Number(o.carriedOverDays || 0),
              cancelReason: o.cancelReason || existing?.cancelReason || '',
              cancelledBy: o.cancelledBy || existing?.cancelledBy || '',
              cancelledAt: o.cancelledAt || existing?.cancelledAt || null,
              cancellationRequestStatus: o.cancellationRequestStatus || '',
              cancellationRequestReason: o.cancellationRequestReason || '',
              cancellationRequestNote: o.cancellationRequestNote || '',
              cancellationRequestedAt: o.cancellationRequestedAt || null,
              cancellationReviewedBy: o.cancellationReviewedBy || '',
              cancellationReviewedAt: o.cancellationReviewedAt || null,
              cancellationReviewNote: o.cancellationReviewNote || '',
              preferredDeliveryDate: o.preferredDeliveryDate || '',
              rescheduleRequestedDate: o.rescheduleRequestedDate || '',
              paymentMethod: o.paymentMethod || 'Cash',
              paymentStatus: o.paymentStatus || 'Unpaid',
              payment_status: o.paymentStatus || 'Unpaid',
              paymentOption: o.paymentOption || existing?.paymentOption || '',
              // NEVER replace missing authoritative amountPaid with misleading 0
              amountPaid: o.amountPaid ?? existing?.amountPaid ?? null,
              remainingBalance: o.remainingBalance ?? existing?.remainingBalance ?? null,
              downPaymentRequired: o.downPaymentRequired ?? existing?.downPaymentRequired ?? 0,
              paymentAccountSnapshot: o.paymentAccountSnapshot || existing?.paymentAccountSnapshot || null,
              paymentReferenceReview: o.paymentReferenceReview || '',
              paymentReferenceReviewReason: o.paymentReferenceReviewReason || '',
              isRush: Boolean(o.isRush ?? existing?.isRush),
              rushFee: Number(o.rushFee ?? existing?.rushFee ?? 0),
              reference: o.reference || '',
              createdAtISO: o.created_at || `${o.date}T09:00:00+08:00`,
              completedAtISO: o.completed_at || o.cancelledAt || existing?.completedAtISO || '',
              createdAt: formatShortTimestamp(o.created_at || o.date),
              stage: resolvedStage,
              cashCollected: o.actualCashCollected ?? existing?.cashCollected,
              remittanceId: remittanceByOrder.get(o.id)?.id || null,
              remittanceReviewNote: remittanceByOrder.get(o.id)?.followup_note || remittanceByOrder.get(o.id)?.review_note || '',
              remittance: remittanceByOrder.get(o.id)?.status || existing?.remittance,
              claimedBy: resolvedClaimedBy
            };
          });
        });
      } catch {
        // Keep current queue if backend temporarily unreachable
      }
    };
    syncFromApi();
    window.addEventListener('focus', syncFromApi);
    window.addEventListener(ORDER_VERIFICATION_EVENT, syncFromApi);
    const pollId = setInterval(() => {
      if (document.visibilityState === 'visible') syncFromApi();
    }, 5000);
    return () => {
      window.removeEventListener('focus', syncFromApi);
      window.removeEventListener(ORDER_VERIFICATION_EVENT, syncFromApi);
      clearInterval(pollId);
    };
  }, [isApiMode, currentStaffId, currentUserId, staffSession?.employeeId]);
  useEffect(() => {
    if (!isApiMode && !saveStaffDemo(TRIPS_KEY, trips)) setNotice('Trip history could not be saved in this browser.');
  }, [trips, isApiMode]);
  useEffect(() => {
    const connected = () => setOnline(navigator.onLine !== false);
    window.addEventListener('online', connected);
    window.addEventListener('offline', connected);
    return () => {
      window.removeEventListener('online', connected);
      window.removeEventListener('offline', connected);
    };
  }, []);
  useEffect(() => () => { if (proofPreview) URL.revokeObjectURL(proofPreview); }, [proofPreview]);
  useEffect(() => { saveStaffDemo(scopedNotificationKey(NOTIFICATIONS_KEY, currentUserId), notifications); }, [notifications, currentUserId]);
  useEffect(() => { saveStaffDemo(scopedNotificationKey(NOTIFICATION_PREFS_KEY, currentUserId), notificationPrefs); }, [notificationPrefs, currentUserId]);
  useEffect(() => {
    if (!notificationOpen) return;
    const close = (e) => { if (e.key === 'Escape') setNotificationOpen(false); };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [notificationOpen]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 6500);
    return () => clearTimeout(timer);
  }, [toast]);

  const notify = (message) => {
    const type = notificationType(message);
    const event = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, recipientUserId: currentUserId, message, type, read: false, time: now() };
    setNotifications((prev) => [event, ...prev].slice(0, 60));
    if (notificationPrefs[type] !== false) setToast(event);
  };

  useEffect(() => {
    for (const order of orders) {
      if (order.cancellationRequestStatus !== 'Pending') continue;
      const requestKey = `${order.id}:${order.cancellationRequestedAt || ''}`;
      if (notifiedCancellationRequests.current.has(requestKey)) continue;
      notifiedCancellationRequests.current.add(requestKey);
      notify(`Customer requested cancellation: ${order.customer || 'Customer'} · ${order.id}`);
    }
  }, [orders]);

  useEffect(() => {
    if (!isApiMode || !currentUserId) return undefined;
    let active = true;
    const poll = async () => {
      try {
        const remoteNotifications = await fetchStaffCustomerMessageNotifications();
        if (!active) return;
        const unseen = remoteNotifications.filter((item) => !remoteMessageNotificationIds.current.has(item.id));
        for (const item of remoteNotifications) remoteMessageNotificationIds.current.add(item.id);
        if (remoteMessageNotificationSnapshotReady.current && unseen.length) {
          const newest = unseen.find((item) => !item.read);
          if (newest && notificationPrefs.orders !== false) setToast(newest);
        }
        remoteMessageNotificationSnapshotReady.current = true;
        setNotifications((current) => {
          const merged = new Map(remoteNotifications.map((item) => [item.id, item]));
          for (const item of current) if (!merged.has(item.id)) merged.set(item.id, item);
          return [...merged.values()].sort((a, b) => Date.parse(b.createdAt || b.time || 0) - Date.parse(a.createdAt || a.time || 0)).slice(0, 60);
        });
      } catch (error) {
        console.error('[staff-customer-chat-notifications] Could not load saved staff notifications:', error);
      }
    };
    poll();
    const timer = window.setInterval(poll, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [isApiMode, currentUserId, notificationPrefs.orders]);

  const reviewCustomerCancellation = async (order, decision) => {
    const { order: reviewed } = await managementDataAdapter.reviewCustomerCancellation(order.id, decision);
    setOrders((current) => current.map((item) => item.id === order.id ? { ...item, ...reviewed } : item));
    const resultText = decision === 'approve' ? 'approved and cancelled' : 'declined';
    setNotice(`Customer cancellation request for ${order.id} was ${resultText}.`);
    notify(`Customer cancellation request ${resultText}: ${order.customer || 'Customer'} · ${order.id}`);
  };
  const markNotificationsRead = (ids) => {
    setNotifications((prev) => prev.map((n) => (ids.includes(n.id) ? { ...n, read: true } : n)));
    const remoteIds = ids.filter((id) => remoteMessageNotificationIds.current.has(id));
    if (remoteIds.length) acknowledgeStaffCustomerMessageNotifications(remoteIds).catch((error) => {
      console.error('[staff-customer-chat-notifications] Could not mark saved notifications read:', error);
      setNotice('The notification could not be marked read on the server. Check your connection and retry.');
    });
  };
  const deleteNotification = (id) => setNotifications((prev) => prev.filter((n) => n.id !== id));
  const notificationUnread = notifications.filter((n) => !n.read).length;
  const openNotificationPage = (view = 'list') => {
    setNotificationView(view);
    show('notifications');
  };

  useEffect(() => { saveStaffDemo(SETTINGS_KEY, settings); }, [settings]);
  useEffect(() => {
    const id = setInterval(() => setClock(Date.now()), 60000);
    return () => clearInterval(id);
  }, []);

  // Keep Android Business Home Screen Widget updated + monitor 15-min overdue refills & Batch 1 / Batch 2 cutoff windows
  useEffect(() => {
    const pendingRefillsCount = orders.filter((o) => o.stage === 'pending' || o.stage === 'refilling').length;
    const readyDeliveryCount = orders.filter((o) => o.stage === 'ready').length;
    const todayDate = localToday();
    const todaySalesAmt = orders
      .filter((o) => (o.stage === 'walkin_completed' || o.stage === 'delivered' || o.stage === 'picked') && (!o.createdAtISO || o.createdAtISO.startsWith(todayDate)))
      .reduce((sum, o) => sum + (Number(o.amount) || 0), 0);
    syncNativeWidget({
      pendingRefills: pendingRefillsCount,
      readyDelivery: readyDeliveryCount,
      todaySales: formatMoney(todaySalesAmt)
    });

    // Check active refills claimed > 15 minutes ago
    orders
      .filter((o) => o.stage === 'refilling' && o.refillClaimedAtMS)
      .forEach((o) => {
        const mins = Math.floor((clock - o.refillClaimedAtMS) / 60000);
        if (mins >= 15 && !overdueWarnedRef.current.has(o.id)) {
          overdueWarnedRef.current.add(o.id);
          const warnMsg = `Preparation Overdue (15m+): ${formatOrderTitle(o.customer, o.id)} — finish sealing soon.`;
          setNotice(warnMsg);
          notify(warnMsg);
          triggerHaptic('warning');
        }
      });

    // Batch 1 (9:00–11:00 AM) & Batch 2 (1:00–4:00 PM) cutoff warnings 15–20 mins before dispatch
    if (pendingRefillsCount > 0) {
      const nowDate = new Date(clock);
      const minsOfDay = nowDate.getHours() * 60 + nowDate.getMinutes();
      const dayKey = nowDate.toLocaleDateString('en-CA');
      if (minsOfDay >= 8 * 60 + 40 && minsOfDay <= 9 * 60 + 5 && !batchWarnedRef.current.has(`b1-${dayKey}`)) {
        batchWarnedRef.current.add(`b1-${dayKey}`);
        fireBatchCutoffWarning('Batch 1 (9:00 AM)', pendingRefillsCount);
        notify(`Batch 1 dispatch soon: ${pendingRefillsCount} order(s) still need preparation!`);
      }
      if (minsOfDay >= 12 * 60 + 40 && minsOfDay <= 13 * 60 + 5 && !batchWarnedRef.current.has(`b2-${dayKey}`)) {
        batchWarnedRef.current.add(`b2-${dayKey}`);
        fireBatchCutoffWarning('Batch 2 (1:00 PM)', pendingRefillsCount);
        notify(`Batch 2 dispatch soon: ${pendingRefillsCount} order(s) still need preparation!`);
      }
    }
  }, [orders, clock]);

  // Handle "+ Quick Walk-in POS" deep link from Android Home Screen Widget
  useEffect(() => {
    const handleTarget = (target) => {
      if (target === 'page:pos') {
        setPage('pos');
        setDetail(null);
        window.scrollTo(0, 0);
      }
    };
    const pending = consumeLaunchTarget();
    if (pending) handleTarget(pending);
    const onEvent = (e) => handleTarget(e.detail);
    window.addEventListener('aquabest:launchTarget', onEvent);
    return () => window.removeEventListener('aquabest:launchTarget', onEvent);
  }, []);

  const setWidget = (id, enabled) => setSettings((prev) => ({ ...prev, widgets: prev.widgets.map((w) => (w.id === id ? { ...w, enabled } : w)) }));
  const moveWidget = (id, delta) =>
    setSettings((prev) => {
      const list = [...prev.widgets];
      const i = list.findIndex((w) => w.id === id);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= list.length) return prev;
      [list[i], list[j]] = [list[j], list[i]];
      return { ...prev, widgets: list };
    });
  const reorderWidget = (from, to) =>
    setSettings((prev) => {
      const list = [...prev.widgets];
      const a = list.findIndex((w) => w.id === from);
      const b = list.findIndex((w) => w.id === to);
      if (a < 0 || b < 0) return prev;
      const [item] = list.splice(a, 1);
      list.splice(b, 0, item);
      return { ...prev, widgets: list };
    });
  const setShortcut = (index, key, value) =>
    setSettings((prev) => ({ ...prev, shortcuts: prev.shortcuts.map((item, i) => (i === index ? { ...item, [key]: value } : item)) }));
  const addQuick = (item) => {
    setSale((prev) => ({
      ...prev,
      source: 'Walk-in',
      service: 'Walk-in',
      paymentStatus: 'Paid',
      quantities: { ...prev.quantities, [item.id]: Math.min(99, (prev.quantities[item.id] || 0) + Number(item.quantity || 1)) }
    }));
    setNotice(`${item.label} added to Walk-in POS draft.`);
  };

  // Common-sense POS save:
  // - Walk-in completes IMMEDIATELY via managementDataAdapter (updates Sales Dashboard + Inventory instantly; NEVER enters Refill/Pickup queue).
  // - Non-Walk-in (Messenger/Phone) creates a real workspace order AND routes to Collection / Refill Queue.
  const saveSale = async () => {
    if (!online) {
      setNotice('Offline Mode — Shared queues & new POS orders are disabled until internet reconnects. Complete your claimed My Tasks instead.');
      return;
    }
    const entries = Object.entries(sale.quantities).filter(([, q]) => Number(q) > 0);
    const customItems =
      sale.ownership === 'own' && Array.isArray(sale.customRefills)
        ? sale.customRefills.filter((it) => Number(it?.quantity) > 0 && Number(it?.customCapacityLiters) > 0)
        : [];
    if ((!entries.length && !customItems.length) || savingSale) return;

    const isWalkInSource = sale.source === 'Walk-in';
    const isInstantWalkIn = isWalkInSource && (!sale.service || sale.service === 'Walk-in');
    const isCounterDropoffDelivery = isWalkInSource && sale.service === 'Drop-off for Delivery';
    const isCounterDropoffPickup = isWalkInSource && sale.service === 'Drop-off for Later Pickup';
    const collectionRequired = !isWalkInSource && sale.service === 'Collect & Return (Same Bottles)';
    const normalizedPhone = normalizePhonePH(sale.phone);
    if (sale.phone?.trim() && !normalizedPhone) {
      setNotice('Enter a valid Philippine mobile number using the +639 format.');
      return;
    }
    if (isApiMode && !isInstantWalkIn && !isCounterDropoffPickup && sale.deliveryQuoteKey !== deliveryQuoteKey(sale)) {
      setNotice('Wait for the automatic station delivery fee to finish calculating before saving.');
      return;
    }
    if (collectionRequired && sale.ownership !== 'own') {
      setNotice('Collect & Return requires customer-owned gallons.');
      return;
    }
    if (collectionRequired && (!sale.customer.trim() || !normalizedPhone || !sale.address?.trim())) {
      setNotice('Customer name, phone, and collection address are required for Collect & Return.');
      return;
    }
    if (isCounterDropoffDelivery && !sale.address?.trim()) {
      setNotice('Enter the delivery address when a customer leaves containers for later delivery.');
      return;
    }

    const arrangement = sale.ownership === 'sold' ? 'purchase' : sale.ownership === 'lent' ? 'returnable' : 'refill';
    const itemList = [
      ...entries.map(([sizeId, quantity]) => ({
        sizeId,
        quantity: Number(quantity),
        unitPrice: getDynamicUnitPrice(sizeId, sale.ownership, arrangement, liveProducts)
      })),
      ...customItems
    ];
    const totalQty = itemList.reduce((sum, it) => sum + Number(it.quantity || 0), 0);
    const itemsSubtotal = itemList.reduce(
      (sum, it) => sum + (it.lineTotal != null ? Number(it.lineTotal) : Number(it.quantity) * Number(it.unitPrice)),
      0
    );
    const deliveryFee = isInstantWalkIn || isCounterDropoffPickup || sale.service === 'Drop-off for Later Pickup' ? 0 : Math.max(0, Number(sale.deliveryFee) || 0);
    const amount = itemsSubtotal + deliveryFee;
    const createdAtISO = new Date().toISOString();
    const combinedNotes = [
      isCounterDropoffDelivery ? `Counter Drop-off for Delivery · Window: ${sale.deliveryWindow || 'Afternoon (1 PM–5 PM)'}` : '',
      sale.notes?.trim() || ''
    ].filter(Boolean).join(' | ');

    setSavingSale(true);
    try {
      const adapterService = isInstantWalkIn
        ? 'Walk-in'
        : isCounterDropoffDelivery
          ? 'Drop-off for Delivery'
          : (sale.service === 'Drop-off for Later Pickup' ? 'Drop-off for Later Pickup' : sale.service);
      const res = await managementDataAdapter.createOrder({
        id: sale.orderId,
        latitude: sale.latitude,
        longitude: sale.longitude,
        customer: sale.customer.trim() || (isInstantWalkIn ? 'Walk-in Customer' : 'Station Customer'),
        phone: normalizedPhone || '',
        address: isInstantWalkIn ? '' : (sale.address || '').trim(),
        gallonLabel: (sale.gallonLabel || '').trim() || (isInstantWalkIn ? 'Walk-in Counter' : ''),
        source: sale.source,
        service: adapterService,
        ownership: sale.ownership,
        arrangement,
        paymentMethod: sale.paymentMethod,
        paymentStatus: isInstantWalkIn ? (sale.paymentStatus || 'Paid') : sale.paymentStatus,
        reference: sale.reference,
        notes: combinedNotes,
        deliveryFee,
        assigned: isInstantWalkIn ? 'Station Counter' : 'Unassigned',
        date: localToday(),
        items: itemList
      });

      const orderId = res?.order?.id || `AB-${String(Date.now()).slice(-6)}`;

      if (isInstantWalkIn) {
        // Record in Staff Completed History & Completed Orders only — NEVER in Refill or Pickup Queue!
        const walkInRecord = {
          id: orderId,
          customer: sale.customer.trim() || 'Walk-in Customer',
          gallonLabel: (sale.gallonLabel || '').trim() || 'Walk-in Counter',
          source: 'Walk-in',
          service: 'Walk-in',
          items: itemList,
          quantity: totalQty,
          amount,
          deliveryFee: 0,
          stage: 'walkin_completed',
          claimedBy: null,
          releasedBy: currentStaffId,
          releasedAt: now(),
          createdAtISO,
          createdAt: new Date().toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }),
          paymentMethod: sale.paymentMethod,
          paymentStatus: sale.paymentStatus || 'Paid',
          ownership: sale.ownership,
          reference: sale.reference,
          notes: combinedNotes
        };
        setOrders((prev) => [walkInRecord, ...prev]);
        setUnseenCompletedCount((n) => n + 1);
        setRecentDelivered({ id: orderId, customer: walkInRecord.customer, amount, cashCollected: amount });
        setLastCompletedSale({
          id: orderId,
          customer: walkInRecord.customer,
          amount,
          paymentMethod: sale.paymentMethod,
          order: walkInRecord,
          headline: 'Walk-in Sale Completed Instantly',
          destinationLabel: 'Completed History & My Tasks → Completed Orders',
          primaryTarget: 'history',
          primaryButtonLabel: 'Open Completed History',
          secondaryTarget: 'tasks:completed',
          secondaryButtonLabel: 'View in My Tasks (Completed)'
        });
        setSale(initialStaffSale());
        window.scrollTo({ top: 0, behavior: 'smooth' });
        const msg = `Walk-in sale ${orderId} completed (${formatMoney(amount)} · ${sale.paymentMethod}) — saved to Completed History.`;
        triggerHaptic('success');
        setNotice(msg);
        notify(msg);
      } else {
        const staffService = isCounterDropoffPickup || sale.service === 'Drop-off for Later Pickup' ? 'Pickup' : 'Delivery';
        const queuedRecord = {
          id: orderId,
          customer: sale.customer.trim() || 'Station Customer',
          gallonLabel: (sale.gallonLabel || '').trim(),
          phone: normalizedPhone || '',
          source: sale.source,
          items: itemList,
          quantity: totalQty,
          service: staffService,
          address: (sale.address || '').trim(),
          deliveryFee,
          notes: combinedNotes,
          amount,
          stage: collectionRequired ? 'collection' : 'pending',
          collectionRequired,
          claimedBy: null,
          createdAtISO,
          createdAt: new Date().toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }),
          paymentMethod: sale.paymentMethod,
          paymentStatus: sale.paymentStatus,
          ownership: sale.ownership,
          reference: sale.reference
        };
        setOrders((prev) => [queuedRecord, ...prev]);
        const targetQueueLabel = collectionRequired
          ? 'Operations Queue — Pending Collection'
          : isCounterDropoffDelivery
            ? 'Operations Queue — Pending Preparation (Counter Drop-off for Delivery)'
            : isCounterDropoffPickup
              ? 'Operations Queue — Pending Preparation (Counter Drop-off for Pickup)'
              : 'Operations Queue — Pending Preparation';
        setLastCompletedSale({
          id: orderId,
          customer: queuedRecord.customer,
          amount,
          paymentMethod: sale.paymentMethod,
          order: queuedRecord,
          headline: isCounterDropoffDelivery ? 'Counter Drop-off Queued for Delivery' : 'Order Added to Operations Queue',
          destinationLabel: targetQueueLabel,
          primaryTarget: collectionRequired ? 'queue:collection' : 'queue:refill',
          primaryButtonLabel: collectionRequired ? 'Open Collection Queue' : 'Open Preparation Queue'
        });
        setSale(initialStaffSale());
        window.scrollTo({ top: 0, behavior: 'smooth' });
        const msg = `${orderId} queued in ${targetQueueLabel} (${formatMoney(amount)} · ${sale.paymentMethod}).`;
        triggerHaptic('success');
        setNotice(msg);
        notify(msg);
      }
    } catch (err) {
      setNotice(`Could not save POS sale: ${formatUserFacingSupabaseError(err, 'staff-pos-sale')}`);
    } finally {
      setSavingSale(false);
    }
  };

  const isOwnedByCurrentStaff = (o) => {
    if (!o || typeof o !== 'object') return false;
    if (staffSession?.employeeId && o.assignedEmployeeId && String(o.assignedEmployeeId) === String(staffSession.employeeId)) return true;
    if (currentUserId && o.assignedUserId && String(o.assignedUserId) === String(currentUserId)) return true;
    if (o.claimedBy && o.claimedBy === currentStaffId) return true;
    if (o.deliveredBy && o.deliveredBy === currentStaffId) return true;
    if (o.releasedBy && o.releasedBy === currentStaffId) return true;
    if (o.collectedBy && o.collectedBy === currentStaffId) return true;
    if (o.cancelledBy && o.cancelledBy === (staffSession?.label || currentStaffId)) return true;
    return false;
  };

  const isClosedHistoryOrder = (o) =>
    ['delivered', 'picked', 'walkin_completed'].includes(o.stage) || isOrderCancelled(o);

  const completedStaff = useMemo(
    () =>
      consolidateOrderHistory(
        orders.filter((o) => isOwnedByCurrentStaff(o) && isClosedHistoryOrder(o))
      ),
    [orders, currentStaffId, currentUserId, staffSession?.employeeId, staffSession?.label]
  );
  // Active assigned tasks ONLY (includes failed non-cancelled visits needing redelivery/attention,
  // excludes closed/cancelled/manager_review and unassigned ready/pickup orders).
  const mine = orders.filter(
    (o) =>
      !isOrderCancelled(o) &&
      !isClosedHistoryOrder(o) &&
      o.stage !== 'manager_review' &&
      (o.claimedBy === currentStaffId ||
        (staffSession?.employeeId && o.assignedEmployeeId && String(o.assignedEmployeeId) === String(staffSession.employeeId)) ||
        (currentUserId && o.assignedUserId && String(o.assignedUserId) === String(currentUserId))) &&
      ['collectionClaimed', 'collectionTransit', 'refilling', 'delivery', 'out', 'failed'].includes(o.stage)
  );
  const heldForManager = orders.filter(
    (o) => !isOrderCancelled(o) && !isClosedHistoryOrder(o) && (o.stage === 'manager_review' || isOrderPendingManagerVerification(o))
  );
  const needsPaymentReview = orders.filter((o) => {
    if (isOrderCancelled(o) || isClosedHistoryOrder(o) || o.stage === 'manager_review' || isOrderPendingManagerVerification(o)) return false;
    const gate = isOrderEligibleForFulfillment(o);
    return gate.gateType === 'payment_unverified' || gate.gateType === 'payment_correction_required';
  });
  const isFulfillmentEligible = (o) => isOrderEligibleForFulfillment(o).eligible;
  const collection = orders.filter((o) => o.stage === 'collection' && isFulfillmentEligible(o));
  const pending = orders.filter((o) => o.stage === 'pending' && isFulfillmentEligible(o));
  const ready = orders.filter((o) => o.stage === 'ready' && isFulfillmentEligible(o));
  const pickup = orders.filter((o) => o.stage === 'pickup' && isFulfillmentEligible(o));
  const count = {
    all: collection.length + pending.length + ready.length + pickup.length,
    forApproval: heldForManager.length,
    assigned: mine.length,
    paymentReview: needsPaymentReview.length,
    collection: collection.length,
    refill: pending.length,
    delivery: ready.length,
    pickup: pickup.length
  };
  const categoryOf = (o) =>
    ['collection', 'collectionClaimed', 'collectionTransit'].includes(o.stage)
      ? 'collection'
      : o.stage === 'pending' || o.stage === 'refilling'
        ? 'refill'
        : o.stage === 'pickup' || o.stage === 'picked' || o.stage === 'walkin_completed'
          ? 'pickup'
          : 'delivery';

  const show = (p, { preserveTasksTab = false } = {}) => {
    if (p !== page && ['home', 'queue', 'tasks', 'pos', 'more'].includes(page)) {
      setPrevPage(page);
    }
    setNotificationOpen(false);
    setCategoryOpen(false);
    setAdvancedOpen(false);
    setStageFilter('all');
    if (p === 'queue' && page !== 'queue') setTab('all');
    if (p === 'tasks' && page !== 'tasks') setTaskFilter('all');
    if (!preserveTasksTab) setRequestedTasksTab(null);
    setSearch('');
    setPage(p);
    setDetail(null);
    setNotice('');
    setSelected([]);
    setSelectedCollection([]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const goBackFromSubView = () => {
    const target = prevPage && prevPage !== page ? prevPage : 'home';
    show(target);
  };

  const jumpToPosDestination = (target) => {
    setLastCompletedSale(null);
    if (target === 'history') {
      show('history');
      return;
    }
    if (target === 'tasks:completed') {
      setRequestedTasksTab('completed');
      setUnseenCompletedCount(0);
      show('tasks', { preserveTasksTab: true });
      return;
    }
    if (target === 'queue:collection') {
      show('queue');
      setTab('collection');
      return;
    }
    if (target === 'queue:refill') {
      show('queue');
      setTab('refill');
      return;
    }
    show('queue');
  };

  const update = (ids, change, message) => {
    setOrders((prev) => prev.map((o) => (ids.includes(o.id) ? { ...o, ...change, updatedAt: now() } : o)));
    setSelected([]);
    setDetail(null);
    if (message) {
      setNotice(message);
      notify(message);
    }
  };

  const acknowledgeClaim = async (ids, kind) => {
    if (!isApiMode) return true;
    try {
      await managementDataAdapter.claimOrderTasks(ids, kind);
      return true;
    } catch (err) {
      setNotice(formatUserFacingSupabaseError(err, 'staff-claim-tasks'));
      // Refresh shared queue immediately so UI reflects real server ownership on concurrent claim conflict
      window.dispatchEvent(new Event('focus'));
      return false;
    }
  };

  const claimSingleCollection = async (id) => {
    if (!online) {
      setNotice('Offline Mode — Shared queues are read-only to prevent double-claims. Complete your claimed tasks instead.');
      return;
    }
    if (!(await acknowledgeClaim([id], 'collection'))) return;
    update([id], { stage: 'collectionClaimed', claimedBy: currentStaffId, collectedBy: currentStaffId, collectionClaimedAt: now() }, 'Collection started — assigned to you.');
  };

  const claimSingleDelivery = async (id) => {
    if (!online) {
      setNotice('Offline Mode — Shared queues are read-only to prevent double-claims. Complete your claimed tasks instead.');
      return;
    }
    if (!(await acknowledgeClaim([id], 'delivery'))) return;
    update([id], { stage: 'delivery', claimedBy: currentStaffId, deliveryClaimedAt: now() }, 'Delivery claimed — ready to dispatch.');
  };

  const verifyElectronicPaymentAsStaff = async (order) => {
    if (!online) {
      setNotice('Offline Mode — Electronic payment verification requires an active server connection.');
      return;
    }
    if (!staffPermissions.can_verify_payment) {
      setNotice('Payment verification requires explicit permission from Admin. Ask a Manager or Admin to verify.');
      return;
    }
    const ref = String(order?.reference || '').trim();
    if (!ref) {
      setNotice('Customer has not submitted an electronic payment reference yet.');
      return;
    }
    try {
      const savedRes = isApiMode
        ? await managementDataAdapter.updateOrder(order.id, {
            paymentStatus: 'Paid',
            expectedReference: ref
          })
        : null;
      const updated = savedRes?.order;
      const summary = computeOrderPaymentSummary(order);
      const isDown = String(order.paymentOption || '') === 'down_payment' && summary.requiredDownPayment > 0 && summary.requiredDownPayment < summary.totalAmount;
      const nextPayStatus = updated?.paymentStatus || (isDown ? 'Partially Paid' : 'Paid');
      const nextPaid = updated?.amountPaid ?? (isDown ? summary.requiredDownPayment : summary.totalAmount);
      const nextRemaining = updated?.remainingBalance ?? Math.max(0, summary.totalAmount - nextPaid);
      update(
        [order.id],
        {
          paymentStatus: nextPayStatus,
          amountPaid: nextPaid,
          remainingBalance: nextRemaining,
          status: updated?.status || (order.status === 'Pending Confirmation' ? 'Confirmed' : order.status)
        },
        `Payment verified for ${formatOrderTitle(order.customer, order.id)} (${nextPayStatus}) — released to operations queue.`
      );
    } catch (err) {
      setNotice(formatUserFacingSupabaseError(err, 'staff-verify-payment'));
    }
  };

  const claimCollections = async () => {
    if (!online) {
      setNotice('Offline Mode — Shared queues are read-only to prevent double-claims. Complete your claimed My Tasks instead.');
      return;
    }
    const valid = collection.filter((o) => selectedCollection.includes(o.id)).map((o) => o.id);
    if (!valid.length || !(await acknowledgeClaim(valid, 'collection'))) return;
    update(valid, { stage: 'collectionClaimed', claimedBy: currentStaffId, collectedBy: currentStaffId, collectionClaimedAt: now() }, `${valid.length} collection task(s) added to My Tasks.`);
    setSelectedCollection([]);
  };

  const openCollection = (o, mode) => {
    setCollectionError('');
    setCollectionForm({ id: o.id, mode });
    setCollectionQty(String(mode === 'site' ? getOrderQuantity(o) : (o.collectedQty ?? getOrderQuantity(o))));
    setCollectionCondition(o.containerCondition || 'Good');
  };

  const confirmCollection = async () => {
    const o = orders.find((x) => x.id === collectionForm?.id);
    if (!o) return;
    const qtyVal = Number(collectionQty);
    if (!Number.isInteger(qtyVal) || qtyVal !== getOrderQuantity(o)) {
      setCollectionError('Collected quantity must match the order count. Contact the manager if bottles are missing or damaged.');
      return;
    }
    if (collectionForm.mode === 'site') {
      const syncRes = await completeStaffTaskWithOwner({
        client_event_id: makeClientEventId('collect-site', o.id),
        type: 'collection_site',
        orderId: o.id,
        actorName: staffSession?.label || currentStaffId,
        action: 'collection_site_confirmed',
        patch: { status: 'Confirmed', actualEmptiesCollected: qtyVal, assigned: currentStaffId }
      });
      update(
        [o.id],
        { stage: 'collectionTransit', collectedQty: qtyVal, containerCondition: collectionCondition, collectedAt: now() },
        syncRes?.queued
          ? `Empty containers collected — queued for sync${syncRes.error ? ` (${syncRes.error})` : ' on reconnect'}.`
          : 'Empty containers collected. Return them to Milan Residenze station.'
      );
    } else if (qtyVal !== Number(o.collectedQty)) {
      setCollectionError('Station received quantity must match the collected quantity.');
      return;
    } else {
      const syncRes = await completeStaffTaskWithOwner({
        client_event_id: makeClientEventId('collect-station', o.id),
        type: 'collection_station',
        orderId: o.id,
        actorName: staffSession?.label || currentStaffId,
        action: 'collection_station_received',
        patch: { status: 'Confirmed', actualEmptiesCollected: qtyVal, assigned: 'Unassigned' }
      });
      update(
        [o.id],
        { stage: 'pending', claimedBy: null, receivedAtStation: now(), stationReceivedQty: qtyVal, containerCondition: collectionCondition },
        syncRes?.queued
          ? `Station receipt recorded — queued for sync${syncRes.error ? ` (${syncRes.error})` : ' on reconnect'}.`
          : 'Customer-owned containers received at station. Moved to Preparation Queue.'
      );
    }
    setCollectionForm(null);
    setCollectionError('');
  };

  const claimRefill = async (id) => {
    if (!online) {
      setNotice('Offline Mode — Shared queues are read-only to prevent double-claims.');
      return;
    }
    const targetOrder = orders.find((o) => o.id === id);
    if (!targetOrder || !(await acknowledgeClaim([id], 'refill'))) return;
    update([id], { stage: 'refilling', claimedBy: currentStaffId, refillClaimedAt: now(), refillClaimedAtMS: Date.now() }, 'Preparation task started and added to My Tasks (15m reminder active).');
    triggerHaptic('medium');
    if (targetOrder) {
      scheduleRefillOverdueWarning(targetOrder, 15, (warnMsg) => {
        setNotice(warnMsg);
        notify(warnMsg);
        triggerHaptic('warning');
      });
    }
  };
  const confirmCustomerOnlineOrder = async (order) => {
    if (!online) {
      setNotice('Reconnect before confirming a shared customer order.');
      return;
    }
    if (order.source !== 'Online' || order.status !== 'Pending Confirmation' || Number(order.amount) >= 300
        || !isDigitalPaymentMethod(order.paymentMethod) || isOrderPendingManagerVerification(order)) {
      setNotice('Staff can confirm only online e-payment orders below ₱300 that are not held for manager review.');
      return;
    }
    try {
      const saved = await managementDataAdapter.confirmCustomerOrder(order.id);
      setOrders((prev) => prev.map((item) => item.id === order.id
        ? { ...item, status: saved.status, stage: 'pending', managerVerificationStatus: saved.managerVerificationStatus }
        : item));
      setNotice(`Order ${formatOrderTitle(order.customer, order.id)} confirmed and queued for staff processing.`);
    } catch (error) {
      setNotice(formatUserFacingSupabaseError(error, 'staff-confirm-order'));
    }
  };
  const completeRefill = async (id) => {
    const o = orders.find((v) => v.id === id);
    if (!o) return;
    cancelRefillOverdueWarning(id);
    overdueWarnedRef.current.delete(id);
    triggerHaptic('success');
    const res = await completeStaffTaskWithOwner({
      client_event_id: makeClientEventId('refill', id),
      type: 'refill_complete',
      orderId: id,
      actorName: staffSession?.label || currentStaffId,
      action: 'refill_completed',
      patch: { status: 'Ready', assigned: currentStaffId }
    });
    update(
      [id],
      { stage: o.service === 'Pickup' ? 'pickup' : 'ready', claimedBy: null, refilledBy: currentStaffId, refillCompletedAt: now(), refillCompletedAtISO: new Date().toISOString() },
      res?.queued
        ? `Preparation ${id} queued for auto-merge${res.error ? ` (${res.error})` : ' on reconnect'}.`
        : `Preparation completed. Order moved to ${o.service === 'Pickup' ? 'Pickup' : 'Delivery'} queue.`
    );
  };
  const claimDelivery = async () => {
    if (!online) {
      setNotice('Offline Mode — Shared queues are read-only to prevent double-claims.');
      return;
    }
    const valid = ready.filter((o) => selected.includes(o.id)).map((o) => o.id);
    if (!valid.length || !(await acknowledgeClaim(valid, 'delivery'))) return;
    update(valid, { stage: 'delivery', claimedBy: currentStaffId, deliveryClaimedAt: now() }, `${valid.length} delivery order(s) added to My Tasks.`);
    show('tasks');
  };
  const completePickup = async (id) => {
    if (!online) {
      setNotice('Reconnect before confirming a shared pickup.');
      return;
    }
    if (isApiMode) {
      try {
        await completeStaffTaskWithOwner({
          client_event_id: makeClientEventId('pickup', id), type: 'pickup_complete', orderId: id, requireOnline: true
        });
      } catch (error) {
        setNotice(formatUserFacingSupabaseError(error, 'staff-confirm-pickup'));
        return;
      }
    }
    update([id], { stage: 'picked', status: 'Picked Up', paymentStatus: 'Paid', releasedBy: currentStaffId, releasedAt: now() }, 'Pickup ' + id + ' confirmed & marked Paid.');
  };
  const dispatchDeliveries = async (ids) => {
    const valid = orders.filter((o) => ids.includes(o.id) && o.stage === 'delivery' && o.claimedBy === currentStaffId).map((o) => o.id);
    if (!valid.length) return;
    if (tripMutationRef.current) return;
    tripMutationRef.current = true;
    let tripId;
    try {
      if (isApiMode) {
        if (!online) {
          setNotice('You are offline. Reconnect before dispatching a shared delivery trip.');
          return;
        }
        const savedTrip = await managementDataAdapter.dispatchDeliveryOrders(valid);
        tripId = savedTrip.id;
        setTrips((prev) => [savedTrip, ...prev.filter((trip) => trip.id !== savedTrip.id)]);
      } else {
        const active = trips.find((t) => t.status === 'active');
        tripId = active?.id || `TRIP-${Date.now()}`;
        if (active) setTrips((prev) => prev.map((t) => (t.id === tripId ? { ...t, orderIds: [...new Set([...(t.orderIds || []), ...valid])] } : t)));
        else setTrips((prev) => [...prev, { id: tripId, orderIds: valid, startedAt: new Date().toISOString(), status: 'active' }]);
      }
    } catch (err) {
      setNotice(formatUserFacingSupabaseError(err, 'staff-delivery-dispatch') + ' Orders were not dispatched.');
      return;
    } finally {
      tripMutationRef.current = false;
    }
    setOrders((prev) => prev.map((o) => (valid.includes(o.id) ? { ...o, stage: 'out', tripId, dispatchedAt: now(), updatedAt: now() } : o)));
    valid.forEach((oid) => {
      completeStaffTaskWithOwner({
        client_event_id: makeClientEventId('dispatch', oid),
        type: 'delivery_dispatch',
        orderId: oid,
        actorName: staffSession?.label || currentStaffId,
        action: 'out_for_delivery',
        patch: { status: 'Out for Delivery', assigned: currentStaffId }
      }).then((res) => {
        if (res?.queued && res?.error) {
          setNotice(`Dispatch ${oid} is queued to sync. ${formatUserFacingSupabaseError(res.error, 'staff-dispatch-sync')}`);
        }
      });
    });
    notify(`Delivery trip started: ${valid.length} order(s) Out for Delivery.`);
    setNotice(`${valid.length} delivery order(s) dispatched and trip saved. Confirm each handover separately.`);
  };
  const startDelivery = (id) => dispatchDeliveries([id]);
  const reportDeliveryIssue = async (id) => {
    const reason = window.prompt('What happened with this delivery? Enter a reason:');
    if (reason === null || !reason.trim()) return;
    const message = `Delivery issue recorded for ${id}.`;
    try {
      const result = await completeStaffTaskWithOwner({
        client_event_id: makeClientEventId('delivery-issue', id),
        type: 'delivery_issue',
        orderId: id,
        actorName: staffSession?.label || currentStaffId,
        action: 'delivery_issue_reported',
        patch: { status: 'Ready', assigned: currentStaffId, issueReason: reason.trim() }
      });
      update([id], { stage: 'failed', issueReason: reason.trim(), failedAt: now() }, result?.queued ? `${message} It will sync when online.` : message);
    } catch (err) {
      setNotice(`${formatUserFacingSupabaseError(err, 'staff-delivery-issue')} Order: ${id}.`);
    }
  };
  const openCancelOrder = (id) => {
    setCancelTargetId(id);
    setCancelReason(DEFAULT_CANCEL_REASON);
    setCancelNote('');
  };
  const confirmCancelDelivery = async () => {
    if (!cancelTargetId || cancellingOrder) return;
    const targetOrd = orders.find((o) => o.id === cancelTargetId);
    if (!targetOrd) {
      setCancelTargetId(null);
      return;
    }
    const cleanReason = String(cancelReason || DEFAULT_CANCEL_REASON).trim() || DEFAULT_CANCEL_REASON;
    const actorLabel = staffSession?.label || currentStaffId;
    const nowIso = new Date().toISOString();
    const mergedNotes = buildCancellationNote(targetOrd.notes, cleanReason, cancelNote, actorLabel);
    const nextSteps = [...new Set([...getOrderProcessSteps(targetOrd), 'Cancelled'])];
    setCancellingOrder(true);
    try {
      const syncResult = await completeStaffTaskWithOwner({
        client_event_id: makeClientEventId('cancel', cancelTargetId),
        type: 'delivery_cancel',
        orderId: cancelTargetId,
        actorName: actorLabel,
        action: 'order_cancelled',
        patch: {
          status: 'Cancelled',
          assigned: currentStaffId,
          actualCashCollected: 0,
          cancelReason: cleanReason,
          cancelNote: String(cancelNote || '').trim(),
          cancelledBy: actorLabel,
          cancelledAt: nowIso,
          processSteps: nextSteps,
          notes: mergedNotes
        }
      });
      update(
        [cancelTargetId],
        {
          stage: 'failed',
          status: 'Cancelled',
          issueReason: cleanReason,
          cancelReason: cleanReason,
          cancelledBy: actorLabel,
          cancelledAt: now(),
          failedAt: now(),
          cashCollected: 0,
          remittance: 'Cancelled / No Cash',
          processSteps: nextSteps,
          notes: mergedNotes
        },
        syncResult?.queued
          ? `Order ${cancelTargetId} cancelled (${cleanReason}) — queued for sync on reconnect.`
          : `Order ${cancelTargetId} cancelled (${cleanReason}).`
      );
      if (cameraOrder === cancelTargetId) {
        setCameraOrder(null);
        setPhoto(null);
      }
      if (detail === cancelTargetId) {
        setDetail(null);
      }
      setCancelTargetId(null);
      setCancelNote('');
    } catch (err) {
      setNotice(`${formatUserFacingSupabaseError(err, 'staff-cancel-order')} Order: ${cancelTargetId}.`);
    } finally {
      setCancellingOrder(false);
    }
  };
  const closeTrip = async (id) => {
    const trip = trips.find((t) => t.id === id);
    if (!trip || trip.orderIds.some((orderId) => orders.some((o) => o.id === orderId && o.stage === 'out'))) {
      setNotice('Finish each delivery stop or record an issue before ending the trip.');
      return;
    }
    if (tripMutationRef.current) return;
    tripMutationRef.current = true;
    try {
      if (isApiMode) {
        if (!online) {
          setNotice('You are offline. Reconnect before closing a shared delivery trip.');
          return;
        }
        const savedTrip = await managementDataAdapter.closeDeliveryTrip(id);
        setTrips((prev) => [savedTrip, ...prev.filter((item) => item.id !== id)]);
      } else {
        setTrips((prev) => prev.map((t) => (t.id === id ? { ...t, status: 'closed', endedAt: new Date().toISOString() } : t)));
      }
    } catch (err) {
      setNotice(formatUserFacingSupabaseError(err, 'staff-trip-close'));
      return;
    } finally {
      tripMutationRef.current = false;
    }
    notify('Delivery trip finished. Submit COD cash remittance under Completed Orders.');
    setNotice('Delivery trip closed and saved. Submit COD cash remittance under Completed Orders.');
  };
  const startProof = (id) => {
    setCameraOrder(id);
    setRemarks('');
    setPhoto(null);
    setProofError('');
    setDetail(id);
  };
  const saveDelivery = async () => {
    if (proofSaving) return;
    if (!cameraOrder || !photo) {
      setProofError('Choose a delivery proof photo before completion.');
      return;
    }
    const targetOrd = orders.find((o) => o.id === cameraOrder);
    if (!targetOrd) {
      setProofError('Order is no longer available in your active queue.');
      return;
    }
    const gate = isOrderEligibleForFulfillment(targetOrd);
    if (!gate.eligible) {
      setProofError(gate.reason || 'Verify electronic payment before confirming delivery.');
      return;
    }
    const exactCash = getExactCodAmount(targetOrd);
    setProofSaving(true);
    setProofError('');
    try {
      await saveLocalProof(cameraOrder, photo);
      const deliveredQty = getOrderQuantity(targetOrd);
      const proofDataUrl = await normalizeProofPhotoToDataUrl(photo);
      const nextPaymentStatus = exactCash > 0 || targetOrd.paymentStatus === 'Paid' ? 'Paid' : targetOrd.paymentStatus;
      const syncResult = await completeStaffTaskWithOwner({
        client_event_id: makeClientEventId('delivery', cameraOrder),
        type: 'delivery_complete',
        orderId: cameraOrder,
        actorName: staffSession?.label || currentStaffId,
        action: 'delivery_completed',
        proofDataUrl,
        patch: {
          status: 'Delivered',
          paymentStatus: nextPaymentStatus,
          assigned: currentStaffId,
          actualDeliveredQty: deliveredQty,
          actualCashCollected: exactCash,
          notes: remarks ? `${targetOrd?.notes ? `${targetOrd.notes} | ` : ''}POD: ${remarks}` : targetOrd?.notes
        }
      });
      update(
        [cameraOrder],
        {
          stage: 'delivered',
          status: 'Delivered',
          paymentStatus: nextPaymentStatus,
          amountPaid: targetOrd.amount,
          remainingBalance: 0,
          deliveredBy: currentStaffId,
          deliveredAt: now(),
          cashCollected: exactCash,
          podRecorded: true,
          proofStorage: 'indexeddb',
          proofSavedAt: new Date().toISOString(),
          remarks,
          remittance: exactCash > 0 ? 'Pending' : 'Prepaid / No Cash'
        },
        syncResult?.queued
          ? `Delivered · ${cameraOrder} completed (${exactCash > 0 ? `${formatMoney(exactCash)} cash recorded` : 'Prepaid'}) — queued for sync on reconnect.`
          : exactCash > 0
            ? `Delivered · ${cameraOrder} completed (${formatMoney(exactCash)} cash recorded automatically — awaiting Manager handover confirmation).`
            : `Delivered · ${cameraOrder} completed (Prepaid — ₱0.00 cash to collect).`
      );
      setUnseenCompletedCount((n) => n + 1);
      setRecentDelivered({
        id: cameraOrder,
        customer: targetOrd?.customer || 'Customer',
        amount: targetOrd?.amount || 0,
        cashCollected: exactCash
      });
      triggerHaptic('success');
      setCameraOrder(null);
      setPhoto(null);
    } catch (err) {
      setProofError(formatUserFacingSupabaseError(err, 'staff-delivery-confirmation'));
    } finally {
      setProofSaving(false);
    }
  };

  const submitRemittance = async (id) => {
    if (isApiMode) {
      try {
        const row = await managementDataAdapter.submitCashRemittance(id);
        setOrders(previous => previous.map(order => order.id === id
          ? { ...order, remittanceId: row.id, remittance: row.status } : order));
        setNotice('Cash remittance saved for supervisor review.');
        return;
      } catch (error) {
        setNotice(formatUserFacingSupabaseError(error, 'staff-cash-remittance'));
        return;
      }
    }
    update([id], { remittance: 'Submitted to Manager', remittanceSubmittedAt: now() }, `COD cash remittance submitted to Manager for ${id}.`);
  };

  const viewLocalProof = async (id) => {
    try {
      const record = await getLocalProof(id);
      if (!record?.file) {
        setNotice('No photo found on this device for this order.');
        return;
      }
      setProofPreview(URL.createObjectURL(record.file));
    } catch (err) {
      setNotice(formatUserFacingSupabaseError(err, 'staff-open-proof'));
    }
  };

  const handleClaimAndReviewOrder = async (order) => {
    if (!online) {
      setNotice('Offline Mode — Order approval requires an active server connection.');
      return;
    }
    if (!order?.id || claimingApprovalId) return;
    setClaimingApprovalId(order.id);
    try {
      const res = await managementDataAdapter.claimOrderVerification?.(order.id, {
        employeeId: staffSession?.employeeId || currentStaffId,
        employeeName: staffDisplayName,
        role: 'staff'
      });
      const updated = res?.order ? { ...order, ...res.order } : {
        ...order,
        verificationClaimedBy: staffSession?.employeeId || currentStaffId,
        verificationClaimedByName: staffDisplayName,
        verificationClaimedAt: new Date().toISOString()
      };
      setOrders((prev) => prev.map((item) => (item.id === order.id ? { ...item, ...updated } : item)));
      setApprovalOrder(updated);
    } catch (err) {
      setNotice(formatUserFacingSupabaseError(err, 'claim-order-verification'));
    } finally {
      setClaimingApprovalId('');
    }
  };

  const handleSubmitOrderApprovalDecision = async (order, decision, reason) => {
    if ((decision === 'approve' || decision === 'reject') && !staffPermissions.can_approve_orders) {
      throw new Error('Your Staff account does not have delegated order-approval permission. Escalate to Manager instead.');
    }
    const res = await reviewFlaggedOrderVerification({
      order,
      decision,
      reason,
      actorName: staffDisplayName,
      actorRole: 'staff',
      isDemo: !isApiMode,
      updateOrderFn: (id, patch) => managementDataAdapter.updateOrder(id, patch)
    });
    const nextOrder = res?.order ? { ...order, ...res.order } : order;
    const isCollectReturn = String(nextOrder.service || '') === 'Collect & Return (Same Bottles)' || Boolean(order.collectionRequired);
    const nextStage =
      decision === 'reject'
        ? 'failed'
        : decision === 'escalate'
          ? 'manager_review'
          : isCollectReturn && !(Number(nextOrder.actualEmptiesCollected) > 0)
            ? 'collection'
            : 'pending';
    update(
      [order.id],
      {
        status: decision === 'reject' ? 'Cancelled' : decision === 'approve' ? (nextOrder.status || 'Confirmed') : order.status,
        managerVerificationStatus: decision === 'approve' ? 'approved' : decision === 'reject' ? 'rejected' : 'pending',
        manager_verification_status: decision === 'approve' ? 'approved' : decision === 'reject' ? 'rejected' : 'pending',
        verificationClaimedBy: null,
        verificationClaimedByName: '',
        verificationClaimedAt: null,
        stage: nextStage
      },
      decision === 'approve'
        ? `Approved ${formatOrderTitle(order.customer, order.id)} — released automatically when payment requirements are met.`
        : decision === 'escalate'
          ? `Escalated ${formatOrderTitle(order.customer, order.id)} to Manager for approval.`
          : `Rejected ${formatOrderTitle(order.customer, order.id)} (${reason}).`
    );
  };

  const historyConsolidated = useMemo(
    () =>
      consolidateOrderHistory(
        orders.filter((o) => isOwnedByCurrentStaff(o) && isClosedHistoryOrder(o))
      ),
    [orders, currentStaffId, currentUserId, staffSession?.employeeId, staffSession?.label]
  );

  const detailOrder = orders.find((o) => o.id === detail);
  const list =
    page === 'tasks'
      ? mine.filter((o) =>
        taskFilter === 'all'
          ? true
          : taskFilter === 'collection'
            ? ['collectionClaimed', 'collectionTransit'].includes(o.stage)
            : taskFilter === 'refill'
              ? o.stage === 'refilling'
              : ['delivery', 'out', 'failed'].includes(o.stage)
      )
      : page === 'history'
        ? historyConsolidated.filter((o) => matchesHistoryProcessFilter(o, historyFilter) && (!historyDate || completedDateOf(o) === historyDate))
        : page === 'queue'
          ? tab === 'all'
            ? [...collection, ...pending, ...ready, ...pickup]
            : tab === 'for_approval'
              ? heldForManager
              : tab === 'assigned'
                ? mine
                : tab === 'payment_review'
                  ? needsPaymentReview
                  : tab === 'collection'
                    ? collection
                    : tab === 'refill'
                      ? pending
                      : tab === 'delivery'
                        ? ready
                        : pickup
          : [];

  const stageGroup = (o) =>
    ['collectionClaimed', 'refilling', 'delivery'].includes(o.stage) ? 'claimed' : ['collectionTransit', 'out'].includes(o.stage) ? 'progress' : 'waiting';

  const [staffPermMap, setStaffPermMap] = useState(() => loadLocalEmployeePermissionsMap());
  useEffect(() => {
    let active = true;
    loadEmployeePermissionsMap().then((loaded) => {
      if (active && loaded) setStaffPermMap(loaded);
    });
    const unsub = subscribeEmployeePermissions((nextMap) => {
      if (active && nextMap) setStaffPermMap(nextMap);
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);
  const staffPermissions = useMemo(
    () =>
      resolveEmployeePermissions({
        role: 'staff',
        employeeId: staffSession?.employeeId || '',
        userId: currentUserId,
        email: staffSession?.email || account.profile?.email || '',
        permissionsMap: staffPermMap
      }),
    [staffSession?.employeeId, currentUserId, staffSession?.email, account.profile?.email, staffPermMap]
  );
  const canStaffPos = canOperatePos('staff', staffPermissions);

  const filtered = useMemo(
    () => {
      const matches = list.filter(
          (o) =>
            matchesOrderSearch(o, search) &&
            (page === 'history' ||
              stageFilter === 'all' ||
              (stageFilter === 'overdue' ? elapsed(o, clock).mins > 15 : stageGroup(o) === stageFilter))
        );
      if (page === 'history') {
        return matches;
      }
      return sortOperationalQueueWithRushFairness(matches, {
        nowMs: clock,
        standardDirection: sortOrder === 'oldest' ? 'oldest' : 'newest'
      });
    },
    [list, search, clock, sortOrder, stageFilter, page]
  );

  const title =
    ({
      home: 'Dashboard',
      queue: 'Operations Queue',
      tasks: 'My Tasks',
      history: 'Activity History',
      pos: 'POS · Sales & Order Encoding',
      customers: 'Customers & Borrowed Bottles',
      more: 'More',
      settings: 'Customize Dashboard',
      notifications: 'Notifications'
    })[page] || 'Operations';

  const myCollection = mine.filter((o) => ['collectionClaimed', 'collectionTransit'].includes(o.stage)).length;
  const myRefill = mine.filter((o) => o.stage === 'refilling').length;
  const myDelivery = mine.filter((o) => o.stage === 'delivery' || o.stage === 'out').length;
  const nextActive =
    mine.find((o) => o.stage === 'collectionClaimed') ||
    mine.find((o) => o.stage === 'collectionTransit') ||
    mine.find((o) => o.stage === 'refilling') ||
    mine.find((o) => o.stage === 'delivery') ||
    mine.find((o) => o.stage === 'out');

  const todayKey = new Date(clock).toLocaleDateString('en-CA');
  const gallonsToday = orders
    .filter((o) => (o.refillCompletedAtISO && new Date(o.refillCompletedAtISO).toLocaleDateString('en-CA') === todayKey) || (o.stage === 'walkin_completed' && o.createdAtISO?.startsWith(todayKey)))
    .reduce((sum, o) => sum + getOrderQuantity(o), 0);
  const dailyTarget = Math.max(1, Number(settings.dailyTarget) || 40);

  const taskAction = (o) =>
    o.stage === 'collectionClaimed' ? (
      <button type="button" className="staffapp-primary" onClick={() => openCollection(o, 'site')}>Confirm Collection</button>
    ) : o.stage === 'collectionTransit' ? (
      <button type="button" className="staffapp-primary" onClick={() => openCollection(o, 'station')}>Received at Station</button>
    ) : o.stage === 'refilling' ? (
      <button type="button" className="staffapp-primary" onClick={() => completeRefill(o.id)}>Mark as Prepared</button>
    ) : o.stage === 'delivery' ? (
      <button type="button" className="staffapp-primary" onClick={() => startDelivery(o.id)}>Out for Delivery</button>
    ) : o.stage === 'out' ? (
      <button type="button" className="staffapp-primary" onClick={() => startProof(o.id)}><FiCamera aria-hidden="true" /> Confirm Delivery</button>
    ) : null;

  const isTasks = page === 'tasks';
  const currentCategory = isTasks ? taskFilter : tab;
  const categories = isTasks
    ? [
      { id: 'all', label: 'All Active', count: mine.length, icon: FiClipboard },
      { id: 'collection', label: 'Collect', count: myCollection, icon: FiPackage },
      { id: 'refill', label: 'Preparation', count: myRefill, icon: FiDroplet },
      { id: 'delivery', label: 'Delivery', count: myDelivery, icon: FiTruck }
    ]
    : [
      { id: 'all', label: 'Available', count: count.all, icon: FiClipboard },
      ...((count.forApproval > 0 || staffPermissions.can_approve_orders)
        ? [{ id: 'for_approval', label: 'For Approval', count: count.forApproval, icon: FiShield }]
        : []),
      ...(count.paymentReview > 0 ? [{ id: 'payment_review', label: 'Needs Payment Review', count: count.paymentReview, icon: FiAlertTriangle }] : []),
      { id: 'assigned', label: 'My Tasks', count: count.assigned, icon: FiCheckSquare },
      { id: 'collection', label: 'Collection', count: count.collection, icon: FiPackage },
      { id: 'refill', label: 'Preparation', count: count.refill, icon: FiDroplet },
      { id: 'delivery', label: 'Delivery', count: count.delivery, icon: FiTruck },
      { id: 'pickup', label: 'Pickup', count: count.pickup, icon: FiCheckCircle }
    ];
  const chosenCategory = categories.find((c) => c.id === currentCategory) || categories[0];
  const pendingElsewhere = categories.filter((c) => c.id !== 'all' && c.id !== currentCategory && c.count > 0).reduce((sum, c) => sum + c.count, 0);
  const otherPending = categories.filter((c) => c.id !== 'all' && c.id !== currentCategory && c.count > 0).length;
  const chooseCategory = (id) => {
    if (isTasks) setTaskFilter(id);
    else {
      setTab(id);
      setSelected([]);
      setSelectedCollection([]);
    }
    setSearch('');
    setCategoryOpen(false);
    setStageFilter('all');
    setSortOrder('oldest');
  };
  const openAdvanced = () => {
    setDraftSort(sortOrder);
    setDraftStage(stageFilter);
    setCategoryOpen(false);
    setAdvancedOpen(true);
  };
  const applyAdvanced = () => {
    setSortOrder(draftSort);
    setStageFilter(draftStage);
    setAdvancedOpen(false);
  };

  const sidebar = useSidebarLayout('aquabest-staff-sidebar-v1');
  const bottomNavVisible = useSmartScrollNav(
    Boolean(detailOrder || collectionForm || advancedOpen || notificationOpen || proofPreview || selected.length || selectedCollection.length),
    page
  );

  return (
    <div className={'staffapp' + (page === 'pos' ? ' staffapp-pos-page' : '')}>
      <header className="mgmt-header staffapp-shared-header">
        <div className="mgmt-header-inner">
          <button type="button" className="mgmt-brand mgmt-brand-button" aria-label="AquaBest — Go to Dashboard" onClick={() => show('home')}>
            <img src={logo} alt="AquaBest" />
            <span className="mgmt-brand-label">
              <small>Milan Residenze Station</small>
              <strong>Staff</strong>
            </span>
          </button>
          <div className="mgmt-header-end">
            <div className="staffapp-header-alerts">
              <ManagementHeaderActions
                account={account}
                name={staffDisplayName}
                roleLabel="Staff"
                onProfileUpdated={onSessionUpdate}
                unreadCount={notificationUnread}
                onNotifications={() => setNotificationOpen((v) => !v)}
              />
            </div>
            {notificationOpen && (
              <div className="staffapp-notification-popover" role="dialog" aria-label="Recent Staff Notifications">
                <div className="staffapp-popover-heading">
                  <strong>Notifications {notificationUnread > 0 && <span>{compactCount(notificationUnread)}</span>}</strong>
                  <button type="button" aria-label="Close notifications" onClick={() => setNotificationOpen(false)}><FiX /></button>
                </div>
                <div className="staffapp-popover-items">
                  {notifications.length ? (
                    notifications.slice(0, 5).map((n) => (
                      <div key={n.id} className={'staffapp-popover-item ' + (n.read ? 'is-read' : 'is-unread')}>
                        <FiBell aria-hidden="true" />
                        <div>
                          <strong>{n.message}</strong>
                          <small>{n.time}</small>
                          {n.type === 'delivery' && (
                            <button type="button" className="staffapp-notification-open" onClick={() => show('tasks')}>
                              Open My Tasks <FiArrowRight />
                            </button>
                          )}
                        </div>
                        <button type="button" aria-label={'Mark notification as read: ' + n.message} onClick={() => markNotificationsRead([n.id])}>
                          {n.read ? <FiCheck /> : <FiCheckCircle />}
                        </button>
                      </div>
                    ))
                  ) : (
                    <p className="staffapp-muted">No recent activity yet.</p>
                  )}
                </div>
                <div className="staffapp-popover-footer">
                  <button type="button" onClick={() => openNotificationPage('list')}><FiList /> See all</button>
                  <button type="button" onClick={() => markNotificationsRead(notifications.map((n) => n.id))} disabled={!notificationUnread}><FiCheckSquare /> Mark all read</button>
                  <button type="button" onClick={() => openNotificationPage('configure')}><FiSettings /> Configure</button>
                </div>
              </div>
            )}
            <button type="button" className="mgmt-header-logout" onClick={handleStaffLogout} aria-label="Log out of business workspace" title="Log out of business workspace">
              <FiLogOut aria-hidden="true" />
              <span>Log Out</span>
            </button>
          </div>
        </div>
      </header>

      <div className="mgmt-body staffapp-body">
        <aside
          className={
            'mgmt-sidebar staffapp-sidebar ab-sidebar-resizable' +
            (sidebar.collapsed ? ' is-collapsed' : '') +
            (sidebar.isResizing ? ' is-resizing' : '')
          }
          style={{ '--ab-sidebar-w': `${sidebar.effectiveWidth}px` }}
          aria-label="Staff Operations sections"
        >
          <div className="ab-sidebar-head">
            {!sidebar.collapsed && <span className="ab-sidebar-head-label">Staff Navigation</span>}
            <button
              type="button"
              className="ab-sidebar-toggle"
              onClick={sidebar.toggleCollapsed}
              aria-expanded={!sidebar.collapsed}
              aria-label={sidebar.collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={sidebar.collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {sidebar.collapsed ? <FiChevronsRight size={16} aria-hidden="true" /> : <FiChevronsLeft size={16} aria-hidden="true" />}
            </button>
          </div>

          <div className="mgmt-sidebar-scroll">
            <button
              type="button"
              className={'mgmt-sidebtn mgmt-sidebtn-top ' + (page === 'home' ? 'active' : '')}
              onClick={() => show('home')}
              title="Home"
              aria-label="Home"
            >
              <FiHome />
              <span className="mgmt-side-text">
                <strong>Home</strong>
                <small>Overview, quick POS &amp; daily target</small>
              </span>
            </button>

            {[
              {
                id: 'ops',
                label: 'Daily Operations',
                icon: FiTruck,
                items: [
                  ['queue', 'Operations Queue', 'Available tasks, assigned work & review', FiDroplet, count.all + count.assigned],
                  ['tasks', 'My Tasks', 'Carried-over, active trips & handovers', FiClipboard, mine.length],
                  ['history', 'Activity History', 'Your personal task & delivery log', FiActivity, unseenCompletedCount],
                  ...(canStaffPos ? [['pos', 'POS', 'Walk-in counter & drop-off sales', FiShoppingCart, 0]] : [])
                ]
              },
              {
                id: 'records',
                label: 'More & Utilities',
                icon: FiMenu,
                items: [
                  ['notifications', 'Notifications', 'Task alerts, overdue & batch warnings', FiBell, notificationUnread],
                  ['customers', 'Customers', 'Operational customer lookup', FiUsers, 0],
                  ['more', 'More', 'Settings & workspace utilities', FiSettings, 0]
                ]
              },
              {
                id: 'workspace',
                label: 'Workspace',
                icon: FiSettings,
                items: [
                  ['settings', 'Customize', 'Dashboard widgets & Quick POS slots', FiSettings, 0]
                ]
              }
            ].map((group) => {
              const GroupIcon = group.icon;
              const hasActiveChild = group.items.some(([id]) => page === id);
              const isOpen = sidebar.collapsed ? true : (openGroups[group.id] ?? true);
              return (
                <div className={'mgmt-side-group ' + (hasActiveChild ? 'has-active' : '')} key={group.id}>
                  {sidebar.collapsed ? (
                    <div className="ab-sidebar-group-divider" role="separator" aria-label={group.label} />
                  ) : (
                    <button
                      type="button"
                      className="mgmt-side-group-head"
                      aria-expanded={isOpen}
                      onClick={() => setOpenGroups((prev) => ({ ...prev, [group.id]: !(prev[group.id] ?? true) }))}
                    >
                      <span className="mgmt-side-group-title">
                        <GroupIcon size={15} aria-hidden="true" />
                        <span>{group.label}</span>
                        {hasActiveChild && <span className="mgmt-side-group-dot" aria-hidden="true" />}
                      </span>
                      {isOpen ? <FiChevronDown size={15} aria-hidden="true" /> : <FiChevronRight size={15} aria-hidden="true" />}
                    </button>
                  )}
                  {isOpen && (
                    <div className="mgmt-side-group-items">
                      {group.items.map(([id, label, desc, Icon, badge]) => (
                        <button
                          type="button"
                          key={id}
                          className={'mgmt-sidebtn mgmt-sidebtn-sub ' + (page === id ? 'active' : '')}
                          onClick={() => {
                            if (id === 'history') setUnseenCompletedCount(0);
                            show(id);
                          }}
                          title={badge > 0 ? `${label} (${compactCount(badge)})` : label}
                          aria-label={label}
                        >
                          <Icon />
                          {sidebar.collapsed && badge > 0 && (
                            <em className="ab-sidebar-collapsed-badge tnum">{compactCount(badge)}</em>
                          )}
                          <span className="mgmt-side-text">
                            <strong className="staffapp-side-label-row">
                              <span>{label}</span>
                              {badge > 0 && <em className="staffapp-side-badge tnum">{compactCount(badge)}</em>}
                            </strong>
                            <small>{desc}</small>
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <button
            type="button"
            className="mgmt-sidebtn mgmt-logout-link"
            onClick={handleStaffLogout}
            title="Log Out"
            aria-label="Log Out"
          >
            <FiLogOut />
            <span className="mgmt-side-text"><strong>Log Out</strong><small>Exit business workspace</small></span>
          </button>

          <div
            className="ab-sidebar-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar width (drag or use arrow keys; double-click to reset)"
            aria-valuenow={sidebar.effectiveWidth}
            aria-valuemin={72}
            aria-valuemax={380}
            tabIndex={0}
            onPointerDown={sidebar.startResize}
            onDoubleClick={sidebar.resetWidth}
            onKeyDown={sidebar.handleResizerKeyDown}
            title="Drag to resize sidebar · Double-click to reset"
          />
        </aside>

        <main className="mgmt-main staffapp-main">
          <OfflineStatusBanner
            online={online}
            onOnlineChange={setOnline}
            onReconnectSync={async () => {
              const res = await managementDataAdapter.flushOutbox(staffOwnerContext);
              if (res.syncedCount > 0) {
                const msg = `Synced ${res.syncedCount} offline My Tasks completion(s) to Supabase.`;
                setNotice(msg);
                notify(msg);
              }
              return res;
            }}
          />
          {['customers', 'history', 'settings', 'notifications', 'more'].includes(page) && (
            <div className="staffapp-back-bar">
              <button type="button" className="staffapp-back-btn" onClick={goBackFromSubView}>
                <FiArrowLeft size={15} aria-hidden="true" />
                <span>Back to {prevPage === 'tasks' ? 'My Tasks' : prevPage === 'queue' ? 'Queues' : prevPage === 'pos' ? 'POS' : prevPage === 'more' ? 'More' : 'Staff Operations'}</span>
              </button>
            </div>
          )}
          <div className="staffapp-title">
            <div>
              <h1>{title}</h1>
              <p>
                {page === 'home'
                  ? `${buildWelcomeGreeting(staffDisplayName, 'staff')} · Walk-in counter sales, refills, deliveries & drop-off pickups`
                  : 'Walk-in counter sales, refills, deliveries & drop-off pickups'}
              </p>
            </div>
          </div>
          {notice && (
            <div className="staffapp-notice" role="status">
              <span>{notice}</span>
              {recentDelivered && page === 'tasks' && (
                <button
                  type="button"
                  className="staffapp-notice-jump"
                  onClick={() => {
                    setRequestedTasksTab('completed');
                    setUnseenCompletedCount(0);
                    setNotice('');
                  }}
                >
                  View Completed <FiArrowRight size={13} aria-hidden="true" />
                </button>
              )}
              <button type="button" onClick={() => setNotice('')} aria-label="Dismiss notice"><FiX /></button>
            </div>
          )}

          {page === 'home' && (
            <>
              <div className="staffapp-stats">
                <button type="button" onClick={() => { show('queue'); setTab('refill'); }}><FiDroplet /><b className="tnum">{count.refill}</b><small>Pending Preparation <FiArrowRight aria-hidden="true" /></small></button>
                <button type="button" onClick={() => { show('queue'); setTab('delivery'); }}><FiTruck /><b className="tnum">{count.delivery}</b><small>Ready Delivery <FiArrowRight aria-hidden="true" /></small></button>
                <button type="button" onClick={() => { show('queue'); setTab('pickup'); }}><FiCheckCircle /><b className="tnum">{count.pickup}</b><small>Drop-off Pickup <FiArrowRight aria-hidden="true" /></small></button>
                <button type="button" onClick={() => show('tasks')}><FiClipboard /><b className="tnum">{mine.length}</b><small>My Tasks <FiArrowRight aria-hidden="true" /></small></button>
              </div>
              <div className="staffapp-widget-heading">
                <h2>My Dashboard</h2>
                <button type="button" onClick={() => show('settings')} aria-label="Customize Dashboard"><FiSettings /> Customize</button>
              </div>
              <div className="staffapp-widgets">
                {settings.widgets
                  .filter((w) => w.enabled && (w.id !== 'active' || mine.length > 0))
                  .sort((a, b) => (a.id === 'active' ? -1 : b.id === 'active' ? 1 : 0))
                  .map((w) =>
                    w.id === 'active' ? (
                      <section className="staffapp-panel staffapp-widget staffapp-widget-active" key={w.id}>
                        <h2><FiClipboard /> Active Task Pin <span className="staffapp-widget-count">{mine.length}</span></h2>
                        {nextActive && (
                          <div className={'staffapp-pinned-task staffapp-pinned-task-' + activeType(nextActive)}>
                            <div>
                              <div className="staffapp-pinned-heading">
                                <strong className="ab-order-title" title={`${nextActive.id} · ${nextActive.customer}`}>{formatOrderTitle(nextActive.customer, nextActive.id)}</strong>
                                <span className={'staffapp-next-type staffapp-next-type-' + activeType(nextActive)}>{activeTypeLabel(nextActive)}</span>
                              </div>
                              <small>{orderItems(nextActive)}</small>
                            </div>
                            <button
                              type="button"
                              className="staffapp-primary"
                              onClick={() =>
                                nextActive.stage === 'collectionClaimed'
                                  ? openCollection(nextActive, 'site')
                                  : nextActive.stage === 'collectionTransit'
                                    ? openCollection(nextActive, 'station')
                                    : nextActive.stage === 'refilling'
                                      ? completeRefill(nextActive.id)
                                      : nextActive.stage === 'delivery'
                                        ? startDelivery(nextActive.id)
                                        : startProof(nextActive.id)
                              }
                            >
                              {nextActive.stage === 'collectionClaimed'
                                ? 'Confirm Collection'
                                : nextActive.stage === 'collectionTransit'
                                  ? 'Received at Station'
                                  : nextActive.stage === 'refilling'
                                    ? 'Mark as Prepared'
                                    : nextActive.stage === 'delivery'
                                      ? 'Out for Delivery'
                                      : 'Confirm Delivery'}
                            </button>
                          </div>
                        )}
                        {mine.length > 1 && (
                          <button type="button" className="staffapp-widget-textlink" onClick={() => show('tasks')}>
                            View all {mine.length} tasks <FiArrowRight />
                          </button>
                        )}
                      </section>
                    ) : w.id === 'quick' ? (
                      <section className="staffapp-panel staffapp-widget" key={w.id}>
                        <h2><FiShoppingCart /> Quick Walk-in POS</h2>
                        <div className="staffapp-quick-pos">
                          {settings.shortcuts.map((item, i) => {
                            const prod = resolveProduct(item.id);
                            return (
                              <button
                                type="button"
                                key={i}
                                onClick={() => addQuick(item)}
                                aria-label={`Add ${item.quantity || 1} ${item.label || prod?.label} to POS`}
                              >
                                <span className="staffapp-quick-pos-content">
                                  {quickProductImage(item.id, liveProducts) && <img className="staffapp-quick-pos-image" src={quickProductImage(item.id, liveProducts)} alt="" loading="lazy" />}
                                  <span className="staffapp-quick-pos-copy">
                                    <strong><FiPlus aria-hidden="true" /> {item.label || resolveDynamicProduct(item.id, liveProducts)?.name || prod?.label}</strong>
                                    <small className="tnum">{formatMoney(getDynamicUnitPrice(item.id, 'own', 'refill', liveProducts))} × {item.quantity}</small>
                                  </span>
                                </span>
                              </button>
                            );
                          })}
                        </div>
                        <div className="staffapp-widget-footer">
                          <small>{Object.values(sale.quantities).reduce((a, b) => a + (Number(b) || 0), 0)} in draft</small>
                          <button type="button" className="staffapp-widget-textlink" onClick={() => show('pos')}>
                            Open Counter POS <FiArrowRight />
                          </button>
                        </div>
                      </section>
                    ) : w.id === 'urgent' ? (
                      <section className="staffapp-panel staffapp-widget" key={w.id}>
                        <h2><FiBell /> Next Up · Oldest Orders</h2>
                        {[...collection, ...pending, ...ready]
                          .sort((a, b) => elapsed(b, clock).mins - elapsed(a, clock).mins)
                          .slice(0, settings.previewCount)
                          .map((o) => (
                            <div className={'staffapp-next-row staffapp-next-row-' + categoryOf(o)} key={o.id}>
                              <div className="staffapp-next-details">
                                <span className="staffapp-next-heading">
                                  <strong className="ab-order-title" title={`${o.id} · ${o.customer}`}>{formatOrderTitle(o.customer, o.id)}</strong>
                                  <span className={'staffapp-next-type staffapp-next-type-' + categoryOf(o)}>
                                    {o.stage === 'collection' ? 'Collect' : o.stage === 'pending' ? 'Preparation' : 'Delivery'}
                                  </span>
                                </span>
                                {o.gallonLabel && (
                                  <div className="gallon-tag-row">
                                    <span className="gallon-tag">{o.gallonLabel}</span>
                                  </div>
                                )}
                                <small>{orderItems(o)} · {elapsed(o, clock).label}</small>
                              </div>
                              <button
                                type="button"
                                disabled={!online}
                                title={!online ? 'Offline Mode: Shared queues are read-only' : undefined}
                                aria-label={`Claim ${o.stage === 'collection' ? 'collection' : o.stage === 'pending' ? 'preparation' : 'delivery'} for ${o.id}`}
                                onClick={() => {
                                  if (!online) return;
                                  if (o.stage === 'collection') {
                                    claimSingleCollection(o.id);
                                  } else if (o.stage === 'pending') {
                                    claimRefill(o.id);
                                  } else {
                                    claimSingleDelivery(o.id);
                                  }
                                }}
                              >
                                {!online ? 'Read-Only (Offline)' : o.stage === 'collection' ? 'Start Collection' : o.stage === 'pending' ? 'Start Preparation' : 'Start Delivery'}
                              </button>
                            </div>
                          ))}
                        {![...collection, ...pending, ...ready].length && <p className="mgmt-sub">No unclaimed preparation or delivery tasks.</p>}
                      </section>
                    ) : (
                      <section className="staffapp-panel staffapp-widget staffapp-widget-shift" key={w.id}>
                        <h2><FiTarget /> Shift Progress Snapshot</h2>
                        <div className="staffapp-shift-stats">
                          <div><small>Gallons handled today</small><strong className="tnum">{gallonsToday} / {dailyTarget} gal</strong></div>
                          <div><small>Active tasks</small><strong className="tnum">{mine.length}</strong></div>
                          <div><small>Completed</small><strong className="tnum">{completedStaff.length}</strong></div>
                        </div>
                        <div className="staffapp-shift-progress" role="progressbar" aria-label="Gallons refilled today versus target" aria-valuenow={Math.min(gallonsToday, dailyTarget)} aria-valuemin={0} aria-valuemax={dailyTarget}>
                          <span style={{ width: `${Math.min(100, Math.round((gallonsToday / dailyTarget) * 100))}%` }} />
                        </div>
                      </section>
                    )
                  )}
              </div>
            </>
          )}

          {(page === 'queue' || page === 'tasks' || page === 'history') && (
            <>
              {page === 'queue' && (
                <CustomerCancellationRequests orders={orders} onReview={reviewCustomerCancellation} />
              )}
              {page === 'queue' && heldForManager.length > 0 && tab !== 'for_approval' && (
                <div
                  className="staffapp-sheet-info"
                  role="status"
                  style={{
                    marginBottom: 10,
                    background: 'rgba(245, 158, 11, 0.14)',
                    border: '1px solid rgba(217, 119, 6, 0.45)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    flexWrap: 'wrap'
                  }}
                >
                  <span>
                    <strong>{heldForManager.length} order{heldForManager.length === 1 ? '' : 's'} awaiting approval</strong> (high-value / anti-spam check) — review or escalate in For Approval.
                  </span>
                  <button type="button" className="staffapp-secondary" onClick={() => chooseCategory('for_approval')}>
                    <FiShield aria-hidden="true" /> Open For Approval ({heldForManager.length})
                  </button>
                </div>
              )}
              {(page === 'queue' || page === 'tasks') && (
                <div className="staffapp-filter-controls">
                  <div className="staffapp-category-wrap">
                    <button type="button" className="staffapp-category-trigger" aria-expanded={categoryOpen} aria-haspopup="listbox" onClick={() => { setCategoryOpen((v) => !v); setAdvancedOpen(false); }}>
                      {chosenCategory && <chosenCategory.icon aria-hidden="true" />}
                      <span className="staffapp-category-name">{chosenCategory.label} ({chosenCategory.count})</span>
                      <FiChevronDown className="staffapp-category-chevron" aria-hidden="true" />
                      {otherPending > 0 && <span className="staffapp-category-alert" aria-label={`${pendingElsewhere} tasks in other categories`}>{otherPending}</span>}
                    </button>
                    {categoryOpen && (
                      <div className="staffapp-category-menu" role="listbox" aria-label="Select work category">
                        <p className="staffapp-menu-hint">{otherPending > 0 ? 'You have unfinished work in other categories.' : 'Choose a category to view tasks.'}</p>
                        {categories.map((c) => (
                          <button type="button" role="option" aria-selected={currentCategory === c.id} key={c.id} onClick={() => chooseCategory(c.id)}>
                            <c.icon aria-hidden="true" />
                            <span>{c.label}</span>
                            <span className="staffapp-category-option-count">{c.count}</span>
                            {currentCategory === c.id ? <FiCheck aria-label="Selected" /> : c.count > 0 ? <span className="staffapp-category-pending-dot" aria-label="Pending work" /> : null}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <button type="button" className="staffapp-filter-trigger" aria-expanded={advancedOpen} onClick={openAdvanced}>
                    <FiFilter aria-hidden="true" /> Filter{(stageFilter !== 'all' || sortOrder !== 'oldest') && <span className="staffapp-filter-active-dot" aria-label="Filters active" />}
                  </button>
                </div>
              )}
              <label className="staffapp-search">
                <FiSearch />
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search Order Ref (e.g. AB-411086), customer, gallon label or address" aria-label="Search orders" />
              </label>
              {page === 'history' && (
                <>
                  <div className="ab-history-filter-bar" role="group" aria-label="Filter completed history by process and completion date">
                    {HISTORY_PROCESS_FILTERS.map((chip) => {
                      const count = historyConsolidated.filter((o) => matchesHistoryProcessFilter(o, chip) && (!historyDate || completedDateOf(o) === historyDate)).length;
                      return (
                        <button
                          key={chip}
                          type="button"
                          className={'ab-history-chip' + (historyFilter === chip ? ' is-active' : '')}
                          onClick={() => setHistoryFilter(chip)}
                        >
                          {chip} <span className="tnum">({count})</span>
                        </button>
                      );
                    })}
                    <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <button
                        type="button"
                        className={'ab-history-chip' + (historyDate ? ' is-active' : '')}
                        aria-expanded={historyDateOpen}
                        onClick={() => setHistoryDateOpen((v) => !v)}
                      >
                        <FiCalendar size={13} aria-hidden="true" /> {historyDate || 'Filter Date'}
                      </button>
                      {historyDate && (
                        <button
                          type="button"
                          className="ab-history-chip"
                          onClick={() => {
                            setHistoryDate('');
                            setHistoryDateOpen(false);
                          }}
                        >
                          All dates
                        </button>
                      )}
                      {historyDateOpen && (
                        <div className="staffapp-panel" style={{ position: 'absolute', top: '110%', left: 0, zIndex: 20, padding: '8px 10px', minWidth: 210 }}>
                          <label className="ab-history-date-filter" style={{ margin: 0 }}>
                            <span>Completed date</span>
                            <input
                              type="date"
                              value={historyDate}
                              onChange={(event) => {
                                setHistoryDate(event.target.value);
                                setHistoryDateOpen(false);
                              }}
                              aria-label="Show completed history for date"
                            />
                          </label>
                        </div>
                      )}
                    </div>
                  </div>
                  {isApiMode && (
                    <section className="staffapp-panel" aria-label="My personal activity timeline" style={{ marginBottom: 14 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                        <strong style={{ fontSize: 13.5 }}>My Activity Log ({myActivityEvents.length})</strong>
                        <small className="staffapp-muted">Scoped strictly to your account</small>
                      </div>
                      {myActivityLoading ? (
                        <p className="staffapp-muted" role="status">Loading your activity history…</p>
                      ) : myActivityError ? (
                        <p className="mgmt-notice" role="alert">{myActivityError}</p>
                      ) : myActivityEvents.length === 0 ? (
                        <p className="staffapp-muted" style={{ margin: 0 }}>No recorded personal activity events yet.</p>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 240, overflowY: 'auto' }}>
                          {myActivityEvents.slice(0, 30).map((ev) => (
                            <div key={ev.event_id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 12.5, padding: '6px 8px', borderRadius: 8, background: 'rgba(15,23,42,0.03)' }}>
                              <span>
                                <strong style={{ textTransform: 'capitalize' }}>{String(ev.event_type || ev.action || 'activity').replace(/_/g, ' ')}</strong>
                                {ev.order_ref ? ` · ${ev.order_ref}` : ''}
                                {ev.customer_name ? ` (${ev.customer_name})` : ''}
                                {ev.summary ? ` — ${ev.summary}` : ''}
                              </span>
                              <small className="staffapp-muted tnum" style={{ whiteSpace: 'nowrap' }}>
                                {ev.occurred_at ? formatShortTimestamp(ev.occurred_at) : 'Recorded'}
                              </small>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  )}
                </>
              )}
              {page === 'tasks' && (
                <>
                  <StaffTripWorkspace
                    assigned={mine}
                    visibleAssigned={filtered}
                    completed={completedStaff}
                    trips={trips}
                    online={online}
                    onDispatch={dispatchDeliveries}
                    onComplete={startProof}
                    onAction={taskAction}
                    onDetails={setDetail}
                    onCloseTrip={closeTrip}
                    onIssue={reportDeliveryIssue}
                    onCancelOrder={openCancelOrder}
                    onSubmitRemittance={submitRemittance}
                    onRemittanceFollowup={isApiMode ? async (order, action, reason) => {
                      const row = await managementDataAdapter.recordRemittanceFollowup(order.remittanceId, order.remittance, action, reason);
                      setOrders(previous => previous.map(item => item.id === order.id
                        ? { ...item, remittance: row.status, remittanceReviewNote: row.followup_note } : item));
                    } : undefined}
                    onOpenMap={setMapOrder}
                    onViewReceipt={setReceiptOrder}
                    requestedTab={requestedTasksTab}
                    unseenCompletedCount={unseenCompletedCount}
                    recentCompletedId={recentDelivered?.id || ''}
                    onViewedCompleted={() => setUnseenCompletedCount(0)}
                  />
                  <BottleHandoverPanel
                    batches={bottleHandoverBatches}
                    unsupported={bottleHandoverUnsupported}
                    role="staff"
                    onSubmitHandover={async (payload) => {
                      await managementDataAdapter.submitBottleHandover(payload);
                      await refreshMyBottleHandovers();
                    }}
                    onRefresh={refreshMyBottleHandovers}
                  />
                </>
              )}
              {page !== 'tasks' && (
                <div className="staffapp-list">
                  {filtered.length === 0 && (
                    <div className="staffapp-empty">
                      <FiCheckCircle />
                      <strong>No matching orders</strong>
                      <p>Try another queue or search term.</p>
                    </div>
                  )}
                  {filtered.map((o) => (
                    <article
                      className={
                        page === 'history'
                          ? 'staffapp-order ab-history-card'
                          : 'staffapp-order staffapp-type-' + categoryOf(o)
                      }
                      key={o.id}
                      onTouchStart={
                        page === 'queue' && ((tab === 'delivery' && o.stage === 'ready') || (tab === 'collection' && o.stage === 'collection') || (tab === 'all' && ['ready', 'collection'].includes(o.stage)))
                          ? (e) => { touchStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, id: o.id }; }
                          : undefined
                      }
                      onTouchEnd={
                        page === 'queue' && ((tab === 'delivery' && o.stage === 'ready') || (tab === 'collection' && o.stage === 'collection') || (tab === 'all' && ['ready', 'collection'].includes(o.stage)))
                          ? (e) => {
                            const start = touchStart.current;
                            if (!start || start.id !== o.id) return;
                            const dx = e.changedTouches[0].clientX - start.x;
                            const dy = e.changedTouches[0].clientY - start.y;
                            touchStart.current = null;
                            if (dx > 90 && Math.abs(dx) > Math.abs(dy) * 1.5) {
                              if (o.stage === 'collection') setSelectedCollection((prev) => (prev.includes(o.id) ? prev : [...prev, o.id]));
                              else setSelected((prev) => (prev.includes(o.id) ? prev : [...prev, o.id]));
                            }
                          }
                          : undefined
                      }
                    >
                      <div className="staffapp-compact-row staffapp-compact-head">
                        <div className="staffapp-compact-identity">
                          {page === 'queue' && ['ready', 'collection'].includes(o.stage) && (
                            <input
                              type="checkbox"
                              aria-label={'Select ' + o.id}
                              checked={(o.stage === 'collection' ? selectedCollection : selected).includes(o.id)}
                              onChange={(e) =>
                                o.stage === 'collection'
                                  ? setSelectedCollection((prev) => (e.target.checked ? [...prev, o.id] : prev.filter((id) => id !== o.id)))
                                  : setSelected((prev) => (e.target.checked ? [...prev, o.id] : prev.filter((id) => id !== o.id)))
                              }
                            />
                          )}
                          <strong className="ab-order-title" title={`${o.id} · ${o.customer}`}>{formatOrderTitle(o.customer, o.id)}</strong>
                        </div>
                        <span className="staffapp-payment-badge" title={badgeText(o)}>{badgeText(o)}</span>
                      </div>
                      {o.gallonLabel && (
                        <div className="gallon-tag-row">
                          <span className="gallon-tag">{o.gallonLabel}</span>
                        </div>
                      )}
                      <OrderMetaStrip order={o} compact />
                      {(tab === 'payment_review' || tab === 'for_approval') && o.reference && (
                        <div className="staffapp-compact-row" style={{ fontSize: 12.5, padding: '4px 8px', borderRadius: 8, background: 'rgba(15,23,42,0.04)' }}>
                          <span>Payment Ref ({o.paymentMethod}): <code className="tnum" style={{ fontWeight: 700 }}>{o.reference}</code></span>
                        </div>
                      )}
                      {tab === 'for_approval' && (
                        <div className="staffapp-compact-row" style={{ fontSize: 12, color: '#92400e' }}>
                          <span>{extractVerificationReasons(o).join(' · ') || 'Flagged for high-value / anti-spam approval'}</span>
                          {o.verificationClaimedByName && (
                            <span className="mgmt-pill">Claimed by {o.verificationClaimedByName}</span>
                          )}
                        </div>
                      )}
                      <div className="staffapp-compact-row staffapp-compact-meta">
                        <span>{orderItems(o)} · <b className="tnum">{formatMoney(o.amount)}</b></span>
                        <span className={elapsed(o, clock).mins > 15 && !['delivered', 'picked', 'walkin_completed', 'failed'].includes(o.stage) ? 'staffapp-overdue' : ''}>
                          {formatShortTimestamp(o.createdAtISO || o.createdAt)} · {elapsed(o, clock).label}
                        </span>
                      </div>
                      <div className={'staffapp-compact-row staffapp-compact-actions' + (page === 'history' ? ' is-history-actions' : '')}>
                        <button type="button" className="staffapp-secondary" onClick={() => setDetail(o.id)}>Details <FiChevronDown /></button>
                        <button type="button" className="staffapp-secondary" onClick={() => setReceiptOrder(o)}>
                          <FiFileText /> Receipt
                        </button>
                        {page !== 'history' && (o.address || o.latitude != null || o.service === 'Delivery') && (
                          <button type="button" className="staffapp-secondary ab-map-trigger-btn" onClick={() => setMapOrder(o)} title="View route, address & contact info">
                            <FiMapPin /> Map
                          </button>
                        )}
                        {page === 'queue' && tab === 'for_approval' && (
                          <button
                            type="button"
                            className="staffapp-primary"
                            disabled={!online || claimingApprovalId === o.id}
                            onClick={() => handleClaimAndReviewOrder(o)}
                          >
                            <FiShield aria-hidden="true" />{' '}
                            {!online
                              ? 'Offline (Read-Only)'
                              : claimingApprovalId === o.id
                                ? 'Claiming…'
                                : 'Claim & Review'}
                          </button>
                        )}
                        {page === 'queue' && tab === 'assigned' && taskAction(o)}
                        {page === 'queue' && tab === 'payment_review' && (
                          staffPermissions.can_verify_payment && o.reference && !o.paymentReferenceReview ? (
                            <button type="button" className="staffapp-primary" disabled={!online} onClick={() => verifyElectronicPaymentAsStaff(o)}>
                              {!online ? 'Offline (Read-Only)' : 'Verify Payment'}
                            </button>
                          ) : (
                            <span className="mgmt-pill warn">
                              {o.paymentReferenceReview ? 'Correction Required' : 'Awaiting Payment Verification'}
                            </span>
                          )
                        )}
                        {page === 'queue' && tab !== 'assigned' && tab !== 'payment_review' && tab !== 'for_approval' && o.stage === 'collection' && (
                          <button type="button" className="staffapp-primary" disabled={!online} onClick={() => claimSingleCollection(o.id)}>
                            {!online ? 'Offline (Read-Only)' : 'Start Collection'}
                          </button>
                        )}
                        {page === 'queue' && tab !== 'assigned' && tab !== 'payment_review' && tab !== 'for_approval' && o.stage === 'pending' && (
                          <button type="button" className="staffapp-primary" disabled={!online} onClick={() => claimRefill(o.id)}>
                            {!online ? 'Offline (Read-Only)' : 'Start Preparation'}
                          </button>
                        )}
                        {page === 'queue' && tab !== 'assigned' && tab !== 'payment_review' && tab !== 'for_approval' && o.stage === 'pickup' && (
                          <button type="button" className="staffapp-primary" disabled={!online} onClick={() => completePickup(o.id)}>
                            {!online ? 'Offline (Read-Only)' : 'Confirm Pickup'}
                          </button>
                        )}
                        {page === 'queue' && tab !== 'assigned' && tab !== 'payment_review' && tab !== 'for_approval' && o.stage === 'ready' && (
                          <button type="button" className="staffapp-primary" disabled={!online} onClick={() => claimSingleDelivery(o.id)}>
                            {!online ? 'Offline (Read-Only)' : 'Start Delivery'}
                          </button>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              )}
              {page === 'queue' && (tab === 'delivery' || tab === 'all') && selected.length > 0 && (
                <div className="staffapp-selection">
                  <span><b>{selected.length}</b> selected <button type="button" onClick={() => setSelected([])}>Clear</button></span>
                  <button type="button" onClick={claimDelivery}>Claim Selected ({selected.length})</button>
                </div>
              )}
              {page === 'queue' && (tab === 'collection' || tab === 'all') && selectedCollection.length > 0 && (
                <div className="staffapp-selection">
                  <span><b>{selectedCollection.length}</b> collection(s) selected <button type="button" onClick={() => setSelectedCollection([])}>Clear</button></span>
                  <button type="button" onClick={claimCollections}>Claim Collections ({selectedCollection.length})</button>
                </div>
              )}
            </>
          )}

          {page === 'pos' && (
            canStaffPos ? (
              <StaffPOS
                sale={sale}
                products={liveProducts}
                onChange={setSale}
                onSave={saveSale}
                onClear={() => setSale(initialStaffSale())}
                saving={savingSale}
                online={online}
                lastCompletedSale={lastCompletedSale}
                onOpenDestination={jumpToPosDestination}
                onViewReceipt={setReceiptOrder}
                onDismissLastSale={() => setLastCompletedSale(null)}
              />
            ) : (
              <section className="staffapp-panel" role="status">
                <strong>POS Permission Required</strong>
                <p className="mgmt-sub" style={{ marginTop: 6 }}>
                  POS / Cashier Operations (<code>can_pos</code>) is not enabled for this Staff account. Ask an Admin to enable it under Employees &amp; Permissions if you operate the station counter.
                </p>
              </section>
            )
          )}

          {page === 'customers' && <CustomerDirectory customers={customers} orders={orders} lentAssets={lentAssets} readOnly />}

          {page === 'more' && (
            <div className="staffapp-more">
              {canStaffPos && (
                <button type="button" onClick={() => show('pos')}><FiShoppingCart /> <span><strong>POS Counter</strong><small>Walk-in counter &amp; drop-off sales</small></span></button>
              )}
              <button type="button" onClick={() => show('customers')}><FiUsers /> <span><strong>Customers &amp; Borrowed Bottles</strong><small>Customer profiles, order history &amp; Bottle IDs</small></span></button>
              <button type="button" onClick={() => show('notifications')}><FiBell /> <span><strong>Notifications</strong><small>Task alerts, 15m overdue &amp; batch warnings</small></span></button>
              <button type="button" onClick={() => show('settings')}><FiSettings /> <span><strong>Customize Dashboard</strong><small>Widgets and Quick POS items</small></span></button>
              <button type="button" onClick={handleStaffLogout}><FiLogOut /> <span><strong>Log Out</strong><small>Exit business workspace</small></span></button>
            </div>
          )}

          {page === 'notifications' && (
            <section className="staffapp-panel staffapp-notification-list">
              <h2>Staff Notifications</h2>
              <div className="staffapp-notification-tabs" role="tablist" aria-label="Notification options">
                <button type="button" role="tab" aria-selected={notificationView === 'list'} className={notificationView === 'list' ? 'active' : ''} onClick={() => setNotificationView('list')}>
                  List {notificationUnread > 0 && <span>{compactCount(notificationUnread)}</span>}
                </button>
                <button type="button" role="tab" aria-selected={notificationView === 'configure'} className={notificationView === 'configure' ? 'active' : ''} onClick={() => setNotificationView('configure')}>
                  Configure
                </button>
              </div>
              {notificationView === 'list' ? (
                <>
                  <div className="staffapp-notification-actions">
                    <button type="button" onClick={() => markNotificationsRead(notifications.map((n) => n.id))} disabled={!notificationUnread}><FiCheckSquare /> Mark all read</button>
                    <button type="button" onClick={() => setNotifications([])} disabled={!notifications.length}><FiTrash2 /> Clear all</button>
                  </div>
                  {notifications.length ? (
                    notifications.map((n) => (
                      <div key={n.id} className={'staffapp-notification-entry ' + (n.read ? 'is-read' : 'is-unread')}>
                        <span className="staffapp-notification-entry-icon"><FiBell /></span>
                        <div className="staffapp-notification-entry-body">
                          <strong>{n.message}</strong>
                          <small>{n.time}</small>
                          {n.type === 'delivery' && <button type="button" className="staffapp-notification-open" onClick={() => show('tasks')}>Open My Tasks <FiArrowRight /></button>}
                        </div>
                        <div className="staffapp-notification-entry-actions">
                          <button type="button" onClick={() => markNotificationsRead([n.id])} disabled={n.read} aria-label={'Mark as read: ' + n.message}><FiCheck /></button>
                          <button type="button" onClick={() => deleteNotification(n.id)} aria-label={'Delete: ' + n.message}><FiX /></button>
                        </div>
                      </div>
                    ))
                  ) : (
                    <p className="staffapp-muted">No recent notifications.</p>
                  )}
                </>
              ) : (
                <>
                  <div className="staffapp-notification-config-heading"><span>Event</span><span>In-app</span></div>
                  {notificationTypes.map((t) => (
                    <div className="staffapp-notification-config-row" key={t.id}>
                      <strong>{t.label}</strong>
                      <label>
                        <input
                          type="checkbox"
                          aria-label={t.label + ' in-app'}
                          checked={notificationPrefs[t.id] !== false}
                          onChange={(e) => setNotificationPrefs((prev) => ({ ...prev, [t.id]: e.target.checked }))}
                        />
                      </label>
                    </div>
                  ))}
                </>
              )}
            </section>
          )}

          {page === 'settings' && (
            <div className="staffapp-customize">
              <section className="staffapp-panel">
                <h2>Dashboard &amp; Quick POS Customization</h2>
                <h3 className="staffapp-settings-subhead">Home Screen Widgets</h3>
                {settings.widgets.map((w, i) => (
                  <div
                    key={w.id}
                    className="staffapp-setting-row"
                    draggable
                    onDragStart={() => setDragging(w.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (dragging) reorderWidget(dragging, w.id);
                      setDragging(null);
                    }}
                    onDragEnd={() => setDragging(null)}
                  >
                    <label className="staffapp-switch-label">
                      <input type="checkbox" role="switch" checked={w.enabled} onChange={(e) => setWidget(w.id, e.target.checked)} />
                      <span>{widgetCatalog.find((v) => v.id === w.id)?.label}</span>
                    </label>
                    <div>
                      <button type="button" aria-label={'Move ' + w.id + ' up'} disabled={i === 0} onClick={() => moveWidget(w.id, -1)}><FiArrowUp /></button>
                      <button type="button" aria-label={'Move ' + w.id + ' down'} disabled={i === settings.widgets.length - 1} onClick={() => moveWidget(w.id, 1)}><FiArrowDown /></button>
                    </div>
                  </div>
                ))}
                <label className="staffapp-setting-select">
                  Queue preview count
                  <select value={settings.previewCount} onChange={(e) => setSettings((prev) => ({ ...prev, previewCount: Number(e.target.value) }))}>
                    <option value={2}>Top 2</option>
                    <option value={3}>Top 3</option>
                  </select>
                </label>
                <label className="staffapp-setting-select">
                  Daily gallon target
                  <input
                    aria-label="Daily refill target"
                    type="number"
                    min="1"
                    max="9999"
                    value={settings.dailyTarget ?? 40}
                    onChange={(e) => setSettings((prev) => ({ ...prev, dailyTarget: Math.max(1, Math.min(9999, Number(e.target.value) || 1)) }))}
                  />
                </label>
              </section>
              <section className="staffapp-panel">
                <h2>Manage Quick-Tap Items</h2>
                {settings.shortcuts.map((item, i) => (
                  <div className="staffapp-shortcut-row" key={i}>
                    <strong>Slot {i + 1}</strong>
                    <select aria-label={'Product for slot ' + (i + 1)} value={item.id} onChange={(e) => setShortcut(i, 'id', e.target.value)}>
                      {AQUABEST_PRODUCTS.map((p) => (
                        <option key={p.id} value={p.id}>{p.label} — {p.shape} ({formatMoney(p.refillPrice)})</option>
                      ))}
                    </select>
                    <label className="staffapp-shortcut-field">
                      Button label
                      <input aria-label={'Button label for slot ' + (i + 1)} maxLength={20} value={item.label} onChange={(e) => setShortcut(i, 'label', e.target.value)} />
                    </label>
                    <label className="staffapp-shortcut-field">
                      Default qty
                      <input
                        aria-label={'Default quantity for slot ' + (i + 1)}
                        type="number"
                        min="1"
                        max="20"
                        value={item.quantity}
                        onChange={(e) => setShortcut(i, 'quantity', Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
                      />
                    </label>
                    <button type="button" className="staffapp-remove-slot" onClick={() => setSettings((prev) => ({ ...prev, shortcuts: prev.shortcuts.filter((_, j) => j !== i) }))}>
                      Remove
                    </button>
                  </div>
                ))}
                {settings.shortcuts.length < 4 && (
                  <button
                    type="button"
                    className="staffapp-secondary"
                    onClick={() => setSettings((prev) => ({ ...prev, shortcuts: [...prev.shortcuts, { id: AQUABEST_PRODUCTS[0].id, label: AQUABEST_PRODUCTS[0].label, quantity: 1 }] }))}
                  >
                    <FiPlus /> Add Slot
                  </button>
                )}
              </section>
            </div>
          )}

          {toast && (
            <aside className="staffapp-toast" role="status" aria-live="polite">
              <FiBell className="staffapp-toast-icon" />
              <div>
                <strong>Staff update</strong>
                <p>{toast.message}</p>
                <button type="button" onClick={() => { setToast(null); show('notifications'); }}>Show More <FiArrowRight /></button>
              </div>
              <button type="button" className="staffapp-toast-close" aria-label="Dismiss notification" onClick={() => setToast(null)}><FiX /></button>
            </aside>
          )}
        </main>
      </div>

      <nav className={'staffapp-bottom' + (bottomNavVisible ? '' : ' is-hidden')} aria-label="Staff navigation">
        {[
          ['home', 'Home', FiHome],
          ['queue', 'Queue', FiDroplet],
          ['tasks', 'My Tasks', FiClipboard],
          ['history', 'History', FiActivity],
          ['more', 'More', FiMenu]
        ].map(([id, label, Icon]) => (
          <button
            type="button"
            key={id}
            className={
              page === id ||
              (id === 'more' && ['settings', 'notifications', 'customers', 'pos'].includes(page))
                ? 'active'
                : ''
            }
            onClick={() => show(id)}
          >
            <span className="staffapp-nav-icon">
              <Icon />
              {id === 'tasks' && mine.length > 0 && <em>{compactCount(mine.length)}</em>}
              {id === 'queue' && count.all > 0 && <em>{compactCount(count.all)}</em>}
            </span>
            <small>{label}</small>
          </button>
        ))}
      </nav>

      <OrderApprovalModal
        order={approvalOrder}
        canApprove={Boolean(staffPermissions.can_approve_orders)}
        actorName={staffDisplayName}
        actorRole="staff"
        onClose={() => setApprovalOrder(null)}
        onSubmitDecision={handleSubmitOrderApprovalDecision}
      />

      {advancedOpen && (
        <div className="staffapp-filter-backdrop" onClick={() => setAdvancedOpen(false)}>
          <section className="staffapp-filter-sheet" role="dialog" aria-modal="true" aria-label="Advanced task filters" onClick={(e) => e.stopPropagation()}>
            <div className="staffapp-filter-sheet-head">
              <h2>Filter {isTasks ? 'Tasks' : 'Queue'}</h2>
              <button type="button" aria-label="Close filters" onClick={() => setAdvancedOpen(false)}><FiX /></button>
            </div>
            <fieldset>
              <legend>Sort by</legend>
              <label><input type="radio" name="staff-sort" checked={draftSort === 'oldest'} onChange={() => setDraftSort('oldest')} /> Oldest first</label>
              <label><input type="radio" name="staff-sort" checked={draftSort === 'newest'} onChange={() => setDraftSort('newest')} /> Newest first</label>
            </fieldset>
            <fieldset>
              <legend>Work stage</legend>
              {(isTasks ? [['all', 'All stages'], ['claimed', 'Claimed / Not started'], ['progress', 'In progress']] : [['all', 'All available'], ['overdue', 'Waiting over 15 minutes']]).map(([id, label]) => (
                <label key={id}><input type="radio" name="staff-stage" checked={draftStage === id} onChange={() => setDraftStage(id)} /> {label}</label>
              ))}
            </fieldset>
            <div className="staffapp-filter-sheet-actions">
              <button type="button" className="staffapp-secondary" onClick={() => { setDraftSort('oldest'); setDraftStage('all'); }}>Reset</button>
              <button type="button" className="staffapp-primary" onClick={applyAdvanced}>Apply Filters</button>
            </div>
          </section>
        </div>
      )}

      {collectionForm && (
        <div className="staffapp-overlay" onClick={() => setCollectionForm(null)}>
          <section className="staffapp-sheet" role="dialog" aria-modal="true" aria-label="Confirm customer empty containers" onClick={(e) => e.stopPropagation()}>
            <div className="staffapp-sheet-head">
              <h2>{collectionForm.mode === 'site' ? 'Confirm Collection' : 'Confirm Station Receipt'}</h2>
              <button type="button" aria-label="Close" onClick={() => setCollectionForm(null)}><FiX /></button>
            </div>
            <p className="staffapp-muted">Order {collectionForm.id} · Keep the customer&apos;s labeled containers linked to this order.</p>
            <label className="staffapp-collection-field">
              Number of customer containers
              <input type="number" min="1" max={getOrderQuantity(orders.find((o) => o.id === collectionForm.id) || {})} value={collectionQty} onChange={(e) => setCollectionQty(e.target.value)} />
            </label>
            <label className="staffapp-collection-field">
              Container condition
              <select value={collectionCondition} onChange={(e) => setCollectionCondition(e.target.value)}>
                <option>Good</option>
                <option>Needs inspection</option>
                <option>Damaged</option>
              </select>
            </label>
            {collectionError && <p role="alert" className="staffapp-collection-error">{collectionError}</p>}
            <button type="button" className="staffapp-primary" onClick={confirmCollection}>
              {collectionForm.mode === 'site' ? 'Collected from Customer' : 'Received at Station'}
            </button>
          </section>
        </div>
      )}

      {detailOrder && (
        <div className="staffapp-overlay" onClick={() => { setDetail(null); setCameraOrder(null); setPhoto(null); }}>
          <section className="staffapp-sheet" role="dialog" aria-modal="true" aria-label="Order details" onClick={(e) => e.stopPropagation()}>
            <div className="staffapp-sheet-head">
              <h2>{cameraOrder ? 'Confirm Delivery' : formatShortOrderId(detailOrder.orderNumber || detailOrder.id)}</h2>
              <button type="button" aria-label="Close" onClick={() => { setDetail(null); setCameraOrder(null); setPhoto(null); }}><FiX /></button>
            </div>
            <div className="staffapp-sheet-row"><b>Customer</b><span>{detailOrder.customer}</span></div>
            <OrderMetaStrip order={detailOrder} />
            {detailOrder.gallonLabel && <div className="staffapp-sheet-row"><b>Gallon Label</b><span className="gallon-tag">{detailOrder.gallonLabel}</span></div>}
            <div className="staffapp-sheet-row"><b>Contact</b><span>{detailOrder.phone || 'Not provided'}</span></div>
            <div className="staffapp-sheet-row"><b>Items</b><span>{orderItems(detailOrder)}</span></div>
            <div className="staffapp-sheet-row"><b>Type</b><span>{detailOrder.collectionRequired ? 'Collect & Return' : detailOrder.service}</span></div>
            <div className="staffapp-sheet-row"><b>Source</b><span>{detailOrder.source}</span></div>
            <div className="staffapp-sheet-row"><b>Status</b><span>{labels[detailOrder.stage] || detailOrder.stage}</span></div>
            {isOrderPendingManagerVerification(detailOrder) && (
              <div
                className="staffapp-sheet-info"
                role="status"
                style={{ background: 'rgba(245, 158, 11, 0.14)', border: '1px solid rgba(217, 119, 6, 0.45)' }}
              >
                <strong>Held — Pending Manager Verification:</strong> Do not refill or dispatch until a Manager/Admin approves this order.
                {extractVerificationReasons(detailOrder).length > 0 && (
                  <div style={{ marginTop: 4, fontSize: 12 }}>
                    Flag: {extractVerificationReasons(detailOrder).join(' · ')}
                  </div>
                )}
              </div>
            )}
            {detailOrder.address && <div className="staffapp-sheet-info"><FiMapPin /> {detailOrder.address}</div>}
            {(detailOrder.address || detailOrder.latitude != null || detailOrder.service === 'Delivery') && (
              <button
                type="button"
                className="staffapp-secondary ab-map-trigger-btn"
                style={{ width: '100%', marginTop: 6 }}
                onClick={() => setMapOrder(detailOrder)}
              >
                <FiMapPin /> Open Route Map &amp; Location Info
              </button>
            )}
            {detailOrder.notes && <div className="staffapp-sheet-info">Notes: {detailOrder.notes}</div>}
            {(() => {
              void bottleSyncTick;
              const bottleInfo = describeOrderBottlesForStaff(detailOrder);
              const swaps = getOrderBottleChanges(detailOrder);
              const canChangeBottle = !isOrderCancelled(detailOrder) && !['delivered', 'picked', 'walkin_completed'].includes(detailOrder.stage);
              return (
                <div className="ab-order-bottle-box" style={{ marginTop: 10 }}>
                  <div className="ab-order-bottle-box-head">
                    <strong><FiPackage size={13} aria-hidden="true" /> Container &amp; Bottle Breakdown</strong>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                    <span className="gallon-tag tnum">
                      Borrowed: <strong>{bottleInfo.borrowedCount}</strong>
                    </span>
                    <span className="gallon-tag tnum">
                      Own Container Refill: <strong>{bottleInfo.ownCount}</strong>
                    </span>
                    {bottleInfo.purchasedCount > 0 && (
                      <span className="gallon-tag tnum">
                        Purchased New: <strong>{bottleInfo.purchasedCount}</strong>
                      </span>
                    )}
                  </div>
                  {bottleInfo.entries.length > 0 ? (
                    <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
                      {bottleInfo.entries.map((entry) => (
                        <div
                          key={entry.id}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                            flexWrap: 'wrap',
                            padding: '6px 8px',
                            borderRadius: 8,
                            background: entry.isNewBottle ? 'rgba(245, 158, 11, 0.12)' : 'rgba(14, 165, 233, 0.08)',
                            border: entry.isNewBottle ? '1px solid rgba(217, 119, 6, 0.45)' : '1px solid rgba(14, 165, 233, 0.25)'
                          }}
                        >
                          <div style={{ display: 'grid', gap: 2 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <span className="ab-custody-unit-id">{entry.displayId}</span>
                              <span
                                style={{
                                  fontSize: 11,
                                  fontWeight: 800,
                                  padding: '2px 7px',
                                  borderRadius: 999,
                                  background: entry.isNewBottle ? '#d97706' : '#0369a1',
                                  color: '#fff'
                                }}
                              >
                                {entry.badgeText}
                              </span>
                            </div>
                            <small style={{ fontSize: 11.5, opacity: 0.85 }}>{entry.instruction}</small>
                          </div>
                          {canChangeBottle && (
                            <button
                              type="button"
                              className="ab-table-btn"
                              aria-label={`Change bottle ${entry.displayId}`}
                              onClick={() => setChangeBottleState({ order: detailOrder, currentBottleId: entry.id })}
                            >
                              <FiRefreshCw size={11} aria-hidden="true" /> Swap
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <small style={{ display: 'block', marginTop: 6, fontSize: 11.5, opacity: 0.8 }}>
                      {bottleInfo.ownership === 'own'
                        ? `Customer provides ${bottleInfo.ownCount} own container(s) for refill — no store bottle loan ID required.`
                        : bottleInfo.ownership === 'sold'
                          ? `Customer purchased ${bottleInfo.purchasedCount} new container(s).`
                          : 'No bottle ID assigned yet.'}
                    </small>
                  )}
                  {swaps.length > 0 && (
                    <small style={{ display: 'block', marginTop: 6, fontSize: 11.5, opacity: 0.85 }}>
                      Last swap: {formatShortBottleId(swaps[0].oldBottleId)} → {formatShortBottleId(swaps[0].newBottleId)} ({swaps[0].reason})
                    </small>
                  )}
                </div>
              );
            })()}
            <div className="staffapp-sheet-row"><b>Amount</b><span className="tnum">{formatPaymentMethodLabel(detailOrder.paymentMethod || 'Cash')} · {formatMoney(detailOrder.amount)} ({detailOrder.paymentStatus || 'Unpaid'})</span></div>
            {cameraOrder && (
              <div className="staffapp-proof">
                <h3>Proof of Delivery</h3>
                <p>Capture or choose a handover photo to confirm delivery with the exact order amount.</p>
                <div className="staffapp-proof-choices">
                  <button type="button" className="staffapp-secondary" onClick={() => cameraRef.current?.click()}><FiCamera /> Take Photo</button>
                  <button type="button" className="staffapp-secondary" onClick={() => galleryRef.current?.click()}><FiPackage /> Choose from Gallery</button>
                </div>
                <input ref={cameraRef} hidden type="file" accept="image/*" capture="environment" onChange={(e) => { setProofError(''); setPhoto(e.target.files?.[0] || null); e.target.value = ''; }} aria-label="Capture proof with camera" />
                <input ref={galleryRef} hidden type="file" accept="image/*" onChange={(e) => { setProofError(''); setPhoto(e.target.files?.[0] || null); e.target.value = ''; }} aria-label="Select proof from gallery" />
                {photo && <span className="staffapp-photo-ok"><FiCheck /> Selected: {photo.name}</span>}
                {(() => {
                  const exactCash = getExactCodAmount(detailOrder);
                  const paySummary = computeOrderPaymentSummary(detailOrder);
                  return (
                    <div className="staffapp-cod-helper" role="status">
                      <span>
                        {exactCash === 0
                          ? `Prepaid (${formatPaymentMethodLabel(detailOrder.paymentMethod || 'Cash')}) — No Cash to Collect`
                          : paySummary.isPartiallyPaid
                            ? `Remaining Cash Balance (${formatMoney(paySummary.amountPaid)} verified down payment)`
                            : 'COD Cash to Collect (Exact Amount)'}
                      </span>
                      <strong className="is-exact tnum">{formatMoney(exactCash)}</strong>
                    </div>
                  );
                })()}
                <label>Remarks (optional)<textarea value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Delivery notes" /></label>
                {proofError && <p className="staffapp-collection-error" role="alert">{proofError}</p>}
                <button type="button" className="staffapp-primary" onClick={saveDelivery} disabled={!photo || proofSaving}>
                  {proofSaving ? 'Saving proof…' : 'Confirm Delivered'}
                </button>
                <button
                  type="button"
                  className="staffapp-secondary"
                  style={{ width: '100%', color: '#b42318', borderColor: 'rgba(180, 35, 24, 0.35)' }}
                  disabled={proofSaving}
                  onClick={() => openCancelOrder(cameraOrder)}
                >
                  <FiXCircle /> Cancel Order (No Receiver / Unavailable)
                </button>
              </div>
            )}
            {!cameraOrder && ['out', 'delivery', 'ready', 'collection', 'collectionClaimed', 'collectionTransit'].includes(detailOrder.stage) && (
              <button
                type="button"
                className="staffapp-secondary"
                style={{ width: '100%', marginTop: 8, color: '#b42318', borderColor: 'rgba(180, 35, 24, 0.35)' }}
                onClick={() => openCancelOrder(detailOrder.id)}
              >
                <FiXCircle /> Cancel Order (No Receiver / Unavailable)
              </button>
            )}
            {detailOrder.stage === 'delivered' && detailOrder.proofStorage === 'indexeddb' && (
              <button type="button" className="staffapp-secondary" onClick={() => viewLocalProof(detailOrder.id)}>View saved proof photo</button>
            )}
            {!isWalkInOrder(detailOrder) && (
              <button
                type="button"
                className="staffapp-secondary"
                style={{ width: '100%', marginTop: 8 }}
                onClick={() => setChatOrder(detailOrder)}
              >
                <FiMessageSquare /> Order Chat
              </button>
            )}
            <button
              type="button"
              className="staffapp-secondary"
              style={{ width: '100%', marginTop: 8 }}
              onClick={() => setReceiptOrder(detailOrder)}
            >
              <FiFileText /> View &amp; Save Receipt Image
            </button>
          </section>
        </div>
      )}

      {proofPreview && (
        <div className="staffapp-overlay" onClick={() => setProofPreview(null)}>
          <section className="staffapp-sheet" role="dialog" aria-modal="true" aria-label="Local delivery photo" onClick={(e) => e.stopPropagation()}>
            <div className="staffapp-sheet-head">
              <h2>Delivery Proof Photo</h2>
              <button type="button" aria-label="Close photo" onClick={() => setProofPreview(null)}><FiX /></button>
            </div>
            <img className="staffapp-proof-viewer" src={proofPreview} alt="Delivery proof stored on this device" />
          </section>
        </div>
      )}

      {cancelTargetId && (() => {
        const cancelOrd = orders.find((o) => o.id === cancelTargetId);
        return (
          <div className="staffapp-overlay" onClick={() => { if (!cancellingOrder) setCancelTargetId(null); }}>
            <section className="staffapp-sheet" role="dialog" aria-modal="true" aria-label="Cancel delivery order" onClick={(e) => e.stopPropagation()}>
              <div className="staffapp-sheet-head">
                <h2>Cancel Order</h2>
                <button type="button" aria-label="Close cancel modal" disabled={cancellingOrder} onClick={() => setCancelTargetId(null)}><FiX /></button>
              </div>
              <p>
                Cancel <strong>{cancelOrd ? formatOrderTitle(cancelOrd.customer, cancelOrd.id) : cancelTargetId}</strong> when no one is available to receive the delivery.
              </p>
              <div className="staffapp-proof">
                <label>
                  Cancellation Reason
                  <select value={cancelReason} onChange={(e) => setCancelReason(e.target.value)}>
                    {CANCEL_DELIVERY_REASONS.map((r) => (
                      <option key={r} value={r}>{r}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Notes (optional)
                  <textarea
                    value={cancelNote}
                    onChange={(e) => setCancelNote(e.target.value)}
                    placeholder="e.g., Knocked and called twice, nobody home"
                  />
                </label>
                <div className="staffapp-proof-choices">
                  <button type="button" className="staffapp-secondary" disabled={cancellingOrder} onClick={() => setCancelTargetId(null)}>
                    Keep Order
                  </button>
                  <button
                    type="button"
                    className="staffapp-primary"
                    style={{ background: '#b42318', borderColor: '#b42318' }}
                    disabled={cancellingOrder}
                    onClick={confirmCancelDelivery}
                  >
                    <FiXCircle /> {cancellingOrder ? 'Cancelling…' : 'Confirm Cancel Order'}
                  </button>
                </div>
              </div>
            </section>
          </div>
        );
      })()}

      <OrderChatDrawer
        order={chatOrder}
        senderRole="staff"
        senderName={staffSession?.label || currentStaffId}
        onClose={() => setChatOrder(null)}
      />

      <DigitalReceiptModal
        order={receiptOrder}
        products={liveProducts}
        onClose={() => setReceiptOrder(null)}
      />

      <ChangeBottleModal
        open={Boolean(changeBottleState?.order)}
        order={changeBottleState?.order}
        currentBottleId={changeBottleState?.currentBottleId || ''}
        actorName={staffSession?.label || currentStaffId}
        actorRole="staff"
        isDemo={!isApiMode}
        onChanged={(res) => {
          setBottleSyncTick((n) => n + 1);
          if (changeBottleState?.order?.id) {
            setOrders((prev) =>
              prev.map((o) =>
                o.id === changeBottleState.order.id
                  ? {
                      ...o,
                      assignedBottleIds: res.bottleIds,
                      bottleChanges: [res.changeEntry, ...(o.bottleChanges || [])]
                    }
                  : o
              )
            );
          }
          setNotice(`Bottle changed: ${res.changeEntry.oldBottleId} → ${res.changeEntry.newBottleId} (${res.changeEntry.reason}).`);
        }}
        onClose={() => setChangeBottleState(null)}
      />

      <OrderLocationMapModal order={mapOrder} onClose={() => setMapOrder(null)} />
    </div>
  );
}
