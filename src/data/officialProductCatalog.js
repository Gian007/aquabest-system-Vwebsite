// Official AquaBest Water Refilling Station Product Catalog & Item-Dependent Pricing
// Pure ESM module (no image/JSX imports) so frontend components, adapters, receipts,
// and Node unit tests all share one single source of truth.

export const WATER_TYPE_OPTIONS = Object.freeze([
  'Purified Water',
  'Mineral Water',
  'Alkaline Water'
]);

export const CONTAINER_SIZE_OPTIONS = Object.freeze([
  '5 Gallon',
  '1 Liter',
  '500 ml',
  '350 ml'
]);

export const GALLON_SIZE_MIN = 0.5;
export const GALLON_SIZE_MAX = 20;
export const GALLON_SIZE_INCREMENT = 0.5;

export function formatGallonSizeLabel(gallons) {
  const n = Number(gallons);
  if (!Number.isFinite(n) || n <= 0) return '5 Gallon';
  const rounded = Number(n.toFixed(2));
  return `${rounded} Gallon`;
}

export function parseGallonSizeNumber(sizeLabel = '') {
  const match = String(sizeLabel || '').trim().match(/^(\d+(?:\.\d+)?)\s*(?:gal|gallon|gallons)\b/i);
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function computeDefaultBottlePrice(purchasePrice, refillPrice) {
  const withBottle = Number(purchasePrice);
  const refill = Number(refillPrice);
  if (!Number.isFinite(withBottle) || !Number.isFinite(refill)) return 0;
  return Math.max(0, Number((withBottle - refill).toFixed(2)));
}

export function inferWaterType(name = '', rawWaterType = '') {
  const direct = String(rawWaterType || '').trim();
  if (WATER_TYPE_OPTIONS.includes(direct)) return direct;
  const text = `${direct} ${name}`.toLowerCase();
  if (text.includes('alkaline')) return 'Alkaline Water';
  if (text.includes('mineral')) return 'Mineral Water';
  return 'Purified Water';
}

export function inferSizeLabel(name = '', containerType = '', rawSizeLabel = '') {
  const direct = String(rawSizeLabel || '').trim();
  if (CONTAINER_SIZE_OPTIONS.includes(direct)) return direct;
  const directGallons = parseGallonSizeNumber(direct);
  if (directGallons != null) return formatGallonSizeLabel(directGallons);
  const text = `${direct} ${name} ${containerType}`.toLowerCase();
  const customGalMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:gal|gallon|gallons)\b/i);
  if (customGalMatch) {
    const gal = Number(customGalMatch[1]);
    if (Number.isFinite(gal) && gal > 0) return formatGallonSizeLabel(gal);
  }
  if (/\b350\s*ml\b/.test(text)) return '350 ml';
  if (/\b500\s*ml\b/.test(text)) return '500 ml';
  if (/\b1\s*(l|liter|litre)\b/.test(text)) return '1 Liter';
  return '5 Gallon';
}

