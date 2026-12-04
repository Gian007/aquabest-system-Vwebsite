// Shared management data access. Operational records always come from Supabase.
import { supabaseDataAdapter } from './supabaseDataAdapter.js';
import {
  enqueueOfflineTaskEvent,
  flushOfflineOutbox,
  getPendingOutboxCount
} from './offlineOutbox.js';
import { loadAuditHistory, recordAuditEvent } from './auditLogService.js';
import { loadOperatingSchedule, saveOperatingSchedule } from './operatingScheduleService.js';

export function createManagementDataAdapter() {
  return {
    mode: 'supabase',
    isSupabase: true,

    loadWorkspace: () => supabaseDataAdapter.loadWorkspace(),
    loadCustomerOrders: () => supabaseDataAdapter.loadCustomerOrders(),
    loadProducts: (options) => supabaseDataAdapter.loadProducts(options),
    inviteEmployee: (employee) => supabaseDataAdapter.inviteEmployee(employee),
    updateEmployee: (id, patch) => supabaseDataAdapter.updateEmployee(id, patch),
    saveProduct: (product) => supabaseDataAdapter.saveProduct(product),
    updateProduct: (id, patch) => supabaseDataAdapter.updateProduct(id, patch),
    createOrder: (payload) => supabaseDataAdapter.createOrder(payload),
    updateOrder: (id, patch) => supabaseDataAdapter.updateOrder(id, patch),
    recordInventoryMovement: (input) => supabaseDataAdapter.recordInventoryMovement(input),
    createLentAsset: (payload) => supabaseDataAdapter.createLentAsset(payload),
    updateLentAsset: (id, patch) => supabaseDataAdapter.updateLentAsset(id, patch),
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

export const managementDataAdapter = createManagementDataAdapter();
