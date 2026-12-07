import { useEffect, useMemo, useState } from 'react';
import {
  FiHome, FiMonitor, FiClipboard, FiMenu, FiDroplet, FiTruck,
  FiPackage, FiCreditCard, FiBarChart2, FiUsers, FiPlus, FiMinus, FiArrowRight,
  FiCheckCircle, FiClock, FiX, FiAlertTriangle, FiActivity,
  FiEdit3, FiSave, FiLogOut, FiBell, FiChevronDown, FiChevronRight, FiChevronsLeft, FiChevronsRight, FiLayers, FiSliders, FiMapPin, FiFileText, FiSearch, FiMessageSquare, FiRefreshCcw, FiCalendar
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
  ASSET_LIFECYCLE_STATUSES,
  INITIAL_LENT_ASSETS,
  INITIAL_ORDERS,
  INITIAL_STOCK,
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
import ManagementHeaderActions from './ManagementHeaderActions.jsx';
import ManagementNotifications from './ManagementNotifications.jsx';
import { managementDataAdapter } from '../services/managementDataAdapter.js';
import { consumeLaunchTarget, shareReceipt, syncNativeWidget, triggerHaptic } from '../services/nativeBridge.js';
import OwnerOperations from './OwnerOperations.jsx';
import SalesReports from './SalesReports.jsx';
import ManagerSimplified from './ManagerSimplified.jsx';
import ManagerDeliveryVerification from './ManagerDeliveryVerification.jsx';
import BottleIdTracker from './BottleIdTracker.jsx';
import CustomerDirectory from './CustomerDirectory.jsx';
import AdminPaymentSettings from './AdminPaymentSettings.jsx';
import OfflineStatusBanner from '../components/OfflineStatusBanner.jsx';
import OrderLocationMapModal from '../components/OrderLocationMapModal.jsx';
import DigitalReceiptModal from '../components/DigitalReceiptModal.jsx';
import OrderMetaStrip from '../components/OrderMetaStrip.jsx';
import UnifiedOrderDetailModal from '../components/UnifiedOrderDetailModal.jsx';
import OrderChatDrawer from '../components/OrderChatDrawer.jsx';
import {
  HISTORY_PROCESS_FILTERS,
  buildCancellationNote,
  consolidateOrderHistory,
  getEffectiveOrderStatus,
  getOrderRef,
  getPaymentStatusBadge,
  getStaffInitials,
  isOrderCancelled,
  matchesHistoryProcessFilter,
  matchesOrderSearch,
  unifiedStatusToDbStatus
} from '../utils/orderStatusWorkflow.js';
import PaymentMethodSelector from '../components/PaymentMethodSelector.jsx';
import { PaymentMethodIcon, formatPaymentMethodLabel } from '../components/PaymentMethodIcons.jsx';
import ProductVisualBadge from '../components/ProductVisualBadge.jsx';
import { WATER_TYPE_OPTIONS, computeDefaultBottlePrice, inferWaterType } from '../data/officialProductCatalog.js';
import { isDigitalPaymentMethod } from '../services/paymentConfigService.js';
import './managementWeb.css';
import './desktopEnterprise.css';

const managerModules = [
  ['dashboard', 'Dashboard', FiHome],
  ['pos', 'POS', FiMonitor],
  ['queue', 'Operations Queue', FiClipboard],
  ['orders', 'Orders & History', FiClipboard],
  ['customers', 'Customers', FiUsers],
  ['collections', 'Trips & Pickups', FiTruck],
  ['verification', 'Order Verification', FiCheckCircle],
  ['remittance', 'Cash Remittance', PesoIcon],
  ['inventory', 'Inventory & Bottles', FiPackage],
  ['payments', 'Payments', FiCreditCard],
  ['reports', 'Sales Reports', FiBarChart2],
  ['staff', 'Staff Monitoring', FiUsers]
];

const SIDEBAR_MODULE_DESC = {
  dashboard: 'Daily operations overview',
  pos: 'Sales & order encoding (Walk-in / Phone)',
  queue: 'Refill, collection & delivery workflow',
  orders: 'Review, assign & confirm orders',
  customers: 'Customer profiles, history & borrowed bottles',
  collections: 'Trips, stops & bottle collections',
  verification: 'Verify delivery outcomes & proofs',
  remittance: 'Count & verify COD cash handovers',
  inventory: 'Bottle IDs, stock & Ayala dispensers',
  payments: 'Cash, GCash, BPI & BDO balances',
  'payment-settings': 'Admin QR codes & station payment accounts',
  reports: 'Revenue, expenses, net profit & PDF',
  staff: 'Staff workload & activity',
  employees: 'Three-role team directory',
  approvals: 'Electronic proofs & cash checks',
  settings: 'Operating schedule, rules & layout',
  audit: 'Administrative & activity history',
  products: 'Verified station pricing catalog'
};

const getSidebarGroups = (isOwner) => [
  {
    id: 'customer-mgmt',
    label: 'Customer Management',
    icon: FiUsers,
    items: [
      ['customers', 'Customers', FiUsers],
      ['payments', 'Payments', PesoIcon],
      ...(isOwner ? [['payment-settings', 'Payment Settings', FiCreditCard]] : [])
    ]
  },
  {
    id: 'operations',
    label: 'Operations & Fulfillment',
    icon: FiLayers,
    items: [
      ['pos', 'POS', FiMonitor],
      ['queue', 'Operations Queue', FiClipboard],
      ['orders', 'Orders & History', FiClipboard],
      ['collections', 'Trips & Pickups', FiTruck],
      ['inventory', 'Inventory & Bottles', FiPackage],
      ...(!isOwner ? [['verification', 'Order Verification', FiCheckCircle]] : [])
    ]
  },
  {
    id: 'finance',
    label: 'Finance & Reporting',
    icon: FiBarChart2,
    items: [
      ['reports', 'Sales Reports', FiBarChart2],
      ['remittance', 'Cash Remittance', PesoIcon],
      ...(isOwner ? [['approvals', 'Verification', FiCheckCircle]] : [])
    ]
  },
  {
    id: 'administration',
    label: 'Administration',
    icon: FiSliders,
    items: [
      ['staff', 'Staff Monitoring', FiUsers],
      ...(isOwner
        ? [
            ['employees', 'Employees & Access', FiUsers],
            ['products', 'Products & Services', FiPackage],
            ['settings', 'Business Settings', FiEdit3],
            ['audit', 'Audit Logs', FiActivity]
          ]
        : [])
    ]
  }
];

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

const blankAsset = () => ({
  assetType: 'Water Dispenser',
  model: 'Hot & Cold Floor Dispenser',
  customer: '',
  gallonLabel: '',
  quantity: 1,
  status: 'With Customer',
  notes: ''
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

export default function ManagementWeb({ role = 'manager', session, onLogout }) {
  const isOwner = role === 'owner';
  const isManager = !isOwner;
  const isDemo = Boolean(managementDataAdapter.isDemo);
  const currentUserId = session?.userId || '';
  const initialDemo = null;

  const [page, setPage] = useState('dashboard');
  const [openGroups, setOpenGroups] = useState({
    'customer-mgmt': true,
    operations: true,
    finance: true,
    administration: true
  });
  const sidebarGroups = useMemo(() => getSidebarGroups(isOwner), [isOwner]);
  const sidebar = useSidebarLayout('aquabest-mgmt-sidebar-v1');
  const toggleSidebarGroup = (groupId) =>
    setOpenGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  const [orders, setOrders] = useState(() => (initialDemo ? initialDemo.orders : INITIAL_ORDERS));
  const [trips, setTripsState] = useState(() => (initialDemo ? initialDemo.trips : []));
  const [stock, setStock] = useState(() => (initialDemo ? initialDemo.stock : INITIAL_STOCK));
  const [lentAssets, setLentAssets] = useState(() => (initialDemo ? initialDemo.lentAssets : INITIAL_LENT_ASSETS));
  const [supplies, setSupplies] = useState(() => (initialDemo ? initialDemo.supplies : []));
  const [expenses, setExpenses] = useState(() => (initialDemo ? initialDemo.expenses : []));
  const [stockLog, setStockLog] = useState(() => (initialDemo ? initialDemo.stockLog : []));
  const [containerMovements, setContainerMovements] = useState(() => (initialDemo ? initialDemo.containerMovements : []));
  const [employees, setEmployees] = useState(() => (initialDemo ? initialDemo.employees : []));
  const [customers, setCustomers] = useState([]);
  const [stockError, setStockError] = useState('');
  const [sale, setSale] = useState(initialSale);
  const [posWaterFilter, setPosWaterFilter] = useState('All');
  const [filter, setFilter] = useState('All');
  const [orderProcessFilter, setOrderProcessFilter] = useState('All');
  const [orderDateFilter, setOrderDateFilter] = useState('all');
  const [orderSearch, setOrderSearch] = useState('');
  const [selected, setSelected] = useState(null);
  const [notification, setNotification] = useState('');
  const [newStock, setNewStock] = useState({ id: 'purified_round5', type: 'IN', quantity: 1, reason: '' });
  const [stockOpen, setStockOpen] = useState(false);
  const [assetOpen, setAssetOpen] = useState(false);
  const [assetDraft, setAssetDraft] = useState(blankAsset);
  const [assetError, setAssetError] = useState('');
  const [backendStatus, setBackendStatus] = useState(isDemo ? 'demo' : 'checking');
  const [backendError, setBackendError] = useState('');
  const [savingSale, setSavingSale] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [readNoticeIds, setReadNoticeIds] = useState(() => readScopedArray(`${MGMT_ACTIVITY_NOTICES_KEY}:read`, currentUserId));
  const [activityNotices, setActivityNotices] = useState(() => loadActivityNotices(currentUserId));
  const [rolloverAlerts, setRolloverAlerts] = useState(() => loadRolloverAlerts());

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
    if (Array.isArray(ws.stock) && ws.stock.length) setStock(ws.stock);
    if (Array.isArray(ws.lentAssets)) setLentAssets(ws.lentAssets);
    setStockLog(ws.stockLog || []);
    setContainerMovements(ws.containerMovements || []);
    if (Array.isArray(ws.trips) && ws.trips.length) setTripsState(ws.trips);
    if (Array.isArray(ws.employees)) setEmployees(ws.employees);
    if (Array.isArray(ws.customers)) setCustomers(ws.customers);
    if (Array.isArray(ws.supplies)) setSupplies(ws.supplies);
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
      const ws = await managementDataAdapter.loadWorkspace();
      applyWorkspace(ws);
      const nextStatus = ws.backendStatus || 'online';
      setBackendStatus(nextStatus);
      setBackendError(ws.backendError || '');
      return nextStatus === 'online';
    } catch (err) {
      setBackendStatus('offline');
      setBackendError(err?.message || 'Supabase request failed.');
      return false;
    }
  };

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
    const pollId = !isDemo
      ? setInterval(() => {
          if (document.visibilityState === 'visible') syncFromBackend();
        }, 5000)
      : null;
    return () => {
      window.removeEventListener('focus', onSync);
      window.removeEventListener('storage', onSync);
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
    setAssetOpen(false);
    setNotifOpen(false);
    window.scrollTo(0, 0);
  };
  const logout = () => {
    setSelected(null);
    setStockOpen(false);
    setAssetOpen(false);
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
  const selectedQty = Object.values(sale.quantities).reduce((a, b) => a + (Number(b) || 0), 0);
  const selectedSubtotal = useMemo(
    () =>
      liveProducts.reduce(
        (s, p) => s + (Number(sale.quantities[p.id]) || 0) * getDynamicUnitPrice(p.id, sale.ownership, saleArrangement, liveProducts),
        0
      ),
    [sale.quantities, sale.ownership, saleArrangement, liveProducts]
  );
  const saleDeliveryFee = !needsSaleDeliveryFields ? 0 : Math.max(0, Number(sale.deliveryFee) || 0);
  const selectedTotal = selectedSubtotal + (selectedQty > 0 ? saleDeliveryFee : 0);

  const setSaleProp = (key, val) => setSale((p) => ({ ...p, [key]: val }));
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
        customer: sale.customer.trim() || (isWalkInSale ? 'Walk-in Customer' : 'Station Customer'),
        phone: String(sale.phone || '').trim(),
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
        items: Object.entries(sale.quantities)
          .filter(([, q]) => q > 0)
          .map(([sizeId, quantity]) => ({
            sizeId,
            quantity,
            unitPrice: getDynamicUnitPrice(sizeId, sale.ownership, saleArrangement, liveProducts)
          }))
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
          ? 'Operations Queue — Pending Refill (Deliver Later)'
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
      setNotification('Failed to save order: ' + err.message);
    } finally {
      setSavingSale(false);
    }
  };

  const changeOrder = async (id, patch) => {
    try {
      const res = await managementDataAdapter.updateOrder(id, patch);
      if (isDemo && res.workspace) applyWorkspace(res.workspace);
      else await syncFromBackend();
    } catch (err) {
      setNotification('Failed to update order: ' + err.message);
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
    const patch = { status: dbStatus, assigned: nextAssigned };
    if (workflowType === 'collect_return' && unifiedStatus !== 'For Pickup' && !(Number(order.actualEmptiesCollected) > 0)) {
      patch.actualEmptiesCollected = (order.items || []).reduce((n, it) => n + (Number(it.quantity) || 0), 0) || 1;
    }
    await changeOrder(order.id, patch);
    managementDataAdapter.recordAuditEvent?.({
      category: 'Operations',
      action: 'order_updated',
      entityType: 'order',
      entityId: order.id,
      description: `Updated ${formatOrderTitle(order.customer, order.id)} to ${unifiedStatus} · Assigned: ${nextAssigned}`,
      actorName: isOwner ? 'Owner / Super Admin' : 'Manager',
      actorRole: isOwner ? 'owner' : 'manager'
    });
    setSelected(null);
    pushActivityNotice({
      title: `Order ${order.id} updated`,
      description: `${formatOrderTitle(order.customer, order.id)} → ${unifiedStatus} · Assigned: ${nextAssigned}`,
      target: 'queue',
      iconKind: unifiedStatus === 'Delivered' || unifiedStatus === 'Picked Up' || unifiedStatus === 'Completed' ? 'completed' : 'order',
      entityId: order.id
    });
    setNotification(`Order ${order.id} updated to ${unifiedStatus} (${nextAssigned}).`);
  };

  const applyPayment = async (order = current) => {
    if (!order) return;
    await changeOrder(order.id, { paymentStatus: 'Paid' });
    managementDataAdapter.recordAuditEvent?.({
      category: 'Payments',
      action: 'payment_marked_paid',
      entityType: 'order',
      entityId: order.id,
      description: `Marked payment Paid for ${formatOrderTitle(order.customer, order.id)} (${formatMoney(order.amount)})`,
      actorName: isOwner ? 'Owner / Super Admin' : 'Manager',
      actorRole: isOwner ? 'owner' : 'manager'
    });
    setSelected(null);
    setNotification(`Payment marked Paid for ${order.id}.`);
  };

  const adjustStock = async () => {
    const n = Number(newStock.quantity);
    const item = stock.find((s) => s.id === newStock.id);
    const reason = newStock.reason.trim();
    if (!Number.isInteger(n) || n < 1) {
      setStockError('Enter a valid positive whole number.');
      return;
    }
    if (!reason) {
      setStockError('Reason is required.');
      return;
    }
    if (newStock.type === 'OUT' && n > (item?.quantity || 0)) {
      setStockError('Insufficient bottle stock.');
      return;
    }
    try {
      const res = await managementDataAdapter.recordInventoryMovement({ productId: newStock.id, type: newStock.type, quantity: n, reason });
      if (isDemo && res.workspace) applyWorkspace(res.workspace);
      else await syncFromBackend();
      setNotification(`Stock ${newStock.type} (${n}) saved.`);
      setStockOpen(false);
      setStockError('');
      setNewStock({ id: 'purified_round5', type: 'IN', quantity: 1, reason: '' });
    } catch (err) {
      setStockError(err.message);
    }
  };

  const saveLentAsset = async () => {
    if (!assetDraft.customer.trim()) {
      setAssetError('Customer or commercial account name is required.');
      return;
    }
    const qtyVal = Number(assetDraft.quantity);
    if (!Number.isInteger(qtyVal) || qtyVal < 1) {
      setAssetError('Quantity must be a positive whole number.');
      return;
    }
    try {
      const res = await managementDataAdapter.createLentAsset({
        ...assetDraft,
        customer: assetDraft.customer.trim(),
        gallonLabel: assetDraft.gallonLabel.trim(),
        quantity: qtyVal
      });
      if (isDemo && res.workspace) applyWorkspace(res.workspace);
      else await syncFromBackend();
      setNotification(`Tracked ${qtyVal} × ${assetDraft.assetType} for ${assetDraft.customer.trim()}.`);
      setAssetOpen(false);
      setAssetError('');
      setAssetDraft(blankAsset());
    } catch (err) {
      setAssetError(err.message);
    }
  };

  const updateLentAssetStatus = async (id, nextAssetStatus) => {
    try {
      const res = await managementDataAdapter.updateLentAsset(id, { status: nextAssetStatus });
      if (isDemo && res.workspace) applyWorkspace(res.workspace);
      else await syncFromBackend();
      setNotification(`Asset ${id} status updated to ${nextAssetStatus}.`);
    } catch (err) {
      setNotification('Failed to update asset status: ' + err.message);
    }
  };

  const handleAcknowledgeRemittance = (tripId, decision) => {
    setTrips((prev) => prev.map((t) => (t.id === tripId ? { ...t, remittance: decision } : t)));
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
        const orderDateKey = String(o.date || o.business_date || String(o.created_at || o.createdAt || '').slice(0, 10)).slice(0, 10);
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
        return (
          matchesDate &&
          matchesStatus &&
          matchesHistoryProcessFilter(o, orderProcessFilter) &&
          matchesOrderSearch(o, orderSearch)
        );
      }),
    [consolidatedOrders, filter, orderDateFilter, orderProcessFilter, orderSearch]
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
          target: isOwner ? 'approvals' : 'payments',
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
  }, [activityNotices, rolloverAlerts, orders, stock, readNoticeIds, isOwner, currentUserId]);

  const unreadAlertsCount = popupNotices.filter((n) => !n.read).length;
  const bottomNavVisible = useSmartScrollNav(Boolean(current || stockOpen || assetOpen || notifOpen), page);

  return (
    <div className="mgmt">
      <header className="mgmt-header">
        <div className="mgmt-header-inner">
          <button type="button" className="mgmt-brand mgmt-brand-button" aria-label="AquaBest — Go to Dashboard" onClick={() => go('dashboard')}>
            <img src={logo} alt="AquaBest" />
            <span className="mgmt-brand-label">
              <small>Milan Residenze Station</small>
              <strong style={{ fontSize: 12 }}>{isOwner ? 'Owner / Admin' : 'Manager'}</strong>
            </span>
          </button>
          <div className="mgmt-header-end">
            <ManagementHeaderActions
              name={isOwner ? 'Owner / Admin' : 'Manager'}
              roleLabel={isOwner ? 'Owner / Admin' : 'Manager'}
              unreadCount={unreadAlertsCount}
              notices={popupNotices}
              popupOpen={notifOpen}
              onTogglePopup={() => setNotifOpen((v) => !v)}
              onClosePopup={() => setNotifOpen(false)}
              onNavigate={go}
              onMarkRead={(id) => setReadNoticeIds((prev) => (prev.includes(id) ? prev : [...prev, id]))}
              onMarkAllRead={() => setReadNoticeIds((prev) => [...new Set([...prev, ...popupNotices.map((n) => n.id)])])}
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
              const hasActiveChild = group.items.some(
                ([id]) =>
                  page === id ||
                  (id === 'settings' && (page === 'customize-dashboard' || page === 'dashboard-settings'))
              );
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
                        const isItemActive =
                          page === id ||
                          (id === 'settings' && (page === 'customize-dashboard' || page === 'dashboard-settings'));
                        return (
                          <button
                            type="button"
                            key={id}
                            className={'mgmt-sidebtn mgmt-sidebtn-sub ' + (isItemActive ? 'active' : '')}
                            onClick={() => go(id)}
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
            onOnlineChange={(isOnline) => setBackendStatus(isOnline ? (isDemo ? 'demo' : 'online') : 'offline')}
            onReconnectSync={async () => {
              const res = await managementDataAdapter.flushOutbox();
              await syncFromBackend();
              return res;
            }}
            compact
          />
          {!isDemo && (backendStatus === 'offline' || backendStatus === 'degraded' || backendError) && (
            <div className="mgmt-notice" role="alert">
              <span>
                {backendStatus === 'degraded' ? 'Supabase partial schema/RLS warning: ' : 'Supabase backend error: '}
                {backendError || 'Could not reach AquaBest Supabase BaaS.'}
              </span>
              <button type="button" className="mgmt-link" onClick={syncFromBackend}>Retry</button>
            </div>
          )}

          {((isManager && ['dashboard', 'queue', 'collections', 'staff', 'remittance'].includes(page)) ||
            (isOwner && ['queue', 'collections', 'staff', 'remittance'].includes(page))) && (
            <ManagerSimplified
              page={page}
              go={go}
              orders={orders}
              trips={trips}
              employees={employees}
              isOwner={isOwner}
              onOpenOrder={openOrder}
              onChangeOrder={changeOrder}
              onFinishManagerRefill={finishManagerRefill}
              onAcknowledgeRemittance={handleAcknowledgeRemittance}
              onRecordBottleReturnStockIn={handleRecordBottleReturnStockIn}
              onReorderToPos={reorderFromOrder}
              onNotice={setNotification}
            />
          )}

          {isManager && page === 'verification' && (
            <ManagerDeliveryVerification managerOrders={orders} onNotice={setNotification} />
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
              employees={employees}
              onMessage={setNotification}
              onOpenOrder={openOrder}
              expenses={expenses}
              setExpenses={setExpenses}
              isDemoMode={isDemo}
              onResetDemoData={handleResetDemoData}
            />
          )}

          {page === 'customers' && (
            <CustomerDirectory
              customers={customers}
              orders={orders}
              lentAssets={lentAssets}
              actorName={isOwner ? 'Owner / Admin' : 'Manager'}
              onRecordBottleReturnStockIn={handleRecordBottleReturnStockIn}
              onNotice={setNotification}
            />
          )}

          {page === 'pos' && (
            <>
              <Heading
                kicker="Sales & Order Encoding Module"
                title="New POS Sale"
                subtitle="Instant counter sales complete immediately; counter drop-offs for later delivery and phone/Messenger orders enter the fulfillment queue."
              />
              {lastPosOrder && (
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
                    <Field label="Customer Phone">
                      <input value={sale.phone || ''} onChange={(e) => setSaleProp('phone', e.target.value)} placeholder="09XXXXXXXXX" />
                    </Field>
                  )}
                  {needsSaleDeliveryFields && (
                    <Field label={isCounterDropoffDelivery ? 'Delivery Address (required)' : 'Delivery Address'}>
                      <input value={sale.address || ''} onChange={(e) => setSaleProp('address', e.target.value)} placeholder="Tower/Unit, Milan Residenze / Trees Residences / Subdivision" />
                    </Field>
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
                  {needsSaleDeliveryFields && (
                    <Field label="Optional Delivery Fee (₱ · Distant Subdivision)">
                      <input type="number" min="0" step="5" value={sale.deliveryFee} onChange={(e) => setSaleProp('deliveryFee', Math.max(0, Number(e.target.value) || 0))} />
                    </Field>
                  )}
                </div>
                {isWalkInSale ? (
                  <div className="walkin-instant-pill" role="status">
                    <FiCheckCircle aria-hidden="true" />
                    <span><strong>Instant Counter Sale:</strong> Completes immediately (skips Pending Refill queue) and updates Sales &amp; Stock live. Leaving a bottle for later delivery? Select <em>Leave Container at Counter → Deliver Later</em> above.</span>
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
              </div>

              {(sale.ownership === 'lent' || sale.ownership === 'sold') && (
                <div className="mgmt-notice" style={{ marginTop: 12 }}>
                  {sale.ownership === 'lent'
                    ? 'Store-Owned Lent bottles automatically deduct available stock and create a With Customer lent asset tracker.'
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
                    return (
                      <div key={p.id}>
                        <span>{p.name} · {p.containerType || p.shape} × {sale.quantities[p.id]}</span>
                        <b className="tnum">{formatMoney(sale.quantities[p.id] * unitPrice)}</b>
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

          {page === 'orders' && (
            <>
              <Heading kicker="Centralized order register" title="Orders &amp; History" subtitle="Compact order register with date, status, and process filters. Open any row to view full details, delivery map, and offline digital receipt." />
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
                <div className="ab-trips-date-controls">
                  <button
                    type="button"
                    className={'ab-table-btn' + (orderDateFilter === 'all' ? ' primary' : '')}
                    onClick={() => setOrderDateFilter('all')}
                  >
                    All Dates
                  </button>
                  <button
                    type="button"
                    className={'ab-table-btn' + (orderDateFilter === today() ? ' primary' : '')}
                    onClick={() => setOrderDateFilter(today())}
                  >
                    <FiCalendar size={13} aria-hidden="true" /> Today
                  </button>
                  <input
                    type="date"
                    aria-label="Filter orders by date"
                    value={orderDateFilter === 'all' ? '' : orderDateFilter}
                    onChange={(e) => setOrderDateFilter(e.target.value || 'all')}
                  />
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
                                  <span className="ab-avatar-badge sm" aria-hidden="true">{getStaffInitials(o.customer || 'WK')}</span>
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
                                  <button type="button" className="ab-table-btn" onClick={() => setChatOrder(o)} title="Order chat" aria-label={`Chat for ${getOrderRef(o)}`}>
                                    <FiMessageSquare size={13} aria-hidden="true" />
                                  </button>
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
                          {!isHistoryOrder && (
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
              <Heading kicker="Stock & lent asset control" title="Inventory, Lent Gallons &amp; Dispensers" subtitle="Track container stock, borrowed gallons, and Ayala commercial water dispensers." />
              <div className="mgmt-stats">
                <Stat label="Available Bottles" value={stock.reduce((a, s) => a + s.quantity, 0)} Icon={FiPackage} />
                <Stat label="Low Stock Alerts" value={stock.filter((s) => s.quantity < s.minimum).length} Icon={FiAlertTriangle} />
                <Stat label="Lent Assets Active" value={lentAssets.filter((a) => a.status === 'With Customer').reduce((n, a) => n + (Number(a.quantity) || 0), 0)} Icon={FiDroplet} />
              </div>

              <Section title="Station Container Stock" />
              {stock.map((s) => {
                const prod = resolveProduct(s.id);
                return (
                  <div className="mgmt-card mgmt-order" key={s.id}>
                    <div className="mgmt-order-head">
                      <strong>{prod ? `${prod.label} · ${prod.shape}` : s.label || s.id}</strong>
                      <Pill>{s.quantity < s.minimum ? 'Low Stock' : 'Available'}</Pill>
                    </div>
                    <p className="tnum">On Hand: <strong>{s.quantity}</strong> · Minimum: {s.minimum}{s.openingQuantity !== undefined ? ` · Sep 1 Opening: ${s.openingQuantity}` : ''}</p>
                  </div>
                );
              })}

              <div className="owner-actions" style={{ marginBottom: 14 }}>
                <button type="button" className="mgmt-btn" onClick={() => { setStockError(''); setStockOpen(true); }}><FiPlus /> Record Stock IN / OUT</button>
                <button type="button" className="mgmt-btn secondary" onClick={() => { setAssetError(''); setAssetDraft(blankAsset()); setAssetOpen(true); }}><FiPlus /> Assign Lent Gallon / Dispenser</button>
              </div>

              <BottleIdTracker onNotice={setNotification} />

              <Section title="Lent Gallons &amp; Ayala Commercial Dispensers" />
              {lentAssets.map((a) => (
                <article className="mgmt-card mgmt-order" key={a.id}>
                  <div className="mgmt-order-head">
                    <strong className="ab-order-title" title={`${a.assetType} · ${a.customer}`}>
                      {a.assetType} · {a.customer}
                    </strong>
                    <Pill>{a.status}</Pill>
                  </div>
                  {a.gallonLabel && (
                    <div className="gallon-tag-row">
                      <span className="gallon-tag">{a.gallonLabel}</span>
                    </div>
                  )}
                  <p>{a.model} · Qty: <strong className="tnum">{a.quantity}</strong> · Updated {a.updatedAt || 'Today'}</p>
                  {a.notes && <p className="mgmt-sub">{a.notes}</p>}
                  <div className="mgmt-order-actions" style={{ marginTop: 8 }}>
                    <label className="mgmt-sub" htmlFor={`asset-status-${a.id}`}>Lifecycle Status</label>
                    <select
                      id={`asset-status-${a.id}`}
                      aria-label={`Status for ${a.customer} ${a.assetType}`}
                      value={a.status}
                      onChange={(e) => updateLentAssetStatus(a.id, e.target.value)}
                      style={{ maxWidth: 200 }}
                    >
                      {ASSET_LIFECYCLE_STATUSES.map((st) => <option key={st} value={st}>{st}</option>)}
                    </select>
                  </div>
                </article>
              ))}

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
                    const prod = resolveProduct(m.productId);
                    return (
                      <div className="mgmt-row" key={m.id}>
                        <div>
                          <div className="mgmt-row-title">{m.automatic ? 'Automatic' : 'Manual'} {m.type} · {prod ? `${prod.label} (${prod.shape})` : m.productId}</div>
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
                kicker="Owner / Super Admin"
                title="Payment Settings"
                subtitle="Manage official AquaBest QR images and account details for Cash, GCash, BPI, and BDO."
              />
              <AdminPaymentSettings
                isOwner={isOwner}
                actorName="Owner / Super Admin"
                onNotify={setNotification}
              />
            </>
          )}

          {page === 'payments' && (
            <>
              <Heading kicker="Multi-channel collections" title="Payments" subtitle="Track Cash, GCash, BPI, and BDO collections separately from fulfillment." />
              <div className="mgmt-stats">
                <Stat label="Paid Total" value={formatMoney(revenue)} Icon={PesoIcon} />
                <Stat label="Outstanding" value={formatMoney(unpaid)} Icon={FiClock} />
              </div>
              {orders.slice(0, 50).map((o) => (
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
                  <p className="tnum" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <PaymentMethodIcon method={o.paymentMethod || 'Cash'} size={17} />
                    <span>{o.source} · {formatPaymentMethodLabel(o.paymentMethod || 'Cash')} · {formatMoney(o.amount)}</span>
                  </p>
                  {o.paymentStatus !== 'Paid' && o.status !== 'Cancelled' && (
                    <button type="button" className="mgmt-btn secondary" onClick={() => openOrder(o)}>Review Payment <FiCreditCard /></button>
                  )}
                </div>
              ))}
            </>
          )}

          {!isOwner && page === 'reports' && (
            <SalesReports orders={orders} expenses={expenses} setExpenses={setExpenses} onNotice={setNotification} />
          )}

          {page === 'notifications' && (
            <ManagementNotifications
              isStaff={false}
              isOwner={isOwner}
              currentUserId={currentUserId}
              orders={orders}
              stock={stock}
              rolloverAlerts={rolloverAlerts}
              onNavigate={go}
            />
          )}

          {isManager && page === 'more' && (
            <>
              <Heading kicker="Manager access" title="More Modules" subtitle="Open another operational workspace." />
              <div className="mgmt-more">
                {managerModules
                  .filter(([id]) => !['dashboard', 'pos', 'queue'].includes(id))
                  .map(([id, label, Icon]) => (
                    <button type="button" key={id} onClick={() => go(id)}>
                      <Icon />
                      <strong>{label}</strong>
                      <small>
                        {({
                          orders: 'Order queue & customer confirmations',
                          customers: 'Customer profiles, history & borrowed bottles',
                          verification: 'Review delivery outcomes & proofs',
                          collections: 'Trips, stops & collected gallons',
                          remittance: 'Verify COD cash handovers',
                          inventory: 'Unique Bottle IDs, stock & dispensers',
                          payments: 'Cash, GCash, BPI & BDO balances',
                          reports: 'Sales, expenses, net profit & PDF',
                          staff: 'Personnel workload & history'
                        })[id]}
                      </small>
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
          ? [['dashboard', 'Home', FiHome], ['reports', 'Reports', FiBarChart2], ['employees', 'Employees', FiUsers], ['more', 'More', FiMenu]]
          : [['dashboard', 'Home', FiHome], ['pos', 'POS', FiMonitor], ['queue', 'Queue', FiClipboard], ['more', 'More', FiMenu]]
        ).map(([id, label, Icon]) => (
          <button
            type="button"
            key={id}
            className={page === id || (id === 'more' && !['dashboard', 'pos', 'queue', ...(isOwner ? ['reports', 'employees'] : [])].includes(page)) ? 'active' : ''}
            onClick={() => go(id)}
          >
            <Icon />
            {label}
          </button>
        ))}
      </nav>

      {(stockOpen || assetOpen) && (
        <div className="mgmt-drawer" role="presentation" onClick={() => { setStockOpen(false); setAssetOpen(false); }}>
          <div className="mgmt-sheet" role="dialog" aria-modal="true" aria-label={stockOpen ? 'Stock movement' : 'Assign lent asset'} onClick={(e) => e.stopPropagation()}>
            <div className="mgmt-sheet-head">
              <h2>{stockOpen ? 'Record Stock Movement' : 'Assign Lent Gallon / Dispenser'}</h2>
              <button type="button" className="mgmt-icobtn" aria-label="Close" onClick={() => { setStockOpen(false); setAssetOpen(false); }}><FiX /></button>
            </div>
            {stockOpen ? (
              <>
                <Field label="Container Product">
                  <select value={newStock.id} onChange={(e) => setNewStock((p) => ({ ...p, id: e.target.value }))}>
                    {(liveProducts.length ? liveProducts : AQUABEST_PRODUCTS).map((p) => (
                      <option value={p.id} key={p.id}>{p.name || p.label} · {p.containerType || p.shape}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Movement Type">
                  <select value={newStock.type} onChange={(e) => setNewStock((p) => ({ ...p, type: e.target.value }))}>
                    <option value="IN">IN (Restock / Return)</option>
                    <option value="OUT">OUT (Write-off / Issue)</option>
                  </select>
                </Field>
                <Field label="Quantity">
                  <input type="number" min="1" step="1" value={newStock.quantity} onChange={(e) => setNewStock((p) => ({ ...p, quantity: e.target.value }))} />
                </Field>
                <Field label="Reason (required)">
                  <input value={newStock.reason} placeholder="Supplier restock, damaged bottle, customer return..." onChange={(e) => { setNewStock((p) => ({ ...p, reason: e.target.value })); setStockError(''); }} />
                </Field>
                {stockError && <div className="mgmt-notice" role="alert">{stockError}</div>}
                <button type="button" className="mgmt-btn full" style={{ marginTop: 12 }} onClick={adjustStock}>Save Stock Movement</button>
              </>
            ) : (
              <>
                <Field label="Asset Type">
                  <select value={assetDraft.assetType} onChange={(e) => setAssetDraft((p) => ({ ...p, assetType: e.target.value }))}>
                    <option value="Water Dispenser">Water Dispenser (Ayala / Commercial)</option>
                    <option value="Store-Owned Gallon">Store-Owned Gallon (Lent)</option>
                  </select>
                </Field>
                <Field label="Model / Container Spec">
                  <input value={assetDraft.model} onChange={(e) => setAssetDraft((p) => ({ ...p, model: e.target.value }))} placeholder="e.g. Hot & Cold Floor Dispenser or 5-Gallon Round" />
                </Field>
                <Field label="Customer / Commercial Account">
                  <input value={assetDraft.customer} onChange={(e) => { setAssetDraft((p) => ({ ...p, customer: e.target.value })); setAssetError(''); }} placeholder="e.g. Ayala Fairview — BDO Branch" />
                </Field>
                <Field label="Gallon / Asset Label">
                  <input value={assetDraft.gallonLabel} onChange={(e) => setAssetDraft((p) => ({ ...p, gallonLabel: e.target.value }))} placeholder="e.g. Ayala — BDO or T9-111" />
                </Field>
                <Field label="Quantity">
                  <input type="number" min="1" step="1" value={assetDraft.quantity} onChange={(e) => setAssetDraft((p) => ({ ...p, quantity: e.target.value }))} />
                </Field>
                <Field label="Initial Lifecycle Status">
                  <select value={assetDraft.status} onChange={(e) => setAssetDraft((p) => ({ ...p, status: e.target.value }))}>
                    {ASSET_LIFECYCLE_STATUSES.map((st) => <option key={st} value={st}>{st}</option>)}
                  </select>
                </Field>
                <Field label="Notes">
                  <input value={assetDraft.notes} onChange={(e) => setAssetDraft((p) => ({ ...p, notes: e.target.value }))} placeholder="Optional deployment or condition notes" />
                </Field>
                {assetError && <div className="mgmt-notice" role="alert">{assetError}</div>}
                <button type="button" className="mgmt-btn full" style={{ marginTop: 12 }} onClick={saveLentAsset}>Save Lent Asset Record</button>
              </>
            )}
          </div>
        </div>
      )}

      <UnifiedOrderDetailModal
        order={current}
        personnelOptions={['Unassigned', 'Station Counter', 'Manager', 'Super Admin', ...employees.map((e) => e.name || e.fullName).filter(Boolean)]}
        onClose={() => setSelected(null)}
        onSave={handleSaveOrderDetails}
        onMarkPaid={applyPayment}
        onCancelOrder={async (ord, reason, note) => {
          const actorLabel = isOwner ? 'Owner / Admin' : 'Manager';
          const nowIso = new Date().toISOString();
          const mergedNotes = buildCancellationNote(ord.notes, reason, note, actorLabel);
          await changeOrder(ord.id, {
            status: 'Cancelled',
            actualCashCollected: 0,
            cancelReason: reason,
            cancelledBy: actorLabel,
            cancelledAt: nowIso,
            notes: mergedNotes
          });
          setSelected(null);
          setNotification(`Order ${ord.id} cancelled (${reason}).`);
        }}
        onOpenMap={setMapOrder}
        onViewReceipt={setReceiptOrder}
        onShareReceipt={async (ord, summaryText) => {
          const shared = await shareReceipt(ord, summaryText);
          setNotification(shared ? `Receipt shared / copied for ${formatOrderTitle(ord.customer, ord.id)}.` : 'Receipt ready.');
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