export const OFFICIAL_AQUABEST_ITEMS = Object.freeze([
  // Purified Water (4 sizes)
  {
    id: 'purified_5gal',
    name: 'Purified Water — 5 Gallon',
    label: 'Purified Water — 5 Gallon',
    waterType: 'Purified Water',
    sizeLabel: '5 Gallon',
    containerType: '5 Gallon',
    shape: '5 Gallon',
    refillPrice: 50,
    purchasePrice: 260,
    bottlePrice: 210,
    refillCost: 12,
    purchaseCost: 135,
    category: 'Water Refill',
    availability: 'Walk-in & Online',
    description: 'Multi-stage purified drinking water in standard 5-gallon container.',
    active: true
  },
  {
    id: 'purified_1l',
    name: 'Purified Water — 1 Liter',
    label: 'Purified Water — 1 Liter',
    waterType: 'Purified Water',
    sizeLabel: '1 Liter',
    containerType: '1 Liter',
    shape: '1 Liter',
    refillPrice: 15,
    purchasePrice: 20,
    bottlePrice: 5,
    refillCost: 4,
    purchaseCost: 8,
    category: 'Water Refill',
    availability: 'Walk-in & Online',
    description: 'Crisp purified drinking water in handy 1-liter bottle.',
    active: true
  },
  {
    id: 'purified_500ml',
    name: 'Purified Water — 500 ml',
    label: 'Purified Water — 500 ml',
    waterType: 'Purified Water',
    sizeLabel: '500 ml',
    containerType: '500 ml',
    shape: '500 ml',
    refillPrice: 10,
    purchasePrice: 15,
    bottlePrice: 5,
    refillCost: 3,
    purchaseCost: 6,
    category: 'Water Refill',
    availability: 'Walk-in & Online',
    description: 'On-the-go 500 ml purified drinking water bottle.',
    active: true
  },
  {
    id: 'purified_350ml',
    name: 'Purified Water — 350 ml',
    label: 'Purified Water — 350 ml',
    waterType: 'Purified Water',
    sizeLabel: '350 ml',
    containerType: '350 ml',
    shape: '350 ml',
    refillPrice: 7,
    purchasePrice: 12,
    bottlePrice: 5,
    refillCost: 2,
    purchaseCost: 5,
    category: 'Water Refill',
    availability: 'Walk-in & Online',
    description: 'Compact 350 ml purified drinking water bottle.',
    active: true
  },

  // Mineral Water (4 sizes)
  {
    id: 'mineral_5gal',
    name: 'Mineral Water — 5 Gallon',
    label: 'Mineral Water — 5 Gallon',
    waterType: 'Mineral Water',
    sizeLabel: '5 Gallon',
    containerType: '5 Gallon',
    shape: '5 Gallon',
    refillPrice: 40,
    purchasePrice: 260,
    bottlePrice: 220,
    refillCost: 10,
    purchaseCost: 135,
    category: 'Water Refill',
    availability: 'Walk-in & Online',
    description: 'Refreshing mineral drinking water in 5-gallon container.',
    active: true
  },
  {
    id: 'mineral_1l',
    name: 'Mineral Water — 1 Liter',
    label: 'Mineral Water — 1 Liter',
    waterType: 'Mineral Water',
    sizeLabel: '1 Liter',
    containerType: '1 Liter',
    shape: '1 Liter',
    refillPrice: 15,
    purchasePrice: 20,
    bottlePrice: 5,
    refillCost: 4,
    purchaseCost: 8,
    category: 'Water Refill',
    availability: 'Walk-in & Online',
    description: 'Refreshing mineral drinking water in 1-liter bottle.',
    active: true
  },
  {
    id: 'mineral_500ml',
    name: 'Mineral Water — 500 ml',
    label: 'Mineral Water — 500 ml',
    waterType: 'Mineral Water',
    sizeLabel: '500 ml',
    containerType: '500 ml',
    shape: '500 ml',
    refillPrice: 10,
    purchasePrice: 15,
    bottlePrice: 5,
    refillCost: 3,
    purchaseCost: 6,
    category: 'Water Refill',
    availability: 'Walk-in & Online',
    description: 'Convenient 500 ml mineral drinking water bottle.',
    active: true
  },
  {
    id: 'mineral_350ml',
    name: 'Mineral Water — 350 ml',
    label: 'Mineral Water — 350 ml',
    waterType: 'Mineral Water',
    sizeLabel: '350 ml',
    containerType: '350 ml',
    shape: '350 ml',
    refillPrice: 7,
    purchasePrice: 12,
    bottlePrice: 5,
    refillCost: 2,
    purchaseCost: 5,
    category: 'Water Refill',
    availability: 'Walk-in & Online',
    description: 'Compact 350 ml mineral drinking water bottle.',
    active: true
  },

  // Alkaline Water (4 sizes)
  {
    id: 'alkaline_5gal',
    name: 'Alkaline Water — 5 Gallon',
    label: 'Alkaline Water — 5 Gallon',
    waterType: 'Alkaline Water',
    sizeLabel: '5 Gallon',
    containerType: '5 Gallon',
    shape: '5 Gallon',
    refillPrice: 70,
    purchasePrice: 270,
    bottlePrice: 200,
    refillCost: 20,
    purchaseCost: 145,
    category: 'Water Refill',
    availability: 'Walk-in & Online',
    description: 'High-pH ionized alkaline water in 5-gallon container.',
    active: true
  },
  {
    id: 'alkaline_1l',
    name: 'Alkaline Water — 1 Liter',
    label: 'Alkaline Water — 1 Liter',
    waterType: 'Alkaline Water',
    sizeLabel: '1 Liter',
    containerType: '1 Liter',
    shape: '1 Liter',
    refillPrice: 20,
    purchasePrice: 25,
    bottlePrice: 5,
    refillCost: 6,
    purchaseCost: 10,
    category: 'Water Refill',
    availability: 'Walk-in & Online',
    description: 'Ionized alkaline drinking water in 1-liter bottle.',
    active: true
  },
  {
    id: 'alkaline_500ml',
    name: 'Alkaline Water — 500 ml',
    label: 'Alkaline Water — 500 ml',
    waterType: 'Alkaline Water',
    sizeLabel: '500 ml',
    containerType: '500 ml',
    shape: '500 ml',
    refillPrice: 15,
    purchasePrice: 20,
    bottlePrice: 5,
    refillCost: 4,
    purchaseCost: 8,
    category: 'Water Refill',
    availability: 'Walk-in & Online',
    description: 'Ionized alkaline drinking water in 500 ml bottle.',
    active: true
  },
  {
    id: 'alkaline_350ml',
    name: 'Alkaline Water — 350 ml',
    label: 'Alkaline Water — 350 ml',
    waterType: 'Alkaline Water',
    sizeLabel: '350 ml',
    containerType: '350 ml',
    shape: '350 ml',
    refillPrice: 10,
    purchasePrice: 15,
    bottlePrice: 5,
    refillCost: 3,
    purchaseCost: 6,
    category: 'Water Refill',
    availability: 'Walk-in & Online',
    description: 'Compact 350 ml ionized alkaline drinking water bottle.',
    active: true
  }
]);

