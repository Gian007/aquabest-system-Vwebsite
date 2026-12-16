// Customer Star Ratings & Feedback Service (PART 7)
// Strictly separated from operational `delivery_reviews` (which remains management delivery verification).
// Uses `public.customer_order_reviews` + `submit_customer_order_review` RPC in Supabase mode,
// and an isolated local demo store when running in demo mode.

import { supabase, supabaseConfigured, formatUserFacingSupabaseError } from './supabaseClient.js';

export const CUSTOMER_REVIEWS_DEMO_KEY = 'aquabest-customer-order-reviews-v1';
export const CUSTOMER_REVIEWS_EVENT = 'aquabest:customerOrderReviewsUpdated';
export const MAX_REVIEW_COMMENT_LENGTH = 1000;

const ELIGIBLE_STATUSES = new Set(['Delivered', 'Picked Up', 'Completed']);
const ELIGIBLE_STAGES = new Set(['delivered', 'picked', 'walkin_completed']);

export function isCustomerPickupOrder(order) {
  if (!order || typeof order !== 'object') return false;
  const service = String(order.serviceLabel || order.service || '').trim().toLowerCase();
  if (!service) return false;
  if (service.includes('collect') || service.includes('return') || service === 'pickup-return') {
    return false;
  }
  return service.includes('pickup') || service.includes('drop-off') || service.includes('dropoff') || service.includes('walk-in') || service.includes('walkin');
}

export function isOrderEligibleForCustomerReview(order) {
  if (!order || typeof order !== 'object') return false;
  const status = String(order.status || '').trim();
  const stage = String(order.stage || '').trim().toLowerCase();
  if (status === 'Cancelled' || status === 'Failed' || stage === 'cancelled' || stage === 'failed') return false;
  return ELIGIBLE_STATUSES.has(status) || ELIGIBLE_STAGES.has(stage);
}

export function validateCustomerReviewInput({
  deliveryRating,
  waterQualityRating,
  staffServiceRating,
  comment = '',
  serviceLabel = 'Delivery Service'
} = {}) {
  const d = Number(deliveryRating);
  const w = Number(waterQualityRating);
  const s = Number(staffServiceRating);
  const cleanComment = String(comment ?? '').trim();

  if (!Number.isInteger(w) || w < 1 || w > 5) {
    return { valid: false, error: 'Rate Water Quality from 1 to 5 stars.' };
  }
  if (!Number.isInteger(d) || d < 1 || d > 5) {
    return { valid: false, error: `Rate ${serviceLabel} from 1 to 5 stars.` };
  }
  if (!Number.isInteger(s) || s < 1 || s > 5) {
    return { valid: false, error: 'Rate Staff Service from 1 to 5 stars.' };
  }
  if (cleanComment.length > MAX_REVIEW_COMMENT_LENGTH) {
    return { valid: false, error: `Comments must be ${MAX_REVIEW_COMMENT_LENGTH} characters or fewer.` };
  }
  return {
    valid: true,
    deliveryRating: d,
    waterQualityRating: w,
    staffServiceRating: s,
    comment: cleanComment,
    error: ''
  };
}

function readDemoReviews(storage = typeof window !== 'undefined' ? window.localStorage : null) {
  if (!storage || typeof storage.getItem !== 'function') return [];
  try {
    const raw = storage.getItem(CUSTOMER_REVIEWS_DEMO_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeDemoReviews(list, storage = typeof window !== 'undefined' ? window.localStorage : null) {
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(CUSTOMER_REVIEWS_DEMO_KEY, JSON.stringify(list));
    } catch {
      // Ignore storage quota issues
    }
  }
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent(CUSTOMER_REVIEWS_EVENT));
    } catch {
      // Non-browser environment
    }
  }
}

export function mapCustomerReviewRow(row) {
  if (!row || typeof row !== 'object') return null;
  const deliveryRating = Number(row.delivery_rating ?? row.deliveryRating ?? 0);
  const waterQualityRating = Number(row.water_quality_rating ?? row.waterQualityRating ?? 0);
  const staffServiceRating = Number(row.staff_service_rating ?? row.staffServiceRating ?? 0);
  const overall =
    deliveryRating > 0 && waterQualityRating > 0 && staffServiceRating > 0
      ? Number(((deliveryRating + waterQualityRating + staffServiceRating) / 3).toFixed(2))
      : 0;
  return {
    id: row.id || `REV-${row.order_id || row.orderId}`,
    orderId: row.order_id || row.orderId || '',
    customerId: row.customer_id || row.customerId || null,
    assignedEmployeeId: row.assigned_employee_id || row.assignedEmployeeId || null,
    assignedStaffName: row.assigned_staff_name || row.assignedStaffName || 'Station Team',
    serviceType: row.service_type || row.serviceType || 'Delivery',
    deliveryRating,
    waterQualityRating,
    staffServiceRating,
    overallRating: overall,
    comment: String(row.comment || '').trim(),
    businessDate: row.business_date || row.businessDate || String(row.created_at || row.createdAt || '').slice(0, 10),
    createdAt: row.created_at || row.createdAt || new Date().toISOString()
  };
}

