import { useState, useMemo, useRef, useEffect } from 'react';
import {
  FiBarChart2, FiCreditCard, FiTrendingUp,
  FiZoomIn, FiZoomOut, FiRefreshCw,
  FiPieChart, FiShoppingBag, FiSearch, FiFileText,
  FiCheckCircle, FiChevronDown, FiChevronUp, FiInfo, FiDownload,
  FiTruck, FiAlertCircle, FiEye, FiX
} from 'react-icons/fi';
import { formatMoney, formatOrderTitle, orderSummary } from '../data/managerDemo.js';
import { PaymentMethodIcon, formatPaymentMethodLabel } from '../components/PaymentMethodIcons.jsx';
import { managementDataAdapter } from '../services/managementDataAdapter.js';
import { loadRecordedCredits } from '../services/financialReviewService.js';
import DigitalReceiptModal from '../components/DigitalReceiptModal.jsx';
import OrderMetaStrip from '../components/OrderMetaStrip.jsx';
import { getEffectiveOrderStatus, isOrderCancelled } from '../utils/orderStatusWorkflow.js';
import {
  OPERATIONAL_AREAS,
  buildSalesReportData,
  classifyOperationalArea
} from '../utils/buildSalesReportData.js';
import { buildSalesChartData } from '../utils/buildSalesChartData.js';
import {
  ALL_SERIES_KEY,
  getAvailableSeriesOptions,
  filterChartSeriesView
} from '../utils/salesChartFilter.js';
import ExpenseReport from './ExpenseReport.jsx';
import DateRangeSelector from './DateRangeSelector.jsx';
import { getTodayLocalDate, filterByDateRange } from '../utils/reportDateUtils.js';
import { getPeriodFilename, formatDateLabel } from '../utils/dateUtils.js';
import { formatDateRangeDisplay, resolveDateRangePreset } from '../utils/dateRangePresets.js';
import './salesReports.css';

const SOURCE_CHART_COLORS = {
  'Walk-in': '#244ea3',
  Online: '#2aa9c5',
  Messenger: '#7c3aed',
  Phone: '#16a34a'
};

