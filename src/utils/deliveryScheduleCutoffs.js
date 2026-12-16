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

const FINAL_ORDER_STATUSES = new Set(['Completed', 'Delivered', 'Picked Up', 'Cancelled']);
const FINAL_ORDER_STAGES = new Set(['delivered', 'picked', 'walkin_completed', 'failed', 'cancelled']);
const IN_PROGRESS_STATUSES = new Set(['Preparing', 'Refilling', 'Ready', 'Out for Delivery']);
const IN_PROGRESS_STAGES = new Set(['collectionClaimed', 'collectionTransit', 'refilling', 'ready', 'delivery', 'out', 'pickup']);

export function getCarriedOverDays(order, now = new Date()) {
  const scheduledDate = getOrderScheduledDateIso(order);
  if (!scheduledDate) return 0;
  const manila = getManilaNowParts(now);
  if (scheduledDate >= manila.dateStr) return 0;
  const [sy, sm, sd] = scheduledDate.split('-').map(Number);
  const [ty, tm, td] = manila.dateStr.split('-').map(Number);
  const diffMs = Date.UTC(ty, tm - 1, td) - Date.UTC(sy, sm - 1, sd);
  return Math.max(0, Math.floor(diffMs / 86400000));
}

export function isOrderClaimedOrStarted(order) {
  if (!order || typeof order !== 'object') return false;
  const status = String(order.status || '').trim();
  const stage = String(order.stage || '').trim();
  const assignedStaff = String(order.assigned || order.assigned_staff || '').trim();
  const claimedBy = String(order.claimedBy || order.claimed_by || '').trim();
  const assignedEmpId = order.assignedEmployeeId || order.assigned_employee_id || null;
  const taskKind = String(order.staffTaskKind || order.staff_task_kind || '').trim();
  const hasAssignedEmployee = Boolean(
    assignedEmpId ||
    claimedBy ||
    taskKind ||
    (assignedStaff && assignedStaff.toLowerCase() !== 'unassigned' && assignedStaff.toLowerCase() !== 'station counter')
  );
  const hasFulfillmentActivity =
    IN_PROGRESS_STATUSES.has(status) ||
    IN_PROGRESS_STAGES.has(stage) ||
    Number(order.actualEmptiesCollected ?? order.actual_empties_collected ?? order.collectedQty ?? 0) > 0 ||
    Boolean(order.tripId || order.trip_id);
  return hasAssignedEmployee || hasFulfillmentActivity;
}

export function hasProtectedFinancialState(order) {
  if (!order || typeof order !== 'object') return false;
  const payStatus = String(order.paymentStatus || order.payment_status || '').trim();
  const amountPaid = Number(order.amountPaid ?? order.amount_paid ?? (order.amount_paid_cents != null ? Number(order.amount_paid_cents) / 100 : 0)) || 0;
  if (['Paid', 'Partially Paid', 'Pending Verification', 'Refunded'].includes(payStatus)) return true;
  if (amountPaid > 0) return true;
  const method = String(order.paymentMethod || order.payment_method || 'Cash').trim().toLowerCase();
  const ref = String(order.reference || order.paymentReference || order.payment_reference || '').trim();
  if (['gcash', 'bpi', 'bdo'].includes(method) && ref) return true;
  return false;
}

/**
 * Classifies an order under Asia/Manila End-of-Day business rules (PART 3):
 * - 'auto_cancel_eligible' (CASE A): Same-day past 8 PM or earlier day, UNCLAIMED, UNPROCESSED, UNPAID (no digital verification/partial/paid amount).
 * - 'carry_over_claimed'   (CASE B): Already claimed or started by Staff past cutoff — NEVER auto-cancelled; pinned in My Tasks as carried over.
 * - 'financial_review_hold'(CASE C): Paid, Partially Paid, or Pending Digital Verification past cutoff — NEVER auto-cancelled; routed to Manager review.
 * - 'future_scheduled'            : Scheduled for a future date — excluded from same-day cutoff.
 * - 'closed'                      : Delivered, Picked Up, Completed, Cancelled, Walk-in counter, or Failed visit.
 * - 'active_today'                : Normal same-day active order before 8 PM cutoff.
 */
