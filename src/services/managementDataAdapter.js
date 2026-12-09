// Shared management data access. Operational records come from Supabase by default;
// explicit `mode: 'demo'` is retained for offline verification and unit test suites.
import bundledDemoDataset from '../data/demo/aquabest-demo-2026.json' with { type: 'json' };
import { supabaseDataAdapter } from './supabaseDataAdapter.js';
import {
  enqueueOfflineTaskEvent,
  flushOfflineOutbox,
  getPendingOutboxCount
} from './offlineOutbox.js';
import { loadAuditHistory, recordAuditEvent } from './auditLogService.js';
import { loadOperatingSchedule, saveOperatingSchedule } from './operatingScheduleService.js';

export const DEMO_WORKSPACE_STORAGE_KEY = 'aquabest-demo-workspace-2026-v2';

function cloneDemoDataset() {
  return JSON.parse(JSON.stringify(bundledDemoDataset));
}

function resolveStorage(customStorage) {
  if (customStorage) return customStorage;
  return typeof window !== 'undefined' ? window.localStorage : null;
}

export function loadDemoWorkspace(customStorage) {
  const storage = resolveStorage(customStorage);
  if (storage && typeof storage.getItem === 'function') {
    try {
      const raw = storage.getItem(DEMO_WORKSPACE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.orders)) return { mode: 'demo', ...parsed };
      }
    } catch {
      // Fall through to fresh bundled clone
    }
  }
  const fresh = { mode: 'demo', ...cloneDemoDataset() };
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(DEMO_WORKSPACE_STORAGE_KEY, JSON.stringify(fresh));
    } catch {
      // Ignore quota errors
    }
  }
  return fresh;
}

function saveDemoWorkspace(state, customStorage) {
  const storage = resolveStorage(customStorage);
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(DEMO_WORKSPACE_STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore quota errors
    }
  }
  return state;
}