export const COMMERCIAL_SPECIAL_ITEMS = Object.freeze([
  {
    id: 'ayala_commercial5',
    name: 'Ayala Commercial 5 Gal',
    label: 'Ayala Commercial 5 Gal',
    waterType: 'Purified Water',
    sizeLabel: '5 Gallon',
    containerType: '5 Gallon Commercial',
    shape: 'Commercial Container',
    refillPrice: 45,
    purchasePrice: 180,
    bottlePrice: 135,
    refillCost: 12,
    purchaseCost: 95,
    category: 'Commercial Refill',
    availability: 'Ayala Commercial Accounts',
    description: 'Fixed commercial 5-gallon account rate for Ayala Fairview offices & clinics.',
    active: true
  }
]);

export const OFFICIAL_SEED_CATALOG = Object.freeze([
  ...OFFICIAL_AQUABEST_ITEMS,
  ...COMMERCIAL_SPECIAL_ITEMS
]);

export function resolveOfficialProduct(productId) {
  const id = String(productId || '').trim();
  return OFFICIAL_SEED_CATALOG.find((p) => p.id === id) || null;
}

export function getCatalogItemPrice(product, ownership = 'own', arrangement = 'refill') {
  if (!product) return 0;
  const refill = Number(product.price ?? product.refillPrice ?? 0) || 0;
  const withBottle = Number(product.purchasePrice ?? refill) || 0;
  const bottleOnly =
    product.bottlePrice != null && Number.isFinite(Number(product.bottlePrice))
      ? Math.max(0, Number(product.bottlePrice))
      : computeDefaultBottlePrice(withBottle, refill);

  if (ownership === 'bottle_only' || arrangement === 'bottle_only') return bottleOnly;
  if (ownership === 'sold' || arrangement === 'purchase') return withBottle;
  return refill;
}