export function classifyEndOfDayOrder(order, now = new Date()) {
  if (!order || typeof order !== 'object') {
    return { category: 'closed', daysCarriedOver: 0, scheduledDate: '', reason: 'Invalid order' };
  }
  const status = String(order.status || '').trim();
  const stage = String(order.stage || '').trim();
  const source = String(order.source || '').trim();
  const service = String(order.service || '').trim();

  if (source === 'Walk-in' && service === 'Walk-in') {
    return { category: 'closed', daysCarriedOver: 0, scheduledDate: '', reason: 'Walk-in counter transaction' };
  }
  if (FINAL_ORDER_STATUSES.has(status) || FINAL_ORDER_STAGES.has(stage)) {
    return { category: 'closed', daysCarriedOver: 0, scheduledDate: '', reason: 'Already finalized or failed' };
  }

  const manila = getManilaNowParts(now);
  const scheduledDate = getOrderScheduledDateIso(order);
  if (!scheduledDate) {
    return { category: 'active_today', daysCarriedOver: 0, scheduledDate: '', reason: 'No scheduled date' };
  }
  if (scheduledDate > manila.dateStr) {
    return { category: 'future_scheduled', daysCarriedOver: 0, scheduledDate, reason: 'Scheduled for a future date' };
  }

  const pastCutoff =
    scheduledDate < manila.dateStr ||
    (scheduledDate === manila.dateStr && manila.minutesOfDay >= AUTO_CANCEL_HOUR * 60 + AUTO_CANCEL_MINUTE);
  const daysCarriedOver = getCarriedOverDays(order, now);

  if (!pastCutoff) {
    return { category: 'active_today', daysCarriedOver: 0, scheduledDate, reason: 'Within same-day operating window' };
  }

  // CASE B: Claimed or started by Staff — preserve assignment & mark carried over (NEVER auto-cancel)
  if (isOrderClaimedOrStarted(order)) {
    return {
      category: 'carry_over_claimed',
      daysCarriedOver: Math.max(1, daysCarriedOver),
      scheduledDate,
      reason: 'Claimed or in progress past station cutoff — carried over for Staff & Manager resolution'
    };
  }

  // CASE C: Paid, Partially Paid, or Pending Digital Verification — NEVER auto-cancel without financial review
  if (hasProtectedFinancialState(order)) {
    return {
      category: 'financial_review_hold',
      daysCarriedOver: Math.max(1, daysCarriedOver),
      scheduledDate,
      reason: 'Paid, partially paid, or pending digital payment — requires Manager financial review'
    };
  }

  // CASE A: Unclaimed, unprocessed, unpaid order past cutoff -> eligible for automatic expiration
  const isUnclaimedPending =
    ['', 'Pending', 'Pending Confirmation', 'Confirmed'].includes(status) &&
    !IN_PROGRESS_STAGES.has(stage);
  if (isUnclaimedPending) {
    return {
      category: 'auto_cancel_eligible',
      daysCarriedOver,
      scheduledDate,
      reason: AUTO_CANCEL_REASON
    };
  }

  return {
    category: 'carry_over_claimed',
    daysCarriedOver: Math.max(1, daysCarriedOver),
    scheduledDate,
    reason: 'Active unfinished order past cutoff'
  };
}

export function isOrderCarriedOver(order, now = new Date()) {
  const cls = classifyEndOfDayOrder(order, now);
  return cls.category === 'carry_over_claimed' || cls.category === 'financial_review_hold';
}

// Determines whether an unfulfilled/unprocessed order should auto-cancel past the 8:00 PM Manila cutoff.
// Strictly follows CASE A only: never cancels claimed/started orders (CASE B), paid/partially-paid/pending-digital
// orders (CASE C), future-scheduled orders, delivered/completed orders, or failed visits.
export function isOrderEligibleForEightPmAutoCancel(order, now = new Date()) {
  return classifyEndOfDayOrder(order, now).category === 'auto_cancel_eligible';
}

export function isAutoCancelledPastCutoff(order) {
  if (!order || typeof order !== 'object') return false;
  const reason = String(order.cancelReason || order.cancel_reason || '').toLowerCase();
  const by = String(order.cancelledBy || order.cancelled_by || '').toLowerCase();
  return reason.includes('8:00 pm') || reason.includes('not processed') || by.includes('auto-cancel');
}
