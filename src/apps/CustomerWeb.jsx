import { useEffect, useMemo, useRef, useState } from 'react';
import { FiArrowRight, FiDroplet, FiShield, FiActivity, FiMapPin, FiAlertTriangle, FiHome, FiPackage, FiUser } from 'react-icons/fi';
import { usePersonalProfile } from '../hooks/usePersonalProfile.js';
import NavBarCustomer from './Component_Customer/navBarCustomer.jsx';
import CustomerAccountManagement from './Component_Customer/CustomerAccountManagement.jsx';
import CustomerOnboarding from './Component_Customer/CustomerOnboarding.jsx';
import PublicLandingPage from './PublicLandingPage.jsx';
import OrderWaterStep1 from './Component_Customer/OrderWaterStep1.jsx';
import OrderDetailsStep2 from './Component_Customer/OrderDetailsStep2.jsx';
import ReviewOrderStep3 from './Component_Customer/ReviewOrderStep3.jsx';
import MyOrders from './Component_Customer/MyOrders.jsx';
import CustomerCustodyModal from './Component_Customer/CustomerCustodyModal.jsx';
import { useCustomerBottleCustody } from '../hooks/useCustomerBottleCustody.js';
import { isDelivery } from './Component_Customer/orderData.js';
import {
  canCustomerSelfCancel,
  getCustomerCancelLockReason,
  isActiveOperationalOrder
} from '../utils/orderStatusWorkflow.js';
import {
  autoPickBottlesForOrder,
  getOrderAssignedBottleIds
} from '../services/bottleCustodyService.js';
import {
  AUTO_CANCEL_ACTOR,
  AUTO_CANCEL_REASON,
  isOrderEligibleForEightPmAutoCancel
} from '../utils/deliveryScheduleCutoffs.js';
import { generateShortOrderId } from '../utils/shortIds.js';
import {
  buildVerificationNoteTag,
  evaluateOrderVerificationGate,
  loadLocalVerificationRules,
  loadVerificationRules,
  saveLocalOrderVerificationDecision
} from '../services/orderVerificationService.js';
import {
  fetchLiveProducts,
  getCachedProducts,
  getDynamicUnitPrice,
  subscribeProductCatalog
} from '../services/productCatalogService.js';
import { clearCustomerSession, canCustomerPlaceOrder, formatPhoneE164PH, getCustomerSession, isDemoCustomerMode, signOutCustomer, updateCustomerAddress, updateCustomerProfile } from '../services/customerAuth.js';
import { buildWelcomeGreeting } from '../utils/portalLabels.js';
import { computeAutoDeliveryFee, loadLocalDeliveryFeeConfig } from '../services/deliveryFeeService.js';
import DeliveryAddressDialog from '../components/DeliveryAddressDialog.jsx';
import { formatUserFacingSupabaseError, supabase, supabaseConfigured } from '../services/supabaseClient.js';
import { managementDataAdapter } from '../services/managementDataAdapter.js';
import { formatPaymentMethodLabel } from '../components/PaymentMethodIcons.jsx';
import { isDigitalPaymentMethod } from '../services/paymentConfigService.js';
import {
  findDuplicateVerifiedReference,
  normalizePaymentReference,
  validatePaymentReference
} from '../utils/paymentReferenceValidation.js';
import {
  consumeLaunchTarget,
  fireCustomerStatusNotification,
  syncNativeWidget,
  triggerHaptic
} from '../services/nativeBridge.js';
import sampleData from '../data/sampleData.json';
import model from '../assets/Model_Imgs/model.png';
import explainingModel from '../assets/Model_Imgs/ExplainingModel.png';
import ownBottle from '../assets/WaterBottleOffer/ownBottle.png';
import buyBottle from '../assets/Model_Imgs/buyBottle.png';
import bottleBundle from '../assets/WaterBottleOffer/bottleBundle.png';
import './customerWeb.css';
import './orderFlow.css';
import './onboarding.css';

const CUSTOMER_ORDERS_KEY = 'aquabest-customer-orders-v2';
const CUSTOMER_DRAFTS_KEY = 'aquabest-customer-drafts-v1';
const getCustomerOrdersKey = (customer) => {
  const ownerKey = customer?.customerRecordId || customer?.id || customer?.email?.trim().toLowerCase();
  return ownerKey ? `${CUSTOMER_ORDERS_KEY}:${String(ownerKey).replace(/[^a-zA-Z0-9@._-]/g, '_')}` : null;
};
const getCustomerDraftsKey = (customer) => {
  const ownerKey = customer?.customerRecordId || customer?.id || customer?.email?.trim().toLowerCase();
  return ownerKey ? `${CUSTOMER_DRAFTS_KEY}:${String(ownerKey).replace(/[^a-zA-Z0-9@._-]/g, '_')}` : null;
};

const readSavedDrafts = (customer) => {
  const key = getCustomerDraftsKey(customer);
  if (!key) return [];
  try {
    const raw = window.localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // Ignore storage errors
  }
  if (isDemoCustomerMode() && customer?.email) {
    return [
      {
        id: 'DRAFT-DEMO-01',
        label: 'Weekly Purified Refill',
        summaryText: '2 × Purified Water — 5 Gallon (Round)',
        itemCount: 2,
        subtotal: 90,
        step: 2,
        savedAt: new Date().toISOString(),
        draft: makeDraft(customer, { purified_round5: 2 })
      }
    ];
  }
  return [];
};
const tips = [
  'Keep drinking water within reach throughout your day — aim for 8+ glasses for steady energy and focus.',
  'Wash reusable 5-gallon containers regularly and keep hygienic caps tightly sealed after every refill.',
  'Add your unit or gallon label (e.g. T9-111) so riders always return your exact sanitized containers.',
  'Store 5-gallon bottles in a cool, shaded indoor corner away from direct sunlight to keep water crisp.',
  'Sanitize water dispenser spigots and drip trays every 2 to 4 weeks for consistently fresh-tasting pours.',
  'Schedule refills 1 day ahead during peak weekends or choose Collect & Return so you never run dry.'
];

const emptyQuantities = () => ({});

