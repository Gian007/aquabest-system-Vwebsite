// Namespaced, versioned localStorage preferences for Super Admin Dashboard personalization.
// NOTE: Dashboard visibility settings are UI personalization only, NOT security permissions.

export const DASHBOARD_SETTINGS_KEY = 'aquabest-super-admin-dashboard-settings-v1';
export const DASHBOARD_SETTINGS_VERSION = 2;

export const DASHBOARD_SECTIONS = Object.freeze([
  { id: 'summary', label: 'Business Performance Summary', description: 'Recorded sales, total orders, verified collections, and cancelled orders.' },
  { id: 'attention', label: 'Needs Attention', description: 'Actionable alerts for operational issues, low stock, and pending verifications.' },
  { id: 'salesChart', label: 'Sales Performance', description: 'Revenue and order-count trends across the selected date range.' },
  { id: 'gallonActivity', label: 'Gallon & Container Activity', description: 'Period refills, new container sales, borrowed/returned gallons, and stock.' },
  { id: 'operations', label: 'Operations Overview', description: 'Live counts for collection, refill, ready, and active delivery queues.' },
  { id: 'recentActivity', label: 'Recent Business Activity', description: 'Compact feed of recent orders and container stock movements.' }
]);

export const DASHBOARD_METRIC_OPTIONS = Object.freeze([
  { id: 'recordedSales', group: 'Business Performance', label: 'Recorded Sales', description: 'Total non-cancelled billed orders in period (distinct from collected cash).' },
  { id: 'totalOrders', group: 'Business Performance', label: 'Total Orders', description: 'Count of active orders in the selected date range.' },
  { id: 'verifiedCollected', group: 'Business Performance', label: 'Verified Collected', description: 'Orders explicitly marked Paid.' },
  { id: 'unpaidBalance', group: 'Business Performance', label: 'Cancelled Orders', description: 'Number of cancelled orders in the selected period.' },
  { id: 'gallonsRefilled', group: 'Gallon & Container Activity', label: 'Gallons Refilled', description: 'Completed refill quantities in period.' },
  { id: 'newGallonsSold', group: 'Gallon & Container Activity', label: 'New Gallons Sold', description: 'New store containers sold (separate from refills).' },
  { id: 'gallonsBorrowed', group: 'Gallon & Container Activity', label: 'Gallons Issued / Borrowed', description: 'Returnable containers issued to customers.' },
  { id: 'gallonsReturned', group: 'Gallon & Container Activity', label: 'Gallons Returned / Collected', description: 'Empty containers collected or returned.' },
  { id: 'outstandingBorrowed', group: 'Gallon & Container Activity', label: 'Outstanding Borrowed', description: 'Unreturned borrowed container status (Not Tracked until linked).' },
  { id: 'availableGallonStock', group: 'Gallon & Container Activity', label: 'Available Gallon Stock', description: 'Current station container inventory level.' }
]);

export const VALID_SECTION_IDS = DASHBOARD_SECTIONS.map(s => s.id);
export const VALID_DEFAULT_PERIODS = ['Daily', 'Weekly', 'Monthly', 'Yearly', 'All Time'];
export const VALID_DEFAULT_PRESETS = ['today', 'yesterday', 'this_week', 'last_week', 'this_month', 'last_month', 'this_year', 'all_time'];
export const VALID_DEFAULT_METRICS = ['revenue', 'orders'];
export const VALID_DENSITIES = ['comfortable', 'compact'];

export function getDefaultDashboardSettings() {
  return {
    version: DASHBOARD_SETTINGS_VERSION,
    visibility: {
      summary: true,
      attention: true,
      salesChart: true,
      gallonActivity: true,
      containerStock: true,
      operations: true,
      recentActivity: true,
      quickActions: true
    },
    metrics: {
      recordedSales: true,
      totalOrders: true,
      verifiedCollected: true,
      unpaidBalance: true,
      gallonsRefilled: true,
      newGallonsSold: true,
      gallonsBorrowed: true,
      gallonsReturned: true,
      outstandingBorrowed: true,
      availableGallonStock: true
    },
    order: [...VALID_SECTION_IDS],
    defaultPeriod: 'Daily',
    defaultPreset: 'today',
    defaultMetric: 'revenue',
    density: 'comfortable',
    showSecondaryFinance: false,
    showContainerStock: false
  };
}

function periodToPreset(period) {
  if (period === 'Weekly') return 'this_week';
  if (period === 'Monthly') return 'this_month';
  if (period === 'Yearly') return 'this_year';
  if (period === 'All Time') return 'all_time';
  return 'today';
}