const buildSmoothAreaPaths = (pts, baselineY, minY) => {
  if (!pts.length) return { lineD: '', areaD: '' };
  if (pts.length === 1) {
    const p = pts[0];
    const lineD = `M ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
    return { lineD, areaD: '' };
  }
  const tension = 0.22;
  let lineD = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const segMinY = Math.max(minY, Math.min(p1.y, p2.y));
    const segMaxY = Math.min(baselineY, Math.max(p1.y, p2.y));
    const clampY = (y) => Math.max(segMinY, Math.min(segMaxY, y));
    const cp1x = p1.x + (p2.x - p0.x) * tension;
    const cp1y = clampY(p1.y + (p2.y - p0.y) * tension);
    const cp2x = p2.x - (p3.x - p1.x) * tension;
    const cp2y = clampY(p2.y - (p3.y - p1.y) * tension);
    lineD += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  const first = pts[0];
  const last = pts[pts.length - 1];
  const areaD = `${lineD} L ${last.x.toFixed(1)} ${baselineY.toFixed(1)} L ${first.x.toFixed(1)} ${baselineY.toFixed(1)} Z`;
  return { lineD, areaD };
};

export default function SalesReports({
  orders = [],
  expenses = [],
  setExpenses,
  onNotice = () => { },
  onRefresh = null,
  isOwner = false
}) {
  const [refreshingReport, setRefreshingReport] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState(() => new Date());
  useEffect(() => {
    setLastSyncedAt(new Date());
  }, [orders, expenses]);

  const handleLiveRefresh = async () => {
    if (!onRefresh || refreshingReport) return;
    setRefreshingReport(true);
    try {
      await onRefresh();
      setLastSyncedAt(new Date());
      onNotice('Sales & financial reports refreshed with latest station transactions.');
    } finally {
      setRefreshingReport(false);
    }
  };
  // Determine latest recorded order date for quick jump when current selection has no data
  const defaultDate = useMemo(() => {
    const dates = orders.map(o => o.date).filter(Boolean).sort();
    return dates.length ? dates[dates.length - 1] : getTodayLocalDate();
  }, [orders]);

  const todayStr = getTodayLocalDate();
  const [dateSelection, setDateSelection] = useState(() =>
    resolveDateRangePreset('today', { todayStr })
  );
  const period = dateSelection.period;
  const anchorDate = dateSelection.anchorDate;
  const customStart = dateSelection.startDate;
  const customEnd = dateSelection.endDate;

  const chartMetric = 'revenue';
  const [chartBreakdown, setChartBreakdown] = useState('source');
  const [areaFilter, setAreaFilter] = useState('All');
  const [selectedSeries, setSelectedSeries] = useState(ALL_SERIES_KEY);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [activePoint, setActivePoint] = useState(null);
  const [searchTx, setSearchTx] = useState('');
  const [selectedTx, setSelectedTx] = useState(null);
  const [receiptTx, setReceiptTx] = useState(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [isGeneratingPDF, setIsGeneratingPDF] = useState(null);

  const chartViewportRef = useRef(null);
  const exportDropdownRef = useRef(null);

  // Accordion state (collapsed on mobile by default, expanded on desktop)
  const [breakdownOpen, setBreakdownOpen] = useState(() => typeof window !== 'undefined' && window.innerWidth >= 850);
  const [transactionsOpen, setTransactionsOpen] = useState(() => typeof window !== 'undefined' && window.innerWidth >= 850);
  const [expensesOpen, setExpensesOpen] = useState(() => typeof window !== 'undefined' && window.innerWidth >= 850);

  // Close export dropdown on outside click or Escape
  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (exportDropdownRef.current && !exportDropdownRef.current.contains(e.target)) {
        setExportMenuOpen(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setExportMenuOpen(false);
    };

    if (exportMenuOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
      document.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [exportMenuOpen]);

  const handleDateSelectionChange = (next) => {
    setDateSelection(next);
    setZoomLevel(1);
    setActivePoint(null);
    if (chartViewportRef.current) chartViewportRef.current.scrollLeft = 0;
  };

  // Period label for display
  const periodLabel = useMemo(() => formatDateRangeDisplay(dateSelection), [dateSelection]);

  const periodFilename = useMemo(() => {
    if (period === 'Custom') return `${customStart}_to_${customEnd}`;
    return getPeriodFilename(period, anchorDate);
  }, [period, anchorDate, customStart, customEnd]);

  const [credits, setCredits] = useState(null);
  const creditStart = period === 'All Time' ? null : customStart;
  const creditEnd = period === 'All Time' ? null : customEnd;
  const creditDateKey = (creditStart || '') + '/' + (creditEnd || '');
  useEffect(() => {
    if (managementDataAdapter.isDemo || areaFilter !== 'All') return;
    let active = true;
    loadRecordedCredits(creditStart, creditEnd).then((amount) => {
      if (active) setCredits({ key: creditDateKey, amount });
    }).catch(() => {
      if (active) setCredits({ key: creditDateKey, amount: null });
    });
    return () => { active = false; };
  }, [areaFilter, creditStart, creditEnd, creditDateKey, orders]);
  const recordedCredits = areaFilter === 'All' && credits?.key === creditDateKey ? credits.amount : null;

  const areaScopedOrders = useMemo(
    () => (areaFilter === 'All' ? orders : orders.filter((o) => classifyOperationalArea(o) === areaFilter)),
    [orders, areaFilter]
  );

  // Period-wide area revenue totals so Location Revenue pills stay comparable while filtering
  const allAreasRevenueMap = useMemo(() => {
    const scopedOrders = period === 'Custom' ? filterByDateRange(orders, customStart, customEnd) : orders;
    const allRep = buildSalesReportData({
      orders: scopedOrders,
      expenses: [],
      period: period === 'Custom' ? 'All Time' : period,
      anchorDate
    });
    const map = { All: allRep.grossSales || 0 };
    (allRep.areaBreakdown || []).forEach((b) => {
      map[b.area] = b.revenue || 0;
    });
    return map;
  }, [orders, period, anchorDate, customStart, customEnd]);

  // One shared calculation source powers the visible report and PDF payload.
  const reportData = useMemo(() => {
    const scopedOrders = period === 'Custom' ? filterByDateRange(areaScopedOrders, customStart, customEnd) : areaScopedOrders;
    const scopedExpenses = period === 'Custom' ? filterByDateRange(expenses, customStart, customEnd) : expenses;
    return buildSalesReportData({
      orders: scopedOrders,
      expenses: scopedExpenses,
      period: period === 'Custom' ? 'All Time' : period,
      anchorDate
    });
  }, [areaScopedOrders, expenses, period, anchorDate, customStart, customEnd]);

  const {
    periodOrders,
    periodExpenses,
    grossSales,
    completedSales,
    verifiedCollected,
    verifiedCollectedCompleted,
    outstandingBalance,
    unknownPaymentBalance,
    recordedExpenses,
    paidExpenses,
    unpaidExpenses,
    unrecordedStatusExpenses,
    collectionsAfterPaidExpenses,
    recordedOperatingResult,
    itemCosts,
    missingCostOrderCount,
    netProfit,
    totalOrders,
    cancelledOrdersCount,
    paidOrdersCount,
    unpaidOrdersCount,
    unknownPaymentOrdersCount,
    avgTicket,
    paymentBreakdown,
    serviceBreakdown,
    productBreakdown,
    sourceBreakdown,
    areaBreakdown,
    receivablesList,
    transactionsList,
    expensesList
  } = reportData;

  // Multi-series completed sales chart engine (Asia/Manila, Source & Fulfillment breakdowns)
  const salesChart = useMemo(
    () => buildSalesChartData({
      orders: areaScopedOrders,
      period,
      anchorDate,
      customStart,
      customEnd,
      breakdown: chartBreakdown,
      metric: chartMetric,
      todayStr
    }),
    [areaScopedOrders, period, anchorDate, customStart, customEnd, chartBreakdown, chartMetric, todayStr]
  );

  // Zoom Handlers
  const handleZoomIn = () => setZoomLevel(prev => Math.min(3, prev + 1));
  const handleZoomOut = () => setZoomLevel(prev => Math.max(1, prev - 1));
  const handleResetZoom = () => {
    setZoomLevel(1);
    setActivePoint(null);
    if (chartViewportRef.current) chartViewportRef.current.scrollLeft = 0;
  };

  // Multi-series SVG Chart Geometry & Active Series Isolation
  const chartHeight = 212;
  const paddingLeft = 54;
  const paddingRight = 22;
  const paddingTop = 18;
  const paddingBottom = 32;
  const chartBuckets = salesChart.buckets;

  const seriesOptions = useMemo(() => getAvailableSeriesOptions(salesChart), [salesChart]);

  const seriesView = useMemo(
    () => filterChartSeriesView(salesChart, selectedSeries, chartMetric),
    [salesChart, selectedSeries, chartMetric]
  );

  const visibleSeries = seriesView.visibleSeries;
  const seriesMaxVal = seriesView.seriesMaxVal;

  const niceMax = chartMetric === 'revenue'
    ? Math.max(100, Math.ceil(seriesMaxVal / 50) * 50)
    : Math.max(4, Math.ceil(seriesMaxVal));

  const minGap = period === 'Daily' ? 38 : 44;
  const basePointGap = Math.max(minGap, 520 / Math.max(1, chartBuckets.length - 1));
  const effectiveWidth = Math.max(540, (chartBuckets.length - 1) * basePointGap * zoomLevel + paddingLeft + paddingRight);

  const handleBreakdownChange = (nextBreakdown) => {
    setChartBreakdown(nextBreakdown);
    setSelectedSeries(ALL_SERIES_KEY);
    setActivePoint(null);
  };

  const handleSeriesSelect = (seriesKey) => {
    setSelectedSeries(seriesKey);
    setActivePoint(null);
  };

  const getCoordinates = (index, val) => {
    const spanX = effectiveWidth - paddingLeft - paddingRight;
    const x = chartBuckets.length <= 1
      ? paddingLeft + spanX / 2
      : paddingLeft + (index / Math.max(1, chartBuckets.length - 1)) * spanX;
    const usableHeight = chartHeight - paddingTop - paddingBottom;
    const y = chartHeight - paddingBottom - (val / niceMax) * usableHeight;
    return { x, y };
  };

  // Filtered Transactions for UI list
  const filteredTransactions = useMemo(() => {
    return periodOrders.filter(o => {
      if (!searchTx.trim()) return true;
      const q = searchTx.toLowerCase();
      return (
        (o.id && o.id.toLowerCase().includes(q)) ||
        (o.customer && o.customer.toLowerCase().includes(q)) ||
        (o.source && o.source.toLowerCase().includes(q)) ||
        (o.service && o.service.toLowerCase().includes(q)) ||
        (o.paymentStatus && o.paymentStatus.toLowerCase().includes(q)) ||
        (o.status && o.status.toLowerCase().includes(q))
      );
    });
  }, [periodOrders, searchTx]);

  // Compatibility adapter for the existing PDF layout. All amounts originate in reportData.
  const buildReportPDFData = () => ({
    period,
    periodLabel,
    periodFilename,
    dateGenerated: reportData.dateGenerated,
    role: isOwner ? 'Admin' : 'Station Manager',
    sourceMode: managementDataAdapter.isDemo ? 'demo' : 'supabase',
    grossSales,
    completedSales,
    discounts: null,
    netSales: grossSales,
    recordedCredits,
    itemCosts,
    missingCostOrderCount,
    netProfit,
    recordedOperatingResult,
    verifiedCollected,
    outstandingBalance,
    unknownPaymentBalance,
    unknownPaymentOrdersCount,
    unknownPaymentOrders: reportData.unknownPaymentOrders,
    recordedExpenses,
    paidExpenses,
    unpaidExpenses,
    unrecordedStatusExpenses,
    collectionsAfterPaidExpenses,
    totalOrders,
    paidOrdersCount,
    unpaidOrdersCount,
    cancelledOrdersCount,
    avgTicket,
    sources: sourceBreakdown.map(source => ({
      source: source.source,
      orders: source.count,
      gross: source.total,
      verified: source.paid
    })),
    services: serviceBreakdown,
    paymentMethods: Object.entries(paymentBreakdown).map(([method, value]) => ({
      method,
      orders: value.count,
      recorded: value.recorded,
      verified: value.verified
    })),
    containers: productBreakdown.list.map(product => ({
      label: [product.label, product.shape].filter(Boolean).join(' · '),
      quantity: product.quantity,
      share: product.share
    })),
    expensesList,
    receivablesList,
    transactionsList
  });

  // Trigger Financial Summary PDF
  const handleDownloadSummaryPDF = async () => {
    try {
      setIsGeneratingPDF('summary');
      setExportMenuOpen(false);
      const dataPayload = buildReportPDFData();
      const { generateFinancialSummaryPDF } = await import('../utils/generateSalesReportPDF.js');
      const filename = await generateFinancialSummaryPDF(dataPayload);
      onNotice(`Financial Summary PDF downloaded: ${filename}`);
    } catch (err) {
      console.error('PDF Generation Error:', err);
      onNotice('Could not generate Financial Summary PDF. Please try again.');
    } finally {
      setIsGeneratingPDF(null);
    }
  };

  // Trigger Complete Financial Report PDF
  const handleDownloadCompletePDF = async () => {
    try {
      setIsGeneratingPDF('complete');
      setExportMenuOpen(false);
      const dataPayload = buildReportPDFData();
      const { generateCompleteFinancialReportPDF } = await import('../utils/generateSalesReportPDF.js');
      const filename = await generateCompleteFinancialReportPDF(dataPayload);
      onNotice(`Complete Financial Report PDF downloaded: ${filename}`);
    } catch (err) {
      console.error('PDF Generation Error:', err);
      onNotice('Could not generate Complete Financial Report PDF. Please try again.');
    } finally {
      setIsGeneratingPDF(null);
    }
  };

  return (
    <div className="sales-analytics">
      {/* 1. Header Bar with Download Report Button */}
      <div className="sales-header-bar">
        <div className="sales-header">
          <div className="overline">BUSINESS INTELLIGENCE</div>
          <h1>Sales & Financial Reports</h1>
          <p>Live business analytics, transaction history, down-payment tracking, and operating expense reporting.</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginTop: 6, fontSize: 12 }}>
            <span className="mgmt-pill ok">
              Live Sync · Updated {lastSyncedAt.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', second: '2-digit' })}
            </span>
            {onRefresh && (
              <button
                type="button"
                className="ab-table-btn"
                disabled={refreshingReport}
                onClick={handleLiveRefresh}
              >
                <FiRefreshCw size={12} aria-hidden="true" /> {refreshingReport ? 'Syncing…' : 'Refresh Live Data'}
              </button>
            )}
          </div>
        </div>

        {/* Download Report Button & Dropdown */}
        <div className="sales-download-holder" ref={exportDropdownRef}>
          <button
            type="button"
            className="sales-download-btn"
            onClick={() => setExportMenuOpen(prev => !prev)}
            disabled={isGeneratingPDF !== null}
            aria-expanded={exportMenuOpen}
            aria-haspopup="true"
          >
            <FiDownload />
            <span>{isGeneratingPDF ? 'Preparing PDF...' : 'Download Report'}</span>
            <FiChevronDown />
          </button>

          {exportMenuOpen && (
            <div className="sales-download-dropdown" role="menu">
              <button
                type="button"
                className="sales-download-option"
                onClick={handleDownloadSummaryPDF}
                role="menuitem"
              >
                <strong><FiFileText /> Financial Summary PDF</strong>
                <small>One-page executive KPI & deductions overview</small>
              </button>

              <button
                type="button"
                className="sales-download-option"
                onClick={handleDownloadCompletePDF}
                role="menuitem"
              >
                <strong><FiBarChart2 /> Complete Financial Report PDF</strong>
                <small>Multi-page detailed ledger, receivables & register</small>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 2. Compact Date Range + Location Revenue Filter (All Areas / Milan / Ayala / Other) */}
      <div className="sales-filter-row" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <DateRangeSelector
          value={dateSelection}
          onChange={handleDateSelectionChange}
          records={orders}
          todayStr={todayStr}
        />
        <div className="ab-history-filter-bar" style={{ margin: 0, alignItems: 'center' }} role="group" aria-label="Filter revenue by operational location">
          {['All', ...OPERATIONAL_AREAS].map((area) => {
            const areaRev = allAreasRevenueMap[area] || 0;
            return (
              <button
                key={area}
                type="button"
                className={'ab-history-chip' + (areaFilter === area ? ' is-active' : '')}
                onClick={() => {
                  setAreaFilter(area);
                  setActivePoint(null);
                }}
              >
                <span>{area === 'All' ? 'All Areas' : area}</span>
                <strong className="tnum" style={{ marginLeft: 6, fontSize: 11, opacity: 0.9 }}>
                  {formatMoney(areaRev)}
                </strong>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. Four Primary KPI Cards (Combined Revenue & Orders cleanly) */}
      <div className="sales-kpi-grid">
        <div className="sales-kpi-card">
          <div className="sales-kpi-icon blue">
            <FiBarChart2 />
          </div>
          <div className="sales-kpi-content">
            <span className="sales-kpi-label">Revenue &amp; Orders</span>
            <strong className="sales-kpi-amount tnum">{formatMoney(completedSales)}</strong>
            <small className="mgmt-sub tnum">{totalOrders} {totalOrders === 1 ? 'order' : 'orders'}{areaFilter !== 'All' ? ` · ${areaFilter}` : ''}</small>
          </div>
        </div>

        <div className="sales-kpi-card">
          <div className="sales-kpi-icon green">
            <FiCheckCircle />
          </div>
          <div className="sales-kpi-content">
            <span className="sales-kpi-label">Verified Collected</span>
            <strong className="sales-kpi-amount">{formatMoney(verifiedCollectedCompleted)}</strong>
            {reportData.downPaymentsCollected > 0 && (
              <small className="mgmt-sub tnum">
                Includes {formatMoney(reportData.downPaymentsCollected)} in partial/down payments ({reportData.partialPaidOrderCount} active)
              </small>
            )}
            {!managementDataAdapter.isDemo && areaFilter === 'All' && (
              <small className="mgmt-sub">Recorded refunds and credits {recordedCredits == null ? '—' : formatMoney(recordedCredits)}</small>
            )}
          </div>
        </div>

        <div className="sales-kpi-card">
          <div className="sales-kpi-icon amber">
            <FiAlertCircle />
          </div>
          <div className="sales-kpi-content">
            <span className="sales-kpi-label">Cancelled Orders</span>
            <strong className="sales-kpi-amount">{cancelledOrdersCount}</strong>
          </div>
        </div>

        <div className="sales-kpi-card">
          <div className="sales-kpi-icon cyan">
            <FiCreditCard />
          </div>
          <div className="sales-kpi-content">
            <span className="sales-kpi-label">Active Expenses</span>
            <strong className="sales-kpi-amount">{formatMoney(recordedExpenses)}</strong>
          </div>
        </div>
      </div>

      {/* 4. Net Profit, Operating Result & Multi-Channel Payment Banner */}
      <div className="sales-margin-banner">
        <div className="sales-margin-left">
          <div className="sales-margin-kicker">
            <FiTrendingUp /> NET PROFIT &amp; OPERATING RESULT
          </div>
          <strong className="sales-margin-amount tnum">
            {netProfit == null ? 'Cost data incomplete' : formatMoney(netProfit)}
          </strong>
        </div>

        <div className="sales-margin-center">
          <span>
            {missingCostOrderCount ? 'Cost data missing for ' + missingCostOrderCount + ' completed order(s).' : 'Net profit uses recorded sale-time costs and active expenses.'}
          </span>
          <em>
            Recorded Operating Result (Sales − Expenses): {recordedOperatingResult >= 0 ? '+' : '-'}{formatMoney(Math.abs(recordedOperatingResult))} · Collections after paid expenses: {formatMoney(collectionsAfterPaidExpenses)}.
            {(reportData.rushFeesTotal > 0 || reportData.deliveryFeesTotal > 0 || reportData.bottleDepositsTotal > 0 || reportData.outstandingBalance > 0) && (
              <>
                {' '}· Rush Fees: {formatMoney(reportData.rushFeesTotal || 0)} · Delivery Fees: {formatMoney(reportData.deliveryFeesTotal || 0)}
                {reportData.bottleDepositsTotal > 0 ? ` · Refundable Deposits: ${formatMoney(reportData.bottleDepositsTotal)}` : ''}
                {reportData.outstandingBalance > 0 ? ` · Outstanding Balances: ${formatMoney(reportData.outstandingBalance)}` : ''}
                {reportData.refundedTotal > 0 ? ` · Refunds: ${formatMoney(reportData.refundedTotal)}` : ''}
              </>
            )}
          </em>
        </div>

        <div
          className={`sales-margin-badge ${netProfit > 0 ? 'positive' : netProfit < 0 ? 'negative' : 'neutral'
            }`}
        >
          <span className="sales-status-dot" />
          <span>{netProfit == null ? 'Incomplete' : netProfit > 0 ? 'Profitable' : netProfit < 0 ? 'Loss Period' : 'Break-even'}</span>
        </div>
      </div>

      {/* Multi-Channel Payment Totals Strip */}
      <div className="owner-channel-strip" role="region" aria-label="Payment Channel Totals">
        {['Cash', 'GCash', 'BPI', 'BDO'].map((method) => {
          const ch = paymentBreakdown[method] || { count: 0, recorded: 0, verified: 0 };
          return (
            <div className="owner-channel-pill" key={method}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <PaymentMethodIcon method={method} size={15} /> {formatPaymentMethodLabel(method)}
              </span>
              <strong className="tnum">{formatMoney(ch.verified)}</strong>
              <small className="tnum">{ch.count} order{ch.count === 1 ? '' : 's'} · {formatMoney(ch.recorded)} recorded</small>
            </div>
          );
        })}
      </div>

      {/* 5. Sales Trend Line Chart (Centerpiece — Mobile-First Layout) */}
      <div className="sales-chart-card">
        <div className="sales-chart-header">
          <div className="sales-chart-heading">
            <div className="sales-chart-title">
              <FiTrendingUp aria-hidden="true" />
              <span>Sales Trend Analytics</span>
            </div>
            <div className="sales-chart-subtitle">
              {period === 'Daily' ? 'Daily View' : period === 'Weekly' ? 'Weekly Sales' : period} • {periodLabel}
            </div>
          </div>

          {/* Breakdown dimension controls (Revenue-focused chart; order counts live inside chart details & lower breakdown) */}
          <div className="sales-chart-controls">
            <div className="sales-segmented-group" role="group" aria-label="Chart breakdown dimension">
              <button
                type="button"
                className={`sales-seg-btn ${chartBreakdown === 'source' ? 'active' : ''}`}
                aria-pressed={chartBreakdown === 'source'}
                onClick={() => handleBreakdownChange('source')}
              >
                Order Source
              </button>
              <button
                type="button"
                className={`sales-seg-btn ${chartBreakdown === 'fulfillment' ? 'active' : ''}`}
                aria-pressed={chartBreakdown === 'fulfillment'}
                onClick={() => handleBreakdownChange('fulfillment')}
              >
                Fulfillment Mode
              </button>
            </div>
          </div>
        </div>

        {/* Structured Sales Summary Hero (Revenue headline + order count context) */}
        <div className="sales-summary-block">
          <div className="sales-summary-main">
            <span className="sales-summary-label">
              {seriesView.isFiltered && seriesView.activeSeriesMeta
                ? `${seriesView.activeSeriesMeta.label} · ${areaFilter === 'All' ? 'All Areas' : areaFilter} Revenue`
                : `${areaFilter === 'All' ? 'All Areas' : areaFilter} Revenue · ${period === 'Daily' && dateSelection.preset === 'today' ? 'Today' : periodLabel}`}
            </span>
            <strong className="sales-summary-value tnum">
              {formatMoney(seriesView.displayedRevenue)}
            </strong>
            <span className="sales-summary-meta tnum">
              {seriesView.displayedOrders} {seriesView.displayedOrders === 1 ? 'completed sale' : 'completed sales'}
            </span>
          </div>
          {salesChart.totalOrders === 0 && orders.length > 0 && defaultDate && defaultDate !== anchorDate && (
            <button
              type="button"
              className="sales-jump-btn"
              onClick={() => handleDateSelectionChange(resolveDateRangePreset('custom', { todayStr, customStart: defaultDate, customEnd: defaultDate, records: orders }))}
            >
              View latest recorded activity — {defaultDate}
            </button>
          )}
        </div>

        {/* Color-Coded Interactive Series Filter Chips (channel totals & counts live in lower Sales Breakdown without duplication) */}
        <div
          className="sales-series-filter"
          role="group"
          aria-label={chartBreakdown === 'source' ? 'Filter by order source' : 'Filter by fulfillment mode'}
        >
          {seriesOptions.map(opt => {
            const isActive = seriesView.activeKey === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                className={`sales-series-chip ${isActive ? 'active' : ''}`}
                aria-pressed={isActive}
                style={isActive ? { borderColor: opt.color, backgroundColor: `${opt.color}22`, color: 'var(--ab-navy)' } : undefined}
                onClick={() => handleSeriesSelect(opt.key)}
              >
                <span className="sales-series-dot" style={{ backgroundColor: opt.color }} aria-hidden="true" />
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>

        {/* Historical missing timestamp disclosure (Daily mode keeps 24-hour axis layout) */}
        {period === 'Daily' && salesChart.hasMissingTimestamps && (
          <div className="sales-chart-disclosure" role="status">
            <FiInfo size={14} aria-hidden="true" />
            <span>
              Hourly breakdown unavailable for historical records because transaction times were not recorded.
              {!salesChart.hasHourlyTimestamps && salesChart.totalOrders > 0
                ? ` Completed total for ${formatDateLabel(anchorDate)}: ${formatMoney(salesChart.totalRevenue)} (${salesChart.totalOrders} ${salesChart.totalOrders === 1 ? 'sale' : 'sales'}).`
                : ''}
            </span>
          </div>
        )}

        {/* Zoom Toolbar (cleanly separated above chart canvas) */}
        {chartBuckets.length > 1 && (period === 'Daily' || seriesView.hasVisibleData) && (
          <div className="sales-chart-toolbar">
            <span className="sales-chart-hint">
              {period === 'Daily' ? '24-hour timeline · Tap a point for details' : 'Tap any point for details'}
            </span>
            <div className="sales-zoom-actions">
              <button
                type="button"
                className="sales-zoom-pill"
                onClick={handleZoomIn}
                disabled={zoomLevel >= 3}
                title="Zoom in timeline"
              >
                <FiZoomIn aria-hidden="true" /> Zoom In
              </button>
              <button
                type="button"
                className="sales-zoom-pill"
                onClick={handleZoomOut}
                disabled={zoomLevel <= 1}
                title="Zoom out timeline"
              >
                <FiZoomOut aria-hidden="true" /> Zoom Out
              </button>
              {zoomLevel > 1 && (
                <button
                  type="button"
                  className="sales-zoom-pill"
                  onClick={handleResetZoom}
                  title="Reset zoom to 1x"
                >
                  <FiRefreshCw aria-hidden="true" /> Reset
                </button>
              )}
            </div>
          </div>
        )}

        {/* Multi-Series Hourly / Multi-Period Line Chart */}
        {chartBuckets.length > 0 && (period === 'Daily' || seriesView.hasVisibleData) ? (
          <>
            <div className="sales-chart-viewport" ref={chartViewportRef}>
              <svg
                className="sales-svg-chart"
                style={{ width: `max(100%, ${effectiveWidth}px)` }}
                height={chartHeight}
                viewBox={`0 0 ${effectiveWidth} ${chartHeight}`}
                preserveAspectRatio="xMidYMid meet"
                role="img"
                aria-label={`${period} completed sales ${chartMetric} multi-line chart by ${chartBreakdown}${seriesView.isFiltered && seriesView.activeSeriesMeta ? ` (${seriesView.activeSeriesMeta.label})` : ''}`}
              >
                {/* Y Gridlines and Labels */}
                {[0, 0.25, 0.5, 0.75, 1].map((pct, i) => {
                  const usable = chartHeight - paddingTop - paddingBottom;
                  const y = chartHeight - paddingBottom - pct * usable;
                  const val = Math.round(niceMax * pct);
                  return (
                    <g key={i}>
                      <line
                        x1={paddingLeft}
                        y1={y}
                        x2={effectiveWidth - paddingRight}
                        y2={y}
                        className="chart-grid-line"
                      />
                      <text
                        x={paddingLeft - 8}
                        y={y + 3}
                        textAnchor="end"
                        className="chart-axis-text"
                      >
                        {chartMetric === 'revenue' ? formatMoney(val) : val}
                      </text>
                    </g>
                  );
                })}

                {/* X Axis Labels (always visible, including 12 AM - 11 PM in Daily mode) */}
                {chartBuckets.map((bucket, i) => {
                  const { x } = getCoordinates(i, 0);
                  return (
                    <text
                      key={`xlabel-${i}`}
                      x={x}
                      y={chartHeight - 10}
                      textAnchor="middle"
                      className="chart-axis-text"
                    >
                      {bucket.label}
                    </text>
                  );
                })}

                {/* Active vertical guide line when a point is tapped */}
                {activePoint !== null && chartBuckets[activePoint] && (
                  <line
                    x1={getCoordinates(activePoint, 0).x}
                    y1={paddingTop}
                    x2={getCoordinates(activePoint, 0).x}
                    y2={chartHeight - paddingBottom}
                    stroke="#bad0ed"
                    strokeWidth="1.2"
                    strokeDasharray="3 3"
                  />
                )}

                {/* Translucent area gradient definitions for smooth curves */}
                <defs>
                  {visibleSeries.map((s) => (
                    <linearGradient key={`grad-${s.key}`} id={`sales-area-grad-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={s.color} stopOpacity="0.24" />
                      <stop offset="100%" stopColor={s.color} stopOpacity="0.02" />
                    </linearGradient>
                  ))}
                </defs>

                {/* Visible Series Smooth Curves, Translucent Area Fills & Data Points */}
                {seriesView.hasVisibleData && visibleSeries.map(s => {
                  const pts = chartBuckets.map((bucket, i) => {
                    const val = chartMetric === 'revenue'
                      ? (bucket.bySeries[s.key]?.revenue || 0)
                      : (bucket.bySeries[s.key]?.orders || 0);
                    return getCoordinates(i, val);
                  });
                  const baselineY = chartHeight - paddingBottom;
                  const { lineD, areaD } = buildSmoothAreaPaths(pts, baselineY, paddingTop);

                  return (
                    <g key={s.key}>
                      {chartBuckets.length > 1 && areaD && (
                        <path
                          d={areaD}
                          fill={`url(#sales-area-grad-${s.key})`}
                          stroke="none"
                        />
                      )}
                      {chartBuckets.length > 1 && (
                        <path
                          d={lineD}
                          fill="none"
                          stroke={s.color}
                          strokeWidth={seriesView.isFiltered ? '2.8' : '2.3'}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      )}
                      {chartBuckets.map((bucket, i) => {
                        const val = chartMetric === 'revenue'
                          ? (bucket.bySeries[s.key]?.revenue || 0)
                          : (bucket.bySeries[s.key]?.orders || 0);
                        if (val === 0 && activePoint !== i) return null;
                        const { x, y } = pts[i];
                        const isSelected = activePoint === i;
                        return (
                          <circle
                            key={`${s.key}-${i}`}
                            cx={x}
                            cy={y}
                            r={isSelected ? 5.5 : 3.7}
                            fill={s.color}
                            stroke="#fff"
                            strokeWidth="1.6"
                          />
                        );
                      })}
                    </g>
                  );
                })}

                {/* Generous vertical touch hit zones for bucket selection */}
                {seriesView.hasVisibleData && chartBuckets.map((_bucket, i) => {
                  const { x } = getCoordinates(i, 0);
                  return (
                    <rect
                      key={`hit-${i}`}
                      x={x - 18}
                      y={paddingTop}
                      width={36}
                      height={chartHeight - paddingTop - paddingBottom}
                      fill="transparent"
                      style={{ cursor: 'pointer' }}
                      onMouseEnter={() => setActivePoint(i)}
                      onClick={() => setActivePoint(i)}
                    />
                  );
                })}
              </svg>
            </div>

            {/* Dedicated Touch-Friendly Tooltip Card (Outside Scroll Area — Never Clipped) */}
            {activePoint !== null && chartBuckets[activePoint] && (() => {
              const b = chartBuckets[activePoint];
              const bucketSum = seriesView.getBucketSummary(b);
              return (
                <div className="sales-tooltip-card" role="status" aria-live="polite">
                  <div className="sales-tooltip-card-head">
                    <span className="sales-tooltip-date">{b.fullLabel}</span>
                    <strong className="sales-tooltip-val tnum">
                      {formatMoney(bucketSum.revenue)}{' '}
                      <small style={{ fontWeight: 600, opacity: 0.78 }}>
                        ({bucketSum.orders} {bucketSum.orders === 1 ? 'order' : 'orders'})
                      </small>
                    </strong>
                  </div>
                  <div className="sales-tooltip-rows">
                    {visibleSeries.map(s => {
                      const cell = b.bySeries[s.key] || { revenue: 0, orders: 0 };
                      return (
                        <div key={s.key} className="sales-tooltip-row">
                          <span className="sales-tooltip-row-label">
                            <i style={{ backgroundColor: s.color }} aria-hidden="true" />
                            <span>{s.label}</span>
                          </span>
                          <strong className="tnum">
                            {formatMoney(cell.revenue)}{' '}
                            <small style={{ fontWeight: 600, opacity: 0.75 }}>
                              · {cell.orders} {cell.orders === 1 ? 'order' : 'orders'}
                            </small>
                          </strong>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
          </>
        ) : (
          <div className="sales-chart-empty-state">
            <p>
              No completed sales recorded for{' '}
              {seriesView.isFiltered && seriesView.activeSeriesMeta ? `${seriesView.activeSeriesMeta.label} in ` : ''}
              this period ({periodLabel}).
            </p>
            {seriesView.isFiltered ? (
              <button
                type="button"
                className="sales-jump-btn"
                onClick={() => handleSeriesSelect(ALL_SERIES_KEY)}
              >
                Show All {chartBreakdown === 'source' ? 'Order Sources' : 'Fulfillment Modes'}
              </button>
            ) : orders.length > 0 && defaultDate && defaultDate !== anchorDate && (
              <button
                type="button"
                className="sales-jump-btn"
                onClick={() => handleDateSelectionChange(resolveDateRangePreset('custom', { todayStr, customStart: defaultDate, customEnd: defaultDate, records: orders }))}
              >
                View latest recorded activity — {defaultDate}
              </button>
            )}
          </div>
        )}
      </div>

      {/* 6. Expandable Accordion A: Sales Breakdown */}
      <div className={`sales-accordion ${breakdownOpen ? 'open' : ''}`}>
        <button
          type="button"
          className="sales-accordion-header"
          onClick={() => setBreakdownOpen(prev => !prev)}
          aria-expanded={breakdownOpen}
        >
          <div className="sales-accordion-left">
            <div className="sales-acc-icon">
              <FiPieChart />
            </div>
            <div className="sales-accordion-text">
              <strong>Sales Breakdown</strong>
              <small>Payment methods, containers, fulfillment services, and order sources</small>
            </div>
          </div>
          <div className="sales-accordion-chevron">
            {breakdownOpen ? <FiChevronUp /> : <FiChevronDown />}
          </div>
        </button>

        {breakdownOpen && (
          <div className="sales-accordion-body">
            {/* Ranked Best-Selling Containers (Top of Breakdown) */}
            <div className="sales-inner-card">
              <div className="sales-inner-title">
                <span>Best-Selling Containers (Ranked)</span>
                <FiShoppingBag />
              </div>
              {productBreakdown.maxQty > 0 ? (() => {
                const ranked = [...productBreakdown.list].sort((a, b) => b.quantity - a.quantity);
                const totalQty = ranked.reduce((s, p) => s + (Number(p.quantity) || 0), 0);
                return (
                  <div className="ab-ranked-list">
                    {ranked.map((prod, idx) => {
                      const pct = (prod.quantity / productBreakdown.maxQty) * 100;
                      const sharePct = totalQty > 0 ? Math.round((prod.quantity / totalQty) * 100) : 0;
                      const countLabel = prod.quantity === 1 ? '1 container' : `${prod.quantity} containers`;
                      return (
                        <div key={prod.id} className="ab-ranked-row">
                          <div className="ab-ranked-head">
                            <span style={{ display: 'inline-flex', alignItems: 'center', minWidth: 0 }}>
                              <span className={'ab-rank-badge' + (idx === 0 ? ' is-top' : '')}>#{idx + 1}</span>
                              <strong style={{ fontSize: 13 }}>{prod.label}</strong>
                              <span className="mgmt-sub" style={{ marginLeft: 6 }}>· {prod.shape}</span>
                            </span>
                            <strong className="tnum" style={{ whiteSpace: 'nowrap' }}>
                              {countLabel} <span className="mgmt-sub">({sharePct}%)</span>
                            </strong>
                          </div>
                          <div className="sales-progress-bar">
                            <div className="sales-progress-fill" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })() : (
                <p className="mgmt-sub" style={{ margin: 0 }}>No containers sold in this period.</p>
              )}
            </div>

            {/* Sales by Order Source — Donut / Pie Chart + Compact Breakdown */}
            <div className="sales-inner-card">
              <div className="sales-inner-title">
                <span>Sales by Order Source</span>
                <FiPieChart />
              </div>
              {(() => {
                const sourceTotal = sourceBreakdown.reduce((s, item) => s + (Number(item.total) || 0), 0);
                const sourceOrders = sourceBreakdown.reduce((s, item) => s + (Number(item.count) || 0), 0);
                const radius = 58;
                const circumference = 2 * Math.PI * radius;
                let cumulativeOffset = 0;
                const slices = sourceBreakdown.map((item, idx) => {
                  const ratio = sourceTotal > 0 ? (Number(item.total) || 0) / sourceTotal : 0;
                  const dash = ratio * circumference;
                  const offset = cumulativeOffset;
                  cumulativeOffset += dash;
                  const color = SOURCE_CHART_COLORS[item.source] || ['#244ea3', '#2aa9c5', '#7c3aed', '#16a34a', '#f59e0b'][idx % 5];
                  return { ...item, ratio, pct: Math.round(ratio * 100), dash, offset, color };
                });
                return (
                  <div className="ab-donut-layout">
                    <div className="ab-donut-svg-wrap">
                      <svg width="164" height="164" viewBox="0 0 164 164" role="img" aria-label="Sales by order source donut chart">
                        <circle cx="82" cy="82" r={radius} fill="none" stroke="rgba(148,163,184,0.2)" strokeWidth="22" />
                        {sourceTotal > 0 && slices.map((sl) =>
                          sl.dash > 0 ? (
                            <circle
                              key={sl.source}
                              cx="82"
                              cy="82"
                              r={radius}
                              fill="none"
                              stroke={sl.color}
                              strokeWidth="22"
                              strokeDasharray={`${sl.dash.toFixed(2)} ${(circumference - sl.dash).toFixed(2)}`}
                              strokeDashoffset={(-sl.offset).toFixed(2)}
                              transform="rotate(-90 82 82)"
                            />
                          ) : null
                        )}
                        <text x="82" y="77" textAnchor="middle" fill="currentColor" style={{ fontSize: 13, fontWeight: 800 }}>
                          {formatMoney(sourceTotal)}
                        </text>
                        <text x="82" y="95" textAnchor="middle" fill="#64748b" style={{ fontSize: 10, fontWeight: 700 }}>
                          {sourceOrders} {sourceOrders === 1 ? 'order' : 'orders'}
                        </text>
                      </svg>
                    </div>
                    <div className="ab-donut-legend">
                      {slices.map((sl) => (
                        <div key={sl.source} className="ab-donut-legend-row">
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                            <span style={{ width: 10, height: 10, borderRadius: 999, background: sl.color, display: 'inline-block', flexShrink: 0 }} aria-hidden="true" />
                            <span>
                              <strong style={{ display: 'block', fontSize: 12.5 }}>{sl.source}</strong>
                              <span className="mgmt-sub">{sl.count === 1 ? '1 order' : `${sl.count} orders`} · {formatMoney(sl.paid)} verified</span>
                            </span>
                          </span>
                          <span style={{ textAlign: 'right' }}>
                            <strong className="tnum" style={{ display: 'block', fontSize: 13 }}>{formatMoney(sl.total)}</strong>
                            <span className="mgmt-sub tnum">{sl.pct}%</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Operational Area Breakdown (3 Simple Buckets: Milan / Ayala / Other) */}
            <div className="sales-inner-card">
              <div className="sales-inner-title">
                <span>Operational Areas (Milan · Ayala · Other)</span>
                <FiTruck />
              </div>
              <div className="ab-ranked-list">
                {areaBreakdown.map((bucket) => {
                  const pct = grossSales > 0 ? (bucket.revenue / grossSales) * 100 : 0;
                  return (
                    <div key={bucket.area} className="ab-ranked-row">
                      <div className="ab-ranked-head">
                        <strong>{bucket.area} <span className="mgmt-sub">({bucket.orders} {bucket.orders === 1 ? 'order' : 'orders'})</span></strong>
                        <strong className="tnum">{formatMoney(bucket.revenue)} <span className="mgmt-sub">({Math.round(pct)}%)</span></strong>
                      </div>
                      <div className="sales-progress-bar">
                        <div className="sales-progress-fill" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Payment Methods */}
            <div className="sales-inner-card">
              <div className="sales-inner-title">
                <span>Payment Methods</span>
                <FiCreditCard />
              </div>
              {Object.entries(paymentBreakdown).map(([method, data]) => {
                if (data.recorded === 0 && method === 'Not Specified') return null;
                const pct = grossSales > 0 ? (data.recorded / grossSales) * 100 : 0;
                return (
                  <div key={method} style={{ marginBottom: 8 }}>
                    <div className="mgmt-row">
                      <span className="mgmt-sub" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        {method !== 'Not Specified' && <PaymentMethodIcon method={method} size={15} />}
                        {method === 'Not Specified' ? 'Not Specified' : formatPaymentMethodLabel(method)} ({data.count === 1 ? '1 order' : `${data.count} orders`})
                      </span>
                      <strong>
                        {formatMoney(data.verified)}{' '}
                        <small style={{ color: '#667788', fontWeight: 500 }}>
                          ({formatMoney(data.recorded)} recorded)
                        </small>
                      </strong>
                    </div>
                    <div className="sales-progress-bar">
                      <div className="sales-progress-fill" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Sales by Service Type */}
            <div className="sales-inner-card">
              <div className="sales-inner-title">
                <span>Fulfillment Services</span>
                <FiTruck />
              </div>
              {serviceBreakdown.length > 0 ? (
                serviceBreakdown.map(srv => {
                  const pct = grossSales > 0 ? (srv.gross / grossSales) * 100 : 0;
                  return (
                    <div key={srv.service} style={{ marginBottom: 8 }}>
                      <div className="mgmt-row">
                        <span className="mgmt-sub">
                          {srv.service} ({srv.orders === 1 ? '1 order' : `${srv.orders} orders`})
                        </span>
                        <strong>
                          {formatMoney(srv.gross)}{' '}
                          <small style={{ color: '#138358', fontWeight: 600 }}>
                            ({formatMoney(srv.verified)} paid)
                          </small>
                        </strong>
                      </div>
                      <div className="sales-progress-bar">
                        <div className="sales-progress-fill" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })
              ) : (
                <p className="mgmt-sub" style={{ margin: 0 }}>No service records for this period.</p>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 7. Expandable Accordion B: Transactions */}
      <div className={`sales-accordion ${transactionsOpen ? 'open' : ''}`}>
        <button
          type="button"
          className="sales-accordion-header"
          onClick={() => setTransactionsOpen(prev => !prev)}
          aria-expanded={transactionsOpen}
        >
          <div className="sales-accordion-left">
            <div className="sales-acc-icon">
              <FiFileText />
            </div>
            <div className="sales-accordion-text">
              <strong>Transactions ({periodOrders.length})</strong>
              <small>View order history and payment status</small>
            </div>
          </div>
          <div className="sales-accordion-chevron">
            {transactionsOpen ? <FiChevronUp /> : <FiChevronDown />}
          </div>
        </button>

        {transactionsOpen && (
          <div className="sales-accordion-body">
            <div className="sales-tx-toolbar">
              <FiSearch color="#64748d" />
              <input
                type="text"
                placeholder="Search by ID, customer, source, service, status..."
                className="sales-tx-search-input"
                value={searchTx}
                onChange={e => setSearchTx(e.target.value)}
              />
            </div>

            <div>
              {filteredTransactions.length > 0 ? (
                filteredTransactions.map(o => {
                  const cancelled = isOrderCancelled(o);
                  const effStatus = getEffectiveOrderStatus(o);
                  return (
                    <div key={o.id} className="sales-tx-row">
                      <div className="sales-tx-row-info">
                        <strong className="ab-order-title" title={`${o.id} · ${o.customer || 'Walk-in'}`}>{formatOrderTitle(o.customer || 'Walk-in', o.id)}</strong>
                        <small>
                          {o.source} • {o.service} • {formatDateLabel(o.date)}
                          {cancelled ? ' • CANCELLED' : ` • ${effStatus}`}
                        </small>
                      </div>
                      <div className="sales-tx-row-amount" style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                        <div style={{ textAlign: 'right' }}>
                          <strong className="tnum" style={{ display: 'block', textDecoration: cancelled ? 'line-through' : 'none' }}>
                            {formatMoney(o.amount)}
                          </strong>
                          <span className={`mgmt-pill ${cancelled ? 'warn' : o.paymentStatus === 'Paid' ? 'ok' : o.paymentStatus === 'Unpaid' ? 'warn' : ''}`}>
                            {cancelled ? 'Cancelled' : o.paymentStatus || 'Not Recorded'}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="ab-table-btn"
                          onClick={() => setSelectedTx(o)}
                        >
                          <FiEye size={13} aria-hidden="true" /> View Details
                        </button>
                      </div>
                    </div>
                  );
                })
              ) : (
                <p className="mgmt-sub" style={{ textAlign: 'center', padding: '12px 0', margin: 0 }}>
                  No transactions match your search filter.
                </p>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 8. Expandable Accordion C: Expenses */}
      <div className={`sales-accordion ${expensesOpen ? 'open' : ''}`}>
        <button
          type="button"
          className="sales-accordion-header"
          onClick={() => setExpensesOpen(prev => !prev)}
          aria-expanded={expensesOpen}
        >
          <div className="sales-accordion-left">
            <div className="sales-acc-icon">
              <FiCreditCard />
            </div>
            <div className="sales-accordion-text">
              <strong>Expenses</strong>
              <small>Recorded station expenses ({formatMoney(recordedExpenses)} active)</small>
            </div>
          </div>
          <div className="sales-accordion-chevron">
            {expensesOpen ? <FiChevronUp /> : <FiChevronDown />}
          </div>
        </button>

        {expensesOpen && (
          <div className="sales-accordion-body">
            <ExpenseReport
              expenses={periodExpenses}
              setExpenses={setExpenses}
              onEvent={onNotice}
              defaultDate={anchorDate}
            />
          </div>
        )}
      </div>

      {unknownPaymentOrdersCount > 0 && (
        <div className="sales-notice-card" role="status">
          <FiAlertCircle />
          <div>
            <strong>Payment status needs review:</strong> {unknownPaymentOrdersCount} active order(s), totaling {formatMoney(unknownPaymentBalance)}, have no explicit Paid or Unpaid status. They are excluded from Outstanding Balance until their status is recorded.
          </div>
        </div>
      )}

      {/* 9. Financial Summary Note */}
      <div className="sales-notice-card">
        <FiInfo />
        <div>
          <strong>AquaBest Accounting Note:</strong> Totals reflect the selected period&apos;s synchronized station orders and recorded operating expenses.
        </div>
      </div>

      {selectedTx && (
        <div className="mgmt-drawer" role="presentation" onClick={() => setSelectedTx(null)}>
          <div className="mgmt-sheet" role="dialog" aria-modal="true" aria-label={`Transaction details for ${selectedTx.id}`} onClick={(e) => e.stopPropagation()}>
            <div className="mgmt-sheet-head">
              <h2>Transaction Details</h2>
              <button type="button" className="mgmt-icobtn" aria-label="Close transaction details" onClick={() => setSelectedTx(null)}>
                <FiX />
              </button>
            </div>
            <div style={{ display: 'grid', gap: 10 }}>
              <div>
                <strong style={{ fontSize: 15, color: 'var(--a-navy)' }}>
                  {formatOrderTitle(selectedTx.customer || 'Walk-in', selectedTx.id)}
                </strong>
                {selectedTx.gallonLabel && (
                  <div className="gallon-tag-row" style={{ marginTop: 4 }}>
                    <span className="gallon-tag">{selectedTx.gallonLabel}</span>
                  </div>
                )}
              </div>
              <OrderMetaStrip order={selectedTx} />
              <div className="ab-cust-metrics" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
                <div>
                  <small>Total Amount</small>
                  <strong className="tnum">{formatMoney(selectedTx.amount)}</strong>
                </div>
                <div>
                  <small>Payment Method</small>
                  <strong>{formatPaymentMethodLabel(selectedTx.paymentMethod || 'Cash')}</strong>
                </div>
                <div>
                  <small>Order Source &amp; Service</small>
                  <strong>{selectedTx.source} · {selectedTx.service}</strong>
                </div>
                <div>
                  <small>Order Date</small>
                  <strong className="tnum">{formatDateLabel(selectedTx.date)}</strong>
                </div>
              </div>
              <div style={{ fontSize: 12.5, lineHeight: 1.55 }}>
                <div><strong>Items:</strong> {orderSummary(selectedTx.items)}</div>
                {selectedTx.address && <div><strong>Address:</strong> {selectedTx.address}</div>}
                {selectedTx.phone && <div><strong>Phone:</strong> {selectedTx.phone}</div>}
                <div><strong>Handled By:</strong> {selectedTx.deliveredBy || selectedTx.refilledBy || selectedTx.assigned || 'Station Counter'}</div>
                {selectedTx.reference && <div><strong>Payment Ref:</strong> <span className="tnum">{selectedTx.reference}</span></div>}
                {selectedTx.notes && <div><strong>Notes:</strong> {selectedTx.notes}</div>}
              </div>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 6 }}>
                <button
                  type="button"
                  className="mgmt-btn"
                  onClick={() => {
                    const target = selectedTx;
                    setSelectedTx(null);
                    setReceiptTx(target);
                  }}
                >
                  <FiFileText /> View &amp; Download Receipt
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      <DigitalReceiptModal order={receiptTx} onClose={() => setReceiptTx(null)} />
    </div>
  );
}