const makeDraft = (customer, quantities = emptyQuantities()) => {
  const initialFee = computeAutoDeliveryFee({
    isDeliveryOrder: true,
    locationType: customer?.address?.locationType || 'other',
    address: customer?.address?.street || '',
    barangay: customer?.address?.barangay || 'Fairview',
    latitude: customer?.address?.latitude ?? null,
    longitude: customer?.address?.longitude ?? null,
    config: loadLocalDeliveryFeeConfig()
  });
  return {
    orderId: generateShortOrderId(),
    ownership: 'own',
    arrangement: 'refill',
    quantities: { ...emptyQuantities(), ...quantities },
    service: 'pickup-return',
    deliveryFee: initialFee.fee,
    deliveryDistanceKm: initialFee.distanceKm,
    deliveryFeeBreakdown: initialFee.breakdown,
    paymentMethod: 'Cash',
    paymentReference: '',
    details: {
      locationType: customer?.address?.locationType || 'other',
      tower: customer?.address?.tower || '',
      floorNo: customer?.address?.floorNo || '',
      unitNo: customer?.address?.unitNo || '',
      businessName: customer?.address?.businessName || '',
      buildingArea: customer?.address?.buildingArea || '',
      deliveryInstructions: customer?.address?.deliveryInstructions || '',
      address: customer?.address?.street || '',
      barangay: customer?.address?.barangay || 'Fairview',
      city: customer?.address?.city || 'Quezon City',
      landmark: customer?.address?.landmark || '',
      latitude: customer?.address?.latitude ?? null,
      longitude: customer?.address?.longitude ?? null,
      gallonLabel: customer?.gallonLabel || '',
      name: customer?.fullName || '',
      phone: formatPhoneE164PH(customer?.phone) || customer?.phone || '',
      date: new Date().toLocaleDateString('en-CA'),
      time: 'Morning (9 AM–12 PM)',
      notes: ''
    }
  };
};

const buildDemoCustomerSeedOrders = (customer) => {
  if (!isDemoCustomerMode() || !customer?.email) return [];
  const custName = customer.fullName || 'Maria Clara Santos';
  const custId = customer.customerRecordId || customer.id || 'CUST-DEMO-001';
  const todayIso = new Date().toISOString();
  const todayDate = new Date().toLocaleDateString('en-CA');
  return [
    {
      id: 'AB-DEMO-901',
      customerId: custId,
      customer: custName,
      phone: customer.phone || '09171234567',
      gallonLabel: customer.gallonLabel || 'T9-508',
      address: customer.address?.street || 'Milan Residenze Tower 9, Floor 5F, Unit 508, Fairview, Quezon City',
      source: 'Online',
      service: 'Collect & Return (Same Bottles)',
      ownership: 'own',
      arrangement: 'refill',
      items: [{ sizeId: 'purified_round5', quantity: 3, unitPrice: 45, lineTotal: 135 }],
      deliveryFee: 0,
      deliveryDistanceKm: 0.25,
      deliveryFeeBreakdown: 'Within 1.5 km free delivery radius',
      totalAmount: 135,
      amount: 135,
      paymentMethod: 'Cash',
      paymentStatus: 'Paid',
      status: 'Delivered',
      date: todayDate,
      createdAt: todayIso
    },
    {
      id: 'AB-DEMO-902',
      customerId: custId,
      customer: custName,
      phone: customer.phone || '09171234567',
      gallonLabel: customer.gallonLabel || 'T9-508',
      address: customer.address?.street || 'Milan Residenze Tower 9, Floor 5F, Unit 508, Fairview, Quezon City',
      source: 'Online',
      service: 'Delivery',
      ownership: 'own',
      arrangement: 'refill',
      items: [{ sizeId: 'alkaline5', quantity: 2, unitPrice: 65, lineTotal: 130 }],
      deliveryFee: 0,
      deliveryDistanceKm: 0.25,
      deliveryFeeBreakdown: 'Within 1.5 km free delivery radius',
      totalAmount: 130,
      amount: 130,
      paymentMethod: 'GCash',
      paymentStatus: 'Pending Verification',
      paymentReference: 'GCASH-2026-88412',
      paymentReferenceReview: 'needs_correction',
      paymentReferenceReviewReason: 'Reference digits did not match station GCash statement — please re-enter the 13-digit GCash reference.',
      status: 'Pending Confirmation',
      date: todayDate,
      createdAt: todayIso
    },
    {
      id: 'AB-DEMO-903',
      customerId: custId,
      customer: custName,
      phone: customer.phone || '09171234567',
      gallonLabel: customer.gallonLabel || 'T9-508',
      address: customer.address?.street || 'Milan Residenze Tower 9, Floor 5F, Unit 508, Fairview, Quezon City',
      source: 'Online',
      service: 'Collect & Return (Same Bottles)',
      ownership: 'own',
      arrangement: 'refill',
      items: [{ sizeId: 'purified_slim5', quantity: 2, unitPrice: 45, lineTotal: 90 }],
      deliveryFee: 0,
      deliveryDistanceKm: 0.25,
      deliveryFeeBreakdown: 'Within 1.5 km free delivery radius',
      totalAmount: 90,
      amount: 90,
      paymentMethod: 'Cash',
      paymentStatus: 'Unpaid',
      status: 'Confirmed',
      date: todayDate,
      createdAt: todayIso
    }
  ];
};

const readSavedOrders = (customer) => {
  // Supabase is the source of truth in live mode. Never hydrate another
  // account's orders from the old, browser-wide cache.
  if (!managementDataAdapter.isDemo) return [];
  try {
    const key = getCustomerOrdersKey(customer);
    if (!key) return [];
    const raw = window.localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((o) => ({
          ...o,
          paymentMethod: formatPaymentMethodLabel(o.paymentMethod || 'Cash')
        }));
      }
    }
  } catch {
    // Fallback to sampleData in demo mode
  }
  const matched = sampleData.orders.filter((o) =>
    String(o.customerId || '') === String(customer?.customerRecordId || customer?.id || '')
  );
  return matched.length ? matched : buildDemoCustomerSeedOrders(customer);
};

const appBasePath = String(import.meta.env.BASE_URL || '/').replace(/\/$/, '') || '';
const appPath = (path) => `${appBasePath}${path === '/' ? '/' : path}`;
const routePath = () => {
  const pathname = String(window.location.pathname || '/');
  const relativePath = appBasePath && pathname.startsWith(`${appBasePath}/`)
    ? pathname.slice(appBasePath.length)
    : pathname;
  return relativePath.replace(/\/+$/, '').toLowerCase() || '/';
};

function resolvePublicAuthRoute() {
  if (typeof window === 'undefined') return 'landing';
  const pathname = routePath();
  const params = new URLSearchParams(window.location.search);
  const authParam = String(params.get('auth') || '').trim().toLowerCase();
  if (pathname === '/login' || pathname === '/signin' || authParam === 'signin' || authParam === 'login') {
    return 'signin';
  }
  if (pathname === '/register' || pathname === '/signup' || authParam === 'signup' || authParam === 'register') {
    return 'signup';
  }
  return 'landing';
}

