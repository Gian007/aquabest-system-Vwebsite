import { DEMO_PRODUCTS, getCatalogUnitCost, resolveProduct } from '../data/managerDemo.js';
import { getPeriodRange, filterByDateRange } from './reportDateUtils.js';
import { computeOrderPaymentSummary } from './paymentBalance.js';
import { describeCustomRefillItem, isCustomRefillItem } from '../services/customRefillService.js';
import { getPeriodLabel, getPeriodFilename } from './dateUtils.js';

const amountOf = record => {
  const cents = record?.totalCents ?? record?.amountCents;
  if (Number.isSafeInteger(cents)) return cents / 100;
  const amount = Number(record?.amount);
  return Number.isFinite(amount) ? amount : 0;
};

const orderItemCostOf = order => {
  if (!Array.isArray(order?.items) || !order.items.length) {
    return Number.isSafeInteger(order?.totalCents) ? null : 0;
  }
  let cents = 0;
  for (const item of order.items) {
    const qty = Number(item?.quantity) || 0;
    if (qty <= 0) continue;
    const snapshot = item.unit_cost_snapshot_cents ?? item.unit_cost_cents;
    if (Number.isSafeInteger(snapshot) && snapshot >= 0) {
      cents += qty * snapshot;
      continue;
    }
    if (Number.isSafeInteger(order.totalCents) || Object.hasOwn(item, 'unit_cost_snapshot_cents')) return null;
    cents += qty * Math.round(100 * getCatalogUnitCost(item.sizeId, item.ownership || order.ownership || 'own', item.arrangement || order.arrangement || 'refill'));
  }
  return cents / 100;
};

const sumAmounts = records => records.reduce((sum, record) => sum + Math.round(amountOf(record) * 100), 0) / 100;
const isCancelled = order => String(order?.status || '').toLowerCase() === 'cancelled';
const isCompleted = order => ['completed', 'delivered', 'picked up'].includes(String(order?.status || '').trim().toLowerCase());
const isPaid = record => record?.paymentStatus === 'Paid';
const isUnpaid = record => record?.paymentStatus === 'Unpaid';

function labelOf(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : 'Not Specified';
}

function classifyPaymentMethod(order) {
  const value = String(order?.paymentMethod || order?.method || '').trim().toLowerCase();
  if (!value) return 'Not Specified';
  if (value === 'cash' || value.includes('cod')) return 'Cash';
  if (value === 'bdo' || value.includes('bdo')) return 'BDO';
  if (value === 'bpi' || value.includes('bpi') || value.includes('bank') || value.includes('transfer')) return 'BPI';
  // Legacy standalone 'qr' / 'QR Payment' records safely normalize into GCash
  if (value === 'gcash' || value.includes('gcash') || value === 'qr' || value.includes('qr')) return 'GCash';
  return 'Not Specified';
}

function createServiceBreakdown(records) {
  const groups = new Map();
  records.forEach(order => {
    const service = labelOf(order.service);
    if (!groups.has(service)) {
      groups.set(service, { service, orders: 0, gross: 0, verified: 0, outstanding: 0, unknownPayment: 0 });
    }
    const group = groups.get(service);
    const amount = amountOf(order);
    const summary = computeOrderPaymentSummary(order);
    group.orders += 1;
    group.gross = Math.round((group.gross + amount) * 100) / 100;
    if (summary.isFullyPaid) {
      group.verified = Math.round((group.verified + amount) * 100) / 100;
    } else if (summary.isPartiallyPaid) {
      group.verified = Math.round((group.verified + summary.amountPaid) * 100) / 100;
      group.outstanding = Math.round((group.outstanding + summary.remainingBalance) * 100) / 100;
    } else if (isUnpaid(order)) {
      group.outstanding = Math.round((group.outstanding + amount) * 100) / 100;
    } else {
      group.unknownPayment = Math.round((group.unknownPayment + amount) * 100) / 100;
    }
  });
  return Array.from(groups.values()).sort((a, b) => b.gross - a.gross);
}

function createSourceBreakdown(records) {
  const knownSources = ['Walk-in', 'Online', 'Messenger', 'Phone'];
  const actualSources = records.map(order => labelOf(order.source));
  const sources = Array.from(new Set(knownSources.concat(actualSources)));
  return sources.map(source => {
    const matching = records.filter(order => labelOf(order.source) === source);
    let paidCents = 0;
    let outstandingCents = 0;
    let unknownCents = 0;
    matching.forEach(order => {
      const amtCents = Math.round(amountOf(order) * 100);
      const summary = computeOrderPaymentSummary(order);
      if (summary.isFullyPaid) {
        paidCents += amtCents;
      } else if (summary.isPartiallyPaid) {
        paidCents += Math.round(summary.amountPaid * 100);
        outstandingCents += Math.round(summary.remainingBalance * 100);
      } else if (isUnpaid(order)) {
        outstandingCents += amtCents;
      } else {
        unknownCents += amtCents;
      }
    });
    return {
      source,
      count: matching.length,
      total: sumAmounts(matching),
      paid: paidCents / 100,
      outstanding: outstandingCents / 100,
      unknownPayment: unknownCents / 100
    };
  });
}

