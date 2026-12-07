// Borrowed-Bottle Collection Reminder, Customer Confirmation, Queue & Partial Return Verification Service
// Enforces Send Reminder -> Customer Reply/Confirmation -> Queue Collect-Only Task workflow,
// prevents duplicate stock-ins via idempotent verification event tracking, persists to
// Supabase `public.bottle_collection_tasks` when available, and mirrors cleanly to localStorage.

import { supabase, supabaseConfigured } from './supabaseClient.js';

export const BOTTLE_COLLECTION_STORAGE_KEY = 'aquabest-bottle-collection-tasks-v1';
export const BOTTLE_REMINDER_STORAGE_KEY = 'aquabest-bottle-reminders-v1';
export const BOTTLE_STOCKED_EVENTS_KEY = 'aquabest-bottle-collection-stocked-events-v1';
export const BOTTLE_COLLECTION_EVENT = 'aquabest:bottleCollectionUpdated';

const QUEUED_COLLECTION_STATUSES = new Set(['Queued', 'In Progress', 'Partial Return', 'Completed', 'Cancelled']);
const PRE_QUEUE_REMINDER_STATUSES = new Set(['Reminder Sent', 'Customer Confirmed']);

function getStorage(customStorage) {
  if (customStorage !== undefined) return customStorage;
  return typeof window !== 'undefined' ? window.localStorage : null;
}

function readJson(key, fallback, customStorage) {
  const storage = getStorage(customStorage);
  if (!storage || typeof storage.getItem !== 'function') return fallback;
  try {
    const raw = storage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value, customStorage) {
  const storage = getStorage(customStorage);
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(key, JSON.stringify(value));
    } catch {
      // Ignore storage quota errors
    }
  }
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent(BOTTLE_COLLECTION_EVENT));
    } catch {
      // Non-browser environment
    }
  }
}

export function isActiveCollectionQueueTask(task) {
  return Boolean(task && ['Queued', 'In Progress', 'Partial Return'].includes(task.status));
}

export function buildCollectionReminderTemplate({
  customerName = 'Valued Customer',
  borrowedCount = 1,
  gallonLabel = '',
  daysInactive = null
} = {}) {
  const qty = Math.max(1, Number(borrowedCount) || 1);
  const labelText = gallonLabel ? ` (Tag: ${gallonLabel})` : '';
  const inactiveText =
    daysInactive != null && daysInactive >= 90
      ? ` We noticed it has been over ${Math.floor(daysInactive / 30)} months since your last refill.`
      : '';
  const subject = `AquaBest Borrowed Container Collection Notice — ${qty} 5-Gallon Bottle${qty === 1 ? '' : 's'}`;
  const body =
    `Hi ${customerName},\n\n` +
    `Greetings from AquaBest Milan Residenze Water Refilling Station.${inactiveText}\n\n` +
    `Our records show ${qty} borrowed AquaBest 5-gallon container${qty === 1 ? '' : 's'}${labelText} currently assigned to your account. ` +
    `If you are no longer using them, please reply with a convenient pickup window so we can schedule our rider for an empty-bottle collection, or reply to place a fresh refill order.\n\n` +
    `Station Contact: 0999-454-4981\n\n` +
    `Thank you,\nAquaBest Milan Residenze Fairview`;
  return { subject, body };
}

export function loadBottleCollectionTasks({ storage } = {}) {
  const list = readJson(BOTTLE_COLLECTION_STORAGE_KEY, [], storage);
  return Array.isArray(list) ? list : [];
}

export function loadBottleReminders({ storage } = {}) {
  const list = readJson(BOTTLE_REMINDER_STORAGE_KEY, [], storage);
  return Array.isArray(list) ? list : [];
}

