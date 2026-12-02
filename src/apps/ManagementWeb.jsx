import { useEffect, useMemo, useState } from 'react';
import {
  FiHome, FiMonitor, FiClipboard, FiMenu, FiDroplet, FiTruck,
  FiPackage, FiCreditCard, FiBarChart2, FiUsers, FiPlus, FiMinus, FiArrowRight,
  FiCheckCircle, FiClock, FiX, FiAlertTriangle, FiActivity,
  FiEdit3, FiSave, FiLogOut, FiBell, FiShare2, FiChevronDown, FiChevronRight, FiLayers, FiSliders, FiMapPin
} from 'react-icons/fi';
import PesoIcon from '../components/PesoIcon.jsx';
import logo from '../assets/AquaBest logo.png';
import { BOTTLE_OWNERSHIP_CHOICES, bottleOptions, getUnitPrice } from './Component_Customer/orderData.js';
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
import ManagementHeaderActions from './ManagementHeaderActions.jsx';
import ManagementNotifications from './ManagementNotifications.jsx';
import { managementDataAdapter, loadDemoWorkspace } from '../services/managementDataAdapter.js';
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
import PaymentMethodSelector from '../components/PaymentMethodSelector.jsx';
import { PaymentMethodIcon, formatPaymentMethodLabel } from '../components/PaymentMethodIcons.jsx';
import { isDigitalPaymentMethod } from '../services/paymentConfigService.js';
import './managementWeb.css';

