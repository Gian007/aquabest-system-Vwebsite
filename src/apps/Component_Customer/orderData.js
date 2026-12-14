import {
  DEMO_PRICES,
  DEMO_PURCHASE_PRICES,
  formatMoney,
  getCatalogUnitPrice
} from '../../data/managerDemo.js';
import { OFFICIAL_SEED_CATALOG, getCatalogItemPrice } from '../../data/officialProductCatalog.js';
import { normalizePaymentMethodKey } from '../../services/paymentConfigService.js';

export const CUSTOMER_REFILL_PRICES = Object.freeze({ ...DEMO_PRICES });
export const CUSTOMER_PURCHASE_PRICES = Object.freeze({ ...DEMO_PURCHASE_PRICES });

export const bottleOptions = OFFICIAL_SEED_CATALOG.map((p) => ({
  id: p.id,
  name: p.name,
  label: p.label,
  waterType: p.waterType,
  sizeLabel: p.sizeLabel,
  containerType: p.containerType,
  shape: p.shape,
  description: p.description,
  category: p.category,
  image: '',
  displayImage: '',
  price: p.refillPrice,
  refillPrice: p.refillPrice,
  purchasePrice: p.purchasePrice,
  bottlePrice: p.bottlePrice
}));

export const BOTTLE_OWNERSHIP_CHOICES = Object.freeze([
  {
    id: 'own',
    label: 'Customer-Owned Container (Refill Only)',
    shortLabel: 'Own Container (Refill)',
    detail: 'Refill Only rates applied per water type & size (5 Gal, 1 L, 500 ml, 350 ml).'
  },
  {
    id: 'lent',
    label: 'Store-Owned Lent / Borrowed',
    shortLabel: 'Borrow Store Gallon',
    detail: 'Borrow an AquaBest 5-gallon container (Refill Only rate; tracked for return).'
  },
  {
    id: 'sold',
    label: 'Refill with Bottle (New Bottle + Water)',
    shortLabel: 'New Bottle + Water',
    detail: 'Refill with Bottle rates applied per water type & container size.'
  }
]);

export const serviceOptions = {
  own: [
    { id: 'pickup-return', name: 'Collect & Return (Same Bottles)', detail: 'Rider picks up your labeled empty gallons, refills them, and delivers them back.' },
    { id: 'dropoff-return', name: 'Drop-off & Delivery', detail: 'Drop off your empty gallons at Milan Residenze; AquaBest delivers once refilled.' },
    { id: 'dropoff-pickup', name: 'Drop-off for Later Pickup', detail: 'Leave your labeled gallons at the station and collect them later.' }
  ],
  lent: [
    { id: 'delivery', name: 'Delivery', detail: 'AquaBest delivers filled store-owned gallons (tracked as lent containers).' },
    { id: 'dropoff-pickup', name: 'Station Pickup', detail: 'Reserve filled store-owned gallons to collect at Milan Residenze.' }
  ],
  sold: [
    { id: 'delivery', name: 'Delivery', detail: 'AquaBest delivers brand-new filled containers directly to your door.' },
    { id: 'dropoff-pickup', name: 'Station Pickup', detail: 'Collect your brand-new filled containers at Milan Residenze.' }
  ],
  // Legacy compatibility alias
  store: [
    { id: 'delivery', name: 'Delivery', detail: 'AquaBest delivers the requested containers to you.' },
    { id: 'dropoff-pickup', name: 'Station Pickup', detail: 'Collect your containers at Milan Residenze.' }
  ]
};

export const CUSTOMER_PAYMENT_METHODS = Object.freeze([
  {
    id: 'Cash',
    key: 'cash',
    labelDelivery: 'Cash on Delivery (COD)',
    labelPickup: 'Pay Upon Pickup (Cash)',
    detailDelivery: 'Pay remaining balance in cash to the delivery rider upon handover.',
    detailPickup: 'Pay directly at the AquaBest Milan Residenze counter upon pickup.',
    requiresReference: false
  },
  {
    id: 'GCash',
    key: 'gcash',
    labelDelivery: 'GCash',
    labelPickup: 'GCash',
    detailDelivery: 'Scan station GCash QR or transfer; verified by station staff.',
    detailPickup: 'Scan station GCash QR at counter; verified by station staff.',
    requiresReference: true
  },
  {
    id: 'BPI',
    key: 'bpi',
    labelDelivery: 'BPI',
    labelPickup: 'BPI',
    detailDelivery: 'Transfer via BPI QR or account; verified by station staff.',
    detailPickup: 'Transfer via BPI QR or account; verified by station staff.',
    requiresReference: true
  },
  {
    id: 'BDO',
    key: 'bdo',
    labelDelivery: 'BDO',
    labelPickup: 'BDO',
    detailDelivery: 'Transfer via BDO QR or account; verified by station staff.',
    detailPickup: 'Transfer via BDO QR or account; verified by station staff.',
    requiresReference: true
  }
]);

export const getUnitPrice = (sizeId, ownership = 'own', arrangement = 'refill', products = null) => {
  if (Array.isArray(products) && products.length) {
    const found = products.find((p) => p.id === sizeId);
    if (found) return getCatalogItemPrice(found, ownership, arrangement);
  }
  return getCatalogUnitPrice(sizeId, ownership, arrangement);
};

export const calculateLineTotal = (sizeId, quantity, ownership = 'own', arrangement = 'refill', products = null) => {
  const qty = Math.max(0, Number(quantity) || 0);
  return qty * getUnitPrice(sizeId, ownership, arrangement, products);
};

export const calculateOrderTotal = (quantities = {}, ownership = 'own', arrangement = 'refill', deliveryFee = 0, products = null) => {
  const itemsTotal = Object.entries(quantities).reduce(
    (sum, [sizeId, qty]) => sum + calculateLineTotal(sizeId, qty, ownership, arrangement, products),
    0
  );
  const fee = Math.max(0, Number(deliveryFee) || 0);
  return itemsTotal + (itemsTotal > 0 ? fee : 0);
};

export const getPaymentMethodLabel = (methodId = 'Cash', delivery = true) => {
  const key = normalizePaymentMethodKey(methodId);
  const found = CUSTOMER_PAYMENT_METHODS.find((m) => m.key === key) || CUSTOMER_PAYMENT_METHODS[0];
  return delivery ? found.labelDelivery : found.labelPickup;
};

export const formatCustomerMoney = formatMoney;
export const countBottles = (quantities = {}) => Object.values(quantities).reduce((sum, n) => sum + (Number(n) || 0), 0);
export const selectedBottles = (quantities = {}) => bottleOptions.filter((item) => (quantities[item.id] || 0) > 0);
export const isDelivery = (service) => service !== 'walkin' && service !== 'dropoff-pickup';
