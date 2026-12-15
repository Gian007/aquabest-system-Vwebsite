// Order-scoped Chat Service for Customer <-> Staff/Manager communication.
// Persists to Supabase `public.order_messages` when available and gracefully
// mirrors/falls back to localStorage so chat works offline or before SQL migration.

import { supabase, supabaseConfigured } from './supabaseClient.js';
import { getOrderRef, isOrderFinishedOrCancelled } from '../utils/orderStatusWorkflow.js';
import { isWalkInOrder } from '../utils/orderOrigin.js';

export const ORDER_CHAT_STORAGE_KEY = 'aquabest-order-chat-v1';
export const ORDER_CHAT_UPDATED_EVENT = 'aquabest:orderChatUpdated';

export const CUSTOMER_CHAT_PRESETS = Object.freeze([
  { key: 'where_order', label: "Where's my order?", text: "Hi AquaBest, where's my order right now? Can I get a quick ETA?" },
  { key: 'reschedule_tomorrow', label: 'Reschedule to tomorrow', text: 'Hi, can we reschedule this delivery to tomorrow instead?', requestsTomorrow: true },
  { key: 'request_redelivery', label: 'Request redelivery', text: 'I am available now — please schedule a redelivery for this order.' }
]);

export const BUSINESS_CHAT_PRESETS = Object.freeze([
  { key: 'preparing', label: 'Preparing refill', text: 'Your order is currently being refilled at the station.' },
  { key: 'on_the_way', label: 'Rider on the way', text: 'Our delivery rider is on the way to your address now.' },
  { key: 'rescheduled', label: 'Reschedule confirmed', text: 'Reschedule noted — we updated your delivery date as requested.' },
  { key: 'redelivery_ok', label: 'Redelivery queued', text: 'Redelivery confirmed — your order has been placed back in the delivery queue.' }
]);

function readLocalStore(customStorage) {
  const storage = customStorage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!storage || typeof storage.getItem !== 'function') return {};
  try {
    const raw = storage.getItem(ORDER_CHAT_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalStore(data, customStorage) {
  const storage = customStorage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(ORDER_CHAT_STORAGE_KEY, JSON.stringify(data));
    } catch {
      // Ignore storage quota errors
    }
  }
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent(ORDER_CHAT_UPDATED_EVENT));
    } catch {
      // Non-browser environment
    }
  }
}

