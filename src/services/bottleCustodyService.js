// Shared Physical Container Lifecycle, New vs. Second-Hand Stock Pool, Borrow Priority,
// Unique Bottle ID Cycle/Duration, and Change Bottle Service.
// Physical containers (5-Gallon Round/Slim/Commercial, 1L, 500ml, 350ml) are decoupled from
// water type (Purified, Mineral, Alkaline), which remains a refill/product selection.

import { INITIAL_BOTTLE_UNITS } from '../data/managerDemo.js';
import { supabase, supabaseConfigured } from './supabaseClient.js';
import { recordAuditEvent } from './auditLogService.js';
import { formatShortBottleId, generateShortBottleId } from '../utils/shortIds.js';

export const BOTTLE_UNITS_STORAGE_KEY = 'aquabest-bottle-units-v1';
export const ORDER_BOTTLE_MAP_KEY = 'aquabest-order-bottle-assignments-v1';
export const BOTTLE_EVENTS_LOCAL_KEY = 'aquabest-bottle-cycle-events-v1';
export const NEW_STOCK_POOL_KEY = 'aquabest-new-bottle-stock-pool-v1';
export const BOTTLE_UPDATED_EVENT = 'aquabest:bottles-updated';

// Canonical physical container types (independent of Purified / Mineral / Alkaline water type)
export const PHYSICAL_CONTAINER_TYPES = Object.freeze([
  {
    id: '5gal_round',
    label: '5-Gallon Round Container',
    shortLabel: '5 Gal Round',
    sizeGroup: '5gal',
    reusable: true,
    defaultProductId: 'purified_round5',
    defaultLifespanYears: 3,
    defaultUnitCost: 95
  },
  {
    id: '5gal_slim',
    label: '5-Gallon Slim Container',
    shortLabel: '5 Gal Slim',
    sizeGroup: '5gal',
    reusable: true,
    defaultProductId: 'purified_slim5',
    defaultLifespanYears: 3,
    defaultUnitCost: 95
  },
  {
    id: '5gal_commercial',
    label: '5-Gallon Commercial Container',
    shortLabel: '5 Gal Commercial',
    sizeGroup: '5gal',
    reusable: true,
    defaultProductId: 'ayala_commercial5',
    defaultLifespanYears: 3,
    defaultUnitCost: 95
  },
  {
    id: '1l_bottle',
    label: '1 Liter Bottle',
    shortLabel: '1 Liter',
    sizeGroup: '1l',
    reusable: false,
    defaultProductId: 'purified_1l',
    defaultLifespanYears: 1,
    defaultUnitCost: 15
  },
  {
    id: '500ml_bottle',
    label: '500 ml Bottle',
    shortLabel: '500 ml',
    sizeGroup: '500ml',
    reusable: false,
    defaultProductId: 'purified_500ml',
    defaultLifespanYears: 1,
    defaultUnitCost: 10
  },
  {
    id: '350ml_bottle',
    label: '350 ml Bottle',
    shortLabel: '350 ml',
    sizeGroup: '350ml',
    reusable: false,
    defaultProductId: 'purified_350ml',
    defaultLifespanYears: 1,
    defaultUnitCost: 8
  }
]);

export const STOCK_ORIGIN_OPTIONS = Object.freeze([
  {
    id: 'new',
    label: 'New Stock (Untouched)',
    shortLabel: 'New',
    description: 'Pooled without premature Bottle IDs — Unique Bottle ID activates only when first issued.'
  },
  {
    id: 'second_hand',
    label: 'Existing / Second-Hand',
    shortLabel: 'Second-Hand',
    description: 'Prioritized first for borrow requests when in Good condition; tracks condition and year/cycle life.'
  }
]);

export const BOTTLE_CONDITION_OPTIONS = Object.freeze([
  { id: 'Good', label: 'Good', borrowRank: 1, eligibleForBorrow: true },
  { id: 'Fair', label: 'Fair', borrowRank: 2, eligibleForBorrow: true },
  { id: 'Needs Check', label: 'Needs Check', borrowRank: 9, eligibleForBorrow: false },
  { id: 'Damaged', label: 'Damaged', borrowRank: 99, eligibleForBorrow: false }
]);

export const CHANGE_BOTTLE_REASONS = Object.freeze([
  'Bottle not found on station rack',
  'Bottle damaged or cracked',
  'Condition unsuitable / Needs Check',
  'Bottle already assigned / in use',
  'Label or cap seal issue',
  'Other reason'
]);

const CONDITION_RANK = Object.fromEntries(BOTTLE_CONDITION_OPTIONS.map((c) => [c.id, c.borrowRank]));