export default function CustomerWeb() {
  const [storedCustomer, setCustomer] = useState(() => getCustomerSession());
  const account = usePersonalProfile(storedCustomer?.id);
  const customer = useMemo(() => {
    const profile = account.profile;
    if (profile?.role !== 'customer' || !storedCustomer) return storedCustomer;
    return {
      ...storedCustomer, customerRecordId: profile.account_id, fullName: profile.name || storedCustomer.fullName,
      email: profile.email || storedCustomer.email, emailVerified: profile.email_verified,
      firstName: profile.first_name || '', lastName: profile.last_name || '', suffix: profile.suffix || '',
      phone: profile.phone || ''
    };
  }, [storedCustomer, account.profile]);
  const [publicRoute, setPublicRoute] = useState(() => resolvePublicAuthRoute());
  const [showAuthGate, setShowAuthGate] = useState(false);
  const [recoveryGate, setRecoveryGate] = useState(
    () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('recovery') === '1'
  );
  const [addressModalOpen, setAddressModalOpen] = useState(false);
  const [custodyModalOpen, setCustodyModalOpen] = useState(false);
  const custody = useCustomerBottleCustody(customer?.customerRecordId || customer?.id || '');
  const [addressDraft, setAddressDraft] = useState({
    locationType: 'other',
    tower: '',
    floorNo: '',
    unitNo: '',
    businessName: '',
    buildingArea: '',
    deliveryInstructions: '',
    street: '',
    barangay: 'Fairview',
    city: 'Quezon City',
    landmark: '',
    gallonLabel: '',
    latitude: null,
    longitude: null
  });

  useEffect(() => {
    if (!supabaseConfigured || !supabase) return undefined;
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') setRecoveryGate(true);
      if (event === 'SIGNED_OUT' || (event === 'INITIAL_SESSION' && !session)) {
        clearCustomerSession();
        setCustomer(null);
      }
    });
    return () => listener.subscription.unsubscribe();
  }, []);
  const [page, setPage] = useState('home');
  const [step, setStep] = useState(1);
  const [draft, setDraft] = useState(() => makeDraft(getCustomerSession()));
  const [orders, setOrders] = useState(() => readSavedOrders(getCustomerSession()));
  const [savedDrafts, setSavedDrafts] = useState(() => readSavedDrafts(getCustomerSession()));
  const [liveProducts, setLiveProducts] = useState(() =>
    managementDataAdapter.isDemo ? getCachedProducts({ activeOnly: true }) : []
  );
  const [notice, setNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const prevStatusesRef = useRef(new Map());

  useEffect(() => {
    let active = true;
    fetchLiveProducts({ activeOnly: true }).then((rows) => {
      if (active && Array.isArray(rows)) setLiveProducts(rows);
    });
    const unsub = subscribeProductCatalog(
      (rows) => {
        if (active && Array.isArray(rows)) setLiveProducts(rows);
      },
      { activeOnly: true }
    );
    return () => {
      active = false;
      unsub();
    };
  }, []);

  useEffect(() => {
    try {
      const key = getCustomerOrdersKey(customer);
      if (key) window.localStorage.setItem(key, JSON.stringify(orders));
    } catch {
      // Ignore quota issues
    }
    // Notify customer natively on status change + keep Customer Android Home Widget synced
    orders.forEach((o) => {
      const prevStatus = prevStatusesRef.current.get(o.id);
      if (prevStatus && prevStatus !== o.status) {
        fireCustomerStatusNotification(o);
      }
      prevStatusesRef.current.set(o.id, o.status);
    });
    const active = orders.find((o) => !['Completed', 'Cancelled'].includes(o.status));
    syncNativeWidget({
      activeOrderTitle: active ? `Order #${active.id}` : 'AquaBest Water',
      activeOrderStatus: active
        ? `${active.status}${active.gallonLabel ? ` · ${active.gallonLabel}` : ''}`
        : 'Tap Reorder for fast water delivery'
    });
  }, [orders, customer]);

  // Handle Customer Home Screen Widget deep links (Reorder / My Orders)
  useEffect(() => {
    const handleTarget = (target) => {
      if (!target || !customer) return;
      if (target === 'action:orders') {
        setPage('orders');
        window.scrollTo(0, 0);
      } else if (target === 'action:reorder') {
        const lastOrder = orders[0];
        if (lastOrder) {
          const quantities = emptyQuantities();
          for (const item of lastOrder.items || []) {
            if (item?.sizeId && Number(item.quantity) > 0) {
              quantities[item.sizeId] = (quantities[item.sizeId] || 0) + Number(item.quantity);
            }
          }
          setDraft({
            ...makeDraft(customer, quantities),
            ownership: lastOrder.ownership || 'own',
            arrangement: lastOrder.arrangement || 'refill',
            service: (lastOrder.ownership || 'own') === 'own' ? 'pickup-return' : 'delivery'
          });
        } else {
          setDraft(makeDraft(customer));
        }
        setStep(1);
        setPage('order');
        window.scrollTo(0, 0);
      }
    };
    const pending = consumeLaunchTarget();
    if (pending) handleTarget(pending);
    const onEvent = (e) => handleTarget(e.detail);
    window.addEventListener('aquabest:launchTarget', onEvent);
    return () => window.removeEventListener('aquabest:launchTarget', onEvent);
  }, [customer, orders]);

  // Sync live orders & status updates from Supabase/adapter into Customer My Orders
  useEffect(() => {
    let cancelled = false;
    const syncStatuses = async () => {
      try {
        const serverOrders = await managementDataAdapter.loadCustomerOrders();
        if (cancelled) return;
        if (!Array.isArray(serverOrders)) return;
        const matchingFromServer = !managementDataAdapter.isDemo && customer
          ? serverOrders
              .filter(
                (o) => Boolean(customer.customerRecordId) && o.customerId === customer.customerRecordId
              )
              .map((o) => ({
                id: o.id,
                orderNumber: o.orderNumber || o.id,
                createdAt: o.created_at || o.createdAt || o.date,
                date: o.date || String(o.createdAt || '').slice(0, 10),
                customerId: o.customerId || customer.customerRecordId || customer.id,
                customer: o.customer || customer.fullName,
                phone: o.phone || customer.phone || '',
                address: o.address || '',
                stage: o.stage || '',
                gallonLabel: o.gallonLabel || customer.gallonLabel || '',
                status: o.status,
                paymentStatus: o.paymentStatus,
                paymentOption: o.paymentOption || '',
                paymentMethod: formatPaymentMethodLabel(o.paymentMethod || 'Cash'),
                paymentReference: o.reference || '',
                paymentReferenceReview: o.paymentReferenceReview || '',
                paymentReferenceReviewReason: o.paymentReferenceReviewReason || '',
                ownership: o.ownership || 'own',
                arrangement: o.arrangement || 'refill',
                assignedBottleIds: getOrderAssignedBottleIds(o),
                deliveryFee: o.deliveryFee || 0,
                totalAmount: o.amount,
                amount: o.amount,
                amountPaid: o.amountPaid,
                amount_paid_cents: o.amount_paid_cents,
                remainingBalance: o.remainingBalance,
                remaining_balance_cents: o.remaining_balance_cents,
                downPaymentRequired: o.downPaymentRequired || 0,
                down_payment_required_cents: o.down_payment_required_cents || 0,
                downPaymentPercent: o.downPaymentPercent || 0,
                isRush: Boolean(o.isRush),
                rushFee: o.rushFee || 0,
                rushFeePercent: o.rushFeePercent || 0,
                requiresManagerVerification: Boolean(o.requiresManagerVerification),
                managerVerificationStatus: o.managerVerificationStatus || '',
                manager_verification_status: o.managerVerificationStatus || '',
                managerVerificationReasons: Array.isArray(o.managerVerificationReasons) ? o.managerVerificationReasons : [],
                managerVerifiedBy: o.managerVerifiedBy || '',
                managerVerifiedAt: o.managerVerifiedAt || null,
                managerVerificationNote: o.managerVerificationNote || '',
                cancellationRequestStatus: o.cancellationRequestStatus || '',
                cancellationRequestReason: o.cancellationRequestReason || '',
                cancellationRequestNote: o.cancellationRequestNote || '',
                cancellationReviewNote: o.cancellationReviewNote || '',
                actualEmptiesCollected: o.actualEmptiesCollected,
                notes: o.notes || '',
                cancelReason: o.cancelReason || '',
                cancelledBy: o.cancelledBy || '',
                cancelledAt: o.cancelledAt || null,
                preferredDeliveryDate: o.preferredDeliveryDate || null,
                rescheduleRequestedDate: o.rescheduleRequestedDate || null,
                processSteps: Array.isArray(o.processSteps) ? o.processSteps : [],
                serviceLabel: o.service || '',
                service: o.service === 'Collect & Return (Same Bottles)' ? 'pickup-return' : o.service === 'Drop-off for Later Pickup' ? 'dropoff-pickup' : 'delivery',
                items: o.items || []
              }))
          : [];
        if (!managementDataAdapter.isDemo) {
          setOrders(matchingFromServer);
        } else {
          setOrders((prev) =>
            prev.map((o) =>
              isOrderEligibleForEightPmAutoCancel(o)
                ? {
                    ...o,
                    status: 'Cancelled',
                    cancelReason: AUTO_CANCEL_REASON,
                    cancelledBy: AUTO_CANCEL_ACTOR,
                    cancelledAt: new Date().toISOString()
                  }
                : o
            )
          );
        }
      } catch (err) {
        if (!managementDataAdapter.isDemo && err?.message) {
          setNotice((prev) => prev || formatUserFacingSupabaseError(err, 'customer-order-sync'));
        }
      }
    };
    syncStatuses();
    window.addEventListener('focus', syncStatuses);
    window.addEventListener('storage', syncStatuses);
    const pollId = !managementDataAdapter.isDemo
      ? setInterval(() => {
          if (document.visibilityState === 'visible') syncStatuses();
        }, 5000)
      : null;
    return () => {
      cancelled = true;
      window.removeEventListener('focus', syncStatuses);
      window.removeEventListener('storage', syncStatuses);
      if (pollId) clearInterval(pollId);
    };
  }, [customer]);

  useEffect(() => {
    if (!notice.startsWith('You currently have ')) return;
    const ongoingCount = orders.filter(isActiveOperationalOrder).length;
    setNotice(ongoingCount
      ? `You currently have ${ongoingCount} ongoing order(s) in My Orders.`
      : '');
  }, [orders, notice]);

  const scrollTop = () => window.scrollTo(0, 0);

  useEffect(() => {
    const onPopState = () => setPublicRoute(resolvePublicAuthRoute());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const openPublicAuth = (mode = 'signin') => {
    const cleanMode = mode === 'signup' ? 'signup' : 'signin';
    setPublicRoute(cleanMode);
    if (typeof window !== 'undefined' && window.history?.pushState) {
      const targetPath = appPath(cleanMode === 'signup' ? '/register' : '/login');
      if (window.location.pathname !== targetPath) {
        window.history.pushState({}, '', targetPath);
      }
    }
    scrollTop();
  };

  const backToLanding = () => {
    setPublicRoute('landing');
    setShowAuthGate(false);
    if (typeof window !== 'undefined' && window.history?.pushState) {
      if (window.location.pathname !== appPath('/') || window.location.search) {
        window.history.pushState({}, '', appPath('/'));
      }
    }
    scrollTop();
  };

  const onOnboard = (next) => {
    setCustomer(next);
    setOrders(readSavedOrders(next));
    setSavedDrafts(readSavedDrafts(next));
    prevStatusesRef.current.clear();
    setShowAuthGate(false);
    setPublicRoute('landing');
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      if (['/login', '/signin', '/register', '/signup'].includes(routePath())) {
        window.history.replaceState({}, '', appPath('/'));
      }
    }
    setDraft(makeDraft(next));
    setPage('home');
    scrollTop();
  };

  const handleSignOut = async () => {
    await signOutCustomer();
    setCustomer(null);
    setShowAuthGate(false);
    setPublicRoute('landing');
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      if (window.location.pathname !== appPath('/')) {
        window.history.replaceState({}, '', appPath('/'));
      }
    }
    setPage('home');
    scrollTop();
  };

  const openVerificationGate = () => {
    setShowAuthGate(true);
    scrollTop();
  };

  const goHome = () => { setPage('home'); setNotice(''); scrollTop(); };
  const goOrders = () => { setPage('orders'); setNotice(''); scrollTop(); };
  const goAccount = () => { setPage('account'); setNotice(''); scrollTop(); };

  const startOrder = (ownership = 'own', quantities) => {
    const resolvedOwnership = ownership === 'store' ? 'sold' : ownership;
    const arrangement = resolvedOwnership === 'sold' ? 'purchase' : resolvedOwnership === 'lent' ? 'returnable' : 'refill';
    const ongoing = orders.filter(isActiveOperationalOrder);
    setNotice(ongoing.length ? `You currently have ${ongoing.length} ongoing order(s) in My Orders.` : '');
    setDraft({
      ...makeDraft(customer, quantities),
      ownership: resolvedOwnership,
      arrangement,
      service: resolvedOwnership === 'own' ? 'pickup-return' : 'delivery'
    });
    setStep(1);
    setPage('order');
    scrollTop();
  };

  const onReorder = (order) => {
    const quantities = emptyQuantities();
    for (const item of order.items || []) {
      if (item?.sizeId && Number(item.quantity) > 0) {
        quantities[item.sizeId] = (quantities[item.sizeId] || 0) + Number(item.quantity);
      }
    }
    startOrder(order.ownership || 'own', quantities);
  };

  const updateDraft = (partial) => setDraft((current) => ({ ...current, ...partial }));
  const moveStep = (next) => { setStep(next); scrollTop(); };

  const persistDrafts = (nextList) => {
    setSavedDrafts(nextList);
    try {
      const key = getCustomerDraftsKey(customer);
      if (key) window.localStorage.setItem(key, JSON.stringify(nextList));
    } catch {
      // Ignore quota issues
    }
  };

  const handleSaveDraft = () => {
    const pickedEntries = Object.entries(draft.quantities || {}).filter(([, q]) => Number(q) > 0);
    if (!pickedEntries.length) {
      setNotice('Select at least one water item before saving a draft.');
      return;
    }
    const arrangement = draft.ownership === 'sold' ? 'purchase' : draft.ownership === 'lent' ? 'returnable' : 'refill';
    const itemCount = pickedEntries.reduce((sum, [, q]) => sum + Number(q), 0);
    const subtotal = pickedEntries.reduce(
      (sum, [id, q]) => sum + Number(q) * getDynamicUnitPrice(id, draft.ownership, arrangement, liveProducts),
      0
    );
    const summaryText = pickedEntries
      .map(([id, q]) => {
        const prod = liveProducts.find((p) => p.id === id);
        return `${q} × ${prod?.name || id}`;
      })
      .join(' · ');
    const entry = {
      id: draft.savedDraftId || `DRAFT-${Date.now().toString().slice(-6)}`,
      label: draft.details?.gallonLabel ? `Draft · ${draft.details.gallonLabel}` : 'Saved Water Order',
      summaryText,
      itemCount,
      subtotal,
      step,
      savedAt: new Date().toISOString(),
      draft: { ...draft }
    };
    const nextList = [entry, ...savedDrafts.filter((d) => d.id !== entry.id)].slice(0, 10);
    persistDrafts(nextList);
    setNotice('Order saved to drafts! Resume it anytime under My Orders → Saved Drafts.');
  };

  const handleResumeDraft = (saved) => {
    if (!saved?.draft) return;
    setDraft({ ...makeDraft(customer), ...saved.draft, savedDraftId: saved.id });
    setStep(saved.step || 1);
    setPage('order');
    setNotice('Resumed your saved order draft.');
    scrollTop();
  };

  const handleDeleteDraft = (draftId) => {
    persistDrafts(savedDrafts.filter((d) => d.id !== draftId));
  };

  const placeOrder = async () => {
    if (!canCustomerPlaceOrder(customer)) {
      setNotice('Verify your email address before placing a delivery order.');
      openVerificationGate();
      return;
    }
    if (submitting) return;
    if (!managementDataAdapter.isDemo) {
      const unavailableItems = Object.entries(draft.quantities)
        .filter(([, qty]) => Number(qty) > 0)
        .map(([id]) => id)
        .filter((id) => !liveProducts.some((product) => product.id === id && product.active !== false));
      if (unavailableItems.length) {
        setNotice('One or more selected products are not active in the live catalog. Refresh the catalog and select an available product.');
        return;
      }
    }
    setSubmitting(true);
    try {
      const arrangement = draft.ownership === 'sold' ? 'purchase' : draft.ownership === 'lent' ? 'returnable' : 'refill';
      const delivery = isDelivery(draft.service);
      const deliveryFee = delivery ? draft.deliveryFee : 0;
      const isRush = Boolean(delivery && draft.isRush);
      const rushFee = isRush ? Math.max(0, Number(draft.rushFee || 0)) : 0;
      const deliveryDistanceKm = delivery ? draft.deliveryDistanceKm : null;
      const deliveryFeeBreakdown = delivery ? draft.deliveryFeeBreakdown : '';
      const contactPhone = formatPhoneE164PH(draft.details.phone || customer.phone) || draft.details.phone || customer.phone || '';
      const standardItems = Object.entries(draft.quantities)
        .filter(([, quantity]) => Number(quantity) > 0)
        .map(([sizeId, quantity]) => ({
          sizeId,
          quantity: Number(quantity),
          unitPrice: getDynamicUnitPrice(sizeId, draft.ownership, arrangement, liveProducts)
        }));
      const customItems =
        draft.ownership === 'own' && Array.isArray(draft.customRefills)
          ? draft.customRefills.filter((it) => Number(it?.quantity) > 0 && Number(it?.customCapacityLiters) > 0)
          : [];
      const itemList = [...standardItems, ...customItems];
      const itemsSubtotal = itemList.reduce(
        (sum, item) => sum + (item.lineTotal != null ? Number(item.lineTotal) : item.quantity * item.unitPrice),
        0
      );
      const totalAmount = itemsSubtotal + (itemsSubtotal > 0 ? deliveryFee + rushFee : 0);
      const downPaymentRequired = Math.min(totalAmount, Math.max(0, Number(draft.downPaymentRequired || 0)));

      const serviceName =
        draft.service === 'pickup-return'
          ? 'Collect & Return (Same Bottles)'
          : draft.service === 'dropoff-pickup'
            ? 'Drop-off for Later Pickup'
            : 'Delivery';

      const cleanPaymentMethod = formatPaymentMethodLabel(draft.paymentMethod || 'Cash');
      const isDigital = isDigitalPaymentMethod(cleanPaymentMethod);
      const cleanPaymentRef = isDigital ? normalizePaymentReference(draft.paymentReference || '') : '';
      if (isDigital) {
        const refCheck = validatePaymentReference(cleanPaymentMethod, cleanPaymentRef);
        if (!refCheck.valid) {
          setNotice(refCheck.error);
          setStep(2);
          return;
        }
        const duplicateOrder = findDuplicateVerifiedReference(orders, {
          paymentMethod: cleanPaymentMethod,
          reference: cleanPaymentRef
        });
        if (duplicateOrder) {
          setNotice(`This ${cleanPaymentMethod} reference number was already verified on order ${duplicateOrder.id}. Please check your receipt.`);
          setStep(2);
          return;
        }
      }

      const fullAddress = delivery
        ? `${draft.details.address}, ${draft.details.barangay}${draft.details.landmark ? ` (${draft.details.landmark})` : ''}`
        : 'Station Pickup';

      const verificationRules = await loadVerificationRules().catch(() => loadLocalVerificationRules());
      const gateResult = evaluateOrderVerificationGate(
        {
          source: 'Online',
          service: serviceName,
          customerId: customer.customerRecordId || customer.id,
          customer: draft.details.name.trim() || customer.fullName,
          phone: contactPhone,
          totalAmount,
          paymentMethod: cleanPaymentMethod,
          items: itemList
        },
        orders,
        verificationRules
      );
      const verificationNoteTag = gateResult.requiresVerification
        ? buildVerificationNoteTag(gateResult.reasons)
        : '';

      const res = await managementDataAdapter.createOrder({
        id: draft.orderId,
        customerId: customer.customerRecordId || customer.id,
        customer: draft.details.name.trim() || customer.fullName,
        phone: contactPhone,
        address: delivery ? fullAddress : '',
        latitude: delivery ? draft.details.latitude ?? null : null,
        longitude: delivery ? draft.details.longitude ?? null : null,
        gallonLabel: (draft.details.gallonLabel || customer.gallonLabel || '').trim(),
        source: 'Online',
        service: serviceName,
        ownership: draft.ownership,
        arrangement,
        deliveryFee,
        isRush,
        rushFee,
        rushFeePercent: isRush ? Number(draft.rushFeePercent || 0) : 0,
        paymentOption: delivery ? (draft.paymentOption || 'full_online') : (isDigital ? 'full_online' : 'pay_on_pickup'),
        downPaymentPercent: Number(draft.downPaymentPercent || 0),
        downPaymentRequired,
        amountPaid: 0,
        remainingBalance: totalAmount,
        deliveryDistanceKm,
        deliveryFeeBreakdown,
        paymentMethod: cleanPaymentMethod,
        paymentStatus: isDigital ? 'Pending Verification' : 'Unpaid',
        reference: cleanPaymentRef,
        requiresManagerVerification: gateResult.requiresVerification,
        managerVerificationStatus: gateResult.requiresVerification ? 'pending' : 'none',
        managerVerificationReasons: gateResult.reasons,
        notes: [
          isRush ? '[RUSH ORDER]' : '',
          fullAddress,
          `${draft.details.date} · ${draft.details.time}`,
          delivery && deliveryDistanceKm != null ? `Distance: ${deliveryDistanceKm.toFixed(2)} km` : '',
          draft.details.notes,
          verificationNoteTag
        ].filter(Boolean).join(' | '),
        date: new Date().toLocaleDateString('en-CA'),
        preferredDeliveryDate: draft.details.date || new Date().toLocaleDateString('en-CA'),
        items: itemList
      });

      const orderId = res?.order?.id || generateShortOrderId();
      if (gateResult.requiresVerification) {
        saveLocalOrderVerificationDecision(orderId, {
          status: 'pending',
          reasons: gateResult.reasons,
          flagType: gateResult.flagType
        });
      }
      const assignedBottleIds = draft.ownership === 'lent' && isDemoCustomerMode()
        ? autoPickBottlesForOrder(
            {
              id: orderId,
              ownership: draft.ownership,
              customer: customer?.fullName || customer?.name || '',
              customerId: customer?.customerRecordId || customer?.id || null,
              gallonLabel: (draft.details.gallonLabel || customer?.gallonLabel || '').trim(),
              items: itemList
            },
            null,
            { persist: true }
          )
        : res?.order?.assignedBottleIds || [];
      const order = {
        id: orderId,
        createdAt: new Date().toLocaleDateString('en-CA'),
        preferredDeliveryDate: draft.details.date || new Date().toLocaleDateString('en-CA'),
        customerId: customer?.customerRecordId || customer?.id,
        phone: contactPhone,
        gallonLabel: (draft.details.gallonLabel || customer?.gallonLabel || '').trim(),
        address: delivery ? fullAddress : '',
        latitude: delivery ? draft.details.latitude ?? null : null,
        longitude: delivery ? draft.details.longitude ?? null : null,
        status: gateResult.requiresVerification
          ? 'Pending Manager Verification'
          : (res?.order?.status || (isDigital ? 'Pending Confirmation' : 'Confirmed')),
        requiresManagerVerification: gateResult.requiresVerification,
        managerVerificationStatus: gateResult.requiresVerification ? 'pending' : 'none',
        managerVerificationReasons: gateResult.reasons,
        notes: [
          fullAddress,
          `${draft.details.date} · ${draft.details.time}`,
          delivery && deliveryDistanceKm != null ? `Distance: ${deliveryDistanceKm.toFixed(2)} km` : '',
          draft.details.notes,
          verificationNoteTag
        ].filter(Boolean).join(' | '),
        paymentStatus: isDigital ? 'Pending Verification' : 'Unpaid',
        paymentMethod: cleanPaymentMethod,
        paymentReference: cleanPaymentRef,
        ownership: draft.ownership,
        arrangement,
        assignedBottleIds,
        deliveryFee,
        isRush,
        rushFee,
        rushFeePercent: isRush ? Number(draft.rushFeePercent || 0) : 0,
        paymentOption: delivery ? (draft.paymentOption || 'full_online') : (isDigital ? 'full_online' : 'pay_on_pickup'),
        downPaymentPercent: Number(draft.downPaymentPercent || 0),
        downPaymentRequired,
        amountPaid: 0,
        remainingBalance: totalAmount,
        deliveryDistanceKm,
        deliveryFeeBreakdown,
        totalAmount,
        currentStep: 0,
        service: draft.service,
        items: itemList
      };
      setOrders((current) => [order, ...current]);
      if (gateResult.requiresVerification) {
        setNotice(`Order ${orderId} submitted for Pending Manager Verification (${gateResult.summary}). Refilling and delivery start right after Manager approval.`);
      }
      triggerHaptic('success');
      goOrders();
    } catch (err) {
      setNotice(`Could not submit order: ${formatUserFacingSupabaseError(err, 'customer-place-order')}`);
    } finally {
      setSubmitting(false);
    }
  };

  if (recoveryGate) {
    return (
      <CustomerOnboarding
        pendingCustomer={customer}
        initialMode="reset"
        onComplete={(next) => {
          setRecoveryGate(false);
          onOnboard(next);
        }}
      />
    );
  }

  if (!customer && !showAuthGate) {
    if (publicRoute === 'signin' || publicRoute === 'signup') {
      return (
        <CustomerOnboarding
          key={publicRoute}
          pendingCustomer={null}
          initialMode={publicRoute}
          onBackToHome={backToLanding}
          onComplete={onOnboard}
        />
      );
    }
    return (
      <PublicLandingPage
        onSignIn={() => openPublicAuth('signin')}
        onSignUp={() => openPublicAuth('signup')}
      />
    );
  }

  if (!customer || showAuthGate) {
    return (
      <CustomerOnboarding
        key={showAuthGate && customer && !customer.emailVerified ? 'verify' : 'signin'}
        pendingCustomer={customer}
        initialMode={showAuthGate && customer && !customer.emailVerified ? 'verify' : 'signin'}
        autoResendVerification={showAuthGate && Boolean(customer && !customer.emailVerified)}
        onBackToHome={!customer ? backToLanding : null}
        onComplete={onOnboard}
      />
    );
  }

  const isVerified = canCustomerPlaceOrder(customer);
  const ongoingOrdersCount = orders.filter(isActiveOperationalOrder).length;

  const openAddressModal = () => {
    setAddressDraft({
      locationType: customer?.address?.locationType || 'other',
      tower: customer?.address?.tower || '',
      floorNo: customer?.address?.floorNo || '',
      unitNo: customer?.address?.unitNo || '',
      businessName: customer?.address?.businessName || '',
      buildingArea: customer?.address?.buildingArea || '',
      deliveryInstructions: customer?.address?.deliveryInstructions || '',
      street: customer?.address?.street || '',
      barangay: customer?.address?.barangay || 'Fairview',
      city: customer?.address?.city || 'Quezon City',
      landmark: customer?.address?.landmark || '',
      gallonLabel: customer?.gallonLabel || '',
      latitude: customer?.address?.latitude ?? null,
      longitude: customer?.address?.longitude ?? null
    });
    setAddressModalOpen(true);
  };

  const handleSaveAddress = async (address) => {
    const updated = await updateCustomerAddress(customer, address);
    setCustomer(updated);
    setDraft((prev) => ({
      ...prev,
      details: {
        ...prev.details,
        locationType: updated.address?.locationType || 'other',
        tower: updated.address?.tower || '',
        floorNo: updated.address?.floorNo || '',
        unitNo: updated.address?.unitNo || '',
        businessName: updated.address?.businessName || '',
        buildingArea: updated.address?.buildingArea || '',
        deliveryInstructions: updated.address?.deliveryInstructions || '',
        address: updated.address?.street || prev.details.address,
        barangay: updated.address?.barangay || prev.details.barangay,
        city: updated.address?.city || 'Quezon City',
        landmark: updated.address?.landmark || '',
        gallonLabel: updated.gallonLabel || prev.details.gallonLabel,
        latitude: updated.address?.latitude ?? null,
        longitude: updated.address?.longitude ?? null
      }
    }));
    setAddressModalOpen(false);
    setNotice('Saved delivery address and map pin updated.');
  };

  const handlePaymentReference = async (order, reference) => {
    const saved = await managementDataAdapter.submitPaymentReference(order.id, reference);
    setOrders((current) => current.map((item) => item.id === saved.id
      ? { ...item, paymentReference: saved.reference, paymentReferenceReview: '', paymentReferenceReviewReason: '' } : item));
    setNotice('Payment reference saved. It is awaiting station verification.');
  };

  const handleCancelOrder = async (order, reason, note = '') => {
    if (!order || !canCustomerSelfCancel(order)) {
      const msg = getCustomerCancelLockReason(order) || 'Order is already in progress — contact station staff or manager for changes.';
      setNotice(msg);
      throw new Error(msg);
    }
    const cleanReason = String(reason || 'Changed mind / Ordered by mistake').trim();
    const result = await managementDataAdapter.cancelCustomerOrder(order.id, { reason: cleanReason, note });
    const requested = result?.order || {
      ...order,
      cancellationRequestStatus: 'Pending',
      cancellationRequestReason: cleanReason,
      cancellationRequestNote: note,
      cancellationRequestedAt: new Date().toISOString()
    };

    setOrders((current) => current.map((o) => o.id === order.id ? { ...o, ...requested } : o));
    setNotice(`Cancellation request for order ${order.id} was sent. Staff or a manager must approve it before the order is cancelled.`);
  };

  const handleSaveAccount = async (profile) => {
    const updated = await updateCustomerProfile(customer, profile);
    setCustomer(updated);
    account.reload();
    setNotice('Your account details have been saved.');
    setDraft((prev) => ({
      ...prev,
      details: {
        ...prev.details,
        name: updated.fullName,
        phone: updated.phone
      }
    }));
    return updated;
  };

  return (
    <div id="home" className="customer-site">
      <NavBarCustomer
        customer={customer}
        avatarUrl={account.avatarUrl}
        orders={orders}
        savedDrafts={savedDrafts}
        onResumeDraft={handleResumeDraft}
        page={page}
        ongoingCount={ongoingOrdersCount}
        onHome={goHome}
        onOrder={() => startOrder()}
        onOrders={goOrders}
        onOpenAddress={openAddressModal}
        onAccount={goAccount}
        onVerifyEmail={openVerificationGate}
        onSignOut={handleSignOut}
      />
      <main className="customer-main container-fluid px-3 px-md-4">
        {!isVerified && (
          <div className="customer-unverified-banner" role="alert">
            <FiAlertTriangle aria-hidden="true" />
            <span>
              <strong>Email verification pending:</strong> Verify <code>{customer.email}</code> to place water delivery orders.
            </span>
            <button type="button" onClick={openVerificationGate}>Verify Now</button>
          </div>
        )}

        {page === 'home' && (
          <>
            <section className="hero-banner" aria-labelledby="hero-title">
              <div className="hero-content">
                <p className="hero-eyebrow">{buildWelcomeGreeting(customer?.fullName, 'customer').toUpperCase()} · MILAN RESIDENZE, FAIRVIEW QC</p>
                <h1 id="hero-title">Fresh purified &amp; alkaline water, delivered fast.</h1>
                <button className="btn hero-action" type="button" onClick={() => startOrder()}>
                  Order Now <FiArrowRight />
                </button>
              </div>
              <img className="hero-model" src={model} alt="AquaBest ambassador holding bottled water" />
            </section>

            <section className="section-block" id="products" aria-labelledby="offer-title">
              <h2 id="offer-title" className="section-title">What We Offer</h2>
              <p className="panel-hint">Purified, Mineral &amp; Alkaline Water · 5 Gallon, 1 Liter, 500 ml &amp; 350 ml · Refill Only or Refill with Bottle.</p>
              <div className="row g-3">
                <div className="col-6">
                  <article className="product-card h-100">
                    <div className="product-illustration offer-illustration">
                      <img className="offer-bottle" src={ownBottle} alt="AquaBest refill my own container service" />
                    </div>
                    <h3>Refill My Container</h3>
                    <p>From ₱7 (350 ml) · 5 Gal: ₱40 Mineral, ₱50 Purified, ₱70 Alkaline.</p>
                    <button className="btn add-button" onClick={() => startOrder('own')} type="button">
                      Order Refill <FiArrowRight />
                    </button>
                  </article>
                </div>
                <div className="col-6">
                  <article className="product-card h-100">
                    <div className="product-illustration offer-illustration">
                      <img className="offer-bottle" src={buyBottle} alt="AquaBest provided water container service" />
                    </div>
                    <h3>New Gallon + Water</h3>
                    <p>Refill with Bottle: ₱12–₱25 small bottles · ₱260–₱270 for 5 Gallon.</p>
                    <button className="btn add-button" onClick={() => startOrder('sold')} type="button">
                      Order Container <FiArrowRight />
                    </button>
                  </article>
                </div>
              </div>
            </section>

            <section className="bulk-card" aria-labelledby="bulk-title">
              <img className="bulk-product-image" src={bottleBundle} alt="AquaBest bulk and Ayala commercial water services" />
              <div>
                <h2 id="bulk-title">Ayala Commercial Refills</h2>
                <p>Commercial 5-gallon refills for Ayala offices and clinics. Call the station for bulk orders.</p>
                <a href="tel:09994544981" className="bulk-link">Call Milan Residenze Station <FiArrowRight size={15} /></a>
              </div>
            </section>

            <section className="why-section" aria-labelledby="why-title">
              <h2 id="why-title" className="section-title">Why AquaBest?</h2>
              <div className="row g-2">
                {[
                  { label: 'Multi-Stage Purification', Icon: FiDroplet },
                  { label: 'DOH Regular Testing', Icon: FiActivity },
                  { label: 'Labeled & Sealed Gallons', Icon: FiShield }
                ].map(({ label, Icon }) => (
                  <div className="col-4" key={label}>
                    <div className="why-item">
                      <span><Icon size={23} /></span>
                      <p>{label}</p>
                    </div>
                  </div>
                ))}
              </div>
              <article className="why-care-card">
                <div className="why-care-text">
                  <h3>Care in Every Order</h3>
                  <p>Tag your unit or gallon label once — we return your exact sanitized containers every delivery.</p>
                </div>
                <img src={explainingModel} alt="AquaBest team member assisting a customer" />
              </article>
            </section>

            <section className="tips-section" aria-labelledby="tips-title">
              <h2 id="tips-title" className="section-title">Water Tips</h2>
              <div className="tips-track" aria-label="Swipe for water tips">
                {tips.map((tip, index) => (
                  <article className="tip-card" key={tip}>
                    <span>TIP {String(index + 1).padStart(2, '0')}</span>
                    <p>{tip}</p>
                  </article>
                ))}
              </div>
            </section>
          </>
        )}

        {page === 'order' && (
          <>
            {notice && (
              <div className="order-notice" role="status">
                <FiMapPin />
                {notice}
                <button type="button" onClick={goOrders}>My Orders</button>
              </div>
            )}
            {step === 1 && <OrderWaterStep1 draft={draft} products={liveProducts} updateDraft={updateDraft} onSaveDraft={handleSaveDraft} onNext={() => moveStep(2)} />}
            {step === 2 && (
              <OrderDetailsStep2
                draft={draft}
                products={liveProducts}
                updateDraft={updateDraft}
                onSaveDraft={handleSaveDraft}
                onBack={() => moveStep(1)}
                onNext={() => moveStep(3)}
                verifiedPhone={customer.phone}
              />
            )}
            {step === 3 && (
              <ReviewOrderStep3
                draft={draft}
                products={liveProducts}
                canPlaceOrder={isVerified}
                submitting={submitting}
                onSaveDraft={handleSaveDraft}
                onVerifyEmail={openVerificationGate}
                onBack={() => moveStep(2)}
                onEditWater={() => moveStep(1)}
                onEditDetails={() => moveStep(2)}
                onPlaceOrder={placeOrder}
              />
            )}
          </>
        )}

        {page === 'orders' && (
          <MyOrders
            orders={orders}
            savedDrafts={savedDrafts}
            products={liveProducts}
            customer={customer}
            custody={custody}
            onOpenCustody={() => setCustodyModalOpen(true)}
            onResumeDraft={handleResumeDraft}
            onDeleteDraft={handleDeleteDraft}
            onCancelOrder={handleCancelOrder}
            onSaveReference={handlePaymentReference}
            onBack={goHome}
            onNewOrder={() => startOrder()}
            onReorder={onReorder}
          />
        )}
        {page === 'account' && (
          <CustomerAccountManagement
            key={JSON.stringify([customer?.id, customer?.firstName, customer?.lastName, customer?.suffix, customer?.phone])}
            customer={customer}
            account={account}
            onSave={handleSaveAccount}
            onEditAddress={openAddressModal}
            onBack={goHome}
          />
        )}
      </main>

      <nav className="ab-cust-mobile-bottom" aria-label="Customer mobile navigation">
        <button type="button" className={page === 'home' ? 'active' : ''} onClick={goHome}>
          <FiHome aria-hidden="true" />
          <span>Home</span>
        </button>
        <button type="button" className={page === 'order' ? 'active' : ''} onClick={() => startOrder()}>
          <FiDroplet aria-hidden="true" />
          <span>Order Water</span>
        </button>
        <button type="button" className={page === 'orders' ? 'active' : ''} onClick={goOrders}>
          <FiPackage aria-hidden="true" />
          <span>My Orders</span>
        </button>
        <button type="button" className={page === 'account' ? 'active' : ''} onClick={goAccount}>
          <FiUser aria-hidden="true" />
          <span>Account</span>
        </button>
      </nav>

      <DeliveryAddressDialog
        open={addressModalOpen}
        value={addressDraft}
        idPrefix="saved-addr"
        title="Saved Delivery Location"
        confirmLabel="Save Address & Pin"
        onCancel={() => setAddressModalOpen(false)}
        onConfirm={handleSaveAddress}
      />

      <CustomerCustodyModal
        open={custodyModalOpen}
        custody={custody}
        onClose={() => setCustodyModalOpen(false)}
      />
    </div>
  );
}
