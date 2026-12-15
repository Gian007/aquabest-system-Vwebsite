// Simple Offline-Capable Digital Receipt Builder & Local Downloader
// Generates self-contained HTML and plain-text receipts purely in the browser
// with zero network requests so viewing and downloading work offline.

import { formatMoney, getCatalogUnitPrice, resolveProduct } from '../data/managerDemo.js';
import { getPaymentMethodMeta, normalizePaymentMethodKey } from '../services/paymentConfigService.js';
import { computeOrderPaymentSummary } from './paymentBalance.js';
import { describeCustomRefillItem, isCustomRefillItem } from '../services/customRefillService.js';
import {
  getOrderProcessSteps,
  getOrderProcessSummary,
  getOrderRef,
  parseCancellationMeta
} from './orderStatusWorkflow.js';
import {
  formatShortOrderId,
  formatShortReceiptId,
  generateShortOrderId
} from './shortIds.js';

function resolveReceiptProduct(sizeId, products) {
  if (Array.isArray(products) && products.length) {
    const found = products.find((p) => p.id === sizeId);
    if (found) return found;
  }
  return resolveProduct(sizeId);
}

function getReceiptUnitPrice(sizeId, ownership, arrangement, products) {
  const found = Array.isArray(products) ? products.find((p) => p.id === sizeId) : null;
  if (found) {
    const isPurchase = ownership === 'sold' || arrangement === 'purchase';
    return isPurchase ? Number(found.purchasePrice || found.price || 0) : Number(found.price || found.refillPrice || 0);
  }
  return getCatalogUnitPrice(sizeId, ownership, arrangement);
}

export const STATION_RECEIPT_HEADER = Object.freeze({
  name: 'AquaBest Water Refilling Station',
  branch: 'Milan Residenze, Fairview, Quezon City',
  unofficialBanner: 'UNOFFICIAL RECEIPT — FOR REFERENCE ONLY',
  nonBirDisclaimer:
    'This document is a transaction reference only and is not a BIR-registered invoice or official receipt.'
});

function escapeHtml(value = '') {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatReceiptDateTime(rawDate) {
  if (!rawDate) {
    return new Date().toLocaleString('en-PH', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  }
  const str = String(rawDate).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    const [y, m, d] = str.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-PH', {
      year: 'numeric',
      month: 'short',
      day: '2-digit'
    });
  }
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toLocaleString('en-PH', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  }
  return str;
}