function readJson(key, fallback) {
  if (typeof window === 'undefined' || !window.localStorage) return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

export function emitBottlesUpdated(detail = {}) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(BOTTLE_UPDATED_EVENT, { detail }));
  }
}

// Map any productId, sizeId, or legacy label (regardless of Purified/Mineral/Alkaline water type)
// to its physical container entity.
export function resolvePhysicalContainerType(input = '') {
  const raw = String(input || '').trim().toLowerCase();
  if (!raw) return PHYSICAL_CONTAINER_TYPES[0];
  const exact = PHYSICAL_CONTAINER_TYPES.find((c) => c.id === raw);
  if (exact) return exact;
  if (raw.includes('ayala') || raw.includes('commercial')) {
    return PHYSICAL_CONTAINER_TYPES.find((c) => c.id === '5gal_commercial');
  }
  if (raw.includes('slim') || raw === 'slim5' || raw === 'slim25') {
    return PHYSICAL_CONTAINER_TYPES.find((c) => c.id === '5gal_slim');
  }
  if (raw.includes('350ml') || raw.includes('350 ml')) {
    return PHYSICAL_CONTAINER_TYPES.find((c) => c.id === '350ml_bottle');
  }
  if (raw.includes('500ml') || raw.includes('500 ml')) {
    return PHYSICAL_CONTAINER_TYPES.find((c) => c.id === '500ml_bottle');
  }
  if (raw.includes('1l') || raw.includes('1 l') || raw.includes('1 liter')) {
    return PHYSICAL_CONTAINER_TYPES.find((c) => c.id === '1l_bottle');
  }
  // All 5-Gallon Purified, Mineral, Alkaline, Round containers share the physical 5-Gallon Round pool
  return PHYSICAL_CONTAINER_TYPES[0];
}

export function getPhysicalContainerLabel(input = '') {
  return resolvePhysicalContainerType(input).label;
}

// Group product-split inventory rows into decoupled Physical Container Pools
export function buildPhysicalContainerStockPools(stockRows = [], bottleUnits = []) {
  const pools = new Map();
  for (const row of stockRows || []) {
    const container = resolvePhysicalContainerType(`${row.id || ''} ${row.label || ''}`);
    if (!pools.has(container.id)) {
      pools.set(container.id, {
        containerType: container.id,
        label: container.label,
        shortLabel: container.shortLabel,
        reusable: container.reusable,
        defaultProductId: container.defaultProductId,
        totalOnHand: 0,
        minimum: 0,
        openingTotal: 0,
        hasOpening: false,
        sourceProductIds: []
      });
    }
    const pool = pools.get(container.id);
    pool.totalOnHand += Number(row.quantity) || 0;
    pool.minimum = Math.max(pool.minimum, Number(row.minimum) || 0);
    if (row.openingQuantity !== undefined) {
      pool.openingTotal += Number(row.openingQuantity) || 0;
      pool.hasOpening = true;
    }
    if (row.id) pool.sourceProductIds.push(row.id);
  }

  const units = Array.isArray(bottleUnits) ? bottleUnits : [];
  const newStockPool = loadNewStockPoolCounts();

  return [...pools.values()].map((pool) => {
    const poolUnits = units.filter((u) => {
      const cType = u.containerType || u.container_type || resolvePhysicalContainerType(`${u.productId || u.product_id || ''} ${u.label || ''}`).id;
      return cType === pool.containerType;
    });
    const secondHandAvailable = poolUnits.filter(
      (u) =>
        normalizeStockOrigin(u.stockOrigin || u.stock_origin) === 'second_hand' &&
        ['Available', 'Returned'].includes(u.status || u.state) &&
        isConditionBorrowEligible(u.condition)
    ).length;
    const secondHandNeedsCheck = poolUnits.filter(
      (u) =>
        normalizeStockOrigin(u.stockOrigin || u.stock_origin) === 'second_hand' &&
        (normalizeBottleCondition(u.condition) === 'Needs Check' || (u.status || u.state) === 'For Refill')
    ).length;
    const activeAssigned = poolUnits.filter((u) => (u.status || u.state) === 'With Customer').length;
    const trackedNewReserve = Number(newStockPool[pool.containerType]) || 0;
    const estimatedNewUntouched = Math.max(trackedNewReserve, Math.max(0, pool.totalOnHand - secondHandAvailable));

    return {
      ...pool,
      secondHandAvailable,
      secondHandNeedsCheck,
      activeAssigned,
      newUntouchedCount: estimatedNewUntouched
    };
  });
}

export function normalizeStockOrigin(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (raw === 'new' || raw === 'brand_new' || raw === 'brand-new') return 'new';
  return 'second_hand';
}