export function getLatestCustomerReminder(reminders = [], customerName = '') {
  const key = String(customerName || '').trim().toLowerCase();
  if (!key) return null;
  const list = (Array.isArray(reminders) ? reminders : []).filter(
    (r) => String(r.customerName || '').trim().toLowerCase() === key
  );
  if (!list.length) return null;
  return [...list].sort((a, b) => Date.parse(b.updatedAt || b.sentAt || b.createdAt || 0) - Date.parse(a.updatedAt || a.sentAt || a.createdAt || 0))[0];
}

export async function fetchBottleCollectionTasks({ storage } = {}) {
  const localTasks = loadBottleCollectionTasks({ storage });
  const localReminders = loadBottleReminders({ storage });
  if (!supabaseConfigured || !supabase) return localTasks;
  try {
    const { data, error } = await supabase
      .from('bottle_collection_tasks')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(120);
    if (error || !Array.isArray(data)) return localTasks;

    const mappedTasks = [];
    const mappedReminders = [];

    for (const row of data) {
      if (PRE_QUEUE_REMINDER_STATUSES.has(row.status)) {
        mappedReminders.push({
          id: row.id,
          customerId: row.customer_id || null,
          customerName: row.customer_name || 'Customer',
          email: row.customer_email || '',
          phone: row.customer_phone || '',
          gallonLabel: row.gallon_label || '',
          expectedQty: Number(row.expected_qty) || 1,
          reminderSubject: row.reminder_subject || '',
          reminderMessage: row.reminder_message || '',
          deliveryChannel: row.reminder_channel || 'in_app_email',
          status: row.status === 'Customer Confirmed' || row.customer_confirmed_at ? 'confirmed' : 'sent',
          replyStatus: row.customer_confirmed_at ? 'confirmed_return' : 'awaiting_reply',
          sentBy: row.reminder_sent_by || row.created_by || 'Manager',
          sentAt: row.reminder_sent_at || row.created_at || new Date().toISOString(),
          confirmedAt: row.customer_confirmed_at || null,
          confirmedBy: row.customer_confirmed_by || '',
          customerReplyNote: row.customer_reply_note || '',
          preferredWindow: row.preferred_pickup_window || '',
          queuedTaskId: null,
          createdAt: row.created_at || new Date().toISOString(),
          updatedAt: row.updated_at || row.created_at || new Date().toISOString()
        });
      } else if (!row.status || QUEUED_COLLECTION_STATUSES.has(row.status)) {
        mappedTasks.push({
          id: row.id,
          customerId: row.customer_id || null,
          customerName: row.customer_name || 'Customer',
          email: row.customer_email || '',
          phone: row.customer_phone || '',
          gallonLabel: row.gallon_label || '',
          productId: row.product_id || 'purified_round5',
          expectedQty: Number(row.expected_qty) || 0,
          returnedQty: Number(row.returned_qty) || 0,
          remainingQty: Number(row.remaining_qty) || 0,
          shortageNote: row.shortage_note || '',
          reminderSubject: row.reminder_subject || '',
          reminderMessage: row.reminder_message || '',
          reminderSentAt: row.reminder_sent_at || null,
          reminderStatus: row.reminder_status || (row.reminder_sent_at ? 'queued' : 'pending'),
          customerConfirmedAt: row.customer_confirmed_at || null,
          customerReplyNote: row.customer_reply_note || '',
          preferredWindow: row.preferred_pickup_window || '',
          status: row.status || 'Queued',
          verifiedBy: row.verified_by || '',
          verifiedAt: row.verified_at || null,
          history: Array.isArray(row.return_history) ? row.return_history : [],
          createdAt: row.created_at || new Date().toISOString()
        });
      }
    }

    if (mappedReminders.length) {
      const remById = new Map();
      for (const item of [...localReminders, ...mappedReminders]) remById.set(item.id, item);
      const mergedReminders = [...remById.values()].sort(
        (a, b) => Date.parse(b.updatedAt || b.sentAt || 0) - Date.parse(a.updatedAt || a.sentAt || 0)
      );
      writeJson(BOTTLE_REMINDER_STORAGE_KEY, mergedReminders, storage);
    }

    const byId = new Map();
    for (const item of [...localTasks, ...mappedTasks]) byId.set(item.id, item);
    const merged = [...byId.values()].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    writeJson(BOTTLE_COLLECTION_STORAGE_KEY, merged, storage);
    return merged;
  } catch {
    return localTasks;
  }
}