export function buildDigitalReceiptModel(order, { products = null, customerFallback = null } = {}) {
  if (!order || typeof order !== 'object') return null;

  const orderId = formatShortOrderId(getOrderRef(order)) || generateShortOrderId();
  const receiptId = formatShortReceiptId(orderId);
  const processSteps = getOrderProcessSteps(order);
  const processSummary = getOrderProcessSummary(order);
  const cancelMeta = parseCancellationMeta(order);
  const ownership = order.ownership || 'own';
  const arrangement =
    order.arrangement || (ownership === 'sold' ? 'purchase' : ownership === 'lent' ? 'returnable' : 'refill');

  const rawItems = Array.isArray(order.items) && order.items.length
    ? order.items
    : order.quantity
      ? [{ sizeId: order.productId || 'purified_round5', quantity: Number(order.quantity) || 1 }]
      : [];

  const items = rawItems
    .filter((it) => (Number(it.quantity) || 0) > 0)
    .map((it) => {
      const qty = Number(it.quantity) || 0;
      if (isCustomRefillItem(it)) {
        const desc = describeCustomRefillItem(it);
        const unitPrice =
          it.unit_price_cents != null && Number(it.unit_price_cents) > 0
            ? Math.round(Number(it.unit_price_cents)) / 100
            : Number(it.unitPrice) || 0;
        const lineTotal =
          it.line_total_cents != null && Number(it.line_total_cents) > 0
            ? Math.round(Number(it.line_total_cents)) / 100
            : Number(it.lineTotal) || qty * unitPrice;
        return {
          id: it.sizeId || it.productId || desc.title,
          isCustomRefill: true,
          name: desc.title,
          customDetail: `${desc.subtitle} · ${desc.capacityLine} · ${desc.quantityLine} · ${desc.volumeLine}`,
          quantity: qty,
          unitPrice,
          lineTotal
        };
      }
      const prod = resolveReceiptProduct(it.sizeId, products);
      const unitPrice =
        it.unit_price_cents != null && Number(it.unit_price_cents) > 0
          ? Math.round(Number(it.unit_price_cents)) / 100
          : it.unitPrice != null && Number.isFinite(Number(it.unitPrice))
            ? Number(it.unitPrice)
            : getReceiptUnitPrice(it.sizeId, it.ownership || ownership, it.arrangement || arrangement, products);
      const lineTotal =
        it.line_total_cents != null && Number(it.line_total_cents) > 0
          ? Math.round(Number(it.line_total_cents)) / 100
          : qty * unitPrice;
      const shape = prod?.containerType || prod?.shape || '';
      const baseName = prod?.name || prod?.label || it.name || it.sizeId || 'Water Refill';
      return {
        id: it.sizeId || baseName,
        name: shape && !baseName.toLowerCase().includes(shape.toLowerCase()) ? `${baseName} (${shape})` : baseName,
        quantity: qty,
        unitPrice,
        lineTotal
      };
    });

  const itemsSubtotal = items.reduce((sum, it) => sum + it.lineTotal, 0);
  const deliveryFee = Math.max(0, Number(order.deliveryFee ?? (order.delivery_fee_cents != null ? Number(order.delivery_fee_cents) / 100 : 0)) || 0);
  const isRush = Boolean(order.isRush || order.is_rush);
  const rushFee = isRush
    ? Math.max(0, Number(order.rushFee ?? (order.rush_fee_cents != null ? Number(order.rush_fee_cents) / 100 : 0)) || 0)
    : 0;
  const rawDistance = order.deliveryDistanceKm ?? order.delivery_distance_km;
  const deliveryDistanceKm =
    rawDistance !== null && rawDistance !== undefined && rawDistance !== '' && Number.isFinite(Number(rawDistance))
      ? Number(rawDistance)
      : null;
  const deliveryFeeBreakdown = String(order.deliveryFeeBreakdown || order.delivery_fee_breakdown || '').trim();
  const explicitTotal = Number(order.totalAmount ?? order.amount);
  const totalAmount =
    Number.isFinite(explicitTotal) && explicitTotal > 0 ? explicitTotal : itemsSubtotal + deliveryFee + rushFee;

  const status = order.status || (
    order.stage === 'delivered'
      ? 'Delivered'
      : order.stage === 'picked'
        ? 'Picked Up'
        : order.stage === 'walkin_completed'
          ? 'Completed'
          : order.stage === 'failed'
            ? 'Cancelled'
            : 'In Progress'
  );

  const balanceSummary = computeOrderPaymentSummary({ ...order, totalAmount });
  const isPaid = balanceSummary.isFullyPaid;
  const isPartiallyPaid = balanceSummary.isPartiallyPaid;
  const isCancelled = status === 'Cancelled';
  const isPendingVerification = balanceSummary.isPendingVerification;
  const documentTitle = isCancelled
    ? 'CANCELLED ORDER RECORD'
    : isPaid
      ? 'FULL PAYMENT ACKNOWLEDGMENT (REFERENCE ONLY)'
      : isPartiallyPaid
        ? 'DOWN PAYMENT / PARTIAL PAYMENT ACKNOWLEDGMENT'
        : isPendingVerification
          ? 'ORDER SUMMARY · PENDING PAYMENT VERIFICATION'
          : 'ORDER SUMMARY · UNPAID (NOT A PAYMENT RECEIPT)';

  return {
    receiptId,
    orderId,
    isPaid,
    isPartiallyPaid,
    isCancelled,
    isRush,
    rushFee,
    documentTitle,
    unofficialBanner: STATION_RECEIPT_HEADER.unofficialBanner,
    nonBirDisclaimer: STATION_RECEIPT_HEADER.nonBirDisclaimer,
    stationName: STATION_RECEIPT_HEADER.name,
    stationBranch: STATION_RECEIPT_HEADER.branch,
    dateTime: formatReceiptDateTime(order.completed_at || order.deliveredAt || order.created_at || order.createdAt || order.date),
    customerName: String(order.customer || customerFallback?.fullName || 'Walk-in Customer').trim(),
    phone: String(order.phone || customerFallback?.phone || '').trim(),
    gallonLabel: String(order.gallonLabel || customerFallback?.gallonLabel || '').trim(),
    address: String(order.address || '').trim(),
    service: String(order.service || 'Delivery').trim(),
    source: String(order.source || '').trim(),
    items,
    subtotal: itemsSubtotal || Math.max(0, totalAmount - deliveryFee - rushFee),
    deliveryFee,
    deliveryDistanceKm,
    deliveryFeeBreakdown,
    totalAmount,
    requiredDownPayment: balanceSummary.requiredDownPayment,
    amountPaid: balanceSummary.amountPaid,
    remainingBalance: balanceSummary.remainingBalance,
    paymentMethod: getPaymentMethodMeta(normalizePaymentMethodKey(order.paymentMethod || order.method || 'Cash')).label,
    paymentStatus: balanceSummary.paymentStatus,
    paymentReference: String(order.paymentReference || order.reference || '').trim(),
    status,
    processSteps,
    processSummary,
    cancelReason: cancelMeta?.reason || String(order.cancelReason || order.issueReason || '').trim(),
    cancelledBy: cancelMeta?.actor || String(order.cancelledBy || '').trim(),
    cancelledAt: cancelMeta?.at || String(order.cancelledAt || '').trim(),
    notes: String(order.notes || '').trim()
  };
}

