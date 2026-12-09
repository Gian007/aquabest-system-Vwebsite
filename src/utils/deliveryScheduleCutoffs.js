// Asia/Manila Delivery Batch Cutoffs (Morning vs. Afternoon, 7:00 PM Same-Day Closing)
// and 8:00 PM Unfulfilled Order Auto-Cancellation Rules.

export const DELIVERY_BATCH_MORNING = 'Morning (9 AM–12 PM)';
export const DELIVERY_BATCH_AFTERNOON = 'Afternoon (1 PM–5 PM)';
export const DELIVERY_BATCH_OPTIONS = Object.freeze([
  {
    value: DELIVERY_BATCH_MORNING,
    shortLabel: 'Morning Batch',
    windowLabel: '9:00 AM – 12:00 PM',
    cutoffHour: 11,
    cutoffMinute: 0,
    cutoffLabel: '11:00 AM'
  },
  {
    value: DELIVERY_BATCH_AFTERNOON,
    shortLabel: 'Afternoon Batch',
    windowLabel: '1:00 PM – 5:00 PM',
    cutoffHour: 19,
    cutoffMinute: 0,
    cutoffLabel: '7:00 PM'
  }
]);

export const SAME_DAY_CLOSING_HOUR = 19; // 7:00 PM Manila
export const SAME_DAY_CLOSING_MINUTE = 0;
export const AUTO_CANCEL_HOUR = 20; // 8:00 PM Manila
export const AUTO_CANCEL_MINUTE = 0;

export const AUTO_CANCEL_REASON = 'Not processed past 8:00 PM station cutoff';
export const AUTO_CANCEL_ACTOR = 'System Auto-Cancel (8:00 PM Cutoff)';

const MANILA_TZ = 'Asia/Manila';

export function getManilaNowParts(now = new Date()) {
  const dateObj = now instanceof Date ? now : new Date(now);
  const safeDate = Number.isNaN(dateObj.getTime()) ? new Date() : dateObj;
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: MANILA_TZ,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
    const parts = Object.fromEntries(formatter.formatToParts(safeDate).map((p) => [p.type, p.value]));
    const rawHour = Number(parts.hour);
    const hour = rawHour === 24 ? 0 : rawHour;
    const minute = Number(parts.minute) || 0;
    const dateStr = `${parts.year}-${parts.month}-${parts.day}`;
    return {
      dateStr,
      hour,
      minute,
      minutesOfDay: hour * 60 + minute
    };
  } catch {
    const hour = safeDate.getHours();
    const minute = safeDate.getMinutes();
    return {
      dateStr: safeDate.toLocaleDateString('en-CA'),
      hour,
      minute,
      minutesOfDay: hour * 60 + minute
    };
  }
}

export function addDaysToIsoDate(isoDate, days = 1) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || ''))) return '';
  const [y, m, d] = String(isoDate).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function getBatchAvailabilityForDate(selectedDate, now = new Date()) {
  const manila = getManilaNowParts(now);
  const targetDate = /^\d{4}-\d{2}-\d{2}$/.test(String(selectedDate || ''))
    ? String(selectedDate)
    : manila.dateStr;

  const isPastDate = targetDate < manila.dateStr;
  const isToday = targetDate === manila.dateStr;
  const isFutureDate = targetDate > manila.dateStr;
  const isAfterClosing = manila.minutesOfDay >= SAME_DAY_CLOSING_HOUR * 60 + SAME_DAY_CLOSING_MINUTE;
  const isMorningClosedToday = manila.minutesOfDay >= 11 * 60; // 11:00 AM cutoff for Morning batch

  const batches = DELIVERY_BATCH_OPTIONS.map((batch) => {
    if (isPastDate) {
      return {
        ...batch,
        available: false,
        reason: 'Past date unavailable'
      };
    }
    if (isFutureDate) {
      return {
        ...batch,
        available: true,
        reason: 'Available for advance order'
      };
    }
    // Today
    if (isAfterClosing) {
      return {
        ...batch,
        available: false,
        reason: 'Closed after 7:00 PM — choose tomorrow morning'
      };
    }
    if (batch.value === DELIVERY_BATCH_MORNING && isMorningClosedToday) {
      return {
        ...batch,
        available: false,
        reason: 'Morning cutoff passed (11:00 AM) — Afternoon batch open'
      };
    }
    return {
      ...batch,
      available: true,
      reason: batch.value === DELIVERY_BATCH_MORNING
        ? 'Same-day morning orders open until 11:00 AM'
        : 'Same-day afternoon orders open until 7:00 PM'
    };
  });

  const sameDayClosed = isToday && isAfterClosing;
  const anyAvailable = batches.some((b) => b.available);
  const firstAvailableBatch = batches.find((b) => b.available)?.value || '';
  const tomorrowDate = addDaysToIsoDate(manila.dateStr, 1);

  return {
    todayDate: manila.dateStr,
    tomorrowDate,
    targetDate,
    isToday,
    isFutureDate,
    isPastDate,
    sameDayClosed,
    isMorningClosedToday,
    anyAvailable,
    firstAvailableBatch,
    recommendedDate: isAfterClosing ? tomorrowDate : manila.dateStr,
    recommendedBatch: isAfterClosing
      ? DELIVERY_BATCH_MORNING
      : isMorningClosedToday
        ? DELIVERY_BATCH_AFTERNOON
        : DELIVERY_BATCH_MORNING,
    batches
  };
}