function createPaymentBreakdown(records) {
  const result = {
    Cash: { recorded: 0, verified: 0, count: 0 },
    GCash: { recorded: 0, verified: 0, count: 0 },
    BPI: { recorded: 0, verified: 0, count: 0 },
    BDO: { recorded: 0, verified: 0, count: 0 },
    'Not Specified': { recorded: 0, verified: 0, count: 0 }
  };

  records.forEach(order => {
    const method = classifyPaymentMethod(order);
    const bucket = result[method];
    const amount = amountOf(order);
    const summary = computeOrderPaymentSummary(order);
    bucket.recorded = Math.round((bucket.recorded + amount) * 100) / 100;
    bucket.count += 1;
    if (summary.isFullyPaid) {
      bucket.verified = Math.round((bucket.verified + amount) * 100) / 100;
    } else if (summary.isPartiallyPaid && summary.amountPaid > 0) {
      bucket.verified = Math.round((bucket.verified + summary.amountPaid) * 100) / 100;
    }
  });

  return result;
}

export const OPERATIONAL_AREAS = Object.freeze(['Milan', 'Ayala', 'Other']);

export function classifyOperationalArea(order) {
  if (!order || typeof order !== 'object') return 'Other';
  const locType = String(order.locationType || order.address?.locationType || '').trim().toLowerCase();
  if (locType === 'ayala') return 'Ayala';
  if (locType === 'milan') return 'Milan';

  const hasAyalaProduct = Array.isArray(order.items) && order.items.some((it) => String(it?.sizeId || '') === 'ayala_commercial5');
  const haystack = [order.address, order.gallonLabel, order.customer, order.notes]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (hasAyalaProduct || haystack.includes('ayala')) return 'Ayala';
  if (
    haystack.includes('milan') ||
    haystack.includes('trees residences') ||
    (String(order.source || '').toLowerCase() === 'walk-in' && !String(order.address || '').trim())
  ) {
    return 'Milan';
  }
  return 'Other';
}

function createAreaBreakdown(records) {
  return OPERATIONAL_AREAS.map((area) => {
    const matching = records.filter((order) => classifyOperationalArea(order) === area);
    const verifiedCents = matching.reduce((sum, order) => {
      const s = computeOrderPaymentSummary(order);
      if (s.isFullyPaid) return sum + Math.round(amountOf(order) * 100);
      if (s.isPartiallyPaid) return sum + Math.round(s.amountPaid * 100);
      return sum;
    }, 0);
    return {
      area,
      orders: matching.length,
      revenue: sumAmounts(matching),
      paid: verifiedCents / 100
    };
  });
}

function createProductBreakdown(records) {
  const quantities = Object.create(null);
  const products = new Map(DEMO_PRODUCTS.map(product => [product.id, product]));
  let totalQuantity = 0;

  records.forEach(order => {
    (Array.isArray(order.items) ? order.items : []).forEach(item => {
      const quantity = Number(item.quantity);
      if (!item.sizeId || !Number.isFinite(quantity) || quantity <= 0) return;
      if (isCustomRefillItem(item)) {
        const desc = describeCustomRefillItem(item);
        const canonical = item.sizeId;
        if (!products.has(canonical)) {
          products.set(canonical, { id: canonical, label: desc.title, name: desc.title });
        }
        quantities[canonical] = (quantities[canonical] || 0) + quantity;
        totalQuantity += quantity;
        return;
      }
      const canonical = resolveProduct(item.sizeId)?.id || item.sizeId;
      if (!products.has(canonical)) {
        const label = item.product_name_snapshot || canonical;
        products.set(canonical, { id: canonical, label, name: label });
      }
      quantities[canonical] = (quantities[canonical] || 0) + quantity;
      totalQuantity += quantity;
    });
  });

  const list = Array.from(products.values(), product => {
    const quantity = quantities[product.id] || 0;
    return {
      ...product,
      quantity,
      share: totalQuantity > 0 ? (quantity / totalQuantity) * 100 : 0
    };
  });
  return { list, maxQty: Math.max(0, ...list.map(product => product.quantity)) };
}