export function formatDigitalReceiptText(receipt) {
  if (!receipt) return '';
  const lines = [
    '========================================',
    receipt.unofficialBanner || STATION_RECEIPT_HEADER.unofficialBanner,
    receipt.nonBirDisclaimer || STATION_RECEIPT_HEADER.nonBirDisclaimer,
    '========================================',
    receipt.stationName.toUpperCase(),
    receipt.stationBranch,
    receipt.documentTitle || 'TRANSACTION REFERENCE',
    '----------------------------------------',
    `Receipt No : ${receipt.receiptId}`,
    `Order Ref  : ${receipt.orderId}`,
    `Date/Time  : ${receipt.dateTime}`,
    `Status     : ${receipt.status}`,
    ...(receipt.processSummary ? [`Processes  : ${receipt.processSummary}`] : []),
    '----------------------------------------',
    `Customer   : ${receipt.customerName}`,
    ...(receipt.phone ? [`Contact    : ${receipt.phone}`] : []),
    ...(receipt.gallonLabel ? [`Gallon Tag : ${receipt.gallonLabel}`] : []),
    ...(receipt.service ? [`Service    : ${receipt.service}`] : []),
    ...(receipt.address ? [`Address    : ${receipt.address}`] : []),
    '----------------------------------------',
    'ITEMS'
  ];

  if (receipt.items.length) {
    for (const item of receipt.items) {
      lines.push(`- ${item.name}`);
      if (item.customDetail) lines.push(`  ${item.customDetail}`);
      lines.push(`  ${item.quantity} x ${formatMoney(item.unitPrice)} = ${formatMoney(item.lineTotal)}`);
    }
  } else {
    lines.push('- Water Refill Order');
  }

  lines.push('----------------------------------------');
  lines.push(`Subtotal     : ${formatMoney(receipt.subtotal)}`);
  if (receipt.deliveryDistanceKm != null) {
    lines.push(`Distance     : ${receipt.deliveryDistanceKm.toFixed(2)} km from station`);
  }
  if (receipt.deliveryFee > 0) {
    lines.push(`Delivery Fee : ${formatMoney(receipt.deliveryFee)}`);
  } else if (receipt.deliveryDistanceKm != null) {
    lines.push(`Delivery Fee : Free (₱0)`);
  }
  if (receipt.rushFee > 0) {
    lines.push(`Rush Fee     : ${formatMoney(receipt.rushFee)}`);
  } else if (receipt.isRush) {
    lines.push('Priority     : RUSH ORDER');
  }
  lines.push(`TOTAL AMOUNT : ${formatMoney(receipt.totalAmount)}`);
  if (receipt.amountPaid > 0 || receipt.remainingBalance > 0) {
    lines.push(`Amount Paid  : ${formatMoney(receipt.amountPaid)}`);
    lines.push(`Balance Due  : ${formatMoney(receipt.remainingBalance)}`);
  }
  lines.push('----------------------------------------');
  lines.push(`Payment      : ${receipt.paymentMethod} (${receipt.paymentStatus})`);
  if (receipt.paymentReference) {
    lines.push(`Reference    : ${receipt.paymentReference}`);
  }
  if (receipt.cancelReason) {
    lines.push(`Cancelled  : ${receipt.cancelledBy ? `${receipt.cancelledBy} — ` : ''}${receipt.cancelReason}`);
  }
  lines.push('========================================');
  lines.push(receipt.nonBirDisclaimer || STATION_RECEIPT_HEADER.nonBirDisclaimer);
  lines.push('Thank you for choosing AquaBest!');
  return lines.join('\n');
}