export function createManagementDataAdapter({ mode = 'supabase', storage } = {}) {
  const isDemo = mode === 'demo';
  if (isDemo) {
    return {
      mode: 'demo',
      isSupabase: false,
      isDemo: true,

      loadWorkspace: async () => loadDemoWorkspace(storage),
      loadCustomerOrders: async () => loadDemoWorkspace(storage).orders || [],
      loadProducts: async () => loadDemoWorkspace(storage).products || [],
      saveProduct: async (product) => product,
      updateProduct: async (id, patch) => ({ id, ...patch }),
      createOrder: async (payload) => {
        const ws = loadDemoWorkspace(storage);
        const order = { id: payload.id || `AB-${String(Date.now()).slice(-6)}`, ...payload };
        ws.orders = [order, ...(ws.orders || [])];
        saveDemoWorkspace(ws, storage);
        return { order };
      },
      updateOrder: async (id, patch) => {
        const ws = loadDemoWorkspace(storage);
        const { expectedReference, ...changes } = patch;
        let updated = null;
        ws.orders = (ws.orders || []).map((o) => {
          if (o.id !== id) return o;
          if (expectedReference !== undefined && expectedReference !== o.reference) {
            throw new Error('Payment reference changed. Refresh and review it again.');
          }
          updated = { ...o, ...changes };
          return updated;
        });
        saveDemoWorkspace(ws, storage);
        if (!updated) throw new Error('This order is unavailable.');
        return { order: updated };
      },
      submitPaymentReference: async (id, reference) => {
        const cleanRef = String(reference || '').trim();
        if (!cleanRef) throw new Error('Enter your payment reference number.');
        const ws = loadDemoWorkspace(storage);
        let updated = null;
        ws.orders = (ws.orders || []).map((o) => {
          if (o.id !== id) return o;
          updated = {
            ...o,
            reference: cleanRef,
            paymentReference: cleanRef,
            paymentStatus: 'Pending Verification',
            paymentReferenceReview: '',
            paymentReferenceReviewReason: ''
          };
          return updated;
        });
        if (updated) saveDemoWorkspace(ws, storage);
        return updated || {
          id,
          reference: cleanRef,
          paymentReference: cleanRef,
          paymentStatus: 'Pending Verification',
          paymentReferenceReview: '',
          paymentReferenceReviewReason: ''
        };
      },
      reviewPaymentReference: async (id, expectedReference, decision, reason) => {
        const cleanReason = String(reason || '').trim();
        if (!cleanReason) throw new Error('Enter a reason for this payment reference decision.');
        const ws = loadDemoWorkspace(storage);
        let updated = null;
        ws.orders = (ws.orders || []).map((o) => {
          if (o.id !== id) return o;
          const currentRef = o.reference || o.paymentReference || '';
          if (expectedReference && currentRef && expectedReference !== currentRef) {
            throw new Error('Payment reference changed. Refresh and review it again.');
          }
          updated = {
            ...o,
            paymentReferenceReview: decision,
            paymentReferenceReviewReason: cleanReason
          };
          return updated;
        });
        if (!updated) throw new Error('This order is unavailable.');
        saveDemoWorkspace(ws, storage);
        return updated;
      },
      cancelCustomerOrder: async (id, { reason = 'Changed mind / Ordered by mistake', note = '' } = {}) => {
        const ws = loadDemoWorkspace(storage);
        let updated = null;
        const nowIso = new Date().toISOString();
        ws.orders = (ws.orders || []).map((o) => {
          if (o.id !== id) return o;
          const tag = note ? `Cancelled by Customer (${reason}): ${note}` : `Cancelled by Customer (${reason})`;
          updated = {
            ...o,
            status: 'Cancelled',
            cancelReason: reason,
            cancelledBy: 'Customer',
            cancelledAt: nowIso,
            notes: o.notes ? `${o.notes} | ${tag}` : tag
          };
          return updated;
        });
        saveDemoWorkspace(ws, storage);
        return { order: updated };
      },
      createExpense: async (payload) => {
        const ws = loadDemoWorkspace(storage);
        const expense = { id: payload.id || `EXP-${Date.now()}`, ...payload };
        ws.expenses = [expense, ...(ws.expenses || [])];
        saveDemoWorkspace(ws, storage);
        return { expense };
      },
      updateExpense: async (id, patch) => {
        const ws = loadDemoWorkspace(storage);
        let updated = null;
        ws.expenses = (ws.expenses || []).map((e) => {
          if (e.id !== id) return e;
          updated = { ...e, ...patch };
          return updated;
        });
        saveDemoWorkspace(ws, storage);
        return { expense: updated };
      },
      resetDemoData: () => {
        const fresh = { mode: 'demo', ...cloneDemoDataset() };
        saveDemoWorkspace(fresh, storage);
        return fresh;
      },
      completeMyTaskWithOfflineSupport: async () => ({ synced: true, queued: false, error: '' }),
      flushOutbox: async () => ({ synced: 0, remaining: 0 }),
      loadAuditLogs: (context) => loadAuditHistory(context),
      recordAuditEvent: (payload) => recordAuditEvent(payload),
      loadOperatingSchedule: () => loadOperatingSchedule(),
      saveOperatingSchedule: (schedule, actorName) => saveOperatingSchedule(schedule, actorName)
    };
  }

  return {
    mode: 'supabase',
    isSupabase: true,
    isDemo: false,

    loadWorkspace: () => supabaseDataAdapter.loadWorkspace(),
    loadCustomerOrders: () => supabaseDataAdapter.loadCustomerOrders(),
    loadProducts: (options) => supabaseDataAdapter.loadProducts(options),
    inviteEmployee: (employee) => supabaseDataAdapter.inviteEmployee(employee),
    updateEmployee: (id, patch) => supabaseDataAdapter.updateEmployee(id, patch),
    saveProduct: (product) => supabaseDataAdapter.saveProduct(product),
    updateProduct: (id, patch) => supabaseDataAdapter.updateProduct(id, patch),
    createOrder: (payload) => supabaseDataAdapter.createOrder(payload),
    updateOrder: (id, patch) => supabaseDataAdapter.updateOrder(id, patch),
    reviewPaymentReference: (id, reference, decision, reason) => supabaseDataAdapter.reviewPaymentReference(id, reference, decision, reason),
    submitPaymentReference: (id, reference) => supabaseDataAdapter.submitPaymentReference(id, reference),
    claimOrderTasks: (ids, kind) => supabaseDataAdapter.claimOrderTasks(ids, kind),
    loadCashRemittances: () => supabaseDataAdapter.loadCashRemittances(),
    submitCashRemittance: (id) => supabaseDataAdapter.submitCashRemittance(id),
    recordRemittanceFollowup: (id, status, action, reason) => supabaseDataAdapter.recordRemittanceFollowup(id, status, action, reason),
    reviewCashRemittance: (id, counted, note, disputed) => supabaseDataAdapter.reviewCashRemittance(id, counted, note, disputed),
    dispatchDeliveryOrders: (orderIds) => supabaseDataAdapter.dispatchDeliveryOrders(orderIds),
    closeDeliveryTrip: (tripId) => supabaseDataAdapter.closeDeliveryTrip(tripId),
    cancelCustomerOrder: (id, opts) => supabaseDataAdapter.cancelCustomerOrder(id, opts),
    recordInventoryMovement: (input) => supabaseDataAdapter.recordInventoryMovement(input),
    createExpense: (payload) => supabaseDataAdapter.createExpense(payload),
    updateExpense: (id, patch) => supabaseDataAdapter.updateExpense(id, patch),

    async completeMyTaskWithOfflineSupport(event) {
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      if (offline && event.requireOnline) {
        throw new Error('You are offline. Reconnect before updating this shared task.');
      }
      if (!offline) {
        try {
          await supabaseDataAdapter.syncOfflineTaskCompletion(event);
          return { synced: true, queued: false, error: '' };
        } catch (error) {
          const message = error?.message || 'Supabase sync failed.';
          if (event.requireOnline) throw new Error(message);
          enqueueOfflineTaskEvent({ ...event, lastError: message });
          return { synced: false, queued: true, pendingCount: getPendingOutboxCount(), error: message };
        }
      }
      enqueueOfflineTaskEvent(event);
      return { synced: false, queued: true, pendingCount: getPendingOutboxCount(), error: '' };
    },

    flushOutbox() {
      return flushOfflineOutbox((event) => supabaseDataAdapter.syncOfflineTaskCompletion(event));
    },
    loadAuditLogs: (context) => loadAuditHistory(context),
    recordAuditEvent: (payload) => recordAuditEvent(payload),
    loadOperatingSchedule: () => loadOperatingSchedule(),

    async saveOperatingSchedule(schedule, actorName) {
      const saved = await saveOperatingSchedule(schedule, actorName);
      await recordAuditEvent({
        category: 'Settings',
        action: 'operating_schedule_updated',
        entityType: 'business_settings',
        entityId: 'operating_schedule',
        actorName: actorName || 'Owner / Admin',
        actorRole: 'owner',
        description: `Updated operating schedule (${saved.openTime}–${saved.closeTime}, ${saved.closedDays.length ? 'closed day(s) configured' : 'open daily'})`,
        details: saved
      });
      return saved;
    }
  };
}

export const managementDataAdapter = createManagementDataAdapter({
  mode: import.meta.env?.VITE_DATA_MODE === 'demo' ? 'demo' : 'supabase'
});