export async function loadCustomerOrderReviews({ isDemo = false, storage, throwOnError = false } = {}) {
  const demoList = readDemoReviews(storage).map(mapCustomerReviewRow).filter(Boolean);
  if (isDemo || !supabaseConfigured || !supabase) {
    return demoList;
  }
  try {
    const { data, error } = await supabase
      .from('customer_order_reviews')
      .select('id, order_id, customer_id, assigned_employee_id, assigned_staff_name, service_type, delivery_rating, water_quality_rating, staff_service_rating, comment, business_date, created_at')
      .order('created_at', { ascending: false })
      .limit(250);
    if (error) {
      if (error.code === '42P01' || error.code === 'PGRST205') {
        if (throwOnError) {
          throw new Error('Customer feedback table is pending database migration (202612160007_customer_order_reviews.sql).');
        }
        return [];
      }
      if (throwOnError) {
        throw new Error(formatUserFacingSupabaseError(error, 'customer_order_reviews'));
      }
      return [];
    }
    return (Array.isArray(data) ? data : []).map(mapCustomerReviewRow).filter(Boolean);
  } catch (err) {
    if (throwOnError) {
      throw err instanceof Error ? err : new Error(formatUserFacingSupabaseError(err, 'customer_order_reviews'));
    }
    return [];
  }
}

export async function submitCustomerOrderReview(
  {
    order,
    deliveryRating,
    waterQualityRating,
    staffServiceRating,
    comment = ''
  },
  { isDemo = false, storage } = {}
) {
  if (!isOrderEligibleForCustomerReview(order)) {
    throw new Error('Feedback is available only after your order is delivered or picked up.');
  }
  const check = validateCustomerReviewInput({
    deliveryRating,
    waterQualityRating,
    staffServiceRating,
    comment
  });
  if (!check.valid) throw new Error(check.error);

  if (isDemo || !supabaseConfigured || !supabase) {
    const existing = readDemoReviews(storage);
    if (existing.some((r) => String(r.orderId || r.order_id) === String(order.id))) {
      throw new Error('Feedback has already been submitted for this order.');
    }
    const created = mapCustomerReviewRow({
      id: `REV-${order.id}-${Date.now().toString(36)}`,
      order_id: order.id,
      customer_id: order.customerId || null,
      assigned_employee_id: order.assignedEmployeeId || null,
      assigned_staff_name: order.assigned || order.deliveredBy || 'Station Team',
      service_type: order.service || 'Delivery',
      delivery_rating: check.deliveryRating,
      water_quality_rating: check.waterQualityRating,
      staff_service_rating: check.staffServiceRating,
      comment: check.comment,
      business_date: new Date().toLocaleDateString('en-CA'),
      created_at: new Date().toISOString()
    });
    writeDemoReviews([created, ...existing], storage);
    return created;
  }

  const { data, error } = await supabase.rpc('submit_customer_order_review', {
    p_order_id: order.id,
    p_delivery_rating: check.deliveryRating,
    p_water_quality_rating: check.waterQualityRating,
    p_staff_service_rating: check.staffServiceRating,
    p_comment: check.comment
  });
  if (error) {
    throw new Error(formatUserFacingSupabaseError(error, 'customer-order-review'));
  }
  return mapCustomerReviewRow(data);
}

/**
 * Computes Manager / Owner customer feedback analytics cleanly without fabricating scores when empty.
 */
export function computeCustomerReviewAnalytics(
  reviews = [],
  { startDate = '', endDate = '', serviceType = 'All', staffName = 'All' } = {}
) {
  const safe = (Array.isArray(reviews) ? reviews : []).map(mapCustomerReviewRow).filter(Boolean);
  const filtered = safe.filter((r) => {
    const d = r.businessDate || String(r.createdAt || '').slice(0, 10);
    if (startDate && d && d < startDate) return false;
    if (endDate && d && d > endDate) return false;
    if (serviceType && serviceType !== 'All' && r.serviceType !== serviceType) return false;
    if (staffName && staffName !== 'All' && r.assignedStaffName !== staffName) return false;
    return true;
  });

  const total = filtered.length;
  const distribution = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  if (total === 0) {
    return {
      totalReviews: 0,
      avgDelivery: null,
      avgWaterQuality: null,
      avgStaffService: null,
      overallAverage: null,
      distribution,
      recentComments: [],
      serviceOptions: [...new Set(safe.map((r) => r.serviceType).filter(Boolean))],
      staffOptions: [...new Set(safe.map((r) => r.assignedStaffName).filter(Boolean))]
    };
  }

  let sumDelivery = 0;
  let sumWater = 0;
  let sumStaff = 0;
  filtered.forEach((r) => {
    sumDelivery += r.deliveryRating;
    sumWater += r.waterQualityRating;
    sumStaff += r.staffServiceRating;
    const rounded = Math.min(5, Math.max(1, Math.round(r.overallRating || 5)));
    distribution[rounded] = (distribution[rounded] || 0) + 1;
  });

  const avgDelivery = Number((sumDelivery / total).toFixed(2));
  const avgWaterQuality = Number((sumWater / total).toFixed(2));
  const avgStaffService = Number((sumStaff / total).toFixed(2));
  const overallAverage = Number(((avgDelivery + avgWaterQuality + avgStaffService) / 3).toFixed(2));

  return {
    totalReviews: total,
    avgDelivery,
    avgWaterQuality,
    avgStaffService,
    overallAverage,
    distribution,
    recentComments: filtered
      .filter((r) => Boolean(r.comment))
      .sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0))
      .slice(0, 25),
    serviceOptions: [...new Set(safe.map((r) => r.serviceType).filter(Boolean))],
    staffOptions: [...new Set(safe.map((r) => r.assignedStaffName).filter(Boolean))]
  };
}

