// Shared management data access. Operational records come from Supabase by default;
// explicit `mode: 'demo'` is retained for offline verification and unit test suites.
import bundledDemoDataset from '../data/demo/aquabest-demo-2026.json' with { type: 'json' };
import { supabaseDataAdapter } from './supabaseDataAdapter.js';
import { formatUserFacingSupabaseError } from './supabaseClient.js';
import {
  enqueueOfflineTaskEvent,
  flushOfflineOutbox,
  getPendingOutboxCount
} from './offlineOutbox.js';
import { loadAuditHistory, recordAuditEvent } from './auditLogService.js';
import { loadOperatingSchedule, saveOperatingSchedule } from './operatingScheduleService.js';
import { generateShortOrderId } from '../utils/shortIds.js';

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
        const order = { id: payload.id || generateShortOrderId(), ...payload };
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
          const isFinalDelivery = ['Delivered', 'Picked Up', 'Completed'].includes(changes.status);
          const methodKey = String(o.paymentMethod || 'Cash').trim().toLowerCase();
          const isDigital = ['gcash', 'bpi', 'bdo'].includes(methodKey);
          if (
            isFinalDelivery &&
            isDigital &&
            o.paymentStatus !== 'Paid' &&
            o.paymentStatus !== 'Partially Paid' &&
            changes.paymentStatus !== 'Paid' &&
            changes.paymentStatus !== 'Refunded'
          ) {
            throw new Error('Electronic payment must be verified before marking this order Delivered or Completed.');
          }
          // Never fabricate payment for unverified electronic orders. Only settle legitimate COD or remaining balance
          // when explicit cash collection (or Cash COD delivery settlement) occurs.
          const settleableOnDelivery =
            isFinalDelivery &&
            o.paymentStatus !== 'Paid' &&
            changes.paymentStatus !== 'Refunded' &&
            (!isDigital || o.paymentStatus === 'Partially Paid');
          const remainingBalance = Math.max(0, (Number(o.amount) || 0) - (Number(o.amountPaid) || 0));
          const autoPaidPatch = settleableOnDelivery
            ? {
                paymentStatus: 'Paid',
                amountPaid: Number(o.amount) || 0,
                remainingBalance: 0,
                actualCashCollected:
                  changes.actualCashCollected ??
                  (o.paymentStatus === 'Partially Paid' ? remainingBalance : (Number(o.amount) || 0))
              }
            : {};
          updated = { ...o, ...changes, ...autoPaidPatch };
          return updated;
        });
        saveDemoWorkspace(ws, storage);
        if (!updated) throw new Error('This order is unavailable.');
        return { order: updated };
      },
      confirmCustomerOrder: async (id) => {
        const ws = loadDemoWorkspace(storage);
        let updated = null;
        ws.orders = (ws.orders || []).map((order) => {
          if (order.id !== id) return order;
          updated = { ...order, status: 'Confirmed', updatedAt: new Date().toISOString() };
          return updated;
        });
        saveDemoWorkspace(ws, storage);
        if (!updated) throw new Error('This order is unavailable.');
        return updated;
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
          const nowIso = new Date().toISOString();
          updated = {
            ...o,
            cancellationRequestStatus: 'Pending',
            cancellationRequestReason: reason,
            cancellationRequestNote: note,
            cancellationRequestedAt: nowIso
          };
          return updated;
        });
        saveDemoWorkspace(ws, storage);
        return { order: updated };
      },
      reviewCustomerCancellation: async (id, decision, note = '') => {
        const ws = loadDemoWorkspace(storage);
        let updated = null;
        ws.orders = (ws.orders || []).map((o) => {
          if (o.id !== id || o.cancellationRequestStatus !== 'Pending') return o;
          const nowIso = new Date().toISOString();
          updated = decision === 'approve'
            ? { ...o, status: 'Cancelled', cancelReason: o.cancellationRequestReason || 'Customer requested cancellation', cancelledBy: 'Staff', cancelledAt: nowIso, cancellationRequestStatus: 'Approved', cancellationReviewedAt: nowIso, cancellationReviewNote: note }
            : { ...o, cancellationRequestStatus: 'Rejected', cancellationReviewedAt: nowIso, cancellationReviewNote: note };
          return updated;
        });
        if (!updated) throw new Error('This order has no pending cancellation request. Refresh and try again.');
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
      recordInventoryMovement: async ({
        productId,
        containerType = '',
        type = 'IN',
        quantity = 1,
        reason = '',
        stockOrigin = '',
        condition = '',
        acquiredYear = null,
        cycleCount = null,
        lifespanYears = null
      }) => {
        const ws = loadDemoWorkspace(storage);
        const qty = Math.max(1, Math.floor(Number(quantity) || 1));
        const delta = type === 'OUT' ? -qty : qty;
        let nextQty = qty;
        let found = false;
        ws.stock = (ws.stock || []).map((item) => {
          if (item.id !== productId) return item;
          found = true;
          nextQty = Math.max(0, (Number(item.quantity) || 0) + delta);
          return { ...item, quantity: nextQty };
        });
        if (!found) {
          nextQty = Math.max(0, delta);
          ws.stock = [...(ws.stock || []), { id: productId, label: containerType || productId, quantity: nextQty, minimum: 5 }];
        }
        const nowIso = new Date().toISOString();
        const movement = {
          id: `MOV-${Date.now()}`,
          productId,
          containerType: containerType || '',
          stockOrigin: stockOrigin || '',
          bottleCondition: stockOrigin === 'second_hand' ? (condition || 'Good') : '',
          acquiredYear: stockOrigin === 'second_hand' && acquiredYear ? Number(acquiredYear) : null,
          cycleCount: stockOrigin === 'second_hand' && cycleCount !== null && cycleCount !== '' ? Number(cycleCount) : null,
          lifespanYears: stockOrigin === 'second_hand' && lifespanYears ? Number(lifespanYears) : null,
          type,
          quantity: qty,
          reason: String(reason || '').trim(),
          orderId: null,
          automatic: false,
          date: nowIso.slice(0, 10),
          time: nowIso
        };
        ws.stockLog = [movement, ...(ws.stockLog || [])];
        saveDemoWorkspace(ws, storage);
        return { movement, quantity: nextQty, workspace: ws, createdBottleIds: [] };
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
      claimOrderVerification: async (orderId, { employeeId = 'demo-staff', employeeName = 'Staff', role = 'staff' } = {}) => {
        const ws = loadDemoWorkspace(storage);
        let claimed = null;
        const nowMs = Date.now();
        ws.orders = (ws.orders || []).map((o) => {
          if (o.id !== orderId) return o;
          const existingClaimBy = o.verificationClaimedBy || null;
          const existingClaimAt = o.verificationClaimedAt ? Date.parse(o.verificationClaimedAt) : 0;
          const isLockedByOther =
            existingClaimBy &&
            existingClaimBy !== employeeId &&
            existingClaimAt > nowMs - 30 * 60 * 1000 &&
            role === 'staff';
          if (isLockedByOther) {
            throw new Error(`Order ${o.id} is currently claimed for review by ${o.verificationClaimedByName || 'another employee'}.`);
          }
          claimed = {
            ...o,
            verificationClaimedBy: employeeId,
            verificationClaimedByName: employeeName,
            verificationClaimedAt: new Date(nowMs).toISOString()
          };
          return claimed;
        });
        if (!claimed) throw new Error('Order not found for verification.');
        saveDemoWorkspace(ws, storage);
        return { claimed: true, fallback: false, order: claimed };
      },
      resetDemoData: () => {
        const fresh = { mode: 'demo', ...cloneDemoDataset() };
        saveDemoWorkspace(fresh, storage);
        return fresh;
      },
      completeMyTaskWithOfflineSupport: async () => ({ synced: true, queued: false, error: '' }),
      autoCancelOverdueOrdersPast8pm: async () => ({ ok: true, cancelledIds: [], error: '' }),
      loadCashHandoverBatches: async () => ({ batches: [], unsupported: false }),
      loadBottleHandoverBatches: async () => ({ batches: [], unsupported: false }),
      submitBottleHandover: async (payload) => ({
        id: `BH-${Date.now()}`,
        ...payload,
        status: 'Pending',
        created_at: new Date().toISOString()
      }),
      verifyBottleHandover: async (payload) => ({
        id: payload.batchId,
        ...payload,
        status: payload.reportDiscrepancy ? 'Discrepancy' : 'Verified',
        verified_at: new Date().toISOString()
      }),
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
    confirmCustomerOrder: (id) => supabaseDataAdapter.confirmCustomerOrder(id),
    reviewPaymentReference: (id, reference, decision, reason) => supabaseDataAdapter.reviewPaymentReference(id, reference, decision, reason),
    submitPaymentReference: (id, reference) => supabaseDataAdapter.submitPaymentReference(id, reference),
    claimOrderTasks: (ids, kind) => supabaseDataAdapter.claimOrderTasks(ids, kind),
    claimOrderVerification: (orderId) => supabaseDataAdapter.claimOrderVerification(orderId),
    loadCashRemittances: (opts) => supabaseDataAdapter.loadCashRemittances(opts),
    loadCashHandoverBatches: (opts) => supabaseDataAdapter.loadCashHandoverBatches(opts),
    verifyLegacyCashHandoverGroup: (payload) => supabaseDataAdapter.verifyLegacyCashHandoverGroup(payload),
    loadBottleHandoverBatches: (opts) => supabaseDataAdapter.loadBottleHandoverBatches(opts),
    submitBottleHandover: (payload) => supabaseDataAdapter.submitBottleHandover(payload),
    verifyBottleHandover: (payload) => supabaseDataAdapter.verifyBottleHandover(payload),
    submitCashRemittance: (id) => supabaseDataAdapter.submitCashRemittance(id),
    recordRemittanceFollowup: (id, status, action, reason) => supabaseDataAdapter.recordRemittanceFollowup(id, status, action, reason),
    reviewCashRemittance: (id, counted, note, disputed) => supabaseDataAdapter.reviewCashRemittance(id, counted, note, disputed),
    dispatchDeliveryOrders: (orderIds) => supabaseDataAdapter.dispatchDeliveryOrders(orderIds),
    closeDeliveryTrip: (tripId) => supabaseDataAdapter.closeDeliveryTrip(tripId),
    cancelCustomerOrder: (id, opts) => supabaseDataAdapter.cancelCustomerOrder(id, opts),
    reviewCustomerCancellation: (id, decision, note) => supabaseDataAdapter.reviewCustomerCancellation(id, decision, note),
    autoCancelOverdueOrdersPast8pm: () => supabaseDataAdapter.autoCancelOverdueOrdersPast8pm(),
    listMyStaffActivityHistory: (limit) => supabaseDataAdapter.listMyStaffActivityHistory(limit),
    reassignCarriedOverOrder: (orderId, targetEmployeeId, reason) =>
      supabaseDataAdapter.reassignCarriedOverOrder(orderId, targetEmployeeId, reason),
    verifyCashHandoverBatch: (payload) => supabaseDataAdapter.verifyCashHandoverBatch(payload),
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
          const rawMessage = String(error?.message || error || '');
          const transientNetworkFailure = typeof navigator !== 'undefined' && navigator.onLine === false
            || /failed to fetch|network|timeout|timed out|abort|connection reset|fetch failed|load failed/i.test(rawMessage);
          if (!transientNetworkFailure) {
            // Server rejections (assignment, permissions, validation) need a visible
            // correction; queueing them as if offline only creates endless retries.
            throw new Error(formatUserFacingSupabaseError(error, 'staff-task-sync'));
          }
          const message = formatUserFacingSupabaseError(error, 'staff-task-sync');
          if (event.requireOnline) throw new Error(message);
          enqueueOfflineTaskEvent({ ...event, lastError: message });
          return { synced: false, queued: true, pendingCount: getPendingOutboxCount(), error: message };
        }
      }
      enqueueOfflineTaskEvent(event);
      return { synced: false, queued: true, pendingCount: getPendingOutboxCount(), error: '' };
    },

    flushOutbox(ownerContext = {}) {
      return flushOfflineOutbox(async (event) => {
        try {
          return await supabaseDataAdapter.syncOfflineTaskCompletion(event);
        } catch (error) {
          formatUserFacingSupabaseError(error, 'staff-offline-task-sync');
          throw error;
        }
      }, ownerContext);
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