export function getOrderScheduledDateIso(order) {
  if (!order || typeof order !== 'object') return '';
  const direct = String(order.preferredDeliveryDate || order.preferred_delivery_date || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(direct)) return direct;
  const notes = String(order.notes || '');
  const match = notes.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (match) return match[1];
  const created = String(order.date || order.business_date || order.created_at || order.createdAt || '').trim();
  const createdMatch = created.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  return createdMatch ? createdMatch[1] : '';
}

// Determines whether an unfulfilled/unprocessed order should auto-cancel past the 8:00 PM Manila cutoff.
// Only affects pending/unprocessed orders (never delivered, completed, picked up, already cancelled,
// out for delivery, or advance orders scheduled for a future date).
export function isOrderEligibleForEightPmAutoCancel(order, now = new Date()) {
  if (!order || typeof order !== 'object') return false;
  const status = String(order.status || '').trim();
  const stage = String(order.stage || '').trim();
  const source = String(order.source || '').trim();
  const service = String(order.service || '').trim();

  if (source === 'Walk-in' && service === 'Walk-in') return false;
  if (['Completed', 'Delivered', 'Picked Up', 'Cancelled', 'Out for Delivery', 'Ready'].includes(status)) return false;
  if (['delivered', 'picked', 'walkin_completed', 'failed', 'out', 'ready'].includes(stage)) return false;

  const isUnprocessed =
    ['', 'Pending', 'Pending Confirmation', 'Confirmed', 'Preparing'].includes(status) ||
    ['waiting', 'pending', 'collection', 'refilling'].includes(stage);
  if (!isUnprocessed) return false;

  // Never auto-cancel orders already paid digitally (require manual owner/refund review)
  const paymentStatus = String(order.paymentStatus || order.payment_status || '').trim();
  if (paymentStatus === 'Paid' || paymentStatus === 'Refunded') return false;

  const manila = getManilaNowParts(now);
  const scheduledDate = getOrderScheduledDateIso(order);
  if (!scheduledDate) return false;

  // Future advance order (e.g. tomorrow morning) -> NOT eligible
  if (scheduledDate > manila.dateStr) return false;
  // Earlier day still unprocessed -> eligible immediately
  if (scheduledDate < manila.dateStr) return true;
  // Same day -> eligible at or after 8:00 PM Manila
  return manila.minutesOfDay >= AUTO_CANCEL_HOUR * 60 + AUTO_CANCEL_MINUTE;
}

export function isAutoCancelledPastCutoff(order) {
  if (!order || typeof order !== 'object') return false;
  const reason = String(order.cancelReason || order.cancel_reason || '').toLowerCase();
  const by = String(order.cancelledBy || order.cancelled_by || '').toLowerCase();
  return reason.includes('8:00 pm') || reason.includes('not processed') || by.includes('auto-cancel');
}