export function formatDigitalReceiptHtml(receipt) {
  if (!receipt) return '';
  const itemRows = receipt.items.length
    ? receipt.items
        .map(
          (item) => `
          <tr>
            <td>${escapeHtml(item.name)}${item.customDetail ? `<div class="sub">${escapeHtml(item.customDetail)}</div>` : ''}<div class="sub">${escapeHtml(formatMoney(item.unitPrice))} &times; ${item.quantity}</div></td>
            <td class="num">${item.quantity}</td>
            <td class="num">${escapeHtml(formatMoney(item.lineTotal))}</td>
          </tr>`
        )
        .join('')
    : `<tr><td>Water Refill Order</td><td class="num">1</td><td class="num">${escapeHtml(formatMoney(receipt.totalAmount))}</td></tr>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>AquaBest Receipt ${escapeHtml(receipt.orderId)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px 16px; background: #f4f7fb; color: #102447; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  .sheet { max-width: 440px; margin: 0 auto; background: #fff; border: 1px solid #d6e2f2; border-radius: 14px; padding: 22px; box-shadow: 0 10px 28px rgba(16,36,71,.08); }
  .unofficial-banner { background: #fff7ed; border: 2px solid #c2410c; border-radius: 10px; padding: 10px 12px; margin-bottom: 14px; text-align: center; }
  .unofficial-banner strong { display: block; font-size: 13px; font-weight: 900; letter-spacing: .04em; color: #9a3412; }
  .unofficial-banner p { margin: 4px 0 0; font-size: 11.5px; line-height: 1.4; color: #7c2d12; font-weight: 600; }
  .head { text-align: center; border-bottom: 1px dashed #c8d7eb; padding-bottom: 14px; margin-bottom: 14px; }
  .head h1 { margin: 0; font-size: 18px; color: #1b2f63; }
  .head p { margin: 4px 0 0; font-size: 12px; color: #5c7191; }
  .badge { display: inline-block; margin-top: 8px; padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 700; background: #e8f2ff; color: #1b4ea3; }
  .meta { display: grid; gap: 6px; font-size: 13px; border-bottom: 1px dashed #c8d7eb; padding-bottom: 12px; margin-bottom: 12px; }
  .row { display: flex; justify-content: space-between; gap: 12px; }
  .row span { color: #5c7191; }
  .row strong { text-align: right; overflow-wrap: anywhere; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; margin-bottom: 12px; }
  th { text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: #5c7191; border-bottom: 1px solid #e2ebf6; padding: 6px 0; }
  td { padding: 8px 0; border-bottom: 1px solid #f0f4fa; vertical-align: top; }
  .sub { font-size: 11px; color: #6c809e; margin-top: 2px; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .totals { display: grid; gap: 6px; font-size: 13px; border-top: 1px dashed #c8d7eb; padding-top: 12px; }
  .grand { font-size: 16px; color: #1b2f63; padding-top: 6px; border-top: 1px solid #e2ebf6; }
  .foot { margin-top: 16px; text-align: center; font-size: 11px; color: #6c809e; }
  @media print { body { background: #fff; padding: 0; } .sheet { border: 0; box-shadow: none; } }
</style>
</head>
<body>
  <article class="sheet">
    <div class="unofficial-banner" role="note" aria-label="Unofficial receipt disclosure">
      <strong>${escapeHtml(receipt.unofficialBanner || STATION_RECEIPT_HEADER.unofficialBanner)}</strong>
      <p>${escapeHtml(receipt.nonBirDisclaimer || STATION_RECEIPT_HEADER.nonBirDisclaimer)}</p>
    </div>
    <header class="head">
      <h1>${escapeHtml(receipt.stationName)}</h1>
      <p>${escapeHtml(receipt.stationBranch)}</p>
      <p style="font-weight:700;color:#1b2f63;margin-top:6px;">${escapeHtml(receipt.documentTitle)}</p>
      <span class="badge">${escapeHtml(receipt.status)}</span>
    </header>
    <section class="meta">
      <div class="row"><span>Receipt No.</span><strong class="num">${escapeHtml(receipt.receiptId)}</strong></div>
      <div class="row"><span>Order Ref</span><strong class="num">${escapeHtml(receipt.orderId)}</strong></div>
      <div class="row"><span>Date &amp; Time</span><strong class="num">${escapeHtml(receipt.dateTime)}</strong></div>
      ${receipt.processSummary ? `<div class="row"><span>Processes</span><strong>${escapeHtml(receipt.processSummary)}</strong></div>` : ''}
      <div class="row"><span>Customer</span><strong>${escapeHtml(receipt.customerName)}</strong></div>
      ${receipt.gallonLabel ? `<div class="row"><span>Gallon Label</span><strong>${escapeHtml(receipt.gallonLabel)}</strong></div>` : ''}
      ${receipt.phone ? `<div class="row"><span>Contact</span><strong class="num">${escapeHtml(receipt.phone)}</strong></div>` : ''}
      <div class="row"><span>Service</span><strong>${escapeHtml(receipt.service)}</strong></div>
      ${receipt.address ? `<div class="row"><span>Address</span><strong>${escapeHtml(receipt.address)}</strong></div>` : ''}
    </section>
    <table>
      <thead>
        <tr><th>Item</th><th class="num">Qty</th><th class="num">Amount</th></tr>
      </thead>
      <tbody>${itemRows}</tbody>
    </table>
    <section class="totals">
      <div class="row"><span>Subtotal</span><strong class="num">${escapeHtml(formatMoney(receipt.subtotal))}</strong></div>
      ${receipt.deliveryDistanceKm != null ? `<div class="row"><span>Pin Distance</span><strong class="num">${escapeHtml(receipt.deliveryDistanceKm.toFixed(2))} km</strong></div>` : ''}
      ${receipt.deliveryFee > 0 ? `<div class="row"><span>Delivery Fee</span><strong class="num">${escapeHtml(formatMoney(receipt.deliveryFee))}</strong></div>` : receipt.deliveryDistanceKm != null ? `<div class="row"><span>Delivery Fee</span><strong class="num">Free (₱0)</strong></div>` : ''}
      ${receipt.isRush ? `<div class="row"><span>Rush Priority Fee</span><strong class="num">${receipt.rushFee > 0 ? escapeHtml(formatMoney(receipt.rushFee)) : 'RUSH'}</strong></div>` : ''}
      <div class="row grand"><span>Total Amount</span><strong class="num">${escapeHtml(formatMoney(receipt.totalAmount))}</strong></div>
      ${receipt.requiredDownPayment > 0 ? `<div class="row"><span>Required Down Payment</span><strong class="num">${escapeHtml(formatMoney(receipt.requiredDownPayment))}</strong></div>` : ''}
      ${(receipt.amountPaid > 0 || receipt.remainingBalance > 0) ? `<div class="row"><span>Verified Amount Paid</span><strong class="num">${escapeHtml(formatMoney(receipt.amountPaid))}</strong></div><div class="row"><span>Remaining Balance</span><strong class="num">${escapeHtml(formatMoney(receipt.remainingBalance))}</strong></div>` : ''}
      <div class="row"><span>Payment Method</span><strong>${escapeHtml(receipt.paymentMethod)}</strong></div>
      <div class="row"><span>Payment Status</span><strong>${escapeHtml(receipt.paymentStatus)}</strong></div>
      ${receipt.paymentReference ? `<div class="row"><span>Reference</span><strong class="num">${escapeHtml(receipt.paymentReference)}</strong></div>` : ''}
      ${receipt.cancelReason ? `<div class="row"><span>Cancelled</span><strong>${escapeHtml(receipt.cancelledBy ? `${receipt.cancelledBy} — ${receipt.cancelReason}` : receipt.cancelReason)}</strong></div>` : ''}
    </section>
    <footer class="foot">
      ${escapeHtml(receipt.documentTitle || 'Digital Receipt')} · Generated locally for offline viewing and recordkeeping.
    </footer>
  </article>
</body>
</html>`;
}