function normalizeMessage(row = {}) {
  return {
    id: String(row.id || `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
    orderId: String(row.order_id || row.orderId || '').trim(),
    senderRole: String(row.sender_role || row.senderRole || 'customer').toLowerCase(),
    senderName: String(row.sender_name || row.senderName || 'Customer').trim(),
    message: String(row.message || row.body || '').trim(),
    presetKey: String(row.preset_key || row.presetKey || '').trim(),
    requestedDate: String(row.requested_date || row.requestedDate || '').trim(),
    createdAt: row.created_at || row.createdAt || new Date().toISOString()
  };
}

export function getTomorrowIsoDate(anchorDateStr = '') {
  const base = anchorDateStr ? new Date(`${anchorDateStr}T12:00:00`) : new Date();
  base.setDate(base.getDate() + 1);
  return base.toLocaleDateString('en-CA');
}

export function getCachedOrderMessages(orderId, { storage } = {}) {
  const ref = String(orderId || '').trim();
  if (!ref) return [];
  const store = readLocalStore(storage);
  const list = Array.isArray(store[ref]) ? store[ref] : [];
  return list.map(normalizeMessage).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

export async function fetchOrderMessages(orderId, { storage } = {}) {
  const ref = String(orderId || '').trim();
  if (!ref) return [];
  const local = getCachedOrderMessages(ref, { storage });
  if (!supabaseConfigured || !supabase) return local;
  try {
    const { data, error } = await supabase
      .from('order_messages')
      .select('id, order_id, sender_role, sender_name, message, preset_key, requested_date, created_at')
      .eq('order_id', ref)
      .order('created_at', { ascending: true })
      .limit(100);
    if (error || !Array.isArray(data)) return local;
    const remote = data.map(normalizeMessage);
    const byId = new Map();
    for (const m of [...local, ...remote]) byId.set(m.id, m);
    const merged = [...byId.values()].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    const store = readLocalStore(storage);
    store[ref] = merged;
    writeLocalStore(store, storage);
    return merged;
  } catch {
    return local;
  }
}

export async function fetchStaffCustomerMessageNotifications() {
  if (!supabaseConfigured || !supabase) return [];
  const { data, error } = await supabase.rpc('list_my_staff_notifications');
  if (error) throw error;
  return (Array.isArray(data) ? data : []).map((row) => ({
    id: String(row.id),
    orderId: String(row.order_id || ''),
    title: String(row.title || 'Customer message'),
    message: String(row.body || row.title || 'New customer message'),
    read: Boolean(row.read_at),
    time: row.created_at ? new Date(row.created_at).toLocaleString('en-PH') : '',
    createdAt: row.created_at || '',
    recipientUserId: String(row.recipient_auth_user_id || ''),
    type: 'orders',
    isServerNotification: true
  }));
}

export async function acknowledgeStaffCustomerMessageNotifications(ids = []) {
  if (!supabaseConfigured || !supabase) return;
  const validIds = [...new Set((Array.isArray(ids) ? ids : []).filter((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(id))))];
  if (!validIds.length) return;
  const { error } = await supabase.rpc('mark_my_staff_notifications_read', { p_ids: validIds });
  if (error) throw error;
}

export async function sendOrderMessage(
  { orderId, senderRole = 'customer', senderName = 'Customer', message = '', presetKey = '', requestedDate = '', requestId = crypto.randomUUID() },
  { storage } = {}
) {
  const ref = String(orderId || '').trim();
  const cleanMsg = String(message || '').trim();
  if (!ref || !cleanMsg) throw new Error('Enter a message before sending.');

  const nowIso = new Date().toISOString();
  const optimistic = normalizeMessage({
    id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    orderId: ref,
    senderRole,
    senderName,
    message: cleanMsg,
    presetKey,
    requestedDate,
    createdAt: nowIso
  });

  let saved = optimistic;
  if (supabaseConfigured && supabase) {
    const { data, error } = await supabase.rpc('send_order_message_v2', {
      p_id: requestId,
      p_order: ref,
      p_message: cleanMsg,
      p_preset: presetKey,
      p_requested: requestedDate || null
    });
    if (error || !data?.id) throw new Error('The message was not saved. Your draft is available to retry.');
    saved = normalizeMessage(data);
  }

  const store = readLocalStore(storage);
  const prev = Array.isArray(store[ref]) ? store[ref] : [];
  store[ref] = [...prev.filter((m) => m.id !== saved.id), saved];
  writeLocalStore(store, storage);
  return saved;
}

// Identifies orders with an unanswered customer message or unclaimed active status needing Manager attention.
export function getManagerChatAttentionMap(orders = [], { storage } = {}) {
  const store = readLocalStore(storage);
  const result = new Map();

  for (const order of Array.isArray(orders) ? orders : []) {
    if (!order || isWalkInOrder(order)) continue;
    const ref = getOrderRef(order);
    if (!ref) continue;
    const msgs = Array.isArray(store[ref]) ? store[ref].map(normalizeMessage) : [];
    const lastMsg = msgs.length ? msgs[msgs.length - 1] : null;
    const hasUnansweredCustomerMsg = Boolean(lastMsg && lastMsg.senderRole === 'customer');
    const claimed = Boolean(
      (order.claimedBy || order.assigned) &&
        !['Unassigned', 'Station Counter'].includes(order.claimedBy || order.assigned)
    );
    const hasRescheduleRequest = Boolean(
      msgs.some((m) => m.senderRole === 'customer' && (m.presetKey === 'reschedule_tomorrow' || Boolean(m.requestedDate)))
    );

    if (hasUnansweredCustomerMsg && !isOrderFinishedOrCancelled(order)) {
      result.set(ref, {
        orderId: ref,
        order,
        messageCount: msgs.length,
        isUnclaimed: !claimed,
        needsManagerAttention: hasUnansweredCustomerMsg && !claimed,
        hasUnansweredCustomerMsg,
        hasRescheduleRequest,
        lastMessage: lastMsg
      });
    }
  }
  return result;
}

export function subscribeOrderChat(onChange) {
  if (typeof window === 'undefined') return () => {};
  const onStorage = (e) => {
    if (!e || e.key === ORDER_CHAT_STORAGE_KEY) onChange();
  };
  window.addEventListener(ORDER_CHAT_UPDATED_EVENT, onChange);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(ORDER_CHAT_UPDATED_EVENT, onChange);
    window.removeEventListener('storage', onStorage);
  };
}
