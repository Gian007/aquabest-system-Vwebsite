import { useEffect, useRef, useState } from 'react';
import { FiArrowRight, FiDroplet, FiShield, FiActivity, FiMapPin, FiAlertTriangle, FiSave, FiX } from 'react-icons/fi';
import NavBarCustomer from './Component_Customer/navBarCustomer.jsx';
import CustomerAccountManagement from './Component_Customer/CustomerAccountManagement.jsx';
import CustomerOnboarding from './Component_Customer/CustomerOnboarding.jsx';
import OrderWaterStep1 from './Component_Customer/OrderWaterStep1.jsx';
import OrderDetailsStep2 from './Component_Customer/OrderDetailsStep2.jsx';
import ReviewOrderStep3 from './Component_Customer/ReviewOrderStep3.jsx';
import MyOrders from './Component_Customer/MyOrders.jsx';
import { isDelivery } from './Component_Customer/orderData.js';
import {
  buildCancellationNote,
  canCustomerSelfCancel,
  getCustomerCancelLockReason
} from '../utils/orderStatusWorkflow.js';
import {
  fetchLiveProducts,
  getCachedProducts,
  getDynamicUnitPrice,
  subscribeProductCatalog
} from '../services/productCatalogService.js';
import { canCustomerPlaceOrder, getCustomerSession, signOutCustomer, updateCustomerAddress, updateCustomerProfile } from '../services/customerAuth.js';
import CustomerLocationPinPicker from '../components/CustomerLocationPinPicker.jsx';
import { managementDataAdapter } from '../services/managementDataAdapter.js';
import { formatPaymentMethodLabel } from '../components/PaymentMethodIcons.jsx';
import { isDigitalPaymentMethod } from '../services/paymentConfigService.js';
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
const getCustomerOrdersKey = (customer) => {
  const ownerKey = customer?.customerRecordId || customer?.id || customer?.email?.trim().toLowerCase();
  return ownerKey ? `${CUSTOMER_ORDERS_KEY}:${String(ownerKey).replace(/[^a-zA-Z0-9@._-]/g, '_')}` : null;
};
const tips = [
  'Keep drinking water within reach throughout your day.',
  'Wash reusable 5-gallon containers regularly and keep caps sealed.',
  'Add your unit or gallon label (e.g. T9-111) so riders return your exact containers.'
];

const emptyQuantities = () => ({
  purified_round5: 0,
  purified_slim5: 0,
  alkaline5: 0,
  ayala_commercial5: 0
});

const makeDraft = (customer, quantities = emptyQuantities()) => ({
  ownership: 'own',
  arrangement: 'refill',
  quantities: { ...emptyQuantities(), ...quantities },
  service: 'pickup-return',
  deliveryFee: 0,
  paymentMethod: 'Cash',
  paymentReference: '',
  details: {
    address: customer?.address?.street || '',
    barangay: customer?.address?.barangay || 'Fairview',
    landmark: customer?.address?.landmark || '',
    latitude: customer?.address?.latitude ?? null,
    longitude: customer?.address?.longitude ?? null,
    gallonLabel: customer?.gallonLabel || '',
    name: customer?.fullName || '',
    phone: customer?.phone || '',
    date: new Date().toLocaleDateString('en-CA'),
    time: 'Morning (9 AM–12 PM)',
    notes: ''
  }
});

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
      if (Array.isArray(parsed)) {
        return parsed.map((o) => ({
          ...o,
          paymentMethod: formatPaymentMethodLabel(o.paymentMethod || 'Cash')
        }));
      }
    }
  } catch {
    // Fallback to sampleData in demo mode
  }
  return managementDataAdapter.isDemo ? sampleData.orders.filter((o) =>
    String(o.customerId || '') === String(customer?.customerRecordId || customer?.id || '')
  ) : [];
};

