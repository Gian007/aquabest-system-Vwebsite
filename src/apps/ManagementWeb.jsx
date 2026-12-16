import { useEffect, useMemo, useState } from 'react';
import {
  FiHome, FiMonitor, FiClipboard, FiMenu, FiDroplet, FiTruck,
  FiPackage, FiCreditCard, FiBarChart2, FiUsers, FiPlus, FiMinus, FiArrowRight,
  FiCheckCircle, FiClock, FiX, FiAlertTriangle, FiActivity,
  FiEdit3, FiSave, FiLogOut, FiBell, FiChevronDown, FiChevronRight, FiChevronsLeft, FiChevronsRight, FiLayers, FiSliders, FiMapPin, FiFileText, FiSearch, FiMessageSquare, FiRefreshCcw, FiCalendar, FiShoppingCart
} from 'react-icons/fi';
import PesoIcon from '../components/PesoIcon.jsx';
import logo from '../assets/AquaBest logo.png';
import { BOTTLE_OWNERSHIP_CHOICES } from './Component_Customer/orderData.js';
import {
  deduplicateCatalogProducts,
  fetchLiveProducts,
  getCachedProducts,
  getDynamicUnitPrice,
  subscribeProductCatalog
} from '../services/productCatalogService.js';
import {
  AQUABEST_PRODUCTS,
  formatMoney,
  formatOrderTitle,
  formatShortTimestamp,
  orderSummary,
  resolveProduct
} from '../data/managerDemo.js';
import { useSmartScrollNav } from '../hooks/useSmartScrollNav.js';
import { useSidebarLayout } from '../hooks/useSidebarLayout.js';
import {
  fetchRolloverAlerts,
  loadRolloverAlerts,
  subscribeRolloverAlerts
} from '../services/rolloverAlertService.js';
import { usePersonalProfile } from '../hooks/usePersonalProfile.js';
import { isWalkInOrder } from '../utils/orderOrigin.js';
import ManagementHeaderActions from './ManagementHeaderActions.jsx';
import ManagementNotifications from './ManagementNotifications.jsx';
import { managementDataAdapter } from '../services/managementDataAdapter.js';
import { consumeLaunchTarget, syncNativeWidget, triggerHaptic } from '../services/nativeBridge.js';
import OwnerOperations from './OwnerOperations.jsx';
import { FinancialReviewWorkspace } from '../components/FinancialReviewWorkspace.jsx';
import PaymentVerification from '../components/PaymentVerification.jsx';
import { isDispenserAsset } from '../services/supabaseDataAdapter.js';
import SalesReports from './SalesReports.jsx';
import ManagerSimplified from './ManagerSimplified.jsx';
import EmployeeDeliveryQuote from '../components/EmployeeDeliveryQuote.jsx';
import { deliveryQuoteKey } from '../services/deliveryFeeService.js';
import ManagerDeliveryVerification from './ManagerDeliveryVerification.jsx';
import BottleIdTracker from './BottleIdTracker.jsx';
import CustomerDirectory from './CustomerDirectory.jsx';
import AdminPaymentSettings from './AdminPaymentSettings.jsx';
import OfflineStatusBanner from '../components/OfflineStatusBanner.jsx';
import BottleHandoverPanel from '../components/BottleHandoverPanel.jsx';
import OrderLocationMapModal from '../components/OrderLocationMapModal.jsx';
import DigitalReceiptModal from '../components/DigitalReceiptModal.jsx';
import ProfileAvatar from '../components/ProfileAvatar.jsx';
import OrderMetaStrip from '../components/OrderMetaStrip.jsx';
import UnifiedOrderDetailModal from '../components/UnifiedOrderDetailModal.jsx';
import PhonePHInput from '../components/PhonePHInput.jsx';
import OrderChatDrawer from '../components/OrderChatDrawer.jsx';
import CustomerCancellationRequests from '../components/CustomerCancellationRequests.jsx';
import { acknowledgeStaffCustomerMessageNotifications, fetchStaffCustomerMessageNotifications } from '../services/orderChatService.js';
import ChangeBottleModal from '../components/ChangeBottleModal.jsx';
import {
  BOTTLE_CONDITION_OPTIONS,
  BOTTLE_UPDATED_EVENT,
  PHYSICAL_CONTAINER_TYPES,
  STOCK_ORIGIN_OPTIONS,
  buildPhysicalContainerStockPools,
  getOrderAssignedBottleIds,
  getPhysicalContainerLabel,
  loadLocalBottleUnits,
  recordStockInBatchMetadata,
  resolvePhysicalContainerType
} from '../services/bottleCustodyService.js';
import {
  HISTORY_PROCESS_FILTERS,
  buildCancellationNote,
  consolidateOrderHistory,
  getEffectiveOrderStatus,
  getOrderRef,
  getPaymentStatusBadge,
  isOrderCancelled,
  matchesHistoryProcessFilter,
  matchesOrderSearch,
  unifiedStatusToDbStatus
} from '../utils/orderStatusWorkflow.js';
import {
  AUTO_CANCEL_ACTOR,
  AUTO_CANCEL_REASON,
  classifyEndOfDayOrder,
  isOrderEligibleForEightPmAutoCancel
} from '../utils/deliveryScheduleCutoffs.js';
import CashHandoverPanel from '../components/CashHandoverPanel.jsx';
import CustomerFeedbackAnalytics from '../components/CustomerFeedbackAnalytics.jsx';
import PaymentMethodSelector from '../components/PaymentMethodSelector.jsx';
import { PaymentMethodIcon, formatPaymentMethodLabel } from '../components/PaymentMethodIcons.jsx';
import ProductVisualBadge from '../components/ProductVisualBadge.jsx';
import { WATER_TYPE_OPTIONS, computeDefaultBottlePrice, inferWaterType } from '../data/officialProductCatalog.js';
import { isDigitalPaymentMethod } from '../services/paymentConfigService.js';
import { normalizePhonePH } from '../services/customerAuth.js';
import { formatUserFacingSupabaseError } from '../services/supabaseClient.js';
import { formatRoleLabel } from '../utils/portalLabels.js';
import { formatShortBottleId, generateShortOrderId } from '../utils/shortIds.js';
import { reviewFlaggedOrderVerification } from '../services/orderVerificationService.js';
import { applyOrderPaymentCollection, computeOrderPaymentSummary } from '../utils/paymentBalance.js';
import { isOrderEligibleForFulfillment } from '../utils/paymentReferenceValidation.js';
import {
  canOperatePos,
  loadEmployeePermissionsMap,
  loadLocalEmployeePermissionsMap,
  resolveEmployeePermissions,
  subscribeEmployeePermissions
} from '../services/rbacPermissionsService.js';
import SmartAddressFields from '../components/SmartAddressFields.jsx';
import CustomRefillSelectorCard from '../components/CustomRefillSelectorCard.jsx';
import { describeCustomRefillItem } from '../services/customRefillService.js';
import './managementWeb.css';
import './desktopEnterprise.css';

const managerModules = [
  ['dashboard', 'Dashboard', FiHome],
  ['pos', 'POS', FiMonitor],
  ['queue', 'Operations Queue', FiClipboard],
  ['orders', 'Orders & History', FiClipboard],
  ['customers', 'Customers', FiUsers],
  ['collections', 'Trips & Pickups', FiTruck],
  ['verification', 'Delivery Verification', FiCheckCircle],
  ['approvals', 'Payment Verification', FiCreditCard],
  ['remittance', 'Cash Remittance', PesoIcon],
  ['inventory', 'Inventory & Bottles', FiPackage],
  ['payments', 'Payments', FiCreditCard],
  ['reports', 'Sales Reports', FiBarChart2],
  ['staff', 'Staff Monitoring', FiUsers]
];

const SIDEBAR_MODULE_DESC = {
  dashboard: 'Daily operations overview',
  pos: 'Sales & order encoding (Walk-in / Phone)',
  queue: 'Active, scheduled, carried-over & order history',
  orders: 'Orders, schedules, carried-over & history',
  customers: 'Profiles, borrowed bottles & customer ratings',
  collections: 'Trips, pickups, verification & delivery issues',
  verification: 'Verify delivery outcomes, proofs & issues',
  remittance: 'Grouped physical cash handovers & variances',
  inventory: 'Bottle IDs, water stock & lent containers',
  payments: 'Verification, records, handovers, refunds & reports',
  'payment-settings': 'Admin QR codes & station payment accounts',
  reports: 'Revenue, collections, handovers & reports',
  staff: 'Staff workload, performance & activity',
  employees: 'Four-role access & granular permissions',
  approvals: 'Verification, records, handovers, refunds & reports',
  settings: 'Products, payment accounts, rush & station rules',
  audit: 'Administrative & financial audit history',
  products: 'Configurable container sizes & pricing'
};

// Consolidated Primary Navigation (PART 4.1 Manager & PART 4.2 Owner/Admin)
// Preserves all sub-modules via compact workspace tab bars without redundant sidebar entries.
const getSidebarGroups = (isOwner, canManagerPos = false) =>
  isOwner
    ? [
        {
          id: 'monitoring',
          label: 'Monitoring & Finance',
          icon: FiLayers,
          items: [
            ['orders', 'Business Monitoring', FiClipboard],
            ['reports', 'Finance & Reports', FiBarChart2]
          ]
        },
        {
          id: 'administration',
          label: 'Administration',
          icon: FiSliders,
          items: [
            ['employees', 'Team & Permissions', FiUsers],
            ['settings', 'Business Setup', FiEdit3],
            ['audit', 'Audit Logs', FiActivity]
          ]
        }
      ]
    : [
        {
          id: 'operations',
          label: 'Operations',
          icon: FiLayers,
          items: [
            ['queue', 'Orders', FiClipboard],
            ['collections', 'Delivery Operations', FiTruck],
            ...(canManagerPos ? [['pos', 'POS', FiMonitor]] : [])
          ]
        },
        {
          id: 'finance',
          label: 'Finance & Customers',
          icon: FiBarChart2,
          items: [
            ['approvals', 'Finance', PesoIcon],
            ['customers', 'Customers', FiUsers]
          ]
        },
        {
          id: 'station',
          label: 'Station & Team',
          icon: FiPackage,
          items: [
            ['inventory', 'Inventory', FiPackage],
            ['staff', 'Team', FiUsers]
          ]
        }
      ];

const isSidebarItemActiveForPage = (id, page, isOwner) => {
  if (page === id) return true;
  if (isOwner) {
    if (id === 'orders') return ['orders', 'collections', 'customers', 'inventory', 'queue'].includes(page);
    if (id === 'reports') return ['reports', 'payments', 'approvals', 'remittance'].includes(page);
    if (id === 'employees') return ['employees', 'staff'].includes(page);
    if (id === 'settings') return ['settings', 'products', 'payment-settings', 'customize-dashboard', 'dashboard-settings'].includes(page);
    return false;
  }
  if (id === 'queue') return ['queue', 'orders'].includes(page);
  if (id === 'collections') return ['collections', 'verification'].includes(page);
  if (id === 'approvals') return ['approvals', 'payments', 'remittance', 'reports'].includes(page);
  if (id === 'settings') return ['settings', 'customize-dashboard', 'dashboard-settings'].includes(page);
  return false;
};