export function downloadDigitalReceipt(order, { format = 'html', products = null, customerFallback = null } = {}) {
  const receipt = buildDigitalReceiptModel(order, { products, customerFallback });
  if (!receipt) throw new Error('No order details available for receipt.');

  const isTxt = format === 'txt';
  const content = isTxt ? formatDigitalReceiptText(receipt) : formatDigitalReceiptHtml(receipt);
  const mime = isTxt ? 'text/plain;charset=utf-8' : 'text/html;charset=utf-8';
  const safeId = receipt.orderId.replace(/[^a-zA-Z0-9._-]/g, '_');
  const filename = `AquaBest_Receipt_${safeId}.${isTxt ? 'txt' : 'html'}`;

  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 2000);

  return { filename, receipt };
}


export function buildDigitalReceiptImage(receipt) {
  const canvas = document.createElement('canvas');
  let context = canvas.getContext('2d');
  const width = 660;
  const padding = 30;
  const lineHeight = 29;
  const font = '18px system-ui, sans-serif';
  context.font = font;
  const lines = formatDigitalReceiptText(receipt).split(/\r?\n/).flatMap((line) => {
    const wrapped = [];
    let segment = '';
    for (const character of line) {
      if (segment && context.measureText(segment + character).width > width - padding * 2) {
        wrapped.push(segment);
        segment = '';
      }
      segment += character;
    }
    wrapped.push(segment);
    return wrapped;
  });
  canvas.width = width;
  canvas.height = padding * 2 + lines.length * lineHeight;
  context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.textBaseline = 'top';
  lines.forEach((line, index) => {
    const y = padding + index * lineHeight;
    if (line.includes('UNOFFICIAL RECEIPT')) {
      context.fillStyle = '#fff7ed';
      context.fillRect(padding - 8, y - 4, width - (padding - 8) * 2, lineHeight + 6);
      context.fillStyle = '#9a3412';
      context.font = 'bold 18px system-ui, sans-serif';
      context.fillText(line, padding, y);
      context.font = font;
    } else if (line.includes('not a BIR-registered')) {
      context.fillStyle = '#7c2d12';
      context.font = 'bold 15px system-ui, sans-serif';
      context.fillText(line, padding, y);
      context.font = font;
    } else {
      context.fillStyle = '#102447';
      context.fillText(line, padding, y);
    }
  });
  return new Promise((resolve,reject) => {
    canvas.toBlob((blob) => {
      if (!blob) { reject(new Error('Could not prepare a receipt image.')); return; }
      const safeId = receipt.orderId.replace(/[^a-zA-Z0-9._-]/g, '_');
      resolve(new File([blob], 'AquaBest_Receipt_' + safeId + '.png', { type: 'image/png' }));
    }, 'image/png');
  });
}