export function normalizeBottleCondition(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (raw === 'fair') return 'Fair';
  if (raw === 'needs check' || raw === 'needs_check' || raw === 'check') return 'Needs Check';
  if (raw === 'damaged' || raw === 'cracked') return 'Damaged';
  return 'Good';
}

export function isConditionBorrowEligible(condition) {
  const clean = normalizeBottleCondition(condition);
  return clean === 'Good' || clean === 'Fair';
}

export function loadNewStockPoolCounts() {
  const data = readJson(NEW_STOCK_POOL_KEY, {});
  return data && typeof data === 'object' ? data : {};
}

export function adjustNewStockPoolCount(containerType, delta = 0) {
  const cleanType = resolvePhysicalContainerType(containerType).id;
  const current = loadNewStockPoolCounts();
  const nextVal = Math.max(0, (Number(current[cleanType]) || 0) + Number(delta || 0));
  const next = { ...current, [cleanType]: nextVal };
  writeJson(NEW_STOCK_POOL_KEY, next);
  emitBottlesUpdated({ source: 'new_pool', containerType: cleanType, count: nextVal });
  return nextVal;
}

export function loadLocalBottleUnits() {
  const saved = readJson(BOTTLE_UNITS_STORAGE_KEY, null);
  const rawList = Array.isArray(saved) && saved.length ? saved : INITIAL_BOTTLE_UNITS;
  return rawList.map((u) => {
    const container = resolvePhysicalContainerType(u.containerType || u.container_type || `${u.productId || u.product_id || ''} ${u.label || ''}`);
    return {
      ...u,
      containerType: container.id,
      label: container.label,
      stockOrigin: normalizeStockOrigin(u.stockOrigin || u.stock_origin),
      condition: normalizeBottleCondition(u.condition),
      acquiredYear: u.acquiredYear ?? u.acquired_year ?? null,
      lifespanYears: Number(u.lifespanYears ?? u.lifespan_years) || container.defaultLifespanYears,
      cycleCount: Number(u.cycleCount ?? u.cycle_count) || 0
    };
  });
}

export function saveLocalBottleUnits(units) {
  writeJson(BOTTLE_UNITS_STORAGE_KEY, units);
  emitBottlesUpdated({ source: 'units' });
}

export function loadOrderBottleAssignments() {
  const map = readJson(ORDER_BOTTLE_MAP_KEY, {});
  return map && typeof map === 'object' ? map : {};
}

export function getOrderAssignedBottleIds(order) {
  if (!order || typeof order !== 'object') return [];
  const fromOrder = Array.isArray(order.assignedBottleIds)
    ? order.assignedBottleIds
    : Array.isArray(order.assigned_bottle_ids)
      ? order.assigned_bottle_ids
      : [];
  const cleaned = fromOrder.map((id) => String(id || '').trim()).filter(Boolean);
  if (cleaned.length) return [...new Set(cleaned)];
  const map = loadOrderBottleAssignments();
  const entry = map[order.id];
  if (Array.isArray(entry?.bottleIds) && entry.bottleIds.length) {
    return [...new Set(entry.bottleIds.map((id) => String(id || '').trim()).filter(Boolean))];
  }
  return [];
}