const MGMT_ACTIVITY_NOTICES_KEY = 'aquabest-mgmt-activity-notices-v1';
const userStorageKey = (base, userId) => `${base}:${userId || 'unassigned'}`;
const readScopedArray = (base, userId) => {
  if (!userId) return [];
  try {
    const raw = window.localStorage.getItem(userStorageKey(base, userId));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};
const loadActivityNotices = (userId) =>
  readScopedArray(MGMT_ACTIVITY_NOTICES_KEY, userId).filter((notice) => notice?.recipientUserId === userId);

const initialSale = () => ({
  orderId: generateShortOrderId(),
  source: 'Walk-in',
  customer: '',
  gallonLabel: '',
  ownership: 'own',
  service: 'Walk-in',
  phone: '',
  address: '',
  deliveryWindow: 'Afternoon (1 PM–5 PM)',
  deliveryFee: 0,
  quantities: {
    purified_round5: 0,
    purified_slim5: 0,
    alkaline5: 0,
    ayala_commercial5: 0
  },
  paymentMethod: 'Cash',
  paymentStatus: 'Paid',
  reference: '',
  notes: '',
  redeliveryOfOrderId: null
});

const statusKind = (s) => (['Completed', 'Paid', 'Delivered', 'Picked Up', 'Ready', 'Available', 'Returned'].includes(s) ? 'ok' : ['Pending Confirmation', 'Unpaid', 'Waiting', 'Damaged', 'Lost', 'Low Stock', 'Cancelled', 'Pending Verification'].includes(s) ? 'warn' : '');
const Pill = ({ children }) => <span className={'mgmt-pill ' + statusKind(children)}>{children}</span>;
const Stat = ({ label, value, Icon }) => (
  <div className="mgmt-stat">
    <div className="mgmt-stat-top"><span>{label}</span><Icon size={17} /></div>
    <strong className="tnum">{value}</strong>
  </div>
);
const Heading = ({ kicker, title, subtitle }) => (
  <div className="mgmt-heading">
    <div className="overline">{kicker}</div>
    <h1>{title}</h1>
    <p>{subtitle}</p>
  </div>
);
const Section = ({ title, action, onClick }) => (
  <div className="mgmt-section-title">
    <h2>{title}</h2>
    {action && <button type="button" className="mgmt-link" onClick={onClick}>{action} <FiArrowRight /></button>}
  </div>
);
const Field = ({ label, children }) => <div className="mgmt-field"><label>{label}</label>{children}</div>;
const today = () => new Date().toLocaleDateString('en-CA');

export default function ManagementWeb({ role = 'manager', session, onSessionUpdate, onLogout }) {
  const isOwner = role === 'owner';
  const isManager = !isOwner;
  const isDemo = Boolean(managementDataAdapter.isDemo);
  const currentUserId = session?.userId || '';
  const account = usePersonalProfile(currentUserId);
  const displayName = account.profile?.name || session?.label || formatRoleLabel(role);
  const cleanRoleLabel = formatRoleLabel(role);
  const initialDemo = null;

  const [page, setPage] = useState('dashboard');
  const [permissionsMap, setPermissionsMap] = useState(() => loadLocalEmployeePermissionsMap());
  useEffect(() => {
    let active = true;
    loadEmployeePermissionsMap().then((loaded) => {
      if (active && loaded) setPermissionsMap(loaded);
    });
    const unsub = subscribeEmployeePermissions((nextMap) => {
      if (active && nextMap) setPermissionsMap(nextMap);
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);
  const effectivePermissions = useMemo(
    () =>
      resolveEmployeePermissions({
        role,
        employeeId: session?.employeeId || '',
        userId: currentUserId,
        email: session?.email || account.profile?.email || '',
        permissionsMap
      }),
    [role, session?.employeeId, currentUserId, session?.email, account.profile?.email, permissionsMap]
  );
  const canManagerPos = isManager && canOperatePos('manager', effectivePermissions);
  const [openGroups, setOpenGroups] = useState({
    'customer-mgmt': true,
    operations: true,
    finance: true,
    administration: true
  });
  const sidebarGroups = useMemo(() => getSidebarGroups(isOwner, canManagerPos), [isOwner, canManagerPos]);
  const sidebar = useSidebarLayout('aquabest-mgmt-sidebar-v1');
  const toggleSidebarGroup = (groupId) =>
    setOpenGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  const [orders, setOrders] = useState(() => (initialDemo ? initialDemo.orders : []));
  const [trips, setTripsState] = useState(() => (initialDemo ? initialDemo.trips : []));
  const [stock, setStock] = useState(() => (initialDemo ? initialDemo.stock : []));
  const [lentAssets, setLentAssets] = useState(() => (initialDemo?.lentAssets || []).filter((asset) => !isDispenserAsset(asset)));
  const [supplies, setSupplies] = useState(() => (initialDemo ? initialDemo.supplies : []));
  const [expenses, setExpenses] = useState(() => (initialDemo ? initialDemo.expenses : []));
  const [stockLog, setStockLog] = useState(() => (initialDemo ? initialDemo.stockLog : []));
  const [containerMovements, setContainerMovements] = useState(() => (initialDemo ? initialDemo.containerMovements : []));
  const [employees, setEmployees] = useState(() => (initialDemo ? initialDemo.employees : []));
  const [customers, setCustomers] = useState([]);
  const [cashRemittances, setCashRemittances] = useState([]);
  const [cashHandoverBatches, setCashHandoverBatches] = useState([]);
  const [bottleHandoverBatches, setBottleHandoverBatches] = useState([]);
  const [bottleHandoverUnsupported, setBottleHandoverUnsupported] = useState(false);
  const [eodRunning, setEodRunning] = useState(false);
  const [stockError, setStockError] = useState('');
  const [sale, setSale] = useState(initialSale);
  const [posWaterFilter, setPosWaterFilter] = useState('All');
  const [filter, setFilter] = useState('All');
  const [ordersBucket, setOrdersBucket] = useState('all'); // 'all' | 'scheduled' | 'carried_over' | 'issues' | 'history'
  const [customerSubTab, setCustomerSubTab] = useState('directory'); // 'directory' | 'feedback'
  const [financeRefundsOnly, setFinanceRefundsOnly] = useState(false);
  const [orderProcessFilter, setOrderProcessFilter] = useState('All');
  const [orderDateFilter, setOrderDateFilter] = useState('all');
  const [orderDateMenuOpen, setOrderDateMenuOpen] = useState(false);
  const [paymentTxFilter, setPaymentTxFilter] = useState('all'); // 'all' | 'pending' | 'completed'
  const [orderSearch, setOrderSearch] = useState('');
  const [selected, setSelected] = useState(null);
  const [notification, setNotification] = useState('');
  const [newStock, setNewStock] = useState({
    containerType: '5gal_round',
    type: 'IN',
    stockOrigin: 'new',
    condition: 'Good',
    acquiredYear: String(new Date().getFullYear() - 1),
    cycleCount: '0',
    lifespanYears: '3',
    rackLabel: 'Station Rack A',
    quantity: 1,
    reason: ''
  });
  const [stockOpen, setStockOpen] = useState(false);
  const [bottleUnitsSnapshot, setBottleUnitsSnapshot] = useState(() => loadLocalBottleUnits());
  const [loanChangeBottle, setLoanChangeBottle] = useState(null);
  const [backendStatus, setBackendStatus] = useState(isDemo ? 'demo' : 'checking');
  const [backendError, setBackendError] = useState('');
  const [savingSale, setSavingSale] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [readNoticeIds, setReadNoticeIds] = useState(() => readScopedArray(`${MGMT_ACTIVITY_NOTICES_KEY}:read`, currentUserId));
  const [activityNotices, setActivityNotices] = useState(() => loadActivityNotices(currentUserId));
  const [serverMessageNotifications, setServerMessageNotifications] = useState([]);
  const [rolloverAlerts, setRolloverAlerts] = useState(() => loadRolloverAlerts());

  useEffect(() => {
    let active = true;
    fetchRolloverAlerts().then((rows) => {
      if (active) setRolloverAlerts(rows);
    });
    const unsub = subscribeRolloverAlerts(() => {
      if (active) setRolloverAlerts(loadRolloverAlerts());
    });
    const handleBottlesUpdated = () => {
      if (active) setBottleUnitsSnapshot(loadLocalBottleUnits());
    };
    window.addEventListener(BOTTLE_UPDATED_EVENT, handleBottlesUpdated);
    return () => {
      active = false;
      unsub();
      window.removeEventListener(BOTTLE_UPDATED_EVENT, handleBottlesUpdated);
    };
  }, []);

  useEffect(() => {
    if (!currentUserId) return;
    try {
      window.localStorage.setItem(userStorageKey(`${MGMT_ACTIVITY_NOTICES_KEY}:read`, currentUserId), JSON.stringify(readNoticeIds));
    } catch {
      // Ignore storage errors
    }
  }, [currentUserId, readNoticeIds]);
  const [lastPosOrder, setLastPosOrder] = useState(null);
  const [mapOrder, setMapOrder] = useState(null);
  const [receiptOrder, setReceiptOrder] = useState(null);
  const [chatOrder, setChatOrder] = useState(null);
  const [liveProducts, setLiveProducts] = useState(() => getCachedProducts({ activeOnly: true }));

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

  const pushActivityNotice = ({ title, description, target = 'queue', iconKind = 'order', entityId = null }) => {
    const entry = {
      id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      description,
      target,
      iconKind,
      entityId,
      recipientUserId: currentUserId,
      createdAt: new Date().toISOString()
    };
    setActivityNotices((prev) => {
      const next = [entry, ...prev].slice(0, 25);
      try {
        window.localStorage.setItem(userStorageKey(MGMT_ACTIVITY_NOTICES_KEY, currentUserId), JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const setTrips = (updater) => {
    setTripsState((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      if (isDemo) managementDataAdapter.persistTrips(next);
      return next;
    });
  };

  const applyWorkspace = (ws) => {
    setOrders(ws.orders || []);
    setExpenses(ws.expenses || []);
    // Phase H: Never retain stale or fake demo stock when a live backend returns an empty inventory list.
    if (Array.isArray(ws.stock)) setStock(ws.stock);
    if (Array.isArray(ws.lentAssets)) setLentAssets(ws.lentAssets.filter((asset) => !isDispenserAsset(asset)));
    setStockLog(ws.stockLog || []);
    setContainerMovements(ws.containerMovements || []);
    if (Array.isArray(ws.trips)) setTripsState(ws.trips);
    if (Array.isArray(ws.employees)) setEmployees(ws.employees);
    if (Array.isArray(ws.customers)) setCustomers(ws.customers);
    if (Array.isArray(ws.supplies)) setSupplies(ws.supplies);
  };

  const refreshHandoverData = async (dateStr = '') => {
    if (isDemo) return;
    const opts = dateStr ? { dateFrom: dateStr, dateTo: dateStr, limit: 500 } : { limit: 500 };
    await Promise.all([
      managementDataAdapter.loadCashRemittances?.(opts).then((rows) => {
        if (Array.isArray(rows)) setCashRemittances(rows);
      }).catch(() => {}),
      managementDataAdapter.loadCashHandoverBatches?.(opts).then((res) => {
        if (res && Array.isArray(res.batches)) setCashHandoverBatches(res.batches);
      }).catch(() => {}),
      managementDataAdapter.loadBottleHandoverBatches?.(opts).then((res) => {
        if (res) {
          setBottleHandoverBatches(Array.isArray(res.batches) ? res.batches : []);
          setBottleHandoverUnsupported(Boolean(res.unsupported));
        }
      }).catch(() => {})
    ]);
  };

  const syncFromBackend = async () => {
    if (isDemo) {
      const ws = await managementDataAdapter.loadWorkspace();
      applyWorkspace(ws);
      setBackendStatus('demo');
      setBackendError('');
      return true;
    }
    try {
      // Phase C2: Browser polling is strictly read-only — never triggers global EOD mutations automatically.
      const ws = await managementDataAdapter.loadWorkspace();
      applyWorkspace(ws);
      refreshHandoverData();
      const nextStatus = ws.backendStatus || 'online';
      setBackendStatus(nextStatus);
      setBackendError(ws.backendError || '');
      return nextStatus === 'online';
    } catch (err) {
      setBackendStatus('offline');
      setBackendError(formatUserFacingSupabaseError(err, 'management-workspace-load'));
      return false;
    }
  };

  const handleManualEodRecovery = async () => {
    if (eodRunning) return;
    setEodRunning(true);
    try {
      const res = await managementDataAdapter.autoCancelOverdueOrdersPast8pm?.();
      if (!res?.ok) {
        setNotification(res?.error || 'Could not run End-of-Day rollover recovery.');
      } else {
        const count = Array.isArray(res.cancelledIds) ? res.cancelledIds.length : 0;
        setNotification(
          count > 0
            ? `End-of-Day check completed: ${count} unclaimed overdue order${count === 1 ? '' : 's'} auto-expired. Claimed and paid orders were preserved.`
            : 'End-of-Day check completed: no unclaimed unpaid orders eligible for expiration.'
        );
        await syncFromBackend();
        fetchRolloverAlerts().then((rows) => setRolloverAlerts(rows)).catch(() => {});
      }
    } catch (err) {
      setNotification(formatUserFacingSupabaseError(err, 'eod-recovery'));
    } finally {
      setEodRunning(false);
    }
  };

  const employeesWithAvatars = useMemo(() => {
    if (!account.avatarUrl || !currentUserId) return employees;
    return employees.map((emp) =>
      emp.authUserId === currentUserId || (session?.email && emp.email?.toLowerCase() === session.email.toLowerCase())
        ? { ...emp, avatarUrl: account.avatarUrl }
        : emp
    );
  }, [employees, account.avatarUrl, currentUserId, session?.email]);

  useEffect(() => {
    if (!isDemo) return undefined;
    const enforceDemoCutoff = async () => {
      const overdue = orders.filter((o) => isOrderEligibleForEightPmAutoCancel(o));
      if (!overdue.length) return;
      const nowIso = new Date().toISOString();
      for (const ord of overdue) {
        await managementDataAdapter.updateOrder(ord.id, {
          status: 'Cancelled',
          cancelReason: AUTO_CANCEL_REASON,
          cancelledBy: AUTO_CANCEL_ACTOR,
          cancelledAt: nowIso,
          notes: buildCancellationNote(ord.notes, AUTO_CANCEL_REASON, 'Order was not processed before 8:00 PM', AUTO_CANCEL_ACTOR)
        }).catch(() => {});
      }
      await syncFromBackend();
    };
    enforceDemoCutoff();
    const timer = setInterval(enforceDemoCutoff, 60000);
    return () => clearInterval(timer);
  }, [isDemo, orders.length]);

  const handleResetDemoData = () => {
    const fresh = managementDataAdapter.resetDemoData();
    applyWorkspace(fresh);
    setNotification('Demo data reset to 1-year baseline (Dec 2025 – Dec 2026).');
  };

  useEffect(() => {
    syncFromBackend();
    const onSync = () => syncFromBackend();
    window.addEventListener('focus', onSync);
    window.addEventListener('storage', onSync);
    window.addEventListener('aquabest:profile-updated', onSync);
    window.addEventListener('aquabest:bottles-updated', onSync);
    const pollId = !isDemo
      ? setInterval(() => {
          if (document.visibilityState === 'visible') syncFromBackend();
        }, 5000)
      : null;
    return () => {
      window.removeEventListener('focus', onSync);
      window.removeEventListener('storage', onSync);
      window.removeEventListener('aquabest:profile-updated', onSync);
      window.removeEventListener('aquabest:bottles-updated', onSync);
      if (pollId) clearInterval(pollId);
    };
  }, [isDemo]);

  useEffect(() => {
    if (!notification) return undefined;
    const timer = setTimeout(() => setNotification(''), 5200);
    return () => clearTimeout(timer);
  }, [notification]);

  // Keep Android Business Home Screen Widget updated with live station metrics
  useEffect(() => {
    const todayDate = today();
    const pendingRefills = orders.filter((o) => o.source !== 'Walk-in' && ['Confirmed', 'Preparing'].includes(o.status)).length;
    const readyDelivery = orders.filter((o) => o.source !== 'Walk-in' && o.status === 'Ready').length;
    const todaySalesAmt = orders
      .filter((o) => o.date === todayDate && o.status !== 'Cancelled' && (o.paymentStatus === 'Paid' || ['Completed', 'Delivered'].includes(o.status)))
      .reduce((sum, o) => sum + (Number(o.amount) || 0), 0);
    syncNativeWidget({
      pendingRefills,
      readyDelivery,
      todaySales: formatMoney(todaySalesAmt)
    });
  }, [orders]);

  // Handle "+ Quick Walk-in POS" tap from Android Business Home Screen Widget
  useEffect(() => {
    const handleTarget = (target) => {
      if (target === 'page:pos') {
        setPage('pos');
        setSelected(null);
        window.scrollTo(0, 0);
      }
    };
    const pending = consumeLaunchTarget();
    if (pending) handleTarget(pending);
    const onEvent = (e) => handleTarget(e.detail);
    window.addEventListener('aquabest:launchTarget', onEvent);
    return () => window.removeEventListener('aquabest:launchTarget', onEvent);
  }, []);

  const go = (p) => {
    setPage(p);
    setSelected(null);
    setStockOpen(false);
    setNotifOpen(false);
    window.scrollTo(0, 0);
  };
  const logout = () => {
    setSelected(null);
    setStockOpen(false);
    setPage('dashboard');
    onLogout?.();
  };

  const payments = orders.filter((o) => o.paymentStatus === 'Paid' && o.status !== 'Cancelled');
  const revenue = payments.reduce((sum, o) => sum + (Number(o.amount) || 0), 0);
  const unpaid = orders.filter((o) => o.paymentStatus !== 'Paid' && o.status !== 'Cancelled').reduce((sum, o) => sum + (Number(o.amount) || 0), 0);

  const isWalkInSource = sale.source === 'Walk-in';
  const isWalkInSale = isWalkInSource && (!sale.service || sale.service === 'Walk-in');
  const isCounterDropoffDelivery = isWalkInSource && sale.service === 'Drop-off for Delivery';
  const isCounterDropoffPickup = isWalkInSource && sale.service === 'Drop-off for Later Pickup';
  const needsSaleDeliveryFields = !isWalkInSale && sale.service !== 'Drop-off for Later Pickup';
  const saleArrangement = sale.ownership === 'sold' ? 'purchase' : sale.ownership === 'lent' ? 'returnable' : 'refill';
  const saleCustomRefills = sale.ownership === 'own' && Array.isArray(sale.customRefills) ? sale.customRefills : [];
  const customSaleQty = saleCustomRefills.reduce((sum, it) => sum + (Number(it.quantity) || 0), 0);
  const customSaleSubtotal =
    Math.round(saleCustomRefills.reduce((sum, it) => sum + (Number(it.lineTotal) || 0) * 100, 0)) / 100;
  const selectedQty = Object.values(sale.quantities).reduce((a, b) => a + (Number(b) || 0), 0) + customSaleQty;
  const selectedSubtotal = useMemo(
    () =>
      liveProducts.reduce(
        (s, p) => s + (Number(sale.quantities[p.id]) || 0) * getDynamicUnitPrice(p.id, sale.ownership, saleArrangement, liveProducts),
        0
      ) + customSaleSubtotal,
    [sale.quantities, sale.ownership, saleArrangement, liveProducts, customSaleSubtotal]
  );
  const saleDeliveryFee = !needsSaleDeliveryFields ? 0 : Math.max(0, Number(sale.deliveryFee) || 0);
  const selectedTotal = selectedSubtotal + (selectedQty > 0 ? saleDeliveryFee : 0);

  const setSaleProp = (key, val) =>
    setSale((p) => ({
      ...p,
      [key]: val,
      ...(key === 'ownership' && val !== 'own' ? { customRefills: [] } : {})
    }));
  const handleSaleSourceChange = (nextSource) => {
    setSale((prev) => {
      const nextService =
        nextSource === 'Walk-in'
          ? 'Walk-in'
          : (prev.service === 'Walk-in' || prev.service === 'Drop-off for Delivery' ? 'Delivery' : prev.service);
      const instant = nextSource === 'Walk-in' && nextService === 'Walk-in';
      return {
        ...prev,
        source: nextSource,
        service: nextService,
        paymentStatus: isDigitalPaymentMethod(prev.paymentMethod)
          ? 'Pending Verification'
          : (instant ? 'Paid' : 'Unpaid'),
        deliveryFee: instant ? 0 : prev.deliveryFee
      };
    });
  };
  const handleSaleServiceChange = (nextService) => {
    setSale((prev) => {
      const instant = prev.source === 'Walk-in' && nextService === 'Walk-in';
      return {
        ...prev,
        service: nextService,
        paymentStatus: isDigitalPaymentMethod(prev.paymentMethod)
          ? 'Pending Verification'
          : (instant ? 'Paid' : prev.paymentStatus),
        deliveryFee: instant || nextService === 'Drop-off for Later Pickup' ? 0 : prev.deliveryFee
      };
    });
  };
  const updateQty = (id, delta) =>
    setSale((p) => ({ ...p, quantities: { ...p.quantities, [id]: Math.max(0, Math.min(99, (p.quantities[id] || 0) + delta)) } }));
  const reorderFromOrder = (order) => {
    if (!order) return;
    const base = initialSale();
    const quantities = { ...base.quantities };
    (order.items || []).forEach((it) => {
      const key = it.sizeId || it.productId;
      if (key) quantities[key] = (quantities[key] || 0) + (Number(it.quantity) || 0);
    });
    const isWalkInOrig = order.service === 'Walk-in' && order.source === 'Walk-in';
    const nextSource = isWalkInOrig ? 'Walk-in' : ['Walk-in', 'Messenger', 'Phone'].includes(order.source) ? order.source : 'Phone';
    const nextService = isWalkInOrig ? 'Walk-in' : order.service && order.service !== 'Walk-in' ? order.service : 'Delivery';
    const refId = getOrderRef(order);
    setSale({
      ...base,
      source: nextSource,
      service: nextService,
      customer: order.customer || '',
      phone: order.phone || '',
      address: order.address || '',
      latitude: order.latitude ?? null,
      longitude: order.longitude ?? null,
      gallonLabel: order.gallonLabel || '',
      ownership: order.ownership || 'own',
      deliveryFee: Number(order.deliveryFee) || 0,
      quantities,
      paymentMethod: order.paymentMethod || 'Cash',
      paymentStatus: isDigitalPaymentMethod(order.paymentMethod || 'Cash') ? 'Pending Verification' : isWalkInOrig ? 'Paid' : 'Unpaid',
      notes: `Re-order / Redelivery of ${refId}`,
      redeliveryOfOrderId: order.id || refId
    });
    setLastPosOrder(null);
    go('pos');
    setNotification(`Loaded ${refId} into POS for re-order / redelivery.`);
  };

  const saveSale = async () => {
    if (!selectedQty || savingSale) return;
    const normalizedPhone = normalizePhonePH(sale.phone);
    const phoneRequired = sale.service === 'Collect & Return (Same Bottles)';
    if (sale.phone?.trim() && !normalizedPhone) {
      setNotification('Enter a valid Philippine mobile number using the +639 format.');
      return;
    }
    if (phoneRequired && !normalizedPhone) {
      setNotification('Enter a valid Philippine mobile number for Collect & Return.');
      return;
    }
    if (!isDemo && needsSaleDeliveryFields && sale.deliveryQuoteKey !== deliveryQuoteKey(sale)) {
      setNotification('Wait for the automatic station delivery fee to finish calculating before saving.');
      return;
    }
    if (isCounterDropoffDelivery && !String(sale.address || '').trim()) {
      setNotification('Enter a delivery address when a customer leaves containers for later delivery.');
      return;
    }
    const isStoreStock = sale.ownership === 'lent' || sale.ownership === 'sold';
    if (
      isStoreStock &&
      Object.entries(sale.quantities).some(([id, q]) => {
        if (!q || q <= 0) return false;
        const stockRow = stock.find((x) => x.id === id);
        return stockRow ? q > Number(stockRow.quantity || 0) : false;
      })
    ) {
      setNotification('Insufficient AquaBest bottle stock for selected items.');
      return;
    }
    setSavingSale(true);
    try {
      const combinedNotes = [
        isCounterDropoffDelivery ? `Counter Drop-off for Delivery · Window: ${sale.deliveryWindow || 'Afternoon (1 PM–5 PM)'}` : '',
        sale.notes?.trim() || ''
      ].filter(Boolean).join(' | ');

      const payload = {
        id: sale.orderId,
        latitude: sale.latitude,
        longitude: sale.longitude,
        customer: sale.customer.trim() || (isWalkInSale ? 'Walk-in Customer' : 'Station Customer'),
        phone: normalizedPhone || '',
        address: isWalkInSale ? '' : String(sale.address || '').trim(),
        gallonLabel: (sale.gallonLabel || '').trim() || (isWalkInSale ? 'Walk-in Counter' : ''),
        source: sale.source,
        service: isWalkInSale ? 'Walk-in' : sale.service,
        paymentMethod: sale.paymentMethod,
        paymentStatus: isWalkInSale ? (sale.paymentStatus || 'Paid') : sale.paymentStatus,
        reference: sale.reference,
        notes: combinedNotes,
        redeliveryOfOrderId: sale.redeliveryOfOrderId || null,
        ownership: sale.ownership,
        arrangement: saleArrangement,
        deliveryFee: saleDeliveryFee,
        date: today(),
        items: [
          ...Object.entries(sale.quantities)
            .filter(([, q]) => q > 0)
            .map(([sizeId, quantity]) => ({
              sizeId,
              quantity,
              unitPrice: getDynamicUnitPrice(sizeId, sale.ownership, saleArrangement, liveProducts)
            })),
          ...saleCustomRefills
        ]
      };
      const res = await managementDataAdapter.createOrder(payload);
      if (isDemo && res.workspace) {
        applyWorkspace(res.workspace);
      } else {
        await syncFromBackend();
      }
      const orderId = res.order?.id || `AB-${String(Date.now()).slice(-6)}`;
      const destTarget = isWalkInSale ? 'orders' : 'queue';
      const destLabel = isWalkInSale
        ? 'Orders (Completed Walk-in Counter)'
        : isCounterDropoffDelivery
          ? 'Operations Queue — Pending Preparation (Deliver Later)'
          : `Operations Queue (${sale.service})`;

      pushActivityNotice({
        title: isWalkInSale ? 'Walk-in sale completed' : isCounterDropoffDelivery ? 'Counter drop-off queued for delivery' : 'New POS order queued',
        description: `${formatOrderTitle(payload.customer, orderId)} · ${formatMoney(selectedTotal)} (${formatPaymentMethodLabel(sale.paymentMethod)}) → ${destLabel}`,
        target: destTarget,
        iconKind: isWalkInSale ? 'completed' : 'order',
        entityId: orderId
      });

      setLastPosOrder({
        id: orderId,
        customer: payload.customer,
        amount: selectedTotal,
        paymentMethod: formatPaymentMethodLabel(sale.paymentMethod),
        order: res.order || { id: orderId, ...payload, amount: selectedTotal, status: isWalkInSale ? 'Completed' : 'Confirmed' },
        headline: isWalkInSale ? 'Walk-in Sale Completed Instantly' : isCounterDropoffDelivery ? 'Counter Drop-off Queued for Delivery' : 'Order Saved to Operations Queue',
        destinationLabel: destLabel,
        target: destTarget,
        buttonLabel: isWalkInSale ? 'Open Orders (Completed)' : 'Open Operations Queue'
      });

      setNotification(
        isWalkInSale
          ? `Walk-in sale ${orderId} completed (${formatMoney(selectedTotal)}) — saved to Completed Orders.`
          : `Order ${orderId} added to ${destLabel} (${formatMoney(selectedTotal)}).`
      );
      triggerHaptic('success');
      setSale(initialSale());
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setNotification('Could not save order: ' + formatUserFacingSupabaseError(err, 'management-save-order'));
    } finally {
      setSavingSale(false);
    }
  };

  const changeOrder = async (id, patch) => {
    try {
      const res = await managementDataAdapter.updateOrder(id, patch);
      if (isDemo && res.workspace) applyWorkspace(res.workspace);
      else await syncFromBackend();
      return res;
    } catch (err) {
      if (patch.status === 'Cancelled') throw err;
      setNotification('Could not update order: ' + formatUserFacingSupabaseError(err, 'management-update-order'));
    }
  };

  const reviewCustomerCancellation = async (order, decision) => {
    try {
      const { order: reviewed } = await managementDataAdapter.reviewCustomerCancellation(order.id, decision);
      if (isDemo) setOrders((currentOrders) => currentOrders.map((item) => item.id === order.id ? { ...item, ...reviewed } : item));
      else await syncFromBackend();
      setNotification(`Customer cancellation request for ${order.id} was ${decision === 'approve' ? 'approved' : 'declined'}.`);
    } catch (err) {
      setNotification('Could not review cancellation request: ' + formatUserFacingSupabaseError(err, 'cancellation-review'));
      throw err;
    }
  };

  const finishManagerRefill = (id, actor = 'Manager') =>
    changeOrder(id, { status: 'Ready', claimedBy: null, refilledBy: actor, refillCompletedAt: new Date().toLocaleString('en-PH') });

  const openOrder = (order) => {
    setSelected(order.id);
  };
  const current = orders.find((o) => o.id === selected);

  const handleSaveOrderDetails = async ({ order, unifiedStatus, assigned: nextAssigned, workflowType }) => {
    if (!order) return;
    const dbStatus = unifiedStatusToDbStatus(unifiedStatus, workflowType);
    const isFinalDelivery = ['Delivered', 'Picked Up', 'Completed'].includes(dbStatus);
    const isDigital = isDigitalPaymentMethod(order.paymentMethod);
    const eligibility = isOrderEligibleForFulfillment(order);
    const paySummary = computeOrderPaymentSummary(order);

    // Phase 1 Section 7.4 & 7.5: Unverified electronic orders CANNOT enter fulfillment or be auto-marked Paid on delivery
    if (isDigital && !eligibility.eligible && dbStatus !== 'Cancelled') {
      setNotification(eligibility.reason || 'Verify the electronic payment first before advancing this order.');
      return;
    }

    if (isFinalDelivery && isDigital && order.paymentStatus !== 'Paid' && !paySummary.isPartiallyPaid) {
      setNotification('Cannot mark an unverified online payment order as Delivered. Verify the customer payment first.');
      return;
    }

    const patch = { status: dbStatus, assigned: nextAssigned };
    if (workflowType === 'collect_return' && unifiedStatus !== 'For Pickup' && !(Number(order.actualEmptiesCollected) > 0)) {
      patch.actualEmptiesCollected = (order.items || []).reduce((n, it) => n + (Number(it.quantity) || 0), 0) || 1;
    }
    if (isFinalDelivery && order.paymentStatus !== 'Paid') {
      // Only settle remaining cash balance for Cash COD or verified Partially Paid orders (never fabricate electronic Paid!)
      const remainingToCollect = paySummary.remainingBalance;
      patch.paymentStatus = 'Paid';
      patch.amountPaid = paySummary.totalAmount;
      patch.remainingBalance = 0;
      if (remainingToCollect > 0) {
        patch.actualCashCollected = remainingToCollect;
      }
    }

    await changeOrder(order.id, patch);
    const shortRef = getOrderRef(order);
    managementDataAdapter.recordAuditEvent?.({
      category: 'Operations',
      action: 'order_updated',
      entityType: 'order',
      entityId: order.id,
      description: `Updated ${formatOrderTitle(order.customer, order.id)} to ${unifiedStatus} · Assigned: ${nextAssigned}`,
      actorName: displayName || (isOwner ? 'Admin' : 'Manager'),
      actorRole: isOwner ? 'owner' : 'manager'
    });
    setSelected(null);
    pushActivityNotice({
      title: `Order ${shortRef} updated`,
      description: `${formatOrderTitle(order.customer, order.id)} → ${unifiedStatus} · Assigned: ${nextAssigned}`,
      target: 'queue',
      iconKind: isFinalDelivery ? 'completed' : 'order',
      entityId: order.id
    });
    setNotification(
      isFinalDelivery
        ? `Order ${shortRef} marked ${unifiedStatus} (${formatMoney(paySummary.totalAmount)}) — reflected in sales reports.`
        : `Order ${shortRef} updated to ${unifiedStatus} (${nextAssigned}).`
    );
  };

  const applyPayment = async (order = current) => {
    if (!order) return;
    const isDigital = isDigitalPaymentMethod(order.paymentMethod);
    const paySummary = computeOrderPaymentSummary(order);
    const isDownPaymentOrder =
      isDigital &&
      String(order.paymentOption || order.payment_option || '') === 'down_payment' &&
      paySummary.requiredDownPayment > 0 &&
      paySummary.requiredDownPayment < paySummary.totalAmount;
    const targetPayStatus = isDownPaymentOrder ? 'Partially Paid' : 'Paid';
    const verifiedNow = isDownPaymentOrder ? paySummary.requiredDownPayment : paySummary.totalAmount;
    const nextRemaining = Math.max(0, paySummary.totalAmount - verifiedNow);

    const res = await managementDataAdapter.updateOrder(order.id, {
      paymentStatus: isDemo ? targetPayStatus : 'Paid',
      ...(isDemo ? { amountPaid: verifiedNow, remainingBalance: nextRemaining } : {}),
      expectedReference: isDigital ? (order.reference || order.paymentReference) : undefined
    });
    if (!res.order) throw new Error('No payment update was returned.');
    if (isDigital && (res.order.status === 'Pending Confirmation' || order.status === 'Pending Confirmation')) {
      try {
        const confirmedRes = await managementDataAdapter.updateOrder(order.id, { status: 'Confirmed' });
        if (confirmedRes?.order) res.order = { ...res.order, ...confirmedRes.order };
      } catch {
        // Backend RPC may have already transitioned status to Confirmed
      }
    }
    setOrders((previous) => previous.map((item) => item.id === res.order.id ? { ...item, ...res.order } : item));
    if (!isDemo) await syncFromBackend();
    if (isDemo) managementDataAdapter.recordAuditEvent?.({
      category: 'Payments',
      action: isDownPaymentOrder ? 'down_payment_verified' : 'payment_marked_paid',
      entityType: 'order',
      entityId: order.id,
      description: isDownPaymentOrder
        ? `Verified down payment (${formatMoney(verifiedNow)}) for ${formatOrderTitle(order.customer, order.id)} · Remaining balance: ${formatMoney(nextRemaining)}`
        : `Verified payment Paid for ${formatOrderTitle(order.customer, order.id)} (${formatMoney(paySummary.totalAmount)})`,
      actorName: displayName || (isOwner ? 'Admin' : 'Manager'),
      actorRole: isOwner ? 'owner' : 'manager'
    });
    setSelected(null);
    setNotification(
      isDownPaymentOrder
        ? `Down payment verified (${formatMoney(verifiedNow)}) for ${order.id} — order Confirmed with ${formatMoney(nextRemaining)} remaining balance due on delivery.`
        : isDigital
          ? `Online payment verified for ${order.id} — order is now Confirmed for processing.`
          : `Payment marked Paid for ${order.id}.`
    );
  };

  const handleRecordPartialPayment = async (order, collectionAmount) => {
    if (!order) return;
    const result = applyOrderPaymentCollection(order, collectionAmount);
    if (!result.ok) throw new Error(result.error);
    await changeOrder(order.id, {
      amountPaid: result.nextAmountPaid,
      remainingBalance: result.nextRemainingBalance,
      paymentStatus: result.nextPaymentStatus
    });
    managementDataAdapter.recordAuditEvent?.({
      category: 'Payments',
      action: result.nextPaymentStatus === 'Paid' ? 'payment_balance_settled' : 'payment_partial_recorded',
      entityType: 'order',
      entityId: order.id,
      description: `Recorded ${formatMoney(result.appliedAmount)} payment on ${formatOrderTitle(order.customer, order.id)} (Paid: ${formatMoney(result.nextAmountPaid)}, Remaining: ${formatMoney(result.nextRemainingBalance)}, Status: ${result.nextPaymentStatus})`,
      actorName: displayName || (isOwner ? 'Admin' : 'Manager'),
      actorRole: isOwner ? 'owner' : 'manager'
    });
    setNotification(
      result.nextPaymentStatus === 'Paid'
        ? `Final balance (${formatMoney(result.appliedAmount)}) recorded for ${getOrderRef(order)} — order is now Fully Paid.`
        : `Partial payment of ${formatMoney(result.appliedAmount)} recorded for ${getOrderRef(order)}. Remaining balance: ${formatMoney(result.nextRemainingBalance)}.`
    );
  };

  const adjustStock = async () => {
    const n = Number(newStock.quantity);
    const container = resolvePhysicalContainerType(newStock.containerType);
    const matchingStockRows = stock.filter((s) => resolvePhysicalContainerType(`${s.id} ${s.label || ''}`).id === container.id);
    const primaryStockRow = matchingStockRows.find((s) => s.id === container.defaultProductId) || matchingStockRows[0];
    const targetProductId = primaryStockRow?.id || container.defaultProductId;
    const poolOnHand = matchingStockRows.reduce((sum, s) => sum + (Number(s.quantity) || 0), 0);
    const reason = newStock.reason.trim();
    const isSecondHandIn = newStock.type === 'IN' && newStock.stockOrigin === 'second_hand';
    const currentYear = new Date().getFullYear();
    const parsedYear = Number(newStock.acquiredYear);
    const parsedCycles = Number(newStock.cycleCount);
    const parsedLifespan = Number(newStock.lifespanYears);

    if (!Number.isInteger(n) || n < 1) {
      setStockError('Enter a valid positive whole number.');
      return;
    }
    if (!reason) {
      setStockError('Reason is required.');
      return;
    }
    if (isSecondHandIn) {
      if (!Number.isInteger(parsedYear) || parsedYear < 2015 || parsedYear > currentYear + 1) {
        setStockError(`Enter a valid year acquired / in-service (2015–${currentYear}).`);
        return;
      }
      if (!Number.isInteger(parsedCycles) || parsedCycles < 0) {
        setStockError('Enter a valid cycle count (0 or higher).');
        return;
      }
      if (!Number.isInteger(parsedLifespan) || parsedLifespan < 1 || parsedLifespan > 15) {
        setStockError('Enter an expected lifespan between 1 and 15 years.');
        return;
      }
    }
    if (newStock.type === 'OUT' && n > poolOnHand) {
      setStockError(`Insufficient ${container.label} stock (On hand: ${poolOnHand}).`);
      return;
    }
    try {
      const res = await managementDataAdapter.recordInventoryMovement({
        productId: targetProductId,
        containerType: container.id,
        type: newStock.type,
        quantity: n,
        reason,
        stockOrigin: newStock.type === 'IN' ? newStock.stockOrigin : '',
        condition: isSecondHandIn ? newStock.condition : '',
        acquiredYear: isSecondHandIn ? parsedYear : null,
        cycleCount: isSecondHandIn ? parsedCycles : null,
        lifespanYears: isSecondHandIn ? parsedLifespan : null,
        rackLabel: isSecondHandIn ? newStock.rackLabel : ''
      });

      let batchNote = '';
      if (newStock.type === 'IN') {
        const batchRes = recordStockInBatchMetadata({
          containerType: container.id,
          stockOrigin: newStock.stockOrigin,
          quantity: n,
          condition: newStock.condition,
          acquiredYear: parsedYear,
          cycleCount: parsedCycles,
          lifespanYears: parsedLifespan,
          rackLabel: newStock.rackLabel,
          reason
        });
        batchNote = batchRes.origin === 'new'
          ? ' Added to untouched New Stock pool (Bottle IDs deferred until first issue).'
          : ` Registered ${batchRes.activatedIds.length} Second-Hand bottle(s) (${newStock.condition}, Yr ${parsedYear}, ${parsedCycles} cycles) prioritized for borrows.`;
      }

      if (isDemo && res.workspace) applyWorkspace(res.workspace);
      else await syncFromBackend();
      setBottleUnitsSnapshot(loadLocalBottleUnits());
      setNotification(`Stock ${newStock.type} (${n} × ${container.shortLabel}) saved.${batchNote}`);
      setStockOpen(false);
      setStockError('');
      setNewStock({
        containerType: '5gal_round',
        type: 'IN',
        stockOrigin: 'new',
        condition: 'Good',
        acquiredYear: String(currentYear - 1),
        cycleCount: '0',
        lifespanYears: '3',
        rackLabel: 'Station Rack A',
        quantity: 1,
        reason: ''
      });
    } catch (err) {
      setStockError(formatUserFacingSupabaseError(err, 'management-stock-update'));
    }
  };

  const handleAcknowledgeRemittance = (tripId, decision) => {
    setTrips((prev) => prev.map((t) => (t.id === tripId ? { ...t, remittance: decision } : t)));
  };

  const handleVerifyCashHandoverGroup = async (group, { countedCents, reason = '', reportDiscrepancy = false }) => {
    if (isOwner) return;
    if (!isDemo) {
      if (group.batchId) {
        await managementDataAdapter.verifyCashHandoverBatch({
          batchId: group.batchId,
          countedCents,
          note: reason,
          reportDiscrepancy
        });
      } else {
        // Phase D3: Atomic group verification for legacy unbatched remittances — NEVER double-counts countedCents across orders!
        const remittanceIds = group.orders.map((entry) => entry.remit?.id).filter(Boolean);
        await managementDataAdapter.verifyLegacyCashHandoverGroup({
          remittanceIds,
          countedCents,
          note: reason,
          reportDiscrepancy
        });
      }
      await syncFromBackend();
      return;
    }
    const nextStatus = reportDiscrepancy || countedCents !== group.expectedCents ? 'Discrepancy' : 'Verified';
    const orderIds = new Set(group.orders.map((entry) => entry.order.id));
    setOrders((prev) =>
      prev.map((o) => (orderIds.has(o.id) ? {
        ...o,
        remittance: nextStatus,
        remittanceCountedCents: countedCents,
        remittanceVerifiedBy: displayName || 'Manager',
        remittanceVerifiedAt: new Date().toISOString(),
        remittanceReviewNote: reason
      } : o))
    );
    managementDataAdapter.recordAuditEvent?.({
      category: 'Cash',
      action: nextStatus === 'Verified' ? 'cash_handover_verified' : 'cash_handover_discrepancy',
      entityType: 'cash_handover_batch',
      entityId: group.key,
      description: `${nextStatus === 'Verified' ? 'Confirmed' : 'Flagged discrepancy on'} cash handover from ${group.staffName} (${formatMoney(countedCents / 100)} counted vs ${formatMoney(group.expectedPhp)} expected)${reason ? `: ${reason}` : ''}`,
      actorName: displayName || 'Manager',
      actorRole: 'manager'
    });
  };

  const handleRecordBottleReturnStockIn = async ({ productId = 'purified_round5', quantity = 0, reason = '' }) => {
    const qty = Math.floor(Number(quantity) || 0);
    if (qty <= 0) return;
    const res = await managementDataAdapter.recordInventoryMovement({
      productId,
      type: 'IN',
      quantity: qty,
      reason: reason || 'Verified borrowed bottle return'
    });
    if (isDemo && res.workspace) applyWorkspace(res.workspace);
    else await syncFromBackend();
  };

  const consolidatedOrders = useMemo(() => consolidateOrderHistory(orders), [orders]);
  const filtered = useMemo(
    () =>
      consolidatedOrders.filter((o) => {
        const effStatus = getEffectiveOrderStatus(o);
        const cancelled = isOrderCancelled(o);
        const rawDateSrc = o.business_date || o.date || o.created_at || o.createdAt || '';
        const orderDateKey = /^\d{4}-\d{2}-\d{2}/.test(String(rawDateSrc))
          ? String(rawDateSrc).slice(0, 10)
          : (rawDateSrc ? new Date(rawDateSrc).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }) : '');
        const matchesDate = orderDateFilter === 'all' || orderDateKey === orderDateFilter;
        const matchesStatus =
          filter === 'All' ||
          (filter === 'Unpaid'
            ? o.paymentStatus !== 'Paid' && !cancelled
            : filter === 'Cancelled'
              ? cancelled
              : filter === 'Delivered / Completed' || filter === 'Completed'
                ? !cancelled && ['Completed', 'Delivered', 'Picked Up'].includes(effStatus)
                : effStatus === filter);
        const matchesBucket =
          ordersBucket === 'all' ||
          (ordersBucket === 'scheduled'
            ? classifyEndOfDayOrder(o).category === 'future_scheduled'
            : ordersBucket === 'carried_over'
              ? ['carry_over_claimed', 'financial_review_hold'].includes(classifyEndOfDayOrder(o).category)
              : ordersBucket === 'issues'
                ? Boolean(o.issueReason || o.issue || o.stage === 'failed' || o.paymentReferenceReview || o.cancellationRequestStatus === 'Pending')
                : ordersBucket === 'history'
                  ? cancelled || ['Completed', 'Delivered', 'Picked Up'].includes(effStatus)
                  : true);
        return (
          matchesBucket &&
          matchesDate &&
          matchesStatus &&
          matchesHistoryProcessFilter(o, orderProcessFilter) &&
          matchesOrderSearch(o, orderSearch)
        );
      }),
    [consolidatedOrders, ordersBucket, filter, orderDateFilter, orderProcessFilter, orderSearch]
  );

  const popupNotices = useMemo(() => {
    const list = activityNotices
      .filter((a) => !a.entityId || orders.some((order) => order.id === a.entityId))
      .map((a) => ({
        id: a.id,
        title: a.title,
        description: a.description,
        target: a.target || 'queue',
        icon: a.iconKind === 'completed' ? FiCheckCircle : FiClipboard,
        recipientUserId: a.recipientUserId,
        read: readNoticeIds.includes(a.id)
      }));
    serverMessageNotifications.forEach((notice) => {
      list.push({
        id: notice.id,
        title: notice.title,
        description: notice.message,
        target: 'orders',
        icon: FiMessageSquare,
        recipientUserId: currentUserId,
        read: notice.read || readNoticeIds.includes(notice.id)
      });
    });
    if (!isOwner) {
      rolloverAlerts
        .filter((a) => a.alertStatus === 'notified_pending_queue')
        .forEach((a) => {
          const nid = 'rollover-' + a.orderRef;
          list.push({
            id: nid,
            title: 'Admin flagged unfinished order for queueing',
            description: `${formatOrderTitle(a.customer, a.orderRef)}${a.daysOverdue > 0 ? ` · Carried over ${a.daysOverdue}d` : ''} · Needs queue action`,
            target: 'queue',
            icon: FiBell,
            recipientUserId: currentUserId,
            read: readNoticeIds.includes(nid)
          });
        });
    }
    orders
      .filter((o) => o.source === 'Online' && o.status === 'Pending Confirmation')
      .forEach((o) => {
        list.push({
          id: 'pending-' + o.id,
          title: 'Online order pending confirmation',
          description: `${formatOrderTitle(o.customer, o.id)}${o.gallonLabel ? ` · ${o.gallonLabel}` : ''}`,
          target: 'orders',
          icon: FiClipboard,
          recipientUserId: currentUserId,
          read: readNoticeIds.includes('pending-' + o.id)
        });
      });
    orders
      .filter((o) => o.paymentStatus === 'Pending Verification' && o.status !== 'Cancelled')
      .forEach((o) => {
        list.push({
          id: 'pay-' + o.id,
          title: `${o.paymentMethod || 'Digital'} payment to verify`,
          description: `${formatOrderTitle(o.customer, o.id)} · ${formatMoney(o.amount)}`,
          target: 'approvals',
          icon: FiCreditCard,
          recipientUserId: currentUserId,
          read: readNoticeIds.includes('pay-' + o.id)
        });
      });
    orders
      .filter((o) => o.status === 'Ready' && o.service !== 'Walk-in')
      .forEach((o) => {
        list.push({
          id: 'ready-' + o.id,
          title: 'Order ready for dispatch',
          description: `${formatOrderTitle(o.customer, o.id)}${o.gallonLabel ? ` · ${o.gallonLabel}` : ''}`,
          target: 'queue',
          icon: FiTruck,
          recipientUserId: currentUserId,
          read: readNoticeIds.includes('ready-' + o.id)
        });
      });
    stock
      .filter((s) => s.quantity < s.minimum)
      .forEach((s) => {
        const prod = resolveProduct(s.id);
        list.push({
          id: 'stock-' + s.id,
          title: 'Low container stock',
          description: `${prod ? prod.label : s.id} · ${s.quantity} left (min ${s.minimum})`,
          target: 'inventory',
          icon: FiPackage,
          recipientUserId: currentUserId,
          read: readNoticeIds.includes('stock-' + s.id)
        });
      });
    return list.filter((notice) => notice.recipientUserId === currentUserId);
  }, [activityNotices, rolloverAlerts, orders, stock, readNoticeIds, serverMessageNotifications, isOwner, currentUserId]);

  useEffect(() => {
    if (isDemo) return undefined;
    let active = true;
    const refresh = async () => {
      try {
        const rows = await fetchStaffCustomerMessageNotifications();
        if (active) setServerMessageNotifications(rows);
      } catch (error) {
        console.error('[management-customer-chat-notifications] Could not load saved alerts:', error);
      }
    };
    refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [isDemo, currentUserId]);

  const markManagementNotificationRead = (id) => {
    setReadNoticeIds((previous) => previous.includes(id) ? previous : [...previous, id]);
    if (serverMessageNotifications.some((notice) => notice.id === id && !notice.read)) {
      acknowledgeStaffCustomerMessageNotifications([id]).catch((error) => {
        console.error('[management-customer-chat-notifications] Could not mark alert read:', error);
      });
    }
  };
  const markAllManagementNotificationsRead = () => {
    const unreadRemote = serverMessageNotifications.filter((notice) => !notice.read).map((notice) => notice.id);
    if (unreadRemote.length) acknowledgeStaffCustomerMessageNotifications(unreadRemote).catch((error) => {
      console.error('[management-customer-chat-notifications] Could not mark alerts read:', error);
    });
    setReadNoticeIds((previous) => [...new Set([...previous, ...popupNotices.map((notice) => notice.id)])]);
  };

  const unreadAlertsCount = popupNotices.filter((n) => !n.read).length;
  const bottomNavVisible = useSmartScrollNav(Boolean(current || stockOpen || notifOpen), page);

  return (
    <div className="mgmt">
      <header className="mgmt-header">
        <div className="mgmt-header-inner">
          <button type="button" className="mgmt-brand mgmt-brand-button" aria-label="AquaBest — Go to Dashboard" onClick={() => go('dashboard')}>
            <img src={logo} alt="AquaBest" />
            <span className="mgmt-brand-label">
              <small>Milan Residenze Station</small>
              <strong style={{ fontSize: 12 }}>{cleanRoleLabel}</strong>
            </span>
          </button>
          <div className="mgmt-header-end">
            <ManagementHeaderActions
              account={account}
              name={displayName}
              roleLabel={cleanRoleLabel}
              onProfileUpdated={onSessionUpdate}
              unreadCount={unreadAlertsCount}
              notices={popupNotices}
              popupOpen={notifOpen}
              onTogglePopup={() => setNotifOpen((v) => !v)}
              onClosePopup={() => setNotifOpen(false)}
              onNavigate={go}
              onMarkRead={markManagementNotificationRead}
              onMarkAllRead={markAllManagementNotificationsRead}
              onOpenAll={() => go('notifications')}
            />
            <button type="button" className="mgmt-header-logout" onClick={logout} aria-label="Log out of business workspace" title="Log out of business workspace">
              <FiLogOut aria-hidden="true" />
              <span>Log Out</span>
            </button>
          </div>
        </div>
      </header>

      <div className="mgmt-body">
        <aside
          className={
            'mgmt-sidebar ab-sidebar-resizable' +
            (sidebar.collapsed ? ' is-collapsed' : '') +
            (sidebar.isResizing ? ' is-resizing' : '')
          }
          style={{ '--ab-sidebar-w': `${sidebar.effectiveWidth}px` }}
          aria-label="Management sections"
        >
          <div className="ab-sidebar-head">
            {!sidebar.collapsed && (
              <span className="ab-sidebar-head-label">{isOwner ? 'Admin Navigation' : 'Manager Navigation'}</span>
            )}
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
              className={'mgmt-sidebtn mgmt-sidebtn-top ' + (page === 'dashboard' ? 'active' : '')}
              onClick={() => go('dashboard')}
              title="Dashboard"
              aria-label="Dashboard"
            >
              <FiHome />
              <span className="mgmt-side-text">
                <strong>Dashboard</strong>
                <small>{SIDEBAR_MODULE_DESC.dashboard}</small>
              </span>
            </button>

            {sidebarGroups.map((group) => {
              const GroupIcon = group.icon;
              const hasActiveChild = group.items.some(([id]) => isSidebarItemActiveForPage(id, page, isOwner));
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
                      onClick={() => toggleSidebarGroup(group.id)}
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
                      {group.items.map(([id, label, Icon]) => {
                        const isItemActive = isSidebarItemActiveForPage(id, page, isOwner);
                        return (
                          <button
                            type="button"
                            key={id}
                            className={'mgmt-sidebtn mgmt-sidebtn-sub ' + (isItemActive ? 'active' : '')}
                            onClick={() => {
                              setFinanceRefundsOnly(false);
                              if (id === 'orders') setOrdersBucket('all');
                              go(id);
                            }}
                            title={label}
                            aria-label={label}
                          >
                            <Icon />
                            <span className="mgmt-side-text">
                              <strong>{label}</strong>
                              <small>{SIDEBAR_MODULE_DESC[id]}</small>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <button
            type="button"
            className="mgmt-sidebtn mgmt-logout-link"
            onClick={logout}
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

        <main className="mgmt-main">
          <OfflineStatusBanner
            online={backendStatus !== 'offline'}
            degraded={!isDemo && backendStatus === 'degraded'}
            backendError={!isDemo ? backendError : ''}
            onOnlineChange={(isOnline) => setBackendStatus(isOnline ? (isDemo ? 'demo' : 'online') : 'offline')}
            outboxEnabled={false}
            compact
          />
          {!isDemo && (backendStatus === 'offline' || backendStatus === 'degraded' || backendError) && (
            <div className="mgmt-notice" role="alert">
              <span>
                {formatUserFacingSupabaseError(backendError || 'Could not reach AquaBest station server.', 'management-sync')}
              </span>
              <button type="button" className="mgmt-link" onClick={syncFromBackend}>Retry</button>
            </div>
          )}

          {/* Consolidated Workspace Sub-Navigation Tabs (PART 4 — Manager & Owner) */}
          {isManager && ['queue', 'orders'].includes(page) && (
            <div className="mgmt-controls" role="tablist" aria-label="Orders workspace tabs" style={{ marginBottom: 12 }}>
              <button type="button" role="tab" aria-selected={page === 'queue'} className={page === 'queue' ? 'active' : ''} onClick={() => { setOrdersBucket('all'); go('queue'); }}>Active Today</button>
              <button type="button" role="tab" aria-selected={page === 'orders' && ordersBucket === 'scheduled'} className={page === 'orders' && ordersBucket === 'scheduled' ? 'active' : ''} onClick={() => { setOrdersBucket('scheduled'); setFilter('All'); go('orders'); }}>Scheduled</button>
              <button type="button" role="tab" aria-selected={page === 'orders' && ordersBucket === 'carried_over'} className={page === 'orders' && ordersBucket === 'carried_over' ? 'active' : ''} onClick={() => { setOrdersBucket('carried_over'); setFilter('All'); go('orders'); }}>Carried Over</button>
              <button type="button" role="tab" aria-selected={page === 'orders' && ordersBucket === 'issues'} className={page === 'orders' && ordersBucket === 'issues' ? 'active' : ''} onClick={() => { setOrdersBucket('issues'); setFilter('All'); go('orders'); }}>Issues</button>
              <button type="button" role="tab" aria-selected={page === 'orders' && (ordersBucket === 'history' || ordersBucket === 'all')} className={page === 'orders' && (ordersBucket === 'history' || ordersBucket === 'all') ? 'active' : ''} onClick={() => { setOrdersBucket('history'); setFilter('All'); go('orders'); }}>History</button>
              {!isDemo && (
                <button
                  type="button"
                  className="mgmt-btn secondary"
                  style={{ marginLeft: 'auto' }}
                  disabled={eodRunning}
                  onClick={handleManualEodRecovery}
                  title="Run authorized End-of-Day rollover check (Asia/Manila 8 PM cutoff)"
                >
                  <FiClock aria-hidden="true" /> {eodRunning ? 'Checking EOD…' : 'Run EOD Recovery'}
                </button>
              )}
            </div>
          )}

          {isManager && ['collections', 'verification'].includes(page) && (
            <div className="mgmt-controls" role="tablist" aria-label="Delivery Operations tabs" style={{ marginBottom: 12 }}>
              <button type="button" role="tab" aria-selected={page === 'collections'} className={page === 'collections' ? 'active' : ''} onClick={() => go('collections')}>Trips &amp; Pickups</button>
              <button type="button" role="tab" aria-selected={page === 'verification'} className={page === 'verification' ? 'active' : ''} onClick={() => go('verification')}>Verification</button>
              <button type="button" role="tab" aria-selected={false} onClick={() => { setOrdersBucket('issues'); setFilter('All'); go('orders'); }}>Issues</button>
            </div>
          )}

          {isManager && ['approvals', 'payments', 'remittance', 'reports'].includes(page) && (
            <div className="mgmt-controls" role="tablist" aria-label="Finance tabs" style={{ marginBottom: 12 }}>
              <button type="button" role="tab" aria-selected={page === 'approvals'} className={page === 'approvals' ? 'active' : ''} onClick={() => { setFinanceRefundsOnly(false); go('approvals'); }}>Payment Verification</button>
              <button type="button" role="tab" aria-selected={page === 'payments' && !financeRefundsOnly} className={page === 'payments' && !financeRefundsOnly ? 'active' : ''} onClick={() => { setFinanceRefundsOnly(false); go('payments'); }}>Payment Records</button>
              <button type="button" role="tab" aria-selected={page === 'remittance'} className={page === 'remittance' ? 'active' : ''} onClick={() => { setFinanceRefundsOnly(false); go('remittance'); }}>Cash Handover</button>
              <button type="button" role="tab" aria-selected={page === 'payments' && financeRefundsOnly} className={page === 'payments' && financeRefundsOnly ? 'active' : ''} onClick={() => { setFinanceRefundsOnly(true); go('payments'); }}>Refunds &amp; Adjustments</button>
              <button type="button" role="tab" aria-selected={page === 'reports'} className={page === 'reports' ? 'active' : ''} onClick={() => { setFinanceRefundsOnly(false); go('reports'); }}>Reports</button>
            </div>
          )}

          {isOwner && ['orders', 'collections', 'customers', 'inventory', 'queue'].includes(page) && (
            <div className="mgmt-controls" role="tablist" aria-label="Business Monitoring tabs" style={{ marginBottom: 12 }}>
              <button type="button" role="tab" aria-selected={page === 'orders'} className={page === 'orders' ? 'active' : ''} onClick={() => { setOrdersBucket('all'); go('orders'); }}>Orders</button>
              <button type="button" role="tab" aria-selected={page === 'collections'} className={page === 'collections' ? 'active' : ''} onClick={() => go('collections')}>Delivery</button>
              <button type="button" role="tab" aria-selected={page === 'customers'} className={page === 'customers' ? 'active' : ''} onClick={() => go('customers')}>Customers &amp; Feedback</button>
              <button type="button" role="tab" aria-selected={page === 'inventory'} className={page === 'inventory' ? 'active' : ''} onClick={() => go('inventory')}>Inventory</button>
              <button type="button" role="tab" aria-selected={page === 'queue'} className={page === 'queue' ? 'active' : ''} onClick={() => go('queue')}>Carried Over &amp; Queue</button>
            </div>
          )}

          {isOwner && ['reports', 'payments', 'approvals', 'remittance'].includes(page) && (
            <div className="mgmt-controls" role="tablist" aria-label="Owner Finance & Reports tabs" style={{ marginBottom: 12 }}>
              <button type="button" role="tab" aria-selected={page === 'reports'} className={page === 'reports' ? 'active' : ''} onClick={() => { setFinanceRefundsOnly(false); go('reports'); }}>Reports</button>
              <button type="button" role="tab" aria-selected={page === 'payments' && !financeRefundsOnly} className={page === 'payments' && !financeRefundsOnly ? 'active' : ''} onClick={() => { setFinanceRefundsOnly(false); go('payments'); }}>Payment Records</button>
              <button type="button" role="tab" aria-selected={page === 'approvals'} className={page === 'approvals' ? 'active' : ''} onClick={() => { setFinanceRefundsOnly(false); go('approvals'); }}>Payment Verification</button>
              <button type="button" role="tab" aria-selected={page === 'remittance'} className={page === 'remittance' ? 'active' : ''} onClick={() => { setFinanceRefundsOnly(false); go('remittance'); }}>Cash Handovers</button>
              <button type="button" role="tab" aria-selected={page === 'payments' && financeRefundsOnly} className={page === 'payments' && financeRefundsOnly ? 'active' : ''} onClick={() => { setFinanceRefundsOnly(true); go('payments'); }}>Refunds &amp; Adjustments</button>
            </div>
          )}

          {isOwner && ['products', 'payment-settings', 'settings'].includes(page) && (
            <div className="mgmt-controls" role="tablist" aria-label="Business Setup tabs" style={{ marginBottom: 12 }}>
              <button type="button" role="tab" aria-selected={page === 'products'} className={page === 'products' ? 'active' : ''} onClick={() => go('products')}>Products &amp; Sizes</button>
              <button type="button" role="tab" aria-selected={page === 'payment-settings'} className={page === 'payment-settings' ? 'active' : ''} onClick={() => go('payment-settings')}>Payment Settings</button>
              <button type="button" role="tab" aria-selected={page === 'settings'} className={page === 'settings' ? 'active' : ''} onClick={() => go('settings')}>Station &amp; Rules</button>
            </div>
          )}

          {page === 'remittance' && (
            <>
              <Heading
                kicker={isOwner ? 'Finance Oversight' : 'Automated Cash Handover'}
                title={isOwner ? 'Cash Handover Summary' : 'Cash Handover Verification'}
                subtitle={
                  isOwner
                    ? 'Read-only daily cash collection totals, outstanding handovers, verified totals, and discrepancies.'
                    : 'Delivered cash collections are grouped automatically by employee, trip, and business date. Confirm physical cash receipt or flag discrepancies.'
                }
              />
              <CashHandoverPanel
                orders={orders}
                remittances={cashRemittances}
                batches={cashHandoverBatches}
                isOwner={isOwner}
                onVerifyGroup={handleVerifyCashHandoverGroup}
                onDateFilterChange={(d) => refreshHandoverData(d)}
              />
            </>
          )}

          {((isManager && ['dashboard', 'queue', 'collections', 'staff'].includes(page)) ||
            (isOwner && ['queue', 'collections', 'staff'].includes(page))) && (
            <ManagerSimplified
              page={page}
              go={go}
              orders={orders}
              trips={trips}
              stock={stock}
              remittances={cashRemittances}
              employees={employeesWithAvatars}
              isOwner={isOwner}
              displayName={displayName}
              onOpenOrder={openOrder}
              onChangeOrder={changeOrder}
              onVerifyDigitalPayment={applyPayment}
              onFinishManagerRefill={finishManagerRefill}
              onAcknowledgeRemittance={handleAcknowledgeRemittance}
              onRecordBottleReturnStockIn={handleRecordBottleReturnStockIn}
              onReorderToPos={reorderFromOrder}
              onNotice={setNotification}
            />
          )}

          {isManager && page === 'verification' && (
            <ManagerDeliveryVerification
              managerOrders={orders}
              bottleHandoverBatches={bottleHandoverBatches}
              bottleHandoverUnsupported={bottleHandoverUnsupported}
              onVerifyBottleHandover={async (payload) => {
                await managementDataAdapter.verifyBottleHandover(payload);
                await refreshHandoverData();
                await syncFromBackend();
              }}
              onRefreshBottleHandovers={() => refreshHandoverData()}
              onNotice={setNotification}
            />
          )}

          {isOwner && page === 'collections' && (
            <BottleHandoverPanel
              batches={bottleHandoverBatches}
              unsupported={bottleHandoverUnsupported}
              role="owner"
              onRefresh={() => refreshHandoverData()}
            />
          )}

          {page === 'approvals' && (
            <PaymentVerification
              orders={orders} customers={customers} verifyPayment={applyPayment} openRemittance={() => go('remittance')} isDemo={isDemo} isOwner={isOwner}
              reviewReference={!isOwner ? async (order, decision, reason) => {
                const saved = await managementDataAdapter.reviewPaymentReference(order.id, order.reference || order.paymentReference, decision, reason);
                setOrders((previous) => previous.map((item) => item.id === saved.id ? { ...item, ...saved } : item));
                if (!isDemo) await syncFromBackend();
              } : undefined}
              reviewFlaggedOrder={!isOwner ? async (order, decision, reason) => {
                const res = await reviewFlaggedOrderVerification({
                  order,
                  decision,
                  reason,
                  actorName: displayName || 'Manager',
                  actorRole: 'manager',
                  isDemo,
                  updateOrderFn: (id, patch) => managementDataAdapter.updateOrder(id, patch)
                });
                if (res.order) {
                  setOrders((previous) => previous.map((item) => item.id === order.id ? { ...item, ...res.order } : item));
                }
                if (!isDemo) await syncFromBackend();
                setNotification(
                  decision === 'approve'
                    ? `Approved ${formatOrderTitle(order.customer, order.id)} for preparation & dispatch.`
                    : `Rejected ${formatOrderTitle(order.customer, order.id)} (${reason}).`
                );
              } : undefined}
            />
          )}

          {isOwner && (
            <OwnerOperations
              page={page}
              go={go}
              orders={orders}
              stock={stock}
              lentAssets={lentAssets}
              stockLog={stockLog}
              containerMovements={containerMovements}
              trips={trips}
              employees={employeesWithAvatars}
              displayName={displayName}
              onMessage={setNotification}
              onOpenOrder={openOrder}
              onRefresh={syncFromBackend}
              expenses={expenses}
              setExpenses={setExpenses}
              isDemoMode={isDemo}
              onResetDemoData={handleResetDemoData}
            />
          )}

          {page === 'customers' && (
            <>
              <div className="mgmt-controls" role="tablist" aria-label="Customers & Feedback tabs" style={{ marginBottom: 12 }}>
                <button type="button" role="tab" aria-selected={customerSubTab === 'directory'} className={customerSubTab === 'directory' ? 'active' : ''} onClick={() => setCustomerSubTab('directory')}>
                  Customer Directory
                </button>
                <button type="button" role="tab" aria-selected={customerSubTab === 'feedback'} className={customerSubTab === 'feedback' ? 'active' : ''} onClick={() => setCustomerSubTab('feedback')}>
                  Customer Feedback &amp; Ratings
                </button>
              </div>
              {customerSubTab === 'feedback' ? (
                <>
                  <Heading
                    kicker="Customer Insights"
                    title="Customer Ratings &amp; Feedback"
                    subtitle="Verified post-completion ratings for Delivery Service, Water Quality, and Staff Service."
                  />
                  <CustomerFeedbackAnalytics isDemo={isDemo} />
                </>
              ) : (
                <CustomerDirectory
                  customers={customers}
                  orders={orders}
                  lentAssets={lentAssets}
                  actorName={displayName || (isOwner ? 'Admin' : 'Manager')}
                  onRecordBottleReturnStockIn={handleRecordBottleReturnStockIn}
                  onNotice={setNotification}
                />
              )}
            </>
          )}

          {page === 'pos' && (() => {
            if (isOwner) {
              return (
                <section className="mgmt-card" role="status" aria-label="Admin POS restriction notice">
                  <Heading
                    kicker="Strict Role-Based Access Control (REV-01 / REV-08)"
                    title="Operational POS Is Not Available on Admin Accounts"
                    subtitle="Admin is strictly a business monitoring, reporting, and configuration role. Admin cannot directly operate POS, prepare orders, deliver orders, or collect operational payments. If you need to perform counter POS transactions, sign in using a separate Staff or authorized Manager account."
                  />
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <button type="button" className="mgmt-btn" onClick={() => go('orders')}>
                      Monitor Orders &amp; POS History
                    </button>
                    <button type="button" className="mgmt-btn secondary" onClick={() => go('reports')}>
                      View Sales Reports
                    </button>
                    <button type="button" className="mgmt-btn secondary" onClick={() => go('employees')}>
                      Configure Staff / Manager POS Permissions
                    </button>
                  </div>
                </section>
              );
            }
            if (!canManagerPos) {
              return (
                <section className="mgmt-card" role="status" aria-label="Manager POS permission required">
                  <Heading
                    kicker="Permission-Gated POS Access (REV-01 / REV-08)"
                    title="POS Permission Not Assigned to This Manager Account"
                    subtitle="Manager POS access requires explicit POS / Cashier Operations (can_pos) authorization assigned by an Admin in Employees & Permissions."
                  />
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <button type="button" className="mgmt-btn" onClick={() => go('orders')}>
                      View Orders &amp; History
                    </button>
                    <button type="button" className="mgmt-btn secondary" onClick={() => go('queue')}>
                      Open Operations Queue
                    </button>
                  </div>
                </section>
              );
            }
            const showPosForm = true;
            return (
            <>
              <Heading
                kicker="Simplified Counter &amp; Order POS (REV-08)"
                title="New POS Sale"
                subtitle="Select products, enter quantities, choose transaction type, collect payment or record a permitted balance, and complete immediately. No Admin approval or mandatory online down payment required."
              />
              {showPosForm && lastPosOrder && (
                <section className="ab-pos-receipt-card" role="status" aria-live="polite" style={{ marginBottom: 14 }}>
                  <div className="ab-pos-receipt-head">
                    <div className="ab-pos-receipt-title">
                      <FiCheckCircle size={18} aria-hidden="true" />
                      <div>
                        <strong>{lastPosOrder.headline}</strong>
                        <small>
                          Order <span className="tnum">{lastPosOrder.id}</span> · {lastPosOrder.customer} ·{' '}
                          <span className="tnum">{formatMoney(lastPosOrder.amount)}</span> ({lastPosOrder.paymentMethod})
                        </small>
                      </div>
                    </div>
                    <button type="button" className="ab-pos-receipt-close" aria-label="Dismiss confirmation" onClick={() => setLastPosOrder(null)}>
                      <FiX size={16} />
                    </button>
                  </div>
                  <p className="ab-pos-receipt-dest">
                    Saved under: <strong>{lastPosOrder.destinationLabel}</strong>
                  </p>
                  <div className="ab-pos-receipt-actions">
                    <button
                      type="button"
                      className="mgmt-btn"
                      onClick={() => {
                        const target = lastPosOrder.target;
                        setLastPosOrder(null);
                        if (target === 'orders') setFilter('Delivered / Completed');
                        go(target);
                      }}
                    >
                      {lastPosOrder.buttonLabel} <FiArrowRight size={14} aria-hidden="true" />
                    </button>
                    {lastPosOrder.order && (
                      <button
                        type="button"
                        className="mgmt-btn secondary"
                        onClick={() => setReceiptOrder(lastPosOrder.order)}
                      >
                        <FiFileText size={14} aria-hidden="true" /> View &amp; Download Receipt
                      </button>
                    )}
                  </div>
                </section>
              )}
              {showPosForm && (
              <>
              <div className="mgmt-card">
                <Section title="1. Transaction &amp; Customer" />
                <div className="mgmt-formgrid">
                  <Field label="Order Source">
                    <select aria-label="Order Source" value={sale.source} onChange={(e) => handleSaleSourceChange(e.target.value)}>
                      {['Walk-in', 'Messenger', 'Phone'].map((x) => <option key={x} value={x}>{x}</option>)}
                    </select>
                  </Field>
                  <Field label="Customer Name">
                    <input value={sale.customer} onChange={(e) => setSaleProp('customer', e.target.value)} placeholder={isWalkInSale ? 'Optional for instant walk-in' : 'Customer / commercial account name'} />
                  </Field>
                  <Field label="Gallon Label / Unit Tag">
                    <input value={sale.gallonLabel} onChange={(e) => setSaleProp('gallonLabel', e.target.value)} placeholder="e.g. T9-111, Blk 4 Lot 12 Milan, Ayala — BDO" />
                  </Field>
                  <Field label="Bottle Ownership">
                    <select value={sale.ownership} onChange={(e) => setSaleProp('ownership', e.target.value)}>
                      {BOTTLE_OWNERSHIP_CHOICES.map((opt) => <option key={opt.id} value={opt.id}>{opt.label}</option>)}
                    </select>
                  </Field>
                  {isWalkInSource ? (
                    <Field label="Counter Fulfillment Option">
                      <select value={sale.service || 'Walk-in'} onChange={(e) => handleSaleServiceChange(e.target.value)}>
                        <option value="Walk-in">Instant Counter Sale (Customer takes water now)</option>
                        <option value="Drop-off for Delivery">Leave Container at Counter → Deliver Later</option>
                        <option value="Drop-off for Later Pickup">Leave Container at Counter → Pick Up Later</option>
                      </select>
                    </Field>
                  ) : (
                    <Field label="Fulfillment Workflow">
                      <select value={sale.service} onChange={(e) => handleSaleServiceChange(e.target.value)}>
                        <option value="Delivery">Delivery</option>
                        <option value="Collect & Return (Same Bottles)">Collect &amp; Return (Same Bottles)</option>
                        <option value="Drop-off for Later Pickup">Drop-off for Later Pickup</option>
                      </select>
                    </Field>
                  )}
                  {!isWalkInSale && (
                    <Field label={sale.service === 'Collect & Return (Same Bottles)' ? 'Customer Phone (required)' : 'Customer Phone'}>
                      <PhonePHInput id="pos-customer-phone" value={sale.phone || ''} onChange={(value) => setSaleProp('phone', value)} required={sale.service === 'Collect & Return (Same Bottles)'} showStatus />
                    </Field>
                  )}
                  {needsSaleDeliveryFields && (
                    <div style={{ gridColumn: '1 / -1' }}>
                      <SmartAddressFields
                        idPrefix="pos-delivery"
                        showGallonLabel={false}
                        compactHint="Uses centralized Admin tower/floor locations (Milan Residence, Ayala Commercial, or Other Location with map pin)."
                        value={{
                          locationType: sale.locationType || 'milan',
                          tower: sale.tower || '',
                          floorNo: sale.floorNo || '',
                          unitNo: sale.unitNo || '',
                          businessName: sale.businessName || '',
                          buildingArea: sale.buildingArea || '',
                          deliveryInstructions: sale.deliveryInstructions || '',
                          street: sale.address || '',
                          barangay: sale.barangay || 'Fairview',
                          city: sale.city || 'Quezon City',
                          landmark: sale.landmark || '',
                          gallonLabel: sale.gallonLabel || '',
                          latitude: sale.latitude ?? null,
                          longitude: sale.longitude ?? null
                        }}
                        onChange={(nextAddr) => {
                          setSale((prev) => ({
                            ...prev,
                            locationType: nextAddr.locationType,
                            tower: nextAddr.tower || '',
                            floorNo: nextAddr.floorNo || '',
                            unitNo: nextAddr.unitNo || '',
                            businessName: nextAddr.businessName || '',
                            buildingArea: nextAddr.buildingArea || '',
                            deliveryInstructions: nextAddr.deliveryInstructions || '',
                            address: nextAddr.formattedAddress || nextAddr.street || '',
                            barangay: nextAddr.barangay || 'Fairview',
                            city: nextAddr.city || 'Quezon City',
                            landmark: nextAddr.landmark || '',
                            gallonLabel: prev.gallonLabel || nextAddr.gallonLabel || '',
                            latitude: nextAddr.latitude ?? null,
                            longitude: nextAddr.longitude ?? null
                          }));
                        }}
                      />
                    </div>
                  )}
                  {isCounterDropoffDelivery && (
                    <Field label="Preferred Delivery Window">
                      <select value={sale.deliveryWindow || 'Afternoon (1 PM–5 PM)'} onChange={(e) => setSaleProp('deliveryWindow', e.target.value)}>
                        <option value="Morning (9 AM–12 PM)">Morning (9 AM–12 PM)</option>
                        <option value="Afternoon (1 PM–5 PM)">Afternoon (1 PM–5 PM)</option>
                        <option value="Next Open Business Day">Next Open Business Day</option>
                      </select>
                    </Field>
                  )}
                  {needsSaleDeliveryFields && !isDemo && <EmployeeDeliveryQuote sale={sale} setSale={setSale} />}
                  {needsSaleDeliveryFields && isDemo && (
                    <Field label="Optional Delivery Fee (₱ · Distant Subdivision)">
                      <input type="number" min="0" step="5" value={sale.deliveryFee} onChange={(e) => setSaleProp('deliveryFee', Math.max(0, Number(e.target.value) || 0))} />
                    </Field>
                  )}
                </div>
                {isWalkInSale ? (
                  <div className="walkin-instant-pill" role="status">
                    <FiCheckCircle aria-hidden="true" />
                    <span><strong>Instant Counter Sale:</strong> Completes immediately (skips Preparation Queue) and updates Sales &amp; Stock live. Leaving a bottle for later delivery? Select <em>Leave Container at Counter → Deliver Later</em> above.</span>
                  </div>
                ) : (
                  <div className="walkin-queue-pill" role="status">
                    <FiTruck aria-hidden="true" />
                    <span>
                      <strong>{isCounterDropoffDelivery ? 'Counter Drop-off → Later Delivery:' : isCounterDropoffPickup ? 'Counter Drop-off → Later Pickup:' : 'Fulfillment Queue Order:'}</strong>{' '}
                      Routes into <strong>Operations Queue</strong> so staff can refill and complete handover.
                    </span>
                  </div>
                )}
              </div>

              <div className="mgmt-card" style={{ marginTop: 12 }}>
                <Section title="2. Select Water &amp; Quantities" />
                <p className="mgmt-sub">
                  Live station catalog: Purified, Mineral &amp; Alkaline Water across 5 Gallon, 1 Liter, 500 ml &amp; 350 ml (item-dependent Refill Only &amp; Refill with Bottle pricing).
                </p>
                <div className="ab-history-filter-bar" role="group" aria-label="Select POS water type" style={{ marginBottom: 10 }}>
                  {['All', ...WATER_TYPE_OPTIONS].map((wt) => {
                    const shortLabel = wt === 'All' ? 'All' : wt.replace(/\s+Water$/i, '');
                    const cleanPosList = deduplicateCatalogProducts(liveProducts);
                    const typeQty =
                      wt === 'All'
                        ? cleanPosList.reduce((sum, p) => sum + (Number(sale.quantities[p.id]) || 0), 0)
                        : cleanPosList
                            .filter((p) => inferWaterType(p.name, p.waterType) === wt)
                            .reduce((sum, p) => sum + (Number(sale.quantities[p.id]) || 0), 0);
                    return (
                      <button
                        key={wt}
                        type="button"
                        className={'ab-history-chip' + (posWaterFilter === wt ? ' is-active' : '')}
                        aria-pressed={posWaterFilter === wt}
                        onClick={() => setPosWaterFilter(wt)}
                      >
                        <span>{shortLabel}</span>
                        {typeQty > 0 && (
                          <strong className="tnum" style={{ marginLeft: 6, fontSize: 11, opacity: 0.92 }}>
                            ({typeQty})
                          </strong>
                        )}
                      </button>
                    );
                  })}
                </div>
                {(() => {
                  const cleanPosList = deduplicateCatalogProducts(liveProducts);
                  const otherSelected =
                    posWaterFilter === 'All'
                      ? []
                      : cleanPosList.filter(
                          (p) => (Number(sale.quantities[p.id]) || 0) > 0 && inferWaterType(p.name, p.waterType) !== posWaterFilter
                        );
                  return otherSelected.length > 0 ? (
                    <p className="mgmt-sub" style={{ margin: '0 0 8px' }}>
                      Also in cart:{' '}
                      <strong>{otherSelected.map((p) => `${sale.quantities[p.id]}× ${p.name}`).join(' · ')}</strong>
                    </p>
                  ) : null;
                })()}
                {deduplicateCatalogProducts(liveProducts)
                  .filter((p) => posWaterFilter === 'All' || inferWaterType(p.name, p.waterType) === posWaterFilter)
                  .map((p) => {
                    const unitPrice = getDynamicUnitPrice(p.id, sale.ownership, saleArrangement, liveProducts);
                    const bottlePrice =
                      p.bottlePrice != null && Number.isFinite(Number(p.bottlePrice))
                        ? Number(p.bottlePrice)
                        : computeDefaultBottlePrice(p.purchasePrice, p.price);
                    const displaySize = p.sizeLabel || p.containerType || p.shape;
                    return (
                      <div className="mgmt-product" key={p.id}>
                        <ProductVisualBadge product={p} size={54} />
                        <div className="mgmt-product-info">
                          <strong>
                            {p.id === 'ayala_commercial5' ? p.name : displaySize}{' '}
                            <span style={{ fontWeight: 600, fontSize: 11.5, opacity: 0.72 }}>· {inferWaterType(p.name, p.waterType)}</span>
                          </strong>
                          <small>
                            <strong className="tnum">{formatMoney(unitPrice)}</strong>
                            {' '}· <span className="tnum">Bottle: {formatMoney(bottlePrice)}</span>
                          </small>
                        </div>
                        <div className="mgmt-qty">
                          <button type="button" onClick={() => updateQty(p.id, -1)} disabled={!sale.quantities[p.id]} aria-label={'Remove ' + p.name}><FiMinus /></button>
                          <span className="tnum">{sale.quantities[p.id] || 0}</span>
                          <button type="button" onClick={() => updateQty(p.id, 1)} aria-label={'Add ' + p.name}><FiPlus /></button>
                        </div>
                      </div>
                    );
                  })}
                <CustomRefillSelectorCard
                  ownership={sale.ownership}
                  items={saleCustomRefills}
                  idPrefix="mgmt-pos-custom-refill"
                  compact
                  onChange={(nextCustom) => setSale((prev) => ({ ...prev, customRefills: nextCustom }))}
                />
              </div>

              {(sale.ownership === 'lent' || sale.ownership === 'sold') && (
                <div className="mgmt-notice" style={{ marginTop: 12 }}>
                  {sale.ownership === 'lent'
                    ? 'The order reserves store-owned bottles and records the bottle loan.'
                    : 'Store-Owned Sold bottles automatically deduct available container stock upon completion.'}
                </div>
              )}

              <div className="mgmt-card" style={{ marginTop: 12 }}>
                <Section title="3. Payment" />
                <Field label="Payment Method (4 Fixed AquaBest Methods)">
                  <PaymentMethodSelector
                    value={sale.paymentMethod}
                    mode="pos"
                    amount={selectedTotal}
                    reference={sale.reference}
                    onReferenceChange={(ref) => setSaleProp('reference', ref)}
                    onChange={(methodLabel) => {
                      const digital = isDigitalPaymentMethod(methodLabel);
                      setSale((prev) => ({
                        ...prev,
                        paymentMethod: methodLabel,
                        paymentStatus: digital ? 'Pending Verification' : (prev.source === 'Walk-in' ? 'Paid' : 'Unpaid'),
                        reference: digital ? prev.reference : ''
                      }));
                    }}
                  />
                </Field>
                <div className="mgmt-formgrid" style={{ marginTop: 10 }}>
                  <Field label="Payment Status">
                    {isDigitalPaymentMethod(sale.paymentMethod) ? (
                      <input value="Pending Verification" readOnly disabled />
                    ) : (
                      <select value={sale.paymentStatus} onChange={(e) => setSaleProp('paymentStatus', e.target.value)}>
                        <option value="Paid">Paid</option>
                        <option value="Unpaid">Unpaid</option>
                      </select>
                    )}
                  </Field>
                  <Field label="Internal note">
                    <input placeholder="Special request or instructions" value={sale.notes} onChange={(e) => setSaleProp('notes', e.target.value)} />
                  </Field>
                </div>
              </div>

              <div className="mgmt-summary" style={{ marginTop: 12 }}>
                <strong>Transaction Summary</strong>
                {liveProducts
                  .filter((p) => (sale.quantities[p.id] || 0) > 0)
                  .map((p) => {
                    const unitPrice = getDynamicUnitPrice(p.id, sale.ownership, saleArrangement, liveProducts);
                    const label =
                      p.containerType && p.name.toLowerCase().includes(String(p.containerType).toLowerCase())
                        ? p.name
                        : `${p.name}${p.containerType ? ` · ${p.containerType}` : ''}`;
                    return (
                      <div key={p.id}>
                        <span>{label} × {sale.quantities[p.id]}</span>
                        <b className="tnum">{formatMoney(sale.quantities[p.id] * unitPrice)}</b>
                      </div>
                    );
                  })}
                {saleCustomRefills.map((item, idx) => {
                  const desc = describeCustomRefillItem(item);
                  return (
                    <div key={`${item.sizeId}-${item.customCapacityLiters}-${idx}`}>
                      <span>{desc.compactSummary}</span>
                      <b className="tnum">{formatMoney(item.lineTotal)}</b>
                    </div>
                  );
                })}
                {saleDeliveryFee > 0 && selectedQty > 0 && (
                  <div><span>Delivery Fee (Distant Subdivision)</span><b className="tnum">{formatMoney(saleDeliveryFee)}</b></div>
                )}
                <div className="total"><span>Total</span><strong className="tnum">{formatMoney(selectedTotal)}</strong></div>
              </div>

              <div style={{ display: 'flex', gap: 9, marginTop: 14 }}>
                <button type="button" className="mgmt-btn secondary" onClick={() => setSale(initialSale())}>Clear</button>
                <button type="button" className="mgmt-btn" style={{ flex: 1 }} disabled={!selectedQty || savingSale} onClick={saveSale}>
                  <FiSave /> {savingSale ? 'Saving…' : isWalkInSale ? 'Complete Walk-in Sale' : isCounterDropoffDelivery ? 'Queue Drop-off for Delivery' : 'Save & Queue Order'}
                </button>
              </div>
              </>
              )}
            </>
            );
          })()}

          {page === 'orders' && (
            <>
              <Heading kicker="Centralized order register" title="Orders &amp; History" subtitle="Compact order register with date, status, and process filters. Open any row to view full details, delivery map, and offline digital receipt." />
              <CustomerCancellationRequests orders={orders} onReview={reviewCustomerCancellation} />
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 10 }}>
                <label className="staffapp-search" style={{ margin: 0, flex: '1 1 280px' }}>
                  <FiSearch aria-hidden="true" />
                  <input
                    type="search"
                    value={orderSearch}
                    onChange={(e) => setOrderSearch(e.target.value)}
                    placeholder="Search Order Ref (e.g. AB-411086), customer, gallon label or address"
                    aria-label="Search orders"
                  />
                </label>
                <div className="ab-trips-date-controls" style={{ position: 'relative' }}>
                  <button
                    type="button"
                    className={'ab-table-btn' + (orderDateFilter === 'all' ? ' primary' : '')}
                    onClick={() => {
                      setOrderDateFilter('all');
                      setOrderDateMenuOpen(false);
                    }}
                  >
                    All Dates
                  </button>
                  <button
                    type="button"
                    className={'ab-table-btn' + (orderDateFilter === today() ? ' primary' : '')}
                    onClick={() => {
                      setOrderDateFilter(today());
                      setOrderDateMenuOpen(false);
                    }}
                  >
                    <FiCalendar size={13} aria-hidden="true" /> Today
                  </button>
                  <button
                    type="button"
                    className={'ab-table-btn' + (orderDateFilter !== 'all' && orderDateFilter !== today() ? ' primary' : '')}
                    aria-expanded={orderDateMenuOpen}
                    onClick={() => setOrderDateMenuOpen((v) => !v)}
                  >
                    <FiCalendar size={13} aria-hidden="true" /> {orderDateFilter !== 'all' && orderDateFilter !== today() ? orderDateFilter : 'Pick Date'}
                  </button>
                  {orderDateMenuOpen && (
                    <div className="mgmt-card" style={{ position: 'absolute', top: '110%', right: 0, zIndex: 25, padding: '8px 10px', minWidth: 190 }}>
                      <input
                        type="date"
                        aria-label="Filter orders by date"
                        value={orderDateFilter === 'all' ? '' : orderDateFilter}
                        onChange={(e) => {
                          setOrderDateFilter(e.target.value || 'all');
                          setOrderDateMenuOpen(false);
                        }}
                      />
                    </div>
                  )}
                </div>
              </div>
              <div className="mgmt-controls">
                {['All', 'Delivered / Completed', 'Cancelled', 'Unpaid'].map((f) => (
                  <button type="button" key={f} className={filter === f ? 'active' : ''} onClick={() => setFilter(f)}>{f}</button>
                ))}
              </div>
              <div className="ab-history-filter-bar" role="group" aria-label="Filter orders by process">
                {HISTORY_PROCESS_FILTERS.map((chip) => {
                  const count = consolidatedOrders.filter((o) => matchesHistoryProcessFilter(o, chip)).length;
                  return (
                    <button
                      key={chip}
                      type="button"
                      className={'ab-history-chip' + (orderProcessFilter === chip ? ' is-active' : '')}
                      onClick={() => setOrderProcessFilter(chip)}
                    >
                      {chip} <span className="tnum">({count})</span>
                    </button>
                  );
                })}
              </div>

              {/* Desktop (>= 1024px) clean compact single-line rows: Order Ref | Customer | Items | Order Date | Status | Action */}
              <div className="ab-desktop-only">
                {filtered.length ? (
                  <div className="ab-table-card">
                    <table className="ab-data-table ab-compact-orders-table">
                      <thead>
                        <tr>
                          <th>Order Reference</th>
                          <th>Customer</th>
                          <th>Items</th>
                          <th>Order Date</th>
                          <th>Status</th>
                          <th style={{ textAlign: 'right' }}>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filtered.slice(0, 80).map((o) => {
                          const effStatus = getEffectiveOrderStatus(o);
                          const cancelled = isOrderCancelled(o);
                          const payBadge = getPaymentStatusBadge(o);
                          const canReorder = cancelled || ['Completed', 'Delivered', 'Picked Up'].includes(effStatus);
                          return (
                            <tr key={o.orderNumber || o.id}>
                              <td style={{ whiteSpace: 'nowrap' }}>
                                <strong className="tnum" style={{ color: 'var(--a-navy)' }}>{getOrderRef(o)}</strong>
                              </td>
                              <td>
                                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, maxWidth: 230 }}>
                                  <ProfileAvatar name={o.customer || 'WK'} src={o.customerAvatarUrl} className="ab-avatar-badge sm" />
                                  <span style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {o.customer || 'Walk-in'}
                                  </span>
                                  {o.gallonLabel && <span className="gallon-tag">{o.gallonLabel}</span>}
                                </div>
                              </td>
                              <td>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8, maxWidth: 260 }}>
                                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{orderSummary(o.items)}</span>
                                  <strong className="tnum" style={{ whiteSpace: 'nowrap' }}>{formatMoney(o.amount)}</strong>
                                </div>
                              </td>
                              <td style={{ whiteSpace: 'nowrap' }}>
                                <span className="tnum mgmt-sub">{o.date || formatShortTimestamp(o.created_at || o.createdAt)}</span>
                              </td>
                              <td style={{ whiteSpace: 'nowrap' }}>
                                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                  <Pill>{effStatus}</Pill>
                                  <span className={`ab-meta-badge is-pay-${payBadge.tone}`}>{payBadge.label}</span>
                                </div>
                              </td>
                              <td>
                                <div className="ab-table-actions" style={{ flexWrap: 'nowrap' }}>
                                  {!isWalkInOrder(o) && (
                                    <button type="button" className="ab-table-btn" onClick={() => setChatOrder(o)} title="Order chat" aria-label={`Chat for ${getOrderRef(o)}`}>
                                      <FiMessageSquare size={13} aria-hidden="true" />
                                    </button>
                                  )}
                                  {canReorder && (
                                    <button type="button" className="ab-table-btn" onClick={() => reorderFromOrder(o)} title={cancelled ? 'Request Redelivery' : 'Re-order'}>
                                      <FiRefreshCcw size={13} aria-hidden="true" />
                                    </button>
                                  )}
                                  <button type="button" className="ab-table-btn primary" onClick={() => openOrder(o)}>
                                    Details
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="mgmt-card">No orders match this filter.</div>
                )}
              </div>

              {/* Mobile (< 1024px) card layout preserved intact */}
              <div className="ab-mobile-only">
                {filtered.slice(0, 60).map((o) => {
                  const effStatus = getEffectiveOrderStatus(o);
                  const cancelled = isOrderCancelled(o);
                  const isHistoryOrder = cancelled || ['Completed', 'Delivered', 'Picked Up'].includes(effStatus);
                  const canReorder = isHistoryOrder;
                  return (
                    <article className={'mgmt-card mgmt-order' + (isHistoryOrder ? ' ab-history-card' : '')} key={o.orderNumber || o.id}>
                      <div className="mgmt-order-head">
                        <strong className="ab-order-title" title={`${o.id} · ${o.customer}`}>
                          {formatOrderTitle(o.customer, o.id)}
                        </strong>
                        <Pill>{effStatus}</Pill>
                      </div>
                      {o.gallonLabel && (
                        <div className="gallon-tag-row">
                          <span className="gallon-tag">{o.gallonLabel}</span>
                        </div>
                      )}
                      <OrderMetaStrip order={o} />
                      <p>{o.source} · {o.service} · {formatShortTimestamp(o.created_at || o.createdAt || o.date)}</p>
                      <p>{orderSummary(o.items)}</p>
                      <div className="mgmt-order-actions" style={isHistoryOrder ? { flexDirection: 'column', alignItems: 'flex-start', gap: 10 } : undefined}>
                        <strong className="tnum">{formatMoney(o.amount)} <span className="mgmt-sub">({o.paymentStatus} · {formatPaymentMethodLabel(o.paymentMethod || 'Cash')})</span></strong>
                        <div className={isHistoryOrder ? 'ab-history-actions-left' : 'mgmt-order-btn-group'}>
                          <button type="button" className="mgmt-btn secondary" onClick={() => openOrder(o)}>Details <FiArrowRight /></button>
                          <button type="button" className="mgmt-btn secondary" onClick={() => setReceiptOrder(o)}>
                            <FiFileText /> Receipt
                          </button>
                          {!isHistoryOrder && (o.service !== 'Walk-in' || o.address || o.latitude != null) && (
                            <button type="button" className="mgmt-btn secondary ab-map-trigger-btn" onClick={() => setMapOrder(o)}>
                              <FiMapPin /> Map
                            </button>
                          )}
                          {!isHistoryOrder && !isWalkInOrder(o) && (
                            <button type="button" className="mgmt-btn secondary" onClick={() => setChatOrder(o)}>
                              <FiMessageSquare /> Chat
                            </button>
                          )}
                          {canReorder && (
                            <button type="button" className="mgmt-btn secondary" onClick={() => reorderFromOrder(o)}>
                              <FiRefreshCcw /> {cancelled ? 'Redeliver' : 'Re-order'}
                            </button>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
                {!filtered.length && <div className="mgmt-card">No orders in this filter.</div>}
              </div>
            </>
          )}

          {page === 'inventory' && (
            <>
              <Heading kicker="Stock & lent asset control" title="Inventory &amp; Bottles" subtitle="Track container stock and store-owned bottle loans." />
              <div className="mgmt-stats">
                <Stat label="Available Bottles" value={stock.reduce((a, s) => a + s.quantity, 0)} Icon={FiPackage} />
                <Stat label="Low Stock Alerts" value={stock.filter((s) => s.quantity < s.minimum).length} Icon={FiAlertTriangle} />
                <Stat label="Bottles On Loan" value={lentAssets.filter((a) => a.status === 'With Customer').reduce((n, a) => n + (Number(a.quantity) || 0), 0)} Icon={FiDroplet} />
              </div>

              <Section
                title="Physical Container Stock Pools"
                sub="Containers are tracked by physical body independently of water type (Purified, Mineral, Alkaline). Existing / Second-Hand containers in Good condition are prioritized for borrows; untouched New stock receives a Unique Bottle ID only when issued."
              />
              {buildPhysicalContainerStockPools(stock, bottleUnitsSnapshot).map((pool) => (
                <div className="mgmt-card mgmt-order" key={pool.containerType}>
                  <div className="mgmt-order-head">
                    <strong>{pool.label}</strong>
                    <Pill>{pool.totalOnHand < pool.minimum ? 'Low Stock' : 'Available'}</Pill>
                  </div>
                  <p className="tnum">
                    Total On Hand: <strong>{pool.totalOnHand}</strong> · Minimum: {pool.minimum}
                    {pool.hasOpening ? ` · Opening: ${pool.openingTotal}` : ''}
                  </p>
                  <div className="gallon-tag-row" style={{ marginTop: 6, flexWrap: 'wrap' }}>
                    <span className="gallon-tag">
                      Second-Hand Ready (Borrow Priority): {pool.secondHandAvailable}
                    </span>
                    <span className="gallon-tag">
                      New Untouched (IDs Deferred): {pool.newUntouchedCount}
                    </span>
                    {pool.activeAssigned > 0 && (
                      <span className="gallon-tag">
                        With Customer: {pool.activeAssigned}
                      </span>
                    )}
                    {pool.secondHandNeedsCheck > 0 && (
                      <span className="gallon-tag" style={{ background: '#fff7ed', color: '#9a3412', borderColor: '#fdba74' }}>
                        Needs Check / Refill: {pool.secondHandNeedsCheck}
                      </span>
                    )}
                  </div>
                </div>
              ))}

              <div className="owner-actions" style={{ marginBottom: 14 }}>
                <button type="button" className="mgmt-btn" onClick={() => { setStockError(''); setStockOpen(true); }}><FiPlus /> Record Stock IN / OUT</button>
              </div>

              <BottleIdTracker products={liveProducts} customers={customers} onNotice={setNotification} />

              <Section title="Order Bottle Loan Records" />
              {lentAssets.map((a) => {
                const refMatch = String(a.notes || '').match(/AB-[A-Z0-9-]+/i);
                const linkedOrder = refMatch ? orders.find((o) => o.id === refMatch[0]) : null;
                const linkedOrderId = linkedOrder?.id || refMatch?.[0] || a.id;
                const assignedIds = linkedOrder
                  ? getOrderAssignedBottleIds(linkedOrder)
                  : getOrderAssignedBottleIds({ id: linkedOrderId });
                return (
                  <article className="mgmt-card mgmt-order" key={a.id}>
                    <div className="mgmt-order-head">
                      <strong className="ab-order-title" title={`${a.assetType} · ${a.customer}`}>
                        {a.assetType} · {a.customer}
                      </strong>
                      <Pill>{a.status}</Pill>
                    </div>
                    <div className="gallon-tag-row" style={{ flexWrap: 'wrap' }}>
                      {a.gallonLabel && <span className="gallon-tag">{a.gallonLabel}</span>}
                      {assignedIds.map((bid) => (
                        <span className="gallon-tag" key={bid} style={{ fontFamily: 'monospace', fontWeight: 700 }}>
                          ID: {formatShortBottleId(bid)}
                        </span>
                      ))}
                    </div>
                    <p>{getPhysicalContainerLabel(a.model || a.assetType)} · Qty: <strong className="tnum">{a.quantity}</strong> · Updated {a.updatedAt || 'Today'}</p>
                    {a.notes && <p className="mgmt-sub">{a.notes}</p>}
                    {a.status === 'With Customer' && (
                      <div className="owner-actions" style={{ marginTop: 8 }}>
                        <button
                          type="button"
                          className="mgmt-btn ghost"
                          onClick={() => setLoanChangeBottle({
                            order: linkedOrder || {
                              id: linkedOrderId,
                              customer: a.customer,
                              productId: resolvePhysicalContainerType(a.model || a.assetType).defaultProductId,
                              gallonLabel: a.gallonLabel || '',
                              qty: Number(a.quantity) || 1,
                              ownership: 'lent'
                            },
                            currentBottleId: assignedIds[0] || ''
                          })}
                        >
                          <FiRefreshCcw /> Change Bottle
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}

              {supplies.length > 0 && (
                <>
                  <Section title="Refill &amp; Station Supplies" />
                  {supplies.map((sup) => (
                    <div className="mgmt-card mgmt-order" key={sup.id}>
                      <div className="mgmt-order-head">
                        <strong>{sup.name}</strong>
                        <Pill>{sup.quantity < sup.minimum ? 'Low Stock' : 'Available'}</Pill>
                      </div>
                      <p className="tnum">Quantity: {sup.quantity} · Minimum: {sup.minimum}</p>
                    </div>
                  ))}
                </>
              )}

              <Section title="Stock Movement History" />
              <div className="mgmt-card">
                {stockLog.length ? (
                  stockLog.slice(0, 30).map((m) => {
                    const containerLabel = getPhysicalContainerLabel(m.containerType || m.productId);
                    const originTag = m.stockOrigin === 'second_hand'
                      ? `Second-Hand${m.bottleCondition ? ` · ${m.bottleCondition}` : ''}${m.acquiredYear ? ` · Yr ${m.acquiredYear}` : ''}${m.cycleCount !== null && m.cycleCount !== undefined ? ` · ${m.cycleCount} cycles` : ''}`
                      : m.stockOrigin === 'new'
                        ? 'New Stock (Untouched · IDs Deferred)'
                        : '';
                    return (
                      <div className="mgmt-row" key={m.id}>
                        <div>
                          <div className="mgmt-row-title">{m.automatic ? 'Automatic' : 'Manual'} {m.type} · {containerLabel}</div>
                          {originTag && <div className="mgmt-sub" style={{ fontWeight: 700, color: 'var(--ab-accent, #0369a1)' }}>{originTag}</div>}
                          <div className="mgmt-sub">{m.reason}{m.orderId ? ` · ${m.orderId}` : ''}</div>
                          <div className="mgmt-sub">{m.time}</div>
                        </div>
                        <Pill>{`${m.type === 'IN' ? '+' : '−'}${m.quantity}`}</Pill>
                      </div>
                    );
                  })
                ) : (
                  <p className="mgmt-sub">No stock movements recorded yet.</p>
                )}
              </div>
            </>
          )}

          {page === 'payment-settings' && (
            <>
              <Heading
                kicker="Admin Configuration"
                title="Payment Settings"
                subtitle="Manage official AquaBest QR images and account details for Cash, GCash, BPI, and BDO."
              />
              <AdminPaymentSettings
                isOwner={isOwner}
                actorName={displayName}
                onNotify={setNotification}
              />
            </>
          )}

          {page === 'payments' && (
            <>
              <Heading
                kicker="Finance &amp; Collections"
                title={financeRefundsOnly ? 'Refunds & Financial Adjustments' : 'Payment Records'}
                subtitle={
                  financeRefundsOnly
                    ? 'Review paid cancellations, manual refunds, and financial adjustments with full audit traceability.'
                    : 'Track exact order totals, down payments, amounts paid, remaining balances, references, and cash collected.'
                }
              />
              {financeRefundsOnly ? (
                <FinancialReviewWorkspace isOwner={isOwner} isDemo={isDemo} onWrite={syncFromBackend} />
              ) : (
                <>
                  <div className="mgmt-stats">
                    <Stat label="Paid Total" value={formatMoney(revenue)} Icon={PesoIcon} />
                    <Stat label="Outstanding" value={formatMoney(unpaid)} Icon={FiClock} />
                  </div>
                  <div className="mgmt-controls" role="tablist" aria-label="Transaction status filter" style={{ marginBottom: 12 }}>
                    <button type="button" role="tab" aria-selected={paymentTxFilter === 'all'} className={paymentTxFilter === 'all' ? 'active' : ''} onClick={() => setPaymentTxFilter('all')}>All Transactions</button>
                    <button type="button" role="tab" aria-selected={paymentTxFilter === 'pending'} className={paymentTxFilter === 'pending' ? 'active' : ''} onClick={() => setPaymentTxFilter('pending')}>Pending / Unsettled</button>
                    <button type="button" role="tab" aria-selected={paymentTxFilter === 'completed'} className={paymentTxFilter === 'completed' ? 'active' : ''} onClick={() => setPaymentTxFilter('completed')}>Completed / Paid</button>
                  </div>
                  {orders
                    .filter((o) => {
                      if (paymentTxFilter === 'pending') return o.paymentStatus !== 'Paid' && !isOrderCancelled(o);
                      if (paymentTxFilter === 'completed') return o.paymentStatus === 'Paid' && !isOrderCancelled(o);
                      return true;
                    })
                    .slice(0, 80)
                    .map((o) => {
                    const summary = computeOrderPaymentSummary(o);
                    const cashCollected = Number(o.actualCashCollected ?? o.cashCollected ?? 0) || 0;
                    return (
                      <div className="mgmt-card mgmt-order" key={o.id}>
                        <div className="mgmt-order-head">
                          <strong className="ab-order-title" title={`${o.id} · ${o.customer}`}>
                            {formatOrderTitle(o.customer, o.id)}
                          </strong>
                          <Pill>{o.paymentStatus}</Pill>
                        </div>
                        {o.gallonLabel && (
                          <div className="gallon-tag-row">
                            <span className="gallon-tag">{o.gallonLabel}</span>
                          </div>
                        )}
                        <p className="tnum" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                          <PaymentMethodIcon method={o.paymentMethod || 'Cash'} size={17} />
                          <span><strong>{formatPaymentMethodLabel(o.paymentMethod || 'Cash')}</strong> · Total: <strong>{formatMoney(summary.totalAmount)}</strong></span>
                          {summary.requiredDownPayment > 0 && <span>· Down Payment: <strong>{formatMoney(summary.requiredDownPayment)}</strong></span>}
                          <span>· Paid: <strong>{formatMoney(summary.amountPaid)}</strong></span>
                          <span>· Remaining: <strong>{formatMoney(summary.remainingBalance)}</strong></span>
                          {cashCollected > 0 && <span>· Cash Collected: <strong>{formatMoney(cashCollected)}</strong></span>}
                        </p>
                        {(o.reference || o.paymentReference) && (
                          <p className="mgmt-sub tnum" style={{ margin: '2px 0 6px' }}>
                            Reference: <code>{o.reference || o.paymentReference}</code>
                          </p>
                        )}
                        {o.paymentStatus !== 'Paid' && o.status !== 'Cancelled' && (
                          <button type="button" className="mgmt-btn secondary" onClick={() => openOrder(o)}>View Order <FiArrowRight /></button>
                        )}
                      </div>
                    );
                  })}
                </>
              )}
            </>
          )}

          {!isOwner && page === 'reports' && (
            <SalesReports orders={orders} expenses={expenses} setExpenses={setExpenses} onNotice={setNotification} onRefresh={syncFromBackend} />
          )}

          {page === 'notifications' && (
            <ManagementNotifications
              isStaff={false}
              isOwner={isOwner}
              currentUserId={currentUserId}
              orders={orders}
              stock={stock}
              rolloverAlerts={rolloverAlerts}
              chatNotifications={serverMessageNotifications}
              onMarkNotificationRead={markManagementNotificationRead}
              onNavigate={go}
            />
          )}

          {isManager && page === 'more' && (
            <>
              <Heading
                kicker="Manager access"
                title="More Modules"
                subtitle="Secondary operational tools."
              />
              <div className="mgmt-more">
                {[
                  ['customers', 'Customers', FiUsers],
                  ['inventory', 'Inventory', FiPackage],
                  ['staff', 'Team', FiUsers],
                  ...(canManagerPos ? [['pos', 'POS', FiShoppingCart]] : []),
                  ['notifications', 'Notifications', FiBell]
                ].map(([id, label, Icon]) => (
                  <button type="button" key={id} onClick={() => go(id)}>
                    <Icon />
                    <strong>{label}</strong>
                    <small>{SIDEBAR_MODULE_DESC[id] || 'Open module'}</small>
                  </button>
                ))}
                <button type="button" onClick={logout}><FiLogOut /><strong>Log Out</strong><small>Exit business workspace</small></button>
              </div>
            </>
          )}
        </main>
      </div>

      {notification && (
        <aside className="ab-toast-popup" role="status" aria-live="polite">
          <span className="ab-toast-icon" aria-hidden="true"><FiBell size={16} /></span>
          <div className="ab-toast-body">
            <strong>AquaBest Update</strong>
            <p>{notification}</p>
          </div>
          <button type="button" className="ab-toast-close" aria-label="Dismiss notification" onClick={() => setNotification('')}>
            <FiX size={16} />
          </button>
        </aside>
      )}

      <nav className={'mgmt-bottom' + (bottomNavVisible ? '' : ' is-hidden')} aria-label="Primary management navigation">
        {(isOwner
          ? [
              ['dashboard', 'Dashboard', FiHome],
              ['orders', 'Monitoring', FiLayers],
              ['reports', 'Finance', FiBarChart2],
              ['employees', 'Team', FiUsers],
              ['more', 'More', FiMenu]
            ]
          : [
              ['dashboard', 'Dashboard', FiHome],
              ['queue', 'Orders', FiClipboard],
              ['collections', 'Delivery', FiTruck],
              ['approvals', 'Finance', PesoIcon],
              ['more', 'More', FiMenu]
            ]
        ).map(([id, label, Icon]) => {
          const isPrimaryActive =
            id === 'more'
              ? isOwner
                ? ['more', 'settings', 'products', 'payment-settings', 'audit', 'notifications'].includes(page)
                : ['more', 'customers', 'inventory', 'staff', 'pos', 'notifications'].includes(page)
              : isSidebarItemActiveForPage(id, page, isOwner);
          return (
            <button
              type="button"
              key={id}
              className={isPrimaryActive ? 'active' : ''}
              onClick={() => {
                setFinanceRefundsOnly(false);
                go(id);
              }}
            >
              <Icon />
              {label}
            </button>
          );
        })}
      </nav>

      {stockOpen && (
        <div className="mgmt-drawer" role="presentation" onClick={() => setStockOpen(false)}>
          <div className="mgmt-sheet" role="dialog" aria-modal="true" aria-label="Stock movement" onClick={(e) => e.stopPropagation()}>
            <div className="mgmt-sheet-head">
              <h2>Record Stock Movement</h2>
              <button type="button" className="mgmt-icobtn" aria-label="Close" onClick={() => setStockOpen(false)}><FiX /></button>
            </div>
              <Field label="Physical Container Type (Independent of Water Type)">
                <select
                  value={newStock.containerType}
                  onChange={(e) => {
                    const chosen = resolvePhysicalContainerType(e.target.value);
                    setNewStock((p) => ({
                      ...p,
                      containerType: chosen.id,
                      lifespanYears: String(chosen.defaultLifespanYears)
                    }));
                  }}
                >
                  {PHYSICAL_CONTAINER_TYPES.map((c) => (
                    <option value={c.id} key={c.id}>{c.label}</option>
                  ))}
                </select>
              </Field>
              <Field label="Movement Type">
                <select value={newStock.type} onChange={(e) => setNewStock((p) => ({ ...p, type: e.target.value }))}>
                  <option value="IN">IN (Restock / Return)</option>
                  <option value="OUT">OUT (Write-off / Issue)</option>
                </select>
              </Field>
              {newStock.type === 'IN' && (
                <Field label="Stock Origin">
                  <select value={newStock.stockOrigin} onChange={(e) => setNewStock((p) => ({ ...p, stockOrigin: e.target.value }))}>
                    {STOCK_ORIGIN_OPTIONS.map((opt) => (
                      <option value={opt.id} key={opt.id}>{opt.label}</option>
                    ))}
                  </select>
                </Field>
              )}
              {newStock.type === 'IN' && newStock.stockOrigin === 'new' && (
                <p className="mgmt-sub" style={{ margin: '0 0 10px', padding: '8px 10px', borderRadius: 10, background: 'var(--ab-surface-soft, #f0f9ff)', border: '1px solid var(--ab-border, #bae6fd)' }}>
                  <strong>New Stock (Untouched):</strong> Added to the untouched reserve pool without assigning premature Bottle IDs. A Unique Bottle ID and cycle counter activate only when the bottle is first issued.
                </p>
              )}
              {newStock.type === 'IN' && newStock.stockOrigin === 'second_hand' && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 6 }}>
                  <Field label="Condition">
                    <select value={newStock.condition} onChange={(e) => setNewStock((p) => ({ ...p, condition: e.target.value }))}>
                      {BOTTLE_CONDITION_OPTIONS.map((opt) => (
                        <option value={opt.id} key={opt.id}>{opt.label}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Year Acquired / In-Service">
                    <input
                      type="number"
                      min="2015"
                      max={new Date().getFullYear()}
                      step="1"
                      value={newStock.acquiredYear}
                      onChange={(e) => setNewStock((p) => ({ ...p, acquiredYear: e.target.value }))}
                    />
                  </Field>
                  <Field label="Completed Cycle Count">
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={newStock.cycleCount}
                      onChange={(e) => setNewStock((p) => ({ ...p, cycleCount: e.target.value }))}
                    />
                  </Field>
                  <Field label="Expected Lifespan (Years)">
                    <input
                      type="number"
                      min="1"
                      max="15"
                      step="1"
                      value={newStock.lifespanYears}
                      onChange={(e) => setNewStock((p) => ({ ...p, lifespanYears: e.target.value }))}
                    />
                  </Field>
                  <div style={{ gridColumn: '1 / -1' }}>
                    <Field label="Station Rack / Location Tag">
                      <input
                        value={newStock.rackLabel}
                        placeholder="e.g., Station Rack A, Second-Hand Bay"
                        onChange={(e) => setNewStock((p) => ({ ...p, rackLabel: e.target.value }))}
                      />
                    </Field>
                  </div>
                </div>
              )}
              <Field label="Quantity">
                <input type="number" min="1" step="1" value={newStock.quantity} onChange={(e) => setNewStock((p) => ({ ...p, quantity: e.target.value }))} />
              </Field>
              <Field label="Reason (required)">
                <input value={newStock.reason} placeholder="Supplier delivery, returned second-hand jugs, inspection write-off..." onChange={(e) => { setNewStock((p) => ({ ...p, reason: e.target.value })); setStockError(''); }} />
              </Field>
              {stockError && <div className="mgmt-notice" role="alert">{stockError}</div>}
              <button type="button" className="mgmt-btn full" style={{ marginTop: 12 }} onClick={adjustStock}>Save Stock Movement</button>
          </div>
        </div>
      )}

      <ChangeBottleModal
        open={Boolean(loanChangeBottle)}
        order={loanChangeBottle?.order}
        currentBottleId={loanChangeBottle?.currentBottleId || ''}
        availableUnits={bottleUnitsSnapshot}
        actorName={displayName || (isOwner ? 'Owner / Admin' : 'Manager')}
        actorRole={isOwner ? 'owner' : 'manager'}
        onClose={() => setLoanChangeBottle(null)}
        onChanged={(res) => {
          setBottleUnitsSnapshot(loadLocalBottleUnits());
          setNotification(`Bottle changed on ${loanChangeBottle?.order?.id}: ${res.changeEntry.oldBottleId} → ${res.changeEntry.newBottleId} (${res.changeEntry.reason}).`);
          setLoanChangeBottle(null);
          if (!isDemo) syncFromBackend();
        }}
      />

      <UnifiedOrderDetailModal
        order={current}
        readOnly={isOwner}
        personnelOptions={employeesWithAvatars
          .filter((employee) => ['staff', 'delivery'].includes(String(employee.role || employee.primaryRole || '').toLowerCase())
            && (employee.active === true || String(employee.status || '').toLowerCase() === 'active'))
          .map((employee) => employee.fullName || employee.name)
          .filter(Boolean)}
        actorName={displayName || (isOwner ? 'Admin' : 'Manager')}
        actorRole={isOwner ? 'owner' : 'manager'}
        isDemo={isDemo}
        onClose={() => setSelected(null)}
        onSave={isOwner ? undefined : handleSaveOrderDetails}
        onMarkPaid={!isOwner && current && !isDigitalPaymentMethod(current.paymentMethod) ? async (order) => {
          try {
            await applyPayment(order);
          } catch (err) {
            setNotification(formatUserFacingSupabaseError(err, 'management-action'));
          }
        } : undefined}
        onVerifyDigitalPayment={applyPayment}
        onRecordPartialPayment={isOwner ? undefined : handleRecordPartialPayment}
        onCancelOrder={isOwner ? undefined : async (ord, reason, note) => {
          const actorLabel = displayName || 'Manager';
          const nowIso = new Date().toISOString();
          const mergedNotes = buildCancellationNote(ord.notes, reason, note, actorLabel);
          await changeOrder(ord.id, {
            status: 'Cancelled',
            actualCashCollected: 0,
            cancelReason: reason,
            cancelNote: note,
            cancelledBy: actorLabel,
            cancelledAt: nowIso,
            notes: mergedNotes
          });
          setSelected(null);
          setNotification(`Order ${ord.id} cancelled (${reason}).`);
        }}
        onOpenMap={setMapOrder}
        onBottleChanged={(ord, res) => {
          setNotification(`Bottle updated on ${getOrderRef(ord)}: ${formatShortBottleId(res.changeEntry.oldBottleId)} → ${formatShortBottleId(res.changeEntry.newBottleId)} (${res.changeEntry.reason}).`);
          if (!isDemo) syncFromBackend();
        }}
        onReviewVerification={async (ord, decision, reason) => {
          const res = await reviewFlaggedOrderVerification({
            order: ord,
            decision,
            reason,
            actorName: displayName || (isOwner ? 'Owner / Admin' : 'Manager'),
            actorRole: isOwner ? 'owner' : 'manager',
            isDemo,
            updateOrderFn: (id, patch) => managementDataAdapter.updateOrder(id, patch)
          });
          if (res.order) {
            setOrders((previous) => previous.map((item) => item.id === ord.id ? { ...item, ...res.order } : item));
          }
          if (!isDemo) await syncFromBackend();
          setNotification(
            decision === 'approve'
              ? `Approved ${formatOrderTitle(ord.customer, ord.id)} — released to operations queue.`
              : `Rejected ${formatOrderTitle(ord.customer, ord.id)} (${reason}).`
          );
          if (decision === 'reject') setSelected(null);
        }}
      />
      <DigitalReceiptModal
        order={receiptOrder}
        products={liveProducts}
        onClose={() => setReceiptOrder(null)}
      />
      <OrderLocationMapModal order={mapOrder} onClose={() => setMapOrder(null)} />
      <OrderChatDrawer
        order={chatOrder}
        senderRole={isOwner ? 'owner' : 'manager'}
        senderName={isOwner ? 'Owner / Admin' : 'Manager'}
        onClose={() => setChatOrder(null)}
        onRequestRedelivery={(ord) => {
          setChatOrder(null);
          reorderFromOrder(ord);
        }}
      />
    </div>
  );
}
