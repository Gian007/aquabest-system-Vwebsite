import { supabase, supabaseConfigured } from './supabaseClient.js';

const DEMO_REVIEWS_KEY = 'aquabest-demo-financial-reviews-v1';

function isDemoFinancialMode() {
  const env = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {};
  return !supabaseConfigured && env.MODE === 'demo' && env.VITE_DATA_MODE === 'demo';
}

function readDemoReviews() {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(DEMO_REVIEWS_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) return parsed;
  } catch {
    // Ignore storage errors
  }
  return [
    {
      id: 'REV-DEMO-101',
      order_id: 'AB-DEMO-901',
      kind: 'refund',
      status: 'Pending',
      request_reason: 'Customer requested partial refund review for 1 damaged cap seal on delivery.',
      original_amount_cents: 13500,
      credit_cents: 0,
      resulting_amount_cents: 13500,
      decision_reason: '',
      manual_reference: '',
      requested_at: '2026-12-09T09:15:00.000Z'
    }
  ];
}

function writeDemoReviews(rows) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DEMO_REVIEWS_KEY, JSON.stringify(rows));
  } catch {
    // Ignore storage errors
  }
}

async function send(command, fields) {
  if (!supabase) throw new Error('Financial reviews are unavailable right now. Please try again later.');
  const { data, error } = await supabase.rpc(command, fields);
  if (error || !data?.id) throw new Error(error?.message || 'The financial review was not acknowledged.');
  return data;
}

export async function loadFinancialReviews(orderId) {
  if (isDemoFinancialMode()) {
    const rows = readDemoReviews();
    return orderId ? rows.filter((r) => String(r.order_id) === String(orderId)) : rows;
  }
  if (!supabase) return [];
  let query = supabase.from('order_financial_reviews').select('*').order('requested_at', { ascending: false }).limit(200);
  if (orderId) query = query.eq('order_id', orderId);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data || [];
}

export async function loadRecordedCredits(start, end) {
  if (isDemoFinancialMode()) {
    const rows = readDemoReviews().filter((r) => r.status === 'Approved' && Number(r.credit_cents) > 0);
    const totalCents = rows.reduce((sum, r) => sum + (Number(r.credit_cents) || 0), 0);
    return totalCents / 100;
  }
  if (!supabase) return 0;
  const { data, error } = await supabase.rpc('report_recorded_order_credits', { p_start: start || null, p_end: end || null });
  if (error || !data) throw new Error(error?.message || 'Recorded credits are unavailable.');
  return Number(data.total_cents) / 100;
}

export async function requestFinancialReview(orderId, kind, reason, { originalAmountCents = 0 } = {}) {
  const cleanOrderId = String(orderId || '').trim();
  const cleanReason = String(reason || '').trim();
  if (!cleanOrderId) throw new Error('Enter an Order ID.');
  if (!cleanReason) throw new Error('Enter a reason for this review request.');
  if (isDemoFinancialMode()) {
    const rows = readDemoReviews();
    const amountCents = Math.max(0, Math.round(Number(originalAmountCents) || 0)) || 9000;
    const created = {
      id: `REV-DEMO-${Date.now().toString().slice(-5)}`,
      order_id: cleanOrderId,
      kind: kind || 'refund',
      status: 'Pending',
      request_reason: cleanReason,
      original_amount_cents: amountCents,
      credit_cents: 0,
      resulting_amount_cents: amountCents,
      decision_reason: '',
      manual_reference: '',
      requested_at: new Date().toISOString()
    };
    writeDemoReviews([created, ...rows]);
    return created;
  }
  return send('request_order_financial_review', { p_order_id: cleanOrderId, p_kind: kind, p_reason: cleanReason });
}

export async function decideFinancialReview(id, record, cents, reason, reference) {
  const cleanReason = String(reason || '').trim();
  if (!cleanReason) throw new Error('Enter the decision reason and fulfillment findings.');
  if (isDemoFinancialMode()) {
    const rows = readDemoReviews();
    let updated = null;
    const next = rows.map((row) => {
      if (row.id !== id) return row;
      const creditCents = record ? Math.max(0, Math.min(row.original_amount_cents, Math.round(Number(cents) || 0))) : 0;
      updated = {
        ...row,
        status: record ? 'Approved' : 'Declined',
        credit_cents: creditCents,
        resulting_amount_cents: Math.max(0, row.original_amount_cents - creditCents),
        decision_reason: cleanReason,
        manual_reference: record ? String(reference || '').trim() : '',
        decided_at: new Date().toISOString()
      };
      return updated;
    });
    if (!updated) throw new Error('This financial review request was not found.');
    writeDemoReviews(next);
    return updated;
  }
  return send('decide_order_financial_review', {
    p_id: id, p_record: record, p_credit_cents: cents, p_reason: cleanReason, p_manual_reference: reference
  });
}