export default function CustomerWeb() {
  const [customer, setCustomer] = useState(() => getCustomerSession());
  const [showAuthGate, setShowAuthGate] = useState(false);
  const [addressModalOpen, setAddressModalOpen] = useState(false);
  const [addressDraft, setAddressDraft] = useState({
    street: '',
    barangay: 'Fairview',
    landmark: '',
    gallonLabel: '',
    latitude: null,
    longitude: null
  });
  const [addressError, setAddressError] = useState('');
  const [savingAddress, setSavingAddress] = useState(false);
  const [page, setPage] = useState('home');
  const [step, setStep] = useState(1);
  const [draft, setDraft] = useState(() => makeDraft(getCustomerSession()));
  const [orders, setOrders] = useState(() => readSavedOrders(getCustomerSession()));
  const [liveProducts, setLiveProducts] = useState(() => getCachedProducts({ activeOnly: true }));
  const [notice, setNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const prevStatusesRef = useRef(new Map());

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
            if (Object.hasOwn(quantities, item.sizeId)) quantities[item.sizeId] = item.quantity;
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
                gallonLabel: o.gallonLabel || customer.gallonLabel || '',
                status: o.status,
                paymentStatus: o.paymentStatus,
                paymentMethod: formatPaymentMethodLabel(o.paymentMethod || 'Cash'),
                paymentReference: o.reference || '',
                ownership: o.ownership || 'own',
                arrangement: o.arrangement || 'refill',
                deliveryFee: o.deliveryFee || 0,
                totalAmount: o.amount,
                amount: o.amount,
                actualEmptiesCollected: o.actualEmptiesCollected,
                notes: o.notes || '',
                cancelReason: o.cancelReason || '',
                cancelledBy: o.cancelledBy || '',
                cancelledAt: o.cancelledAt || null,
                processSteps: Array.isArray(o.processSteps) ? o.processSteps : [],
                service: o.service === 'Collect & Return (Same Bottles)' ? 'pickup-return' : o.service === 'Drop-off for Later Pickup' ? 'dropoff-pickup' : 'delivery',
                items: o.items || []
              }))
          : [];
        if (!managementDataAdapter.isDemo) {
          setOrders(matchingFromServer);
        }
      } catch (err) {
        if (!managementDataAdapter.isDemo && err?.message) {
          setNotice((prev) => prev || `Live order sync error: ${err.message}`);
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

  const scrollTop = () => window.scrollTo(0, 0);

  const onOnboard = (next) => {
    setCustomer(next);
    setOrders(readSavedOrders(next));
    prevStatusesRef.current.clear();
    setShowAuthGate(false);
    setDraft(makeDraft(next));
    setPage('home');
    scrollTop();
  };

  const handleSignOut = async () => {
    await signOutCustomer();
    setCustomer(null);
    setShowAuthGate(false);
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
    const ongoing = orders.filter((o) => !['Completed', 'Cancelled'].includes(o.status));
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
      if (Object.hasOwn(quantities, item.sizeId)) quantities[item.sizeId] = item.quantity;
    }
    startOrder(order.ownership || 'own', quantities);
  };

  const updateDraft = (partial) => setDraft((current) => ({ ...current, ...partial }));
  const moveStep = (next) => { setStep(next); scrollTop(); };

  const placeOrder = async () => {
    if (!canCustomerPlaceOrder(customer)) {
      setNotice('Verify your email address before placing a delivery order.');
      openVerificationGate();
      return;
    }
    if (submitting) return;
    setSubmitting(true);
    try {
      const arrangement = draft.ownership === 'sold' ? 'purchase' : draft.ownership === 'lent' ? 'returnable' : 'refill';
      const delivery = isDelivery(draft.service);
      const deliveryFee = delivery ? Math.max(0, Number(draft.deliveryFee || 0)) : 0;
      const itemList = Object.entries(draft.quantities)
        .filter(([, quantity]) => Number(quantity) > 0)
        .map(([sizeId, quantity]) => ({
          sizeId,
          quantity: Number(quantity),
          unitPrice: getDynamicUnitPrice(sizeId, draft.ownership, arrangement, liveProducts)
        }));
      const itemsSubtotal = itemList.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
      const totalAmount = itemsSubtotal + (itemsSubtotal > 0 ? deliveryFee : 0);

      const serviceName =
        draft.service === 'pickup-return'
          ? 'Collect & Return (Same Bottles)'
          : draft.service === 'dropoff-pickup'
            ? 'Drop-off for Later Pickup'
            : 'Delivery';

      const cleanPaymentMethod = formatPaymentMethodLabel(draft.paymentMethod || 'Cash');
      const isDigital = isDigitalPaymentMethod(cleanPaymentMethod);

      const fullAddress = delivery
        ? `${draft.details.address}, ${draft.details.barangay}${draft.details.landmark ? ` (${draft.details.landmark})` : ''}`
        : 'Station Pickup';

      const res = await managementDataAdapter.createOrder({
        customerId: customer.customerRecordId || customer.id,
        customer: draft.details.name.trim() || customer.fullName,
        phone: customer.phone || draft.details.phone || '',
        address: delivery ? fullAddress : '',
        latitude: delivery ? draft.details.latitude ?? null : null,
        longitude: delivery ? draft.details.longitude ?? null : null,
        gallonLabel: (draft.details.gallonLabel || customer.gallonLabel || '').trim(),
        source: 'Online',
        service: serviceName,
        ownership: draft.ownership,
        arrangement,
        deliveryFee,
        paymentMethod: cleanPaymentMethod,
        paymentStatus: isDigital ? 'Pending Verification' : 'Unpaid',
        reference: draft.paymentReference || '',
        notes: [
          fullAddress,
          `${draft.details.date} · ${draft.details.time}`,
          draft.details.notes
        ].filter(Boolean).join(' | '),
        date: new Date().toLocaleDateString('en-CA'),
        items: itemList
      });

      const orderId = res?.order?.id || `AB-${String(Date.now()).slice(-6)}`;
      const order = {
        id: orderId,
        createdAt: new Date().toLocaleDateString('en-CA'),
        customerId: customer?.customerRecordId || customer?.id,
        gallonLabel: (draft.details.gallonLabel || customer?.gallonLabel || '').trim(),
        address: delivery ? fullAddress : '',
        latitude: delivery ? draft.details.latitude ?? null : null,
        longitude: delivery ? draft.details.longitude ?? null : null,
        status: 'Pending Confirmation',
        paymentStatus: isDigital ? 'Pending Verification' : 'Unpaid',
        paymentMethod: cleanPaymentMethod,
        paymentReference: draft.paymentReference || '',
        ownership: draft.ownership,
        arrangement,
        deliveryFee,
        totalAmount,
        currentStep: 0,
        service: draft.service,
        items: itemList
      };
      setOrders((current) => [order, ...current]);
      triggerHaptic('success');
      goOrders();
    } catch (err) {
      setNotice(`Could not submit order: ${err?.message || 'Please try again.'}`);
    } finally {
      setSubmitting(false);
    }
  };

  if (!customer || showAuthGate) {
    return (
      <CustomerOnboarding
        pendingCustomer={customer}
        initialMode={showAuthGate && customer && !customer.emailVerified ? 'verify' : 'signin'}
        autoResendVerification={showAuthGate && Boolean(customer && !customer.emailVerified)}
        onComplete={onOnboard}
      />
    );
  }

  const isVerified = canCustomerPlaceOrder(customer);
  const ongoingOrdersCount = orders.filter((o) => !['Completed', 'Cancelled'].includes(o.status)).length;

  const openAddressModal = () => {
    setAddressError('');
    setAddressDraft({
      street: customer?.address?.street || '',
      barangay: customer?.address?.barangay || 'Fairview',
      landmark: customer?.address?.landmark || '',
      gallonLabel: customer?.gallonLabel || '',
      latitude: customer?.address?.latitude ?? null,
      longitude: customer?.address?.longitude ?? null
    });
    setAddressModalOpen(true);
  };

  const handleSaveAddress = async (e) => {
    e.preventDefault();
    if (savingAddress) return;
    setAddressError('');
    setSavingAddress(true);
    try {
      const updated = await updateCustomerAddress(customer, addressDraft);
      setCustomer(updated);
      setDraft((prev) => ({
        ...prev,
        details: {
          ...prev.details,
          address: updated.address?.street || prev.details.address,
          barangay: updated.address?.barangay || prev.details.barangay,
          landmark: updated.address?.landmark || '',
          gallonLabel: updated.gallonLabel || prev.details.gallonLabel,
          latitude: updated.address?.latitude ?? null,
          longitude: updated.address?.longitude ?? null
        }
      }));
      setAddressModalOpen(false);
      setNotice('Saved delivery address and map pin updated.');
    } catch (err) {
      setAddressError(err?.message || 'Could not save your address.');
    } finally {
      setSavingAddress(false);
    }
  };

  const handleCancelOrder = async (order, reason, note = '') => {
    if (!order || !canCustomerSelfCancel(order)) {
      const msg = getCustomerCancelLockReason(order) || 'Order is already in progress — contact station staff or manager for changes.';
      setNotice(msg);
      throw new Error(msg);
    }
    const cleanReason = String(reason || 'Changed mind / Ordered by mistake').trim();
    const nowIso = new Date().toISOString();
    const mergedNotes = buildCancellationNote(order.notes, cleanReason, note, 'Customer');

    if (!managementDataAdapter.isDemo) {
      await managementDataAdapter.cancelCustomerOrder(order.id, {
        reason: cleanReason,
        note,
        existingNotes: order.notes || ''
      });
    } else {
      await managementDataAdapter.cancelCustomerOrder(order.id, { reason: cleanReason, note });
    }

    setOrders((current) =>
      current.map((o) =>
        o.id === order.id
          ? {
              ...o,
              status: 'Cancelled',
              cancelReason: cleanReason,
              cancelledBy: 'Customer',
              cancelledAt: nowIso,
              notes: mergedNotes,
              processSteps: [...new Set([...(o.processSteps || []), 'Cancelled'])]
            }
          : o
      )
    );
    setNotice(`Order ${order.id} was cancelled and moved to Order History.`);
  };

  const handleSaveAccount = async (profile) => {
    const updated = await updateCustomerProfile(customer, profile);
    setCustomer(updated);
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
                <p className="hero-eyebrow">MILAN RESIDENZE · FAIRVIEW, QUEZON CITY</p>
                <h1 id="hero-title">Fresh purified &amp; alkaline water, delivered fast.</h1>
                <button className="btn hero-action" type="button" onClick={() => startOrder()}>
                  Order Now <FiArrowRight />
                </button>
              </div>
              <img className="hero-model" src={model} alt="AquaBest ambassador holding bottled water" />
            </section>

            <section className="section-block" id="products" aria-labelledby="offer-title">
              <h2 id="offer-title" className="section-title">What We Offer</h2>
              <p className="panel-hint">Purified 5-Gallon ₱45 · Alkaline 5-Gallon ₱65 · Ayala Commercial ₱45.</p>
              <div className="row g-3">
                <div className="col-6">
                  <article className="product-card h-100">
                    <div className="product-illustration offer-illustration">
                      <img className="offer-bottle" src={ownBottle} alt="AquaBest refill my own container service" />
                    </div>
                    <h3>Refill My Container</h3>
                    <p>₱45 Purified · ₱65 Alkaline refill.</p>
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
                    <p>₱180 Purified · ₱200 Alkaline or Lent.</p>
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
                <h2 id="bulk-title">Ayala Commercial &amp; Dispenser Accounts</h2>
                <p>Fixed ₱45 commercial 5-gallon refills with lent water dispenser support for offices &amp; clinics.</p>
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
            {step === 1 && <OrderWaterStep1 draft={draft} products={liveProducts} updateDraft={updateDraft} onNext={() => moveStep(2)} />}
            {step === 2 && (
              <OrderDetailsStep2
                draft={draft}
                updateDraft={updateDraft}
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
            products={liveProducts}
            customer={customer}
            onCancelOrder={handleCancelOrder}
            onBack={goHome}
            onNewOrder={() => startOrder()}
            onReorder={onReorder}
          />
        )}
        {page === 'account' && (
          <CustomerAccountManagement
            customer={customer}
            onSave={handleSaveAccount}
            onEditAddress={openAddressModal}
            onBack={goHome}
          />
        )}
      </main>

      {addressModalOpen && (
        <div className="ab-map-modal-backdrop" onClick={() => !savingAddress && setAddressModalOpen(false)}>
          <section
            className="ab-map-modal ab-addr-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Saved delivery address and map pin"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="ab-map-modal-head">
              <div className="ab-map-modal-title">
                <span className="ab-map-modal-kicker"><FiMapPin size={12} aria-hidden="true" /> ACCOUNT ADDRESS &amp; MAP PIN</span>
                <h2>Saved Delivery Location</h2>
              </div>
              <button
                type="button"
                className="ab-map-modal-close"
                aria-label="Close saved address dialog"
                onClick={() => !savingAddress && setAddressModalOpen(false)}
              >
                <FiX size={18} />
              </button>
            </header>

            <form className="ab-addr-modal-form" onSubmit={handleSaveAddress}>
              <div className="ab-addr-grid">
                <div>
                  <label htmlFor="saved-addr-street">House / unit / tower and street</label>
                  <input
                    id="saved-addr-street"
                    className="form-control"
                    value={addressDraft.street}
                    onChange={(e) => setAddressDraft((p) => ({ ...p, street: e.target.value }))}
                    placeholder="e.g. Tower 9 Unit 111, Trees Residences"
                    required
                    maxLength={150}
                  />
                </div>
                <div>
                  <label htmlFor="saved-addr-barangay">Barangay / subdivision</label>
                  <input
                    id="saved-addr-barangay"
                    className="form-control"
                    value={addressDraft.barangay}
                    onChange={(e) => setAddressDraft((p) => ({ ...p, barangay: e.target.value }))}
                    placeholder="Fairview, Quezon City"
                    required
                    maxLength={80}
                  />
                </div>
                <div>
                  <label htmlFor="saved-addr-landmark">Landmark (optional)</label>
                  <input
                    id="saved-addr-landmark"
                    className="form-control"
                    value={addressDraft.landmark}
                    onChange={(e) => setAddressDraft((p) => ({ ...p, landmark: e.target.value }))}
                    placeholder="Lobby, gate, or nearest landmark"
                    maxLength={120}
                  />
                </div>
                <div>
                  <label htmlFor="saved-addr-label">Gallon label / unit tag (optional)</label>
                  <input
                    id="saved-addr-label"
                    className="form-control"
                    value={addressDraft.gallonLabel}
                    onChange={(e) => setAddressDraft((p) => ({ ...p, gallonLabel: e.target.value }))}
                    placeholder="e.g. T9-111"
                    maxLength={40}
                  />
                </div>
              </div>

              <CustomerLocationPinPicker
                latitude={addressDraft.latitude}
                longitude={addressDraft.longitude}
                compactHint="Optional: Pin your location alongside Milan Residenze Fairview for faster delivery routing."
                onChange={(lat, lng) => setAddressDraft((p) => ({ ...p, latitude: lat, longitude: lng }))}
              />

              {addressError && <p className="onboarding-error" role="alert">{addressError}</p>}

              <div className="ab-addr-modal-actions">
                <button
                  type="button"
                  className="ab-map-close-btn"
                  disabled={savingAddress}
                  onClick={() => setAddressModalOpen(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="ab-map-gmaps-btn" disabled={savingAddress}>
                  <FiSave size={15} aria-hidden="true" />
                  {savingAddress ? 'Saving…' : 'Save Address & Pin'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