const managerModules = [
  ['dashboard', 'Dashboard', FiHome],
  ['pos', 'POS', FiMonitor],
  ['queue', 'Operations Queue', FiClipboard],
  ['orders', 'Orders', FiClipboard],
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
      ['orders', 'Orders', FiClipboard],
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

const stages = ['Pending Confirmation', 'Confirmed', 'Preparing', 'Ready', 'Out for Delivery', 'Delivered', 'Completed'];

const initialSale = () => ({
  source: 'Walk-in',
  customer: '',
  gallonLabel: '',
  ownership: 'own',
  service: 'Walk-in',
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
  notes: ''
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

const statusKind = (s) => (['Completed', 'Paid', 'Delivered', 'Ready', 'Available', 'Returned'].includes(s) ? 'ok' : ['Pending Confirmation', 'Unpaid', 'Waiting', 'Damaged', 'Lost', 'Low Stock'].includes(s) ? 'warn' : '');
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

export default function ManagementWeb({ role = 'manager', onLogout }) {
  const isOwner = role === 'owner';
  const isManager = !isOwner;
  const isDemo = managementDataAdapter.isDemo;
  const initialDemo = useMemo(() => (isDemo ? loadDemoWorkspace() : null), [isDemo]);

  const [page, setPage] = useState('dashboard');
  const [openGroups, setOpenGroups] = useState({
    'customer-mgmt': true,
    operations: true,
    finance: true,
    administration: true
  });
  const sidebarGroups = useMemo(() => getSidebarGroups(isOwner), [isOwner]);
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
  const [stockError, setStockError] = useState('');
  const [sale, setSale] = useState(initialSale);
  const [filter, setFilter] = useState('All');
  const [selected, setSelected] = useState(null);
  const [assigned, setAssigned] = useState('Unassigned');
  const [nextStatus, setNextStatus] = useState('');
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
  const [readNoticeIds, setReadNoticeIds] = useState([]);
  const [mapOrder, setMapOrder] = useState(null);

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

  const isWalkInSale = sale.source === 'Walk-in';
  const saleArrangement = sale.ownership === 'sold' ? 'purchase' : sale.ownership === 'lent' ? 'returnable' : 'refill';
  const selectedQty = Object.values(sale.quantities).reduce((a, b) => a + (Number(b) || 0), 0);
  const selectedSubtotal = useMemo(
    () =>
      bottleOptions.reduce(
        (s, p) => s + (Number(sale.quantities[p.id]) || 0) * getUnitPrice(p.id, sale.ownership, saleArrangement),
        0
      ),
    [sale.quantities, sale.ownership, saleArrangement]
  );
  const saleDeliveryFee = isWalkInSale || sale.service === 'Drop-off for Later Pickup' ? 0 : Math.max(0, Number(sale.deliveryFee) || 0);
  const selectedTotal = selectedSubtotal + (selectedQty > 0 ? saleDeliveryFee : 0);

  const setSaleProp = (key, val) => setSale((p) => ({ ...p, [key]: val }));
  const handleSaleSourceChange = (nextSource) => {
    setSale((prev) => ({
      ...prev,
      source: nextSource,
      service: nextSource === 'Walk-in' ? 'Walk-in' : (prev.service === 'Walk-in' ? 'Delivery' : prev.service),
      paymentStatus: nextSource === 'Walk-in' ? 'Paid' : 'Unpaid',
      deliveryFee: nextSource === 'Walk-in' ? 0 : prev.deliveryFee
    }));
  };
  const updateQty = (id, delta) =>
    setSale((p) => ({ ...p, quantities: { ...p.quantities, [id]: Math.max(0, Math.min(99, (p.quantities[id] || 0) + delta)) } }));
  const startSale = () => {
    setSale(initialSale());
    go('pos');
  };

  const saveSale = async () => {
    if (!selectedQty || savingSale) return;
    const isStoreStock = sale.ownership === 'lent' || sale.ownership === 'sold';
    if (isStoreStock && Object.entries(sale.quantities).some(([id, q]) => q > (stock.find((x) => x.id === id)?.quantity || 0))) {
      setNotification('Insufficient AquaBest bottle stock for selected items.');
      return;
    }
    setSavingSale(true);
    try {
      const payload = {
        customer: sale.customer.trim() || 'Walk-in Customer',
        gallonLabel: (sale.gallonLabel || '').trim() || (isWalkInSale ? 'Walk-in Counter' : ''),
        source: sale.source,
        service: isWalkInSale ? 'Walk-in' : sale.service,
        paymentMethod: sale.paymentMethod,
        paymentStatus: isWalkInSale ? (sale.paymentStatus || 'Paid') : sale.paymentStatus,
        reference: sale.reference,
        notes: sale.notes,
        ownership: sale.ownership,
        arrangement: saleArrangement,
        deliveryFee: saleDeliveryFee,
        date: today(),
        items: Object.entries(sale.quantities)
          .filter(([, q]) => q > 0)
          .map(([sizeId, quantity]) => ({ sizeId, quantity }))
      };
      const res = await managementDataAdapter.createOrder(payload);
      if (isDemo && res.workspace) {
        applyWorkspace(res.workspace);
      } else {
        await syncFromBackend();
      }
      setNotification(
        isWalkInSale
          ? `Walk-in sale ${res.order?.id || ''} completed (${formatMoney(selectedTotal)}) — sales dashboard updated immediately.`
          : `Order ${res.order?.id || ''} saved and queued for ${sale.service}.`
      );
      triggerHaptic('success');
      setSale(initialSale());
      setFilter('All');
      go('orders');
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

  const claimManagerRefill = (id, actor = 'Manager') =>
    changeOrder(id, { status: 'Preparing', claimedBy: actor, assigned: actor, refillClaimedAt: new Date().toLocaleString('en-PH') });
  const finishManagerRefill = (id, actor = 'Manager') =>
    changeOrder(id, { status: 'Ready', claimedBy: null, refilledBy: actor, refillCompletedAt: new Date().toLocaleString('en-PH') });

  const openOrder = (order) => {
    setSelected(order.id);
    setAssigned(order.assigned || 'Unassigned');
    setNextStatus(order.status);
  };
  const current = orders.find((o) => o.id === selected);

  const applyOrder = async () => {
    if (!current) return;
    await changeOrder(current.id, { status: nextStatus, assigned });
    setSelected(null);
    setNotification(`Order ${current.id} updated to ${nextStatus}.`);
  };
  const applyPayment = async () => {
    if (!current) return;
    await changeOrder(current.id, { paymentStatus: 'Paid' });
    setSelected(null);
    setNotification(`Payment marked Paid for ${current.id}.`);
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

  const filtered = orders.filter((o) => filter === 'All' || (filter === 'Unpaid' ? o.paymentStatus !== 'Paid' && o.status !== 'Cancelled' : o.status === filter));

  const popupNotices = useMemo(() => {
    const list = [];
    orders
      .filter((o) => o.source === 'Online' && o.status === 'Pending Confirmation')
      .forEach((o) => {
        list.push({
          id: 'pending-' + o.id,
          title: 'Online order pending confirmation',
          description: `${formatOrderTitle(o.customer, o.id)}${o.gallonLabel ? ` · ${o.gallonLabel}` : ''}`,
          target: 'orders',
          icon: FiClipboard,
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
          read: readNoticeIds.includes('stock-' + s.id)
        });
      });
    return list;
  }, [orders, stock, readNoticeIds, isOwner]);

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
        <aside className="mgmt-sidebar" aria-label="Management sections">
          <div className="mgmt-sidebar-scroll">
            <button
              type="button"
              className={'mgmt-sidebtn mgmt-sidebtn-top ' + (page === 'dashboard' ? 'active' : '')}
              onClick={() => go('dashboard')}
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
              const isOpen = openGroups[group.id] ?? true;
              return (
                <div className={'mgmt-side-group ' + (hasActiveChild ? 'has-active' : '')} key={group.id}>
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

          <button type="button" className="mgmt-sidebtn mgmt-logout-link" onClick={logout}>
            <FiLogOut />
            <span className="mgmt-side-text"><strong>Log Out</strong><small>Exit business workspace</small></span>
          </button>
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
              isOwner={isOwner}
              onOpenOrder={openOrder}
              onChangeOrder={changeOrder}
              onFinishManagerRefill={finishManagerRefill}
              onClaimManagerRefill={claimManagerRefill}
              onAcknowledgeRemittance={handleAcknowledgeRemittance}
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
            <CustomerDirectory orders={orders} lentAssets={lentAssets} />
          )}

          {page === 'pos' && (
            <>
              <Heading
                kicker="Sales & Order Encoding Module"
                title="New POS Sale"
                subtitle="Walk-in counter sales complete immediately; Messenger and Phone orders route into operations."
              />
              <div className="mgmt-card">
                <Section title="1. Transaction &amp; Customer" />
                <div className="mgmt-formgrid">
                  <Field label="Order Source">
                    <select aria-label="Order Source" value={sale.source} onChange={(e) => handleSaleSourceChange(e.target.value)}>
                      {['Walk-in', 'Messenger', 'Phone'].map((x) => <option key={x} value={x}>{x}</option>)}
                    </select>
                  </Field>
                  <Field label="Customer Name">
                    <input value={sale.customer} onChange={(e) => setSaleProp('customer', e.target.value)} placeholder={isWalkInSale ? 'Optional for walk-in' : 'Customer / commercial account name'} />
                  </Field>
                  <Field label="Gallon Label / Unit Tag">
                    <input value={sale.gallonLabel} onChange={(e) => setSaleProp('gallonLabel', e.target.value)} placeholder="e.g. T9-111, Blk 4 Lot 12 Milan, Ayala — BDO" />
                  </Field>
                  <Field label="Bottle Ownership">
                    <select value={sale.ownership} onChange={(e) => setSaleProp('ownership', e.target.value)}>
                      {BOTTLE_OWNERSHIP_CHOICES.map((opt) => <option key={opt.id} value={opt.id}>{opt.label}</option>)}
                    </select>
                  </Field>
                  {!isWalkInSale && (
                    <Field label="Fulfillment Workflow">
                      <select value={sale.service} onChange={(e) => setSaleProp('service', e.target.value)}>
                        <option value="Delivery">Delivery</option>
                        <option value="Collect & Return (Same Bottles)">Collect &amp; Return (Same Bottles)</option>
                        <option value="Drop-off for Later Pickup">Drop-off for Later Pickup</option>
                      </select>
                    </Field>
                  )}
                  {!isWalkInSale && sale.service !== 'Drop-off for Later Pickup' && (
                    <Field label="Optional Delivery Fee (₱ · Distant Subdivision)">
                      <input type="number" min="0" step="5" value={sale.deliveryFee} onChange={(e) => setSaleProp('deliveryFee', Math.max(0, Number(e.target.value) || 0))} />
                    </Field>
                  )}
                </div>
                {isWalkInSale && (
                  <div className="walkin-instant-pill" role="status">
                    <FiCheckCircle aria-hidden="true" />
                    <span><strong>Instant Counter Sale:</strong> Walk-in completes immediately (no pickup/refill queue) and updates Sales &amp; Stock live.</span>
                  </div>
                )}
              </div>

              <div className="mgmt-card" style={{ marginTop: 12 }}>
                <Section title="2. Select Water &amp; Quantities" />
                <p className="mgmt-sub">
                  Verified Milan Residenze pricing: Purified ₱45, Alkaline ₱65, Ayala Commercial ₱45 (New Bottle + Water: ₱180 / ₱200).
                </p>
                {bottleOptions.map((p) => {
                  const unitPrice = getUnitPrice(p.id, sale.ownership, saleArrangement);
                  return (
                    <div className="mgmt-product" key={p.id}>
                      <img src={p.image} alt={`${p.name} ${p.shape}`} />
                      <div className="mgmt-product-info">
                        <strong>{p.name}</strong>
                        <small>{p.shape} · <span className="tnum">{formatMoney(unitPrice)}</span></small>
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
                {bottleOptions
                  .filter((p) => (sale.quantities[p.id] || 0) > 0)
                  .map((p) => {
                    const unitPrice = getUnitPrice(p.id, sale.ownership, saleArrangement);
                    return (
                      <div key={p.id}>
                        <span>{p.name} · {p.shape} × {sale.quantities[p.id]}</span>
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
                  <FiSave /> {savingSale ? 'Saving…' : isWalkInSale ? 'Complete Walk-in Sale' : 'Save & Queue Order'}
                </button>
              </div>
            </>
          )}

          {page === 'orders' && (
            <>
              <Heading kicker="Centralized order register" title="Orders" subtitle="Online, walk-in, Messenger, and phone orders with gallon label tracking." />
              <div className="mgmt-controls">
                {['All', 'Pending Confirmation', 'Confirmed', 'Preparing', 'Out for Delivery', 'Completed', 'Unpaid'].map((f) => (
                  <button type="button" key={f} className={filter === f ? 'active' : ''} onClick={() => setFilter(f)}>{f}</button>
                ))}
              </div>
              {filtered.slice(0, 60).map((o) => (
                <article className="mgmt-card mgmt-order" key={o.id}>
                  <div className="mgmt-order-head">
                    <strong className="ab-order-title" title={`${o.id} · ${o.customer}`}>
                      {formatOrderTitle(o.customer, o.id)}
                    </strong>
                    <Pill>{o.status}</Pill>
                  </div>
                  {o.gallonLabel && (
                    <div className="gallon-tag-row">
                      <span className="gallon-tag">{o.gallonLabel}</span>
                    </div>
                  )}
                  <p>{o.source} · {o.service} · {formatShortTimestamp(o.created_at || o.createdAt || o.date)}</p>
                  <p>{orderSummary(o.items)}</p>
                  <div className="mgmt-order-actions">
                    <strong className="tnum">{formatMoney(o.amount)} <span className="mgmt-sub">({o.paymentStatus} · {formatPaymentMethodLabel(o.paymentMethod || 'Cash')})</span></strong>
                    <div className="mgmt-order-btn-group">
                      {(o.service !== 'Walk-in' || o.address || o.latitude != null) && (
                        <button type="button" className="mgmt-btn secondary ab-map-trigger-btn" onClick={() => setMapOrder(o)}>
                          <FiMapPin /> Location &amp; Map
                        </button>
                      )}
                      <button type="button" className="mgmt-btn secondary" onClick={() => openOrder(o)}>View Details <FiArrowRight /></button>
                    </div>
                  </div>
                </article>
              ))}
              {!filtered.length && <div className="mgmt-card">No orders in this filter.</div>}
              <button type="button" className="mgmt-btn full" onClick={startSale}><FiPlus /> Encode Manual / Walk-in Order</button>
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
            <ManagementNotifications isStaff={false} orders={orders} stock={stock} onNavigate={go} />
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

      {(current || stockOpen || assetOpen) && (
        <div className="mgmt-drawer" role="presentation" onClick={() => { setSelected(null); setStockOpen(false); setAssetOpen(false); }}>
          <div className="mgmt-sheet" role="dialog" aria-modal="true" aria-label={stockOpen ? 'Stock movement' : assetOpen ? 'Assign lent asset' : 'Order details'} onClick={(e) => e.stopPropagation()}>
            <div className="mgmt-sheet-head">
              <h2>{stockOpen ? 'Record Stock Movement' : assetOpen ? 'Assign Lent Gallon / Dispenser' : formatOrderTitle(current?.customer, current?.id)}</h2>
              <button type="button" className="mgmt-icobtn" aria-label="Close" onClick={() => { setSelected(null); setStockOpen(false); setAssetOpen(false); }}><FiX /></button>
            </div>
            {stockOpen ? (
              <>
                <Field label="Container Product">
                  <select value={newStock.id} onChange={(e) => setNewStock((p) => ({ ...p, id: e.target.value }))}>
                    {AQUABEST_PRODUCTS.map((p) => <option value={p.id} key={p.id}>{p.label} · {p.shape}</option>)}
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
            ) : assetOpen ? (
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
            ) : (
              current && (
                <>
                  <p className="mgmt-sub">
                    {current.source} · {current.service} · {current.date}
                    {current.gallonLabel ? ` · Label: ${current.gallonLabel}` : ''}
                  </p>
                  <div className="mgmt-card" style={{ margin: '12px 0' }}>
                    <strong>Items</strong>
                    <p className="mgmt-sub">{orderSummary(current.items)}</p>
                    <div className="mgmt-row"><span>Total</span><strong className="tnum">{formatMoney(current.amount)}</strong></div>
                    <div className="mgmt-row"><span>Payment ({formatPaymentMethodLabel(current.paymentMethod || 'Cash')})</span><Pill>{current.paymentStatus}</Pill></div>
                  </div>
                  <Field label="Order / Task Status">
                    <select value={nextStatus} onChange={(e) => setNextStatus(e.target.value)}>
                      {stages.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </Field>
                  <Field label="Assigned Personnel">
                    <select value={assigned} onChange={(e) => setAssigned(e.target.value)}>
                      {['Unassigned', 'Station Counter', 'Manager', 'Staff A', 'Staff B'].map((a) => <option key={a} value={a}>{a}</option>)}
                    </select>
                  </Field>
                  <div className="mgmt-progress" style={{ margin: '14px 0' }}>
                    {stages.slice(0, 5).map((s, i) => (
                      <div key={s} className={stages.indexOf(current.status) >= i ? 'done' : ''}>
                        {stages.indexOf(current.status) >= i ? <FiCheckCircle /> : <FiClock />}{s}
                      </div>
                    ))}
                  </div>
                  <button type="button" className="mgmt-btn full" onClick={applyOrder}><FiSave /> Save Order Status</button>
                  {current.paymentStatus !== 'Paid' && (
                    <button type="button" className="mgmt-btn full secondary" style={{ marginTop: 9 }} onClick={applyPayment}>
                      <FiCreditCard /> Mark Payment Paid
                    </button>
                  )}
                  {(current.service !== 'Walk-in' || current.address || current.latitude != null) && (
                    <button
                      type="button"
                      className="mgmt-btn full secondary ab-map-trigger-btn"
                      style={{ marginTop: 9 }}
                      onClick={() => setMapOrder(current)}
                    >
                      <FiMapPin /> View Route &amp; Location Map
                    </button>
                  )}
                  <button
                    type="button"
                    className="mgmt-btn full secondary"
                    style={{ marginTop: 9 }}
                    onClick={async () => {
                      const shared = await shareReceipt(current, orderSummary(current.items));
                      setNotification(shared ? `Receipt shared / copied for ${formatOrderTitle(current.customer, current.id)}.` : 'Receipt ready.');
                    }}
                  >
                    <FiShare2 /> Share Receipt
                  </button>
                </>
              )
            )}
          </div>
        </div>
      )}
      <OrderLocationMapModal order={mapOrder} onClose={() => setMapOrder(null)} />
    </div>
  );
}