export async function sendBottleCollectionReminder(
  {
    customerId = null,
    customerName,
    email = '',
    phone = '',
    gallonLabel = '',
    expectedQty = 1,
    productId = 'purified_round5',
    subject = '',
    body = '',
    channel = 'in_app_email',
    sentBy = 'Manager'
  },
  { storage } = {}
) {
  const cleanName = String(customerName || '').trim();
  const cleanBody = String(body || '').trim();
  const cleanSubject = String(subject || '').trim() || `AquaBest Borrowed Container Collection Notice`;
  const qty = Math.max(1, Math.floor(Number(expectedQty) || 1));

  if (!cleanName) throw new Error('Customer name is required to send a collection reminder.');
  if (!cleanBody) throw new Error('Reminder message cannot be empty.');

  const nowIso = new Date().toISOString();
  const prev = loadBottleReminders({ storage });
  const existingOpen = prev.find(
    (r) =>
      String(r.customerName || '').trim().toLowerCase() === cleanName.toLowerCase() &&
      r.status !== 'queued'
  );

  const id = existingOpen?.id || `REM-${String(Date.now()).slice(-6)}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
  let dispatchMode = 'recorded';

  if (supabaseConfigured && supabase) {
    // Optional Edge Function hook for automated email/SMS dispatch (graceful fallback if not yet deployed)
    try {
      const { error: fnErr } = await supabase.functions.invoke('send-collection-reminder', {
        body: {
          reminderId: id,
          customerId,
          customerName: cleanName,
          email: String(email || '').trim(),
          phone: String(phone || '').trim(),
          gallonLabel: String(gallonLabel || '').trim(),
          expectedQty: qty,
          subject: cleanSubject,
          message: cleanBody,
          channel,
          sentBy
        }
      });
      if (!fnErr) dispatchMode = 'edge_function';
    } catch {
      // Edge function optional — reminder state is still persisted
    }

    try {
      await supabase.from('bottle_collection_tasks').upsert({
        id,
        customer_id: customerId || null,
        customer_name: cleanName,
        customer_email: String(email || '').trim(),
        customer_phone: String(phone || '').trim(),
        gallon_label: String(gallonLabel || '').trim(),
        product_id: productId || 'purified_round5',
        expected_qty: qty,
        returned_qty: 0,
        remaining_qty: qty,
        reminder_subject: cleanSubject,
        reminder_message: cleanBody,
        reminder_sent_at: nowIso,
        reminder_sent_by: sentBy,
        reminder_channel: channel,
        reminder_status: 'sent',
        status: 'Reminder Sent',
        created_by: sentBy
      });
    } catch {
      // Graceful fallback if 202612070003 migration has not been applied yet
    }
  }

  const reminder = {
    id,
    customerId: customerId || null,
    customerName: cleanName,
    email: String(email || '').trim(),
    phone: String(phone || '').trim(),
    gallonLabel: String(gallonLabel || '').trim(),
    productId: productId || 'purified_round5',
    expectedQty: qty,
    reminderSubject: cleanSubject,
    reminderMessage: cleanBody,
    deliveryChannel: channel,
    dispatchMode,
    status: 'sent',
    replyStatus: 'awaiting_reply',
    sentBy,
    sentAt: nowIso,
    sendCount: (Number(existingOpen?.sendCount) || 0) + 1,
    confirmedAt: null,
    confirmedBy: '',
    customerReplyNote: '',
    preferredWindow: '',
    queuedTaskId: null,
    createdAt: existingOpen?.createdAt || nowIso,
    updatedAt: nowIso
  };

  const next = [reminder, ...prev.filter((r) => r.id !== id)];
  writeJson(BOTTLE_REMINDER_STORAGE_KEY, next, storage);
  return reminder;
}

export async function confirmCustomerBottleReturn(
  { reminderId, replyNote = '', preferredWindow = '', confirmedBy = 'Manager' },
  { storage } = {}
) {
  const prev = loadBottleReminders({ storage });
  const target = prev.find((r) => r.id === reminderId);
  if (!target) throw new Error('Send a collection reminder first before confirming customer reply.');
  if (target.status === 'queued') {
    throw new Error('This collection request is already queued.');
  }

  const nowIso = new Date().toISOString();
  const cleanNote = String(replyNote || '').trim();
  const cleanWindow = String(preferredWindow || '').trim();

  const updated = {
    ...target,
    status: 'confirmed',
    replyStatus: 'confirmed_return',
    confirmedAt: nowIso,
    confirmedBy,
    customerReplyNote: cleanNote || target.customerReplyNote || 'Customer confirmed empty bottle pickup.',
    preferredWindow: cleanWindow || target.preferredWindow || '',
    updatedAt: nowIso
  };

  if (supabaseConfigured && supabase) {
    try {
      await supabase
        .from('bottle_collection_tasks')
        .update({
          status: 'Customer Confirmed',
          reminder_status: 'confirmed',
          customer_confirmed_at: nowIso,
          customer_confirmed_by: confirmedBy,
          customer_reply_note: updated.customerReplyNote,
          preferred_pickup_window: updated.preferredWindow,
          updated_at: nowIso
        })
        .eq('id', target.id);
    } catch {
      // Graceful fallback if migration not yet applied
    }
  }

  const next = prev.map((r) => (r.id === target.id ? updated : r));
  writeJson(BOTTLE_REMINDER_STORAGE_KEY, next, storage);
  return updated;
}

export async function queueBottleCollectionTask(
  {
    customerId = null,
    customerName,
    email = '',
    phone = '',
    gallonLabel = '',
    expectedQty = 1,
    productId = 'purified_round5',
    reminderSubject = '',
    reminderMessage = '',
    reminderId = null,
    customerConfirmedAt = null,
    customerReplyNote = '',
    preferredWindow = '',
    requireConfirmation = false,
    createdBy = 'Manager'
  },
  { storage } = {}
) {
  const cleanName = String(customerName || '').trim();
  const qty = Math.max(1, Math.floor(Number(expectedQty) || 0));
  if (!cleanName) throw new Error('Customer name is required to queue a bottle collection task.');

  const reminders = loadBottleReminders({ storage });
  const linkedReminder = reminderId ? reminders.find((r) => r.id === reminderId) : null;

  if (requireConfirmation && (!linkedReminder || linkedReminder.status !== 'confirmed')) {
    throw new Error('Send a reminder and record the customer confirmation before queueing bottle collection.');
  }

  const nowIso = new Date().toISOString();
  const id = `COL-${String(Date.now()).slice(-6)}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
  const resolvedConfirmedAt = customerConfirmedAt || linkedReminder?.confirmedAt || null;
  const resolvedReplyNote = String(customerReplyNote || linkedReminder?.customerReplyNote || '').trim();
  const resolvedWindow = String(preferredWindow || linkedReminder?.preferredWindow || '').trim();
  const resolvedReminderMsg = String(reminderMessage || linkedReminder?.reminderMessage || '').trim();
  const resolvedReminderSubject = String(reminderSubject || linkedReminder?.reminderSubject || '').trim();

  const task = {
    id,
    customerId: customerId || null,
    customerName: cleanName,
    email: String(email || '').trim(),
    phone: String(phone || '').trim(),
    gallonLabel: String(gallonLabel || '').trim(),
    productId: productId || 'purified_round5',
    expectedQty: qty,
    returnedQty: 0,
    remainingQty: qty,
    shortageNote: '',
    reminderId: linkedReminder?.id || null,
    reminderSubject: resolvedReminderSubject,
    reminderMessage: resolvedReminderMsg,
    reminderSentAt: linkedReminder?.sentAt || (resolvedReminderMsg ? nowIso : null),
    reminderStatus: 'queued',
    customerConfirmedAt: resolvedConfirmedAt,
    customerReplyNote: resolvedReplyNote,
    preferredWindow: resolvedWindow,
    status: 'Queued',
    createdBy,
    verifiedBy: '',
    verifiedAt: null,
    history: [],
    createdAt: nowIso
  };

  if (supabaseConfigured && supabase) {
    const baseRow = {
      id: task.id,
      customer_id: task.customerId,
      customer_name: task.customerName,
      customer_email: task.email,
      customer_phone: task.phone,
      gallon_label: task.gallonLabel,
      product_id: task.productId,
      expected_qty: task.expectedQty,
      returned_qty: 0,
      remaining_qty: task.remainingQty,
      reminder_message: task.reminderMessage,
      reminder_sent_at: task.reminderSentAt,
      status: 'Queued',
      created_by: createdBy
    };
    const extendedRow = {
      ...baseRow,
      reminder_subject: task.reminderSubject,
      reminder_status: 'queued',
      customer_confirmed_at: task.customerConfirmedAt,
      customer_reply_note: task.customerReplyNote,
      preferred_pickup_window: task.preferredWindow
    };
    try {
      const { error } = await supabase.from('bottle_collection_tasks').insert(extendedRow);
      if (error) {
        await supabase.from('bottle_collection_tasks').insert(baseRow);
      }
      // Remove pre-queue reminder stub row if one existed in Supabase so no duplicate remains
      if (linkedReminder?.id && linkedReminder.id.startsWith('REM-')) {
        await supabase.from('bottle_collection_tasks').delete().eq('id', linkedReminder.id);
      }
    } catch {
      // Retain local task if migration not yet applied or offline
    }
  }

  if (linkedReminder) {
    const nextReminders = reminders.map((r) =>
      r.id === linkedReminder.id
        ? { ...r, status: 'queued', queuedTaskId: task.id, updatedAt: nowIso }
        : r
    );
    writeJson(BOTTLE_REMINDER_STORAGE_KEY, nextReminders, storage);
  }

  const prev = loadBottleCollectionTasks({ storage });
  writeJson(BOTTLE_COLLECTION_STORAGE_KEY, [task, ...prev], storage);
  return task;
}