export function buildSalesReportData({
  orders = [],
  expenses = [],
  period = 'Weekly',
  anchorDate
}) {
  const safeOrders = Array.isArray(orders) ? orders : [];
  const safeExpenses = Array.isArray(expenses) ? expenses : [];
  const range = getPeriodRange(period, anchorDate, safeOrders.concat(safeExpenses));

  const periodOrders = period === 'All Time'
    ? safeOrders.slice()
    : filterByDateRange(safeOrders, range.startDate, range.endDate);
  const periodExpenses = period === 'All Time'
    ? safeExpenses.slice()
    : filterByDateRange(safeExpenses, range.startDate, range.endDate);

  const activePeriodOrders = periodOrders.filter(order => !isCancelled(order));
  const completedPeriodOrders = activePeriodOrders.filter(isCompleted);
  const cancelledOrders = periodOrders.filter(isCancelled);
  const paidOrders = activePeriodOrders.filter(order => computeOrderPaymentSummary(order).isFullyPaid);
  const partialOrders = activePeriodOrders.filter(order => computeOrderPaymentSummary(order).isPartiallyPaid);
  const unpaidOrders = activePeriodOrders.filter(order => {
    const s = computeOrderPaymentSummary(order);
    return !s.isFullyPaid && !s.isPartiallyPaid && isUnpaid(order);
  });
  const unknownPaymentOrders = activePeriodOrders.filter(order => {
    const s = computeOrderPaymentSummary(order);
    return !s.isFullyPaid && !s.isPartiallyPaid && !isUnpaid(order);
  });

  const activePeriodExpenses = periodExpenses.filter(expense => expense.active !== false);
  const paidExpenseRecords = activePeriodExpenses.filter(isPaid);
  const unpaidExpenseRecords = activePeriodExpenses.filter(isUnpaid);
  const unclassifiedExpenseRecords = activePeriodExpenses.filter(expense => !isPaid(expense) && !isUnpaid(expense));

  const grossSales = sumAmounts(activePeriodOrders);
  const completedSales = sumAmounts(completedPeriodOrders);
  const rushFeesTotal = Math.round(
    activePeriodOrders.reduce(
      (sum, o) => sum + Math.max(0, Number(o.rushFee ?? (o.rush_fee_cents != null ? Number(o.rush_fee_cents) / 100 : 0)) || 0) * 100,
      0
    )
  ) / 100;
  const deliveryFeesTotal = Math.round(
    activePeriodOrders.reduce(
      (sum, o) => sum + Math.max(0, Number(o.deliveryFee ?? (o.delivery_fee_cents != null ? Number(o.delivery_fee_cents) / 100 : 0)) || 0) * 100,
      0
    )
  ) / 100;
  const bottleDepositsTotal = Math.round(
    activePeriodOrders.reduce(
      (sum, o) => sum + Math.max(0, Number(o.bottleDeposit ?? (o.bottle_deposit_cents != null ? Number(o.bottle_deposit_cents) / 100 : 0)) || 0) * 100,
      0
    )
  ) / 100;
  const refundedOrders = periodOrders.filter((o) => computeOrderPaymentSummary(o).isRefunded);
  const refundedTotal = sumAmounts(refundedOrders);
  // Count ONLY verified paid totals (full payments + verified partial/down payments) — prevents duplicate counting
  // Pending Verification orders are strictly excluded from verified collections!
  const downPaymentsCollected = Math.round(
    partialOrders.reduce((sum, o) => sum + computeOrderPaymentSummary(o).amountPaid * 100, 0)
  ) / 100;
  const verifiedCollected = Math.round(
    (sumAmounts(paidOrders) + downPaymentsCollected) * 100
  ) / 100;
  const verifiedCollectedCompleted = Math.round(
    completedPeriodOrders.reduce((sum, o) => sum + computeOrderPaymentSummary(o).amountPaid * 100, 0)
  ) / 100;
  const unpaidCompletedSales = Math.round(
    completedPeriodOrders.reduce((sum, o) => sum + computeOrderPaymentSummary(o).remainingBalance * 100, 0)
  ) / 100;
  const partialRemainingBalance = Math.round(
    partialOrders.reduce((sum, o) => sum + computeOrderPaymentSummary(o).remainingBalance * 100, 0)
  ) / 100;
  const outstandingBalance = Math.round(
    (sumAmounts(unpaidOrders) + partialRemainingBalance) * 100
  ) / 100;
  const unknownPaymentBalance = sumAmounts(unknownPaymentOrders);

  const recordedExpenses = sumAmounts(activePeriodExpenses);
  const paidExpenses = sumAmounts(paidExpenseRecords);
  const unpaidExpenses = sumAmounts(unpaidExpenseRecords);
  const unrecordedStatusExpenses = sumAmounts(unclassifiedExpenseRecords);
  const collectionsAfterPaidExpenses = verifiedCollected - paidExpenses;
  const costs = completedPeriodOrders.map(orderItemCostOf);
  const missingCostOrderCount = costs.filter(cost => cost === null).length;
  const itemCosts = costs.reduce((sum, cost) => sum + Math.round((cost ?? 0) * 100), 0) / 100;
  // Recorded Operating Result (Demo): completed sales minus active recorded expenses
  const recordedOperatingResult = completedSales - recordedExpenses;
  // Net Profit (Sales minus item costs & active expenses)
  const netProfit = missingCostOrderCount
    ? null
    : (Math.round(completedSales * 100) - Math.round(itemCosts * 100) - Math.round(recordedExpenses * 100)) / 100;

  const totalOrders = periodOrders.length;
  const cancelledOrdersCount = cancelledOrders.length;
  const paidOrdersCount = paidOrders.length;
  const unpaidOrdersCount = unpaidOrders.length;
  const unknownPaymentOrdersCount = unknownPaymentOrders.length;
  const avgTicket = paidOrdersCount > 0 ? verifiedCollected / paidOrdersCount : 0;

  const paymentBreakdown = createPaymentBreakdown(activePeriodOrders);
  const serviceBreakdown = createServiceBreakdown(activePeriodOrders);
  const sourceBreakdown = createSourceBreakdown(activePeriodOrders);
  const productBreakdown = createProductBreakdown(activePeriodOrders);
  const areaBreakdown = createAreaBreakdown(activePeriodOrders);

  const receivablesList = [...partialOrders, ...unpaidOrders]
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')))
    .map(order => {
      const bal = computeOrderPaymentSummary(order);
      return {
        id: order.id || 'No Order ID',
        customer: order.customer || 'Walk-in',
        service: labelOf(order.service),
        date: order.date || 'Unspecified',
        amount: bal.totalAmount,
        paid: bal.amountPaid,
        balance: bal.remainingBalance,
        paymentStatus: bal.paymentStatus
      };
    });

  const transactionsList = periodOrders.slice()
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
    .map(order => {
      const s = computeOrderPaymentSummary(order);
      const explicitStatus = String(order.paymentStatus || '').trim();
      const paymentStatus = s.isRefunded
        ? 'Refunded'
        : s.isFullyPaid
          ? 'Paid'
          : s.isPartiallyPaid
            ? 'Partially Paid'
            : explicitStatus === 'Pending Verification'
              ? 'Pending Verification'
              : isUnpaid(order)
                ? 'Unpaid'
                : 'Not Recorded';
      return {
        id: order.id || 'No Order ID',
        date: order.date || 'Unspecified',
        customer: order.customer || 'Walk-in',
        source: labelOf(order.source),
        service: labelOf(order.service),
        amount: amountOf(order),
        amountPaid: s.amountPaid,
        remainingBalance: s.remainingBalance,
        paymentStatus,
        status: order.status || 'Active'
      };
    });

  const expensesList = periodExpenses.map(expense => ({
    ...expense,
    active: expense.active !== false,
    paymentStatus: expense.paymentStatus || 'Not Recorded'
  }));

  return {
    periodRange: range,
    periodOrders,
    activePeriodOrders,
    periodExpenses,
    activePeriodExpenses,
    grossSales,
    completedSales,
    rushFeesTotal,
    deliveryFeesTotal,
    bottleDepositsTotal,
    refundedOrdersCount: refundedOrders.length,
    refundedTotal,
    verifiedCollected,
    downPaymentsCollected,
    partialOrdersCount: partialOrders.length,
    partialPaidOrderCount: partialOrders.length,
    verifiedCollectedCompleted,
    unpaidCompletedSales,
    outstandingBalance,
    unknownPaymentBalance,
    recordedExpenses,
    paidExpenses,
    unpaidExpenses,
    unrecordedStatusExpenses,
    collectionsAfterPaidExpenses,
    itemCosts,
    missingCostOrderCount,
    recordedOperatingResult,
    netProfit,
    totalOrders,
    cancelledOrdersCount,
    paidOrdersCount,
    unpaidOrdersCount,
    unknownPaymentOrdersCount,
    unknownPaymentOrders,
    avgTicket,
    paymentBreakdown,
    serviceBreakdown,
    productBreakdown,
    sourceBreakdown,
    areaBreakdown,
    receivablesList,
    transactionsList,
    expensesList,
    periodLabel: period === 'All Time' ? 'All Recorded Time' : getPeriodLabel(period, anchorDate),
    periodFilename: getPeriodFilename(period, anchorDate),
    dateGenerated: new Date().toLocaleString('en-PH')
  };
}