export async function downloadDigitalReceiptPdf(receipt) {
  if (!receipt) throw new Error('No order details available for receipt.');
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'pt', format: 'a5' });
  const margin = 32;
  const pageWidth = doc.internal.pageSize.getWidth();
  const maxWidth = pageWidth - margin * 2;
  let y = 26;

  // Mandatory prominent top Unofficial Receipt banner (REV-13)
  doc.setFillColor(255, 247, 237);
  doc.setDrawColor(194, 65, 12);
  doc.setLineWidth(1.2);
  doc.roundedRect(margin, y, maxWidth, 44, 5, 5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(154, 52, 18);
  doc.text(receipt.unofficialBanner || STATION_RECEIPT_HEADER.unofficialBanner, pageWidth / 2, y + 16, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(124, 45, 18);
  const disclaimerLines = doc.splitTextToSize(
    receipt.nonBirDisclaimer || STATION_RECEIPT_HEADER.nonBirDisclaimer,
    maxWidth - 16
  );
  doc.text(disclaimerLines, pageWidth / 2, y + 29, { align: 'center' });
  y += 58;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(27, 47, 99);
  doc.text(receipt.stationName, margin, y);
  y += 15;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(91, 110, 140);
  doc.text(receipt.stationBranch, margin, y);
  y += 16;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  if (receipt.isPaid && !receipt.isCancelled) doc.setTextColor(14, 122, 82);
  else if (receipt.isCancelled) doc.setTextColor(180, 35, 24);
  else doc.setTextColor(161, 98, 7);
  doc.text(receipt.documentTitle || 'DIGITAL RECEIPT', margin, y);
  y += 14;

  doc.setDrawColor(200, 216, 238);
  doc.line(margin, y, pageWidth - margin, y);
  y += 14;

  const addRow = (label, value, bold = false) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(91, 110, 140);
    doc.text(String(label), margin, y);
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setTextColor(17, 36, 71);
    const wrapped = doc.splitTextToSize(String(value || '—'), maxWidth * 0.62);
    doc.text(wrapped, pageWidth - margin, y, { align: 'right' });
    y += Math.max(14, wrapped.length * 12 + 2);
  };

  addRow('Receipt No.', receipt.receiptId, true);
  addRow('Order Ref', receipt.orderId, true);
  addRow('Date & Time', receipt.dateTime);
  addRow('Order Status', receipt.status, true);
  addRow('Customer', receipt.customerName, true);
  if (receipt.gallonLabel) addRow('Gallon Label', receipt.gallonLabel);
  if (receipt.phone) addRow('Contact', receipt.phone);
  addRow('Service', receipt.service);
  if (receipt.address) addRow('Address', receipt.address);

  y += 4;
  doc.line(margin, y, pageWidth - margin, y);
  y += 14;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(91, 110, 140);
  doc.text('ITEMS', margin, y);
  doc.text('AMOUNT', pageWidth - margin, y, { align: 'right' });
  y += 14;

  const items = receipt.items?.length
    ? receipt.items
    : [{ name: 'Water Refill Order', quantity: 1, unitPrice: receipt.totalAmount, lineTotal: receipt.totalAmount }];

  items.forEach((item) => {
    const label = item.customDetail
      ? `${item.name} — ${item.customDetail}`
      : `${item.name} (${item.quantity} x ${formatMoney(item.unitPrice)})`;
    addRow(label, formatMoney(item.lineTotal), true);
  });

  y += 4;
  doc.line(margin, y, pageWidth - margin, y);
  y += 14;

  if (receipt.deliveryFee > 0 || receipt.deliveryDistanceKm != null) {
    addRow('Subtotal', formatMoney(receipt.subtotal));
    if (receipt.deliveryDistanceKm != null) addRow('Pin Distance', `${receipt.deliveryDistanceKm.toFixed(2)} km`);
    addRow('Delivery Fee', receipt.deliveryFee > 0 ? formatMoney(receipt.deliveryFee) : 'Free (PHP 0.00)');
  }
  if (receipt.isRush) {
    addRow('Rush Priority Fee', receipt.rushFee > 0 ? formatMoney(receipt.rushFee) : 'RUSH ORDER', true);
  }
  addRow('TOTAL AMOUNT', formatMoney(receipt.totalAmount), true);
  if (receipt.requiredDownPayment > 0) addRow('Required Down Payment', formatMoney(receipt.requiredDownPayment));
  if (receipt.amountPaid > 0 || receipt.remainingBalance > 0) {
    addRow('Verified Amount Paid', formatMoney(receipt.amountPaid), true);
    addRow('Remaining Balance', formatMoney(receipt.remainingBalance), true);
  }
  addRow('Payment Method', receipt.paymentMethod);
  addRow('Payment Status', receipt.paymentStatus, true);
  if (receipt.paymentReference) addRow('Reference', receipt.paymentReference);
  if (receipt.cancelReason) addRow('Cancelled', receipt.cancelledBy ? `${receipt.cancelledBy} — ${receipt.cancelReason}` : receipt.cancelReason);

  const safeId = receipt.orderId.replace(/[^a-zA-Z0-9._-]/g, '_');
  const filename = `AquaBest_Receipt_${safeId}.pdf`;
  doc.save(filename);
  return { filename };
}

export function printDigitalReceipt(receipt) {
  const frame = document.createElement('iframe');
  frame.title = 'AquaBest receipt print layout';
  Object.assign(frame.style, { position:'fixed', width:'1px', height:'1px', opacity:'0', pointerEvents:'none' });
  frame.srcdoc = formatDigitalReceiptHtml(receipt);
  const remove = () => frame.remove();
  frame.addEventListener('load', () => {
    const printWindow = frame.contentWindow;
    printWindow.addEventListener('afterprint', remove, { once:true });
    printWindow.focus();
    printWindow.print();
  }, {once:true});
  document.body.appendChild(frame);
  setTimeout(remove, 120000);
}