export async function verifyBottleCollectionReturn(
  {
    taskId,
    returnedQty,
    shortageNote = '',
    verifiedBy = 'Manager',
    eventId = null,
    onStockIn = null
  },
  { storage } = {}
) {
  const tasks = loadBottleCollectionTasks({ storage });
  const target = tasks.find((t) => t.id === taskId);
  if (!target) throw new Error('Collection task not found.');
  if (target.status === 'Completed' || target.remainingQty <= 0) {
    throw new Error('This collection task is already fully verified and closed.');
  }

  const qty = Math.floor(Number(returnedQty));
  if (!Number.isFinite(qty) || qty < 0 || qty > target.remainingQty) {
    throw new Error(`Enter a returned bottle count between 0 and ${target.remainingQty}.`);
  }

  const stockedEvents = readJson(BOTTLE_STOCKED_EVENTS_KEY, [], storage);
  const safeEvents = Array.isArray(stockedEvents) ? stockedEvents : [];
  const stepIndex = (Array.isArray(target.history) ? target.history.length : 0) + 1;
  const resolvedEventId = eventId || `COLRET-${target.id}-STEP-${stepIndex}`;

  if (safeEvents.includes(resolvedEventId)) {
    return {
      task: target,
      stockedIn: false,
      duplicatePrevented: true,
      shortageQty: target.remainingQty,
      shortageNotice: ''
    };
  }

  const nowIso = new Date().toISOString();
  const nextReturnedTotal = target.returnedQty + qty;
  const nextRemaining = Math.max(0, target.expectedQty - nextReturnedTotal);
  const nextStatus = nextRemaining === 0 ? 'Completed' : 'Partial Return';
  const cleanShortageNote = String(shortageNote || '').trim();

  let stockedIn = false;
  if (qty > 0 && typeof onStockIn === 'function') {
    await onStockIn({
      productId: target.productId || 'purified_round5',
      quantity: qty,
      reason: `Verified borrowed bottle return (${target.customerName} · ${target.id}${nextRemaining > 0 ? `, partial return: ${nextRemaining} remaining` : ''})`,
      eventId: resolvedEventId
    });
    stockedIn = true;
  }

  // Record event ID immediately so repeat clicks/retries can never double-stock
  writeJson(BOTTLE_STOCKED_EVENTS_KEY, [...new Set([...safeEvents, resolvedEventId])].slice(-500), storage);

  const historyEntry = {
    eventId: resolvedEventId,
    returnedQty: qty,
    remainingAfter: nextRemaining,
    shortageNote: cleanShortageNote,
    verifiedBy,
    verifiedAt: nowIso
  };

  const updatedTask = {
    ...target,
    returnedQty: nextReturnedTotal,
    remainingQty: nextRemaining,
    shortageNote: cleanShortageNote || target.shortageNote,
    status: nextStatus,
    verifiedBy,
    verifiedAt: nowIso,
    history: [...(Array.isArray(target.history) ? target.history : []), historyEntry]
  };

  if (supabaseConfigured && supabase) {
    try {
      const { error: rpcErr } = await supabase.rpc('verify_bottle_collection_return', {
        p_task_id: target.id,
        p_returned_qty: qty,
        p_shortage_note: cleanShortageNote,
        p_event_id: resolvedEventId,
        p_verified_by: verifiedBy
      });
      if (rpcErr) {
        await supabase
          .from('bottle_collection_tasks')
          .update({
            returned_qty: updatedTask.returnedQty,
            remaining_qty: updatedTask.remainingQty,
            shortage_note: updatedTask.shortageNote,
            status: updatedTask.status,
            verified_by: verifiedBy,
            verified_at: nowIso,
            stock_in_event_id: resolvedEventId
          })
          .eq('id', target.id);
      }
    } catch {
      // Keep local update safely if RPC/table not yet applied
    }
  }

  const nextTasks = tasks.map((t) => (t.id === target.id ? updatedTask : t));
  writeJson(BOTTLE_COLLECTION_STORAGE_KEY, nextTasks, storage);

  const shortageNotice =
    nextRemaining > 0
      ? `Shortage recorded: ${qty} bottle(s) stocked in, ${nextRemaining} borrowed bottle(s) still remaining with ${target.customerName}.`
      : '';

  return {
    task: updatedTask,
    stockedIn,
    duplicatePrevented: false,
    shortageQty: nextRemaining,
    shortageNotice
  };
}

export function getCustomerVerifiedReturnedTotal(tasks = [], customerName = '') {
  const key = String(customerName || '').trim().toLowerCase();
  if (!key) return 0;
  return (Array.isArray(tasks) ? tasks : [])
    .filter((t) => String(t.customerName || '').trim().toLowerCase() === key)
    .reduce((sum, t) => sum + (Number(t.returnedQty) || 0), 0);
}

export function subscribeBottleCollection(onChange) {
  if (typeof window === 'undefined') return () => {};
  const onStorage = (e) => {
    if (!e || e.key === BOTTLE_COLLECTION_STORAGE_KEY || e.key === BOTTLE_REMINDER_STORAGE_KEY) onChange();
  };
  window.addEventListener(BOTTLE_COLLECTION_EVENT, onChange);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(BOTTLE_COLLECTION_EVENT, onChange);
    window.removeEventListener('storage', onStorage);
  };
}