export function migrateDashboardSettings(raw) {
  if (!raw || typeof raw !== 'object') return getDefaultDashboardSettings();
  // Reject unknown future schema versions cleanly
  if (typeof raw.version === 'number' && raw.version > DASHBOARD_SETTINGS_VERSION) {
    return getDefaultDashboardSettings();
  }

  const legacyVisibility = { ...(raw.visibility && typeof raw.visibility === 'object' ? raw.visibility : {}) };
  if (typeof raw.showSalesChart === 'boolean' && legacyVisibility.salesChart === undefined) {
    legacyVisibility.salesChart = raw.showSalesChart;
  }
  if (typeof raw.showQuickActions === 'boolean' && legacyVisibility.quickActions === undefined) {
    legacyVisibility.quickActions = raw.showQuickActions;
  }

  const resolvedPeriod = raw.defaultPeriod ?? raw.period ?? 'Daily';
  const resolvedPreset = VALID_DEFAULT_PRESETS.includes(raw.defaultPreset)
    ? raw.defaultPreset
    : periodToPreset(resolvedPeriod);

  return sanitizeDashboardSettings({
    ...raw,
    version: DASHBOARD_SETTINGS_VERSION,
    visibility: legacyVisibility,
    defaultPeriod: resolvedPeriod,
    defaultPreset: resolvedPreset,
    defaultMetric: raw.defaultMetric ?? raw.metric
  });
}

export function sanitizeDashboardSettings(raw) {
  const defaults = getDefaultDashboardSettings();
  if (!raw || typeof raw !== 'object') return defaults;

  const rawVis = raw.visibility && typeof raw.visibility === 'object' ? raw.visibility : {};
  const visibility = { ...defaults.visibility };
  for (const key of Object.keys(defaults.visibility)) {
    if (typeof rawVis[key] === 'boolean') {
      visibility[key] = rawVis[key];
    }
  }

  // Prevent a completely blank/unusable dashboard: ensure at least one main section stays visible
  const anyMainVisible = VALID_SECTION_IDS.some(id => visibility[id]);
  if (!anyMainVisible) {
    visibility.summary = true;
  }

  const rawMetrics = raw.metrics && typeof raw.metrics === 'object' ? raw.metrics : {};
  const metrics = { ...defaults.metrics };
  for (const key of Object.keys(defaults.metrics)) {
    if (typeof rawMetrics[key] === 'boolean') {
      metrics[key] = rawMetrics[key];
    }
  }
  // Keep at least one primary business KPI visible if summary is enabled
  if (!metrics.recordedSales && !metrics.totalOrders && !metrics.verifiedCollected && !metrics.unpaidBalance) {
    metrics.recordedSales = true;
  }

  const rawOrder = Array.isArray(raw.order) ? raw.order : [];
  const seen = new Set();
  const order = [];
  for (const id of rawOrder) {
    if (VALID_SECTION_IDS.includes(id) && !seen.has(id)) {
      seen.add(id);
      order.push(id);
    }
  }
  for (const id of VALID_SECTION_IDS) {
    if (!seen.has(id)) order.push(id);
  }

  const defaultPeriod = VALID_DEFAULT_PERIODS.includes(raw.defaultPeriod) ? raw.defaultPeriod : defaults.defaultPeriod;
  const defaultPreset = VALID_DEFAULT_PRESETS.includes(raw.defaultPreset)
    ? raw.defaultPreset
    : periodToPreset(defaultPeriod);

  return {
    version: DASHBOARD_SETTINGS_VERSION,
    visibility,
    metrics,
    order,
    defaultPeriod,
    defaultPreset,
    defaultMetric: VALID_DEFAULT_METRICS.includes(raw.defaultMetric) ? raw.defaultMetric : defaults.defaultMetric,
    density: VALID_DENSITIES.includes(raw.density) ? raw.density : defaults.density,
    showSecondaryFinance: typeof raw.showSecondaryFinance === 'boolean' ? raw.showSecondaryFinance : defaults.showSecondaryFinance,
    showContainerStock: typeof raw.showContainerStock === 'boolean' ? raw.showContainerStock : defaults.showContainerStock
  };
}

export function loadDashboardSettings(storage = typeof window !== 'undefined' ? window.localStorage : null) {
  if (!storage || typeof storage.getItem !== 'function') {
    return getDefaultDashboardSettings();
  }
  try {
    const raw = storage.getItem(DASHBOARD_SETTINGS_KEY);
    if (!raw) return getDefaultDashboardSettings();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return getDefaultDashboardSettings();
    }
    if (typeof parsed.version === 'number' && parsed.version > DASHBOARD_SETTINGS_VERSION) {
      return getDefaultDashboardSettings();
    }
    return migrateDashboardSettings(parsed);
  } catch {
    return getDefaultDashboardSettings();
  }
}

export function saveDashboardSettings(settings, storage = typeof window !== 'undefined' ? window.localStorage : null) {
  const clean = sanitizeDashboardSettings(settings);
  if (!storage || typeof storage.setItem !== 'function') return clean;
  try {
    storage.setItem(DASHBOARD_SETTINGS_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage quota/availability errors in browser
  }
  return clean;
}

export function resetDashboardSettings(storage = typeof window !== 'undefined' ? window.localStorage : null) {
  const defaults = getDefaultDashboardSettings();
  if (storage && typeof storage.removeItem === 'function') {
    try {
      storage.removeItem(DASHBOARD_SETTINGS_KEY);
    } catch {
      // Ignore storage errors
    }
  }
  return defaults;
}

export function moveDashboardSection(order, sectionId, direction) {
  const list = Array.isArray(order) ? [...order] : [...VALID_SECTION_IDS];
  const idx = list.indexOf(sectionId);
  if (idx === -1) return list;
  const targetIdx = idx + direction;
  if (targetIdx < 0 || targetIdx >= list.length) return list;
  const [item] = list.splice(idx, 1);
  list.splice(targetIdx, 0, item);
  return list;
}