export function getOrderBottleChanges(order) {
  if (!order || typeof order !== 'object') return [];
  const fromOrder = Array.isArray(order.bottleChanges)
    ? order.bottleChanges
    : Array.isArray(order.bottle_changes)
      ? order.bottle_changes
      : [];
  const map = loadOrderBottleAssignments();
  const localChanges = Array.isArray(map[order.id]?.changes) ? map[order.id].changes : [];
  const merged = [...fromOrder, ...localChanges];
  const seen = new Set();
  return merged.filter((item) => {
    const key = `${item?.oldBottleId || ''}->${item?.newBottleId || ''}@${item?.changedAt || ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function saveOrderBottleAssignment(orderId, bottleIds, changeEntry = null) {
  if (!orderId) return;
  const map = loadOrderBottleAssignments();
  const prev = map[orderId] || { bottleIds: [], changes: [] };
  const nextIds = [...new Set((bottleIds || []).map((id) => String(id || '').trim()).filter(Boolean))];
  map[orderId] = {
    bottleIds: nextIds,
    changes: changeEntry ? [changeEntry, ...(prev.changes || [])].slice(0, 20) : (prev.changes || []),
    updatedAt: new Date().toISOString()
  };
  writeJson(ORDER_BOTTLE_MAP_KEY, map);
  emitBottlesUpdated({ orderId, bottleIds: nextIds });
}

export function loadLocalBottleEvents() {
  const list = readJson(BOTTLE_EVENTS_LOCAL_KEY, []);
  return Array.isArray(list) ? list : [];
}

export function appendLocalBottleEvent(event) {
  const list = loadLocalBottleEvents();
  const entry = {
    id: `BEVT-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    happened_at: new Date().toISOString(),
    ...event
  };
  writeJson(BOTTLE_EVENTS_LOCAL_KEY, [entry, ...list].slice(0, 300));
  return entry;
}

export function generateNextBottleUnitId(existingUnits = []) {
  return generateShortBottleId(existingUnits);
}

// Structured breakdown for Staff / Operations Queue order modals:
// shows borrowed vs. own-container counts AND classifies each assigned Bottle ID as
// Existing / Second-Hand (locate/pick from stock) vs. Newly Issued New Bottle (Mark ID before refilling).
export function describeOrderBottlesForStaff(order, availableUnits = null) {
  if (!order || typeof order !== 'object') {
    return {
      totalQty: 0,
      borrowedCount: 0,
      ownCount: 0,
      purchasedCount: 0,
      ownership: 'own',
      ownershipLabel: 'Own Container Refill',
      entries: [],
      existingCount: 0,
      newBottleCount: 0
    };
  }
  const items = Array.isArray(order.items) && order.items.length
    ? order.items
    : [{ sizeId: order.productId || 'purified_round5', quantity: Number(order.quantity || order.qty) || 1 }];
  const totalQty = items.reduce((sum, it) => sum + Math.max(0, Number(it.quantity) || 0), 0) || 1;
  const reusableQty = items.reduce((sum, it) => {
    const qty = Math.max(0, Number(it.quantity) || 0);
    const cType = resolvePhysicalContainerType(it.containerType || it.sizeId || it.product_id);
    return sum + (cType.reusable ? qty : 0);
  }, 0);
  const nonReusableQty = Math.max(0, totalQty - reusableQty);
  const ownership = String(order.ownership || 'own').trim().toLowerCase();
  const isBorrowed = ownership === 'lent' && reusableQty > 0;
  const isSold = ownership === 'sold';
  const borrowedCount = isBorrowed ? reusableQty : 0;
  const purchasedCount = isSold ? totalQty : (ownership === 'lent' && reusableQty === 0 ? nonReusableQty : 0);
  const ownCount = ownership === 'own' ? totalQty : 0;
  const ownershipLabel = isBorrowed
    ? 'Borrowed Store Container(s)'
    : isSold
      ? 'Purchased New Container(s)'
      : ownership === 'lent' && reusableQty === 0
        ? 'Small Retail Bottles (Non-Returnable)'
        : 'Customer Own Container Refill';

  const units = Array.isArray(availableUnits) && availableUnits.length
    ? availableUnits
    : loadLocalBottleUnits();
  const unitsById = new Map();
  for (const u of units) {
    if (!u?.id) continue;
    unitsById.set(String(u.id).toUpperCase(), u);
    unitsById.set(formatShortBottleId(u.id).toUpperCase(), u);
  }

  const directIds = getOrderAssignedBottleIds(order);
  const effectiveIds = directIds.length
    ? directIds
    : isBorrowed
      ? autoPickBottlesForOrder(order, units, { persist: false })
      : [];

  const entries = effectiveIds.map((rawId) => {
    const cleanId = String(rawId || '').trim();
    const matched = unitsById.get(cleanId.toUpperCase()) || unitsById.get(formatShortBottleId(cleanId).toUpperCase()) || null;
    const stockOrigin = matched ? normalizeStockOrigin(matched.stockOrigin || matched.stock_origin) : 'new';
    const isNewBottle = stockOrigin === 'new' || !matched || Number(matched.cycleCount ?? matched.cycle_count ?? 0) <= 1 && stockOrigin === 'new';
    const condition = matched ? normalizeBottleCondition(matched.condition) : 'Good';
    const rackLabel = matched?.gallonLabel || matched?.rack_label || '';
    const containerLabel = matched
      ? getPhysicalContainerLabel(matched.containerType || matched.container_type || matched.label)
      : getPhysicalContainerLabel(items[0]?.sizeId || '5gal_round');
    return {
      id: cleanId,
      displayId: formatShortBottleId(cleanId),
      stockOrigin: isNewBottle ? 'new' : 'second_hand',
      isNewBottle,
      condition,
      containerLabel,
      rackLabel,
      lifespanLabel: matched ? formatBottleLifespanLabel(matched) : '',
      badgeText: isNewBottle ? 'NEW BOTTLE — Mark ID' : `Existing / Second-Hand · ${condition}`,
      instruction: isNewBottle
        ? 'Write/label this Bottle ID on a new container before refilling'
        : `Locate on station stock${rackLabel ? ` (${rackLabel})` : ''}`
    };
  });

  const newBottleCount = entries.filter((e) => e.isNewBottle).length;
  const existingCount = entries.length - newBottleCount;

  return {
    totalQty,
    reusableQty,
    nonReusableQty,
    borrowedCount,
    ownCount,
    purchasedCount,
    ownership,
    ownershipLabel,
    entries,
    existingCount,
    newBottleCount
  };
}

// Register Second-Hand stock-in entries as ready serialized containers (with condition & year/cycle life).
// Untouched NEW stock does NOT call this — New stock stays pooled without premature IDs until first issued.
export function recordStockInBatchMetadata({
  containerType,
  stockOrigin = 'new',
  quantity = 1,
  condition = 'Good',
  acquiredYear = null,
  cycleCount = 0,
  lifespanYears = 3,
  rackLabel = 'Station Rack',
  reason = ''
}) {
  const container = resolvePhysicalContainerType(containerType);
  const origin = normalizeStockOrigin(stockOrigin);
  const qty = Math.max(1, Math.floor(Number(quantity) || 1));

  if (origin === 'new') {
    // Untouched new stock: increment untouched reserve pool, DO NOT assign premature Bottle IDs
    const nextPoolCount = adjustNewStockPoolCount(container.id, qty);
    return {
      origin: 'new',
      containerType: container.id,
      activatedIds: [],
      newPoolCount: nextPoolCount
    };
  }

  // Existing / Second-Hand stock-in: track with Condition & Year/Cycle Life ready for priority borrow
  const cleanCondition = normalizeBottleCondition(condition);
  const currentYear = new Date().getFullYear();
  const cleanYear = Number.isInteger(Number(acquiredYear)) && Number(acquiredYear) >= 2015 && Number(acquiredYear) <= currentYear + 1
    ? Number(acquiredYear)
    : currentYear - 1;
  const cleanCycles = Math.max(0, Math.floor(Number(cycleCount) || 0));
  const cleanLifespan = Math.max(1, Math.min(15, Math.floor(Number(lifespanYears) || container.defaultLifespanYears)));
  const initialState = cleanCondition === 'Damaged' ? 'Damaged' : cleanCondition === 'Needs Check' ? 'For Refill' : 'Available';
  const nowIso = new Date().toISOString();

  const existing = loadLocalBottleUnits();
  const working = [...existing];
  const createdIds = [];
  for (let i = 0; i < qty; i += 1) {
    const id = generateNextBottleUnitId(working);
    const entry = {
      id,
      productId: container.defaultProductId,
      containerType: container.id,
      label: container.label,
      stockOrigin: 'second_hand',
      condition: cleanCondition,
      acquiredYear: cleanYear,
      lifespanYears: cleanLifespan,
      cycleCount: cleanCycles,
      unitCost: container.defaultUnitCost,
      status: initialState,
      customer: '',
      gallonLabel: String(rackLabel || 'Station Rack').trim() || 'Station Rack',
      updatedAt: nowIso
    };
    working.unshift(entry);
    createdIds.push(id);
    appendLocalBottleEvent({
      unit_id: id,
      prior_state: null,
      state: initialState,
      note: `Second-Hand stock-in (${cleanCondition}, Yr ${cleanYear}, ${cleanCycles} cycles)${reason ? ` — ${reason}` : ''}`
    });
  }
  saveLocalBottleUnits(working);
  return {
    origin: 'second_hand',
    containerType: container.id,
    activatedIds: createdIds
  };
}

// Format container lifespan / age label (e.g., "Yr 2024 · 2/3 yrs · 14 cycles")
export function formatBottleLifespanLabel(unit, now = new Date()) {
  if (!unit || typeof unit !== 'object') return '';
  const currentYear = (now instanceof Date ? now : new Date(now)).getFullYear();
  const acquiredYear = Number(unit.acquiredYear ?? unit.acquired_year);
  const lifespanYears = Number(unit.lifespanYears ?? unit.lifespan_years) || 3;
  const cycles = computeBottleCycleCount(unit);
  const parts = [];
  if (Number.isFinite(acquiredYear) && acquiredYear >= 2015) {
    const age = Math.max(0, currentYear - acquiredYear);
    parts.push(`Yr ${acquiredYear} (${age}/${lifespanYears} yr${lifespanYears === 1 ? '' : 's'})`);
  }
  parts.push(`Cycle #${cycles}`);
  return parts.join(' · ');
}

// Compute clear duration string for how long a bottle has been in current custody/cycle
export function computeBottleDurationLabel(sinceIso, now = new Date()) {
  if (!sinceIso) return 'Duration recorded on handover';
  const start = new Date(sinceIso);
  if (Number.isNaN(start.getTime())) return `Since ${sinceIso}`;
  const diffMs = Math.max(0, (now instanceof Date ? now.getTime() : Date.now()) - start.getTime());
  const totalMinutes = Math.floor(diffMs / 60000);
  const totalHours = Math.floor(totalMinutes / 60);
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  if (days >= 1) {
    return `${days}d${remHours > 0 ? ` ${remHours}h` : ''} in cycle`;
  }
  if (totalHours >= 1) {
    return `${totalHours}h in cycle`;
  }
  return `${Math.max(1, totalMinutes)}m in cycle`;
}

// Mask customer name when returned / released while ALWAYS keeping the unique Bottle ID visible
export function formatBottleHolderLabel(unit) {
  if (!unit || typeof unit !== 'object') return 'Station Inventory';
  const state = String(unit.status || unit.state || '');
  const rawName = String(unit.customer || unit.holder_name || '').trim();
  if (state === 'Available') {
    return rawName ? 'Returned · Name Masked (In Station)' : 'In Station (Ready)';
  }
  if (state === 'Returned' || state === 'For Refill') {
    return rawName ? 'Returned · Customer Label Covered' : 'Returned to Station';
  }
  return rawName || 'Assigned Custody';
}

export function computeBottleCycleCount(unit, events = []) {
  const explicit = Number(unit?.cycleCount ?? unit?.cycle_count);
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  const unitEvents = (events || []).filter((e) => (e.unit_id || e.unitId) === unit?.id);
  const handoffs = unitEvents.filter((e) => ['With Customer', 'Returned'].includes(e.state)).length;
  if (handoffs > 0) return Math.max(1, Math.ceil(handoffs / 2));
  return ['With Customer', 'Returned', 'For Refill'].includes(unit?.status || unit?.state) ? 1 : 0;
}

export function inferOldBottleInventoryState(reason = '') {
  const lower = String(reason || '').toLowerCase();
  if (lower.includes('not found') || lower.includes('missing') || lower.includes('lost')) return 'Lost';
  if (lower.includes('damaged') || lower.includes('crack') || lower.includes('broken')) return 'Damaged';
  if (lower.includes('unsuitable') || lower.includes('needs check') || lower.includes('condition')) return 'For Refill';
  return 'For Refill';
}

export function inferOldBottleCondition(reason = '') {
  const lower = String(reason || '').toLowerCase();
  if (lower.includes('damaged') || lower.includes('crack') || lower.includes('broken')) return 'Damaged';
  if (lower.includes('unsuitable') || lower.includes('needs check') || lower.includes('condition') || lower.includes('label')) return 'Needs Check';
  return '';
}

// Sort candidate bottles enforcing strict Second-Hand Borrow Priority:
// 1. Existing / Second-Hand in 'Good' condition (matching container shape first, then fewest cycles)
// 2. Existing / Second-Hand in 'Fair' condition
// 3. Any already-registered 'New' unit only if no eligible Second-Hand unit is available
// Never auto-selects 'Needs Check', 'Damaged', or 'Lost' units.
export function rankBorrowCandidateBottles(units = [], targetContainerType = '5gal_round') {
  const target = resolvePhysicalContainerType(targetContainerType);
  return (units || [])
    .filter((u) => {
      const state = u.status || u.state;
      if (!['Available', 'Returned'].includes(state)) return false;
      return isConditionBorrowEligible(u.condition);
    })
    .slice()
    .sort((a, b) => {
      const originA = normalizeStockOrigin(a.stockOrigin || a.stock_origin) === 'second_hand' ? 0 : 1;
      const originB = normalizeStockOrigin(b.stockOrigin || b.stock_origin) === 'second_hand' ? 0 : 1;
      if (originA !== originB) return originA - originB;

      const condA = CONDITION_RANK[normalizeBottleCondition(a.condition)] ?? 5;
      const condB = CONDITION_RANK[normalizeBottleCondition(b.condition)] ?? 5;
      if (condA !== condB) return condA - condB;

      const typeA = a.containerType || a.container_type || resolvePhysicalContainerType(`${a.productId || a.product_id || ''} ${a.label || ''}`).id;
      const typeB = b.containerType || b.container_type || resolvePhysicalContainerType(`${b.productId || b.product_id || ''} ${b.label || ''}`).id;
      const exactA = typeA === target.id ? 0 : resolvePhysicalContainerType(typeA).sizeGroup === target.sizeGroup ? 1 : 2;
      const exactB = typeB === target.id ? 0 : resolvePhysicalContainerType(typeB).sizeGroup === target.sizeGroup ? 1 : 2;
      if (exactA !== exactB) return exactA - exactB;

      const cyclesA = Number(a.cycleCount ?? a.cycle_count) || 0;
      const cyclesB = Number(b.cycleCount ?? b.cycle_count) || 0;
      return cyclesA - cyclesB;
    });
}

// Activate a fresh Unique Bottle ID from untouched New Stock ONLY at the moment it is issued/used.
export function activateBottleFromNewStock({
  containerType = '5gal_round',
  order = null,
  existingUnits = null
} = {}) {
  const container = resolvePhysicalContainerType(containerType);
  const currentUnits = Array.isArray(existingUnits) ? existingUnits : loadLocalBottleUnits();
  const newId = generateNextBottleUnitId(currentUnits);
  const nowIso = new Date().toISOString();
  const currentYear = new Date().getFullYear();

  const activated = {
    id: newId,
    productId: container.defaultProductId,
    containerType: container.id,
    label: container.label,
    stockOrigin: 'new',
    condition: 'Good',
    acquiredYear: currentYear,
    lifespanYears: container.defaultLifespanYears,
    cycleCount: 1,
    unitCost: container.defaultUnitCost,
    status: order ? 'With Customer' : 'Available',
    customer: order?.customer || '',
    holderId: order?.customerId || null,
    gallonLabel: order?.gallonLabel || 'Activated from New Stock',
    issuedAt: nowIso,
    updatedAt: nowIso
  };

  if (existingUnits === null) {
    saveLocalBottleUnits([activated, ...currentUnits]);
    adjustNewStockPoolCount(container.id, -1);
    appendLocalBottleEvent({
      unit_id: newId,
      order_id: order?.id || null,
      prior_state: 'New Stock Pool',
      state: activated.status,
      note: `Activated Unique Bottle ID from untouched New Stock${order?.id ? ` for ${order.id}` : ''}`
    });
  }
  return activated;
}

// Auto-pick containers for a borrowed ('lent') order enforcing:
// 1. Physical container decoupling (Purified/Mineral/Alkaline 5-Gal share the physical 5-Gal pool)
// 2. Second-Hand (Good -> Fair) priority BEFORE drawing from New Stock
// 3. Deferred Unique Bottle ID activation when drawing from New Stock
export function autoPickBottlesForOrder(order, availableUnits = null, { persist = false } = {}) {
  if (!order || order.ownership !== 'lent') return [];
  const existing = getOrderAssignedBottleIds(order);
  if (existing.length) return existing;

  const items = Array.isArray(order.items) && order.items.length
    ? order.items
    : [{ sizeId: 'purified_round5', quantity: Number(order.quantity) || 1 }];

  const baseUnits = Array.isArray(availableUnits) ? availableUnits : loadLocalBottleUnits();
  const workingUnits = [...baseUnits];
  const picked = [];

  for (const item of items) {
    const qty = Math.max(1, Number(item.quantity) || 1);
    const targetContainer = resolvePhysicalContainerType(item.containerType || item.sizeId || item.product_id);
    // Only reusable 5-Gallon containers receive serialized Unique Bottle IDs; 1L/500ml/350ml are single-use retail bottles
    if (!targetContainer.reusable) continue;
    for (let i = 0; i < qty; i += 1) {
      const remaining = workingUnits.filter((u) => !picked.includes(u.id));
      const ranked = rankBorrowCandidateBottles(remaining, targetContainer.id);
      const best = ranked.find((u) => {
        const uType = u.containerType || u.container_type || resolvePhysicalContainerType(`${u.productId || u.product_id || ''} ${u.label || ''}`).id;
        return resolvePhysicalContainerType(uType).sizeGroup === targetContainer.sizeGroup;
      }) || ranked[0];

      if (best) {
        picked.push(best.id);
      } else {
        // No eligible Second-Hand unit available -> activate a fresh Unique Bottle ID from New Stock on demand
        const activated = activateBottleFromNewStock({
          containerType: targetContainer.id,
          order,
          existingUnits: persist ? null : workingUnits
        });
        workingUnits.unshift(activated);
        picked.push(activated.id);
      }
    }
  }

  if (persist && order.id && picked.length) {
    saveOrderBottleAssignment(order.id, picked);
  }
  return picked;
}

// Replace an auto-picked or assigned bottle on an order with a replacement Bottle ID & mandatory reason.
// Supports selecting an existing Second-Hand bottle, entering a manual ID, OR activating a fresh ID from New Stock.
export async function replaceOrderBottle({
  order,
  oldBottleId,
  newBottleId,
  activateFromNewStock = false,
  containerType = '5gal_round',
  reason,
  note = '',
  actorName = 'Staff',
  actorRole = 'staff',
  isDemo = false
}) {
  const cleanOld = String(oldBottleId || '').trim();
  const cleanReason = String(reason || '').trim();
  const cleanNote = String(note || '').trim();

  if (!order?.id) throw new Error('Order reference is required to change a bottle.');
  if (!cleanReason) throw new Error('Select a reason for changing the bottle.');

  let cleanNew = String(newBottleId || '').trim().toUpperCase();
  if (activateFromNewStock && !cleanNew) {
    const activated = activateBottleFromNewStock({ containerType, order });
    cleanNew = activated.id;
  }

  if (!cleanNew) throw new Error('Enter or select the replacement Bottle ID.');
  if (cleanOld && cleanNew.toUpperCase() === cleanOld.toUpperCase()) {
    throw new Error('Replacement Bottle ID must be different from the current Bottle ID.');
  }

  const oldNextState = inferOldBottleInventoryState(cleanReason);
  const oldNextCondition = inferOldBottleCondition(cleanReason);
  const fullReason = cleanNote ? `${cleanReason} — ${cleanNote}` : cleanReason;
  const nowIso = new Date().toISOString();

  const currentIds = getOrderAssignedBottleIds(order);
  const nextIds = cleanOld && currentIds.includes(cleanOld)
    ? currentIds.map((id) => (id === cleanOld ? cleanNew : id))
    : [...currentIds.filter((id) => id !== cleanOld), cleanNew];

  const changeEntry = {
    oldBottleId: cleanOld || 'Unassigned',
    newBottleId: cleanNew,
    oldNextState,
    oldNextCondition: oldNextCondition || undefined,
    activatedFromNewStock: Boolean(activateFromNewStock),
    reason: fullReason,
    actorName,
    changedAt: nowIso
  };

  let synced = false;
  if (!isDemo && supabaseConfigured && supabase) {
    try {
      const { error } = await supabase.rpc('replace_order_bottle_unit', {
        p_order_id: order.id,
        p_old_bottle_id: cleanOld || null,
        p_new_bottle_id: cleanNew,
        p_reason: fullReason,
        p_old_next_state: oldNextState
      });
      if (!error) synced = true;
    } catch {
      // Fall back to local persistence + audit log until latest migration is applied
    }
  }

  saveOrderBottleAssignment(order.id, nextIds, changeEntry);

  const localUnits = loadLocalBottleUnits();
  let changedLocal = false;
  const updatedUnits = localUnits.map((u) => {
    if (cleanOld && u.id === cleanOld) {
      changedLocal = true;
      return {
        ...u,
        status: oldNextState,
        condition: oldNextCondition || u.condition,
        lastChangeReason: fullReason,
        updatedAt: nowIso
      };
    }
    if (u.id === cleanNew) {
      changedLocal = true;
      return {
        ...u,
        status: 'With Customer',
        customer: order.customer || u.customer || '',
        gallonLabel: order.gallonLabel || u.gallonLabel || '',
        issuedAt: nowIso,
        cycleCount: (Number(u.cycleCount) || 0) + 1,
        updatedAt: nowIso
      };
    }
    return u;
  });
  if (changedLocal) saveLocalBottleUnits(updatedUnits);

  if (cleanOld) {
    appendLocalBottleEvent({
      unit_id: cleanOld,
      order_id: order.id,
      prior_state: 'Assigned',
      state: oldNextState,
      note: `Replaced with ${cleanNew}: ${fullReason}`,
      actor_name: actorName
    });
  }
  appendLocalBottleEvent({
    unit_id: cleanNew,
    order_id: order.id,
    prior_state: activateFromNewStock ? 'New Stock Pool' : 'Available',
    state: 'With Customer',
    note: `Replacement bottle assigned (replaced ${cleanOld || 'auto-pick'}): ${fullReason}`,
    actor_name: actorName
  });

  await recordAuditEvent?.({
    category: 'Inventory',
    action: 'bottle_changed',
    entityType: 'order',
    entityId: order.id,
    actorName,
    actorRole,
    description: `Changed bottle on ${order.id}: ${cleanOld || 'Auto-pick'} → ${cleanNew} (${fullReason}; original marked ${oldNextState})`,
    details: changeEntry
  }).catch(() => {});

  return {
    bottleIds: nextIds,
    changeEntry,
    oldNextState,
    synced
  };
}
