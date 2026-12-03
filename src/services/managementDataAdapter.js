// Unified Data Adapter for AquaBest Management System (Milan Residenze, Fairview, QC).
// Supports two clean execution modes with one shared interface:
//   1. 'supabase' (default whenever VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY are configured in .env)
//   2. 'demo' (automatic fallback when .env keys are not yet configured, or when explicitly set)
//      Uses bundled src/data/demo/aquabest-demo-2026.json with browser-local localStorage persistence.

import bundledDemoDataset from '../data/demo/aquabest-demo-2026.json' with { type: 'json' };
import { supabaseConfigured } from './supabaseClient.js';
import { supabaseDataAdapter } from './supabaseDataAdapter.js';
import { getCatalogUnitPrice, INITIAL_LENT_ASSETS } from '../data/managerDemo.js';
import {
  buildPaymentSnapshot,
  getPaymentMethodMeta,
  isDigitalPaymentMethod,
  normalizePaymentMethodKey
} from './paymentConfigService.js';
import {
  enqueueOfflineTaskEvent,
  flushOfflineOutbox,
  getPendingOutboxCount
} from './offlineOutbox.js';
import { loadAuditHistory, recordAuditEvent } from './auditLogService.js';
import { loadOperatingSchedule, saveOperatingSchedule } from './operatingScheduleService.js';

export const DEMO_WORKSPACE_STORAGE_KEY = 'aquabest-demo-workspace-2026-v2';
export const DEMO_DATASET_VERSION = bundledDemoDataset.metadata?.version || '2026.11.29-v2';

export function getDataMode(overrideMode) {
  if (overrideMode === 'supabase' || overrideMode === 'demo') return overrideMode;
  const env = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {};
  const envMode = String(env.VITE_DATA_MODE || '').trim().toLowerCase();
  if (envMode === 'demo') return 'demo';
  if (envMode === 'supabase' && supabaseConfigured) return 'supabase';
  if (String(env.MODE || '').trim().toLowerCase() === 'demo') return 'demo';
  return supabaseConfigured ? 'supabase' : 'demo';
}

export function isDemoMode(overrideMode) {
  return getDataMode(overrideMode) === 'demo';
}

function cloneDataset() {
  return JSON.parse(JSON.stringify(bundledDemoDataset));
}

function getStorage(customStorage) {
  if (customStorage !== undefined) return customStorage;
  return typeof window !== 'undefined' ? window.localStorage : null;
}

function sanitizeLegacyPaymentRecord(record) {
  if (!record || typeof record !== 'object') return record;
  const rawMethod = record.paymentMethod || record.method || '';
  if (!rawMethod) return record;
  const lower = String(rawMethod).trim().toLowerCase();
  if (lower === 'qr' || lower.includes('qr')) {
    const key = normalizePaymentMethodKey(rawMethod);
    const label = getPaymentMethodMeta(key).label;
    return { ...record, paymentMethod: label, paymentMethodKey: key, method: label };
  }
  return record;
}

function buildInitialDemoWorkspace() {
  const data = cloneDataset();
  return {
    version: DEMO_DATASET_VERSION,
    initializedAt: new Date().toISOString(),
    metadata: data.metadata,
    demoAsOf: data.demo_as_of,
    business: data.business,
    operationalSettings: data.operational_settings,
    employees: data.employees || [],
    customers: data.customers || [],
    products: data.products || [],
    orders: (data.orders || []).map(sanitizeLegacyPaymentRecord),
    expenses: (data.expenses || []).map(sanitizeLegacyPaymentRecord),
    stock: (data.inventory || []).map((item) => ({
      id: item.id,
      label: item.label,
      openingQuantity: item.openingQuantity,
      quantity: item.quantity,
      minimum: item.minimum
    })),
    lentAssets: data.lent_assets || INITIAL_LENT_ASSETS,
    supplies: data.supplies || [],
    stockLog: data.inventory_movements || [],
    containerMovements: data.container_movements || [],
    trips: data.trips || [],
    notifications: data.notifications || []
  };
}

export function loadDemoWorkspace(customStorage) {
  const storage = getStorage(customStorage);
  if (storage && typeof storage.getItem === 'function') {
    try {
      const raw = storage.getItem(DEMO_WORKSPACE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.version === DEMO_DATASET_VERSION && Array.isArray(parsed.orders)) {
          return {
            ...parsed,
            orders: parsed.orders.map(sanitizeLegacyPaymentRecord),
            expenses: Array.isArray(parsed.expenses)
              ? parsed.expenses.map(sanitizeLegacyPaymentRecord)
              : []
          };
        }
      }
    } catch {
      // Fall through to deterministic re-initialization
    }
  }
  const initial = buildInitialDemoWorkspace();
  saveDemoWorkspace(initial, storage);
  return initial;
}

export function saveDemoWorkspace(workspace, customStorage) {
  const storage = getStorage(customStorage);
  if (!storage || typeof storage.setItem !== 'function') return workspace;
  try {
    storage.setItem(DEMO_WORKSPACE_STORAGE_KEY, JSON.stringify(workspace));
  } catch {
    // Ignore storage quota errors
  }
  return workspace;
}

export function resetDemoWorkspace(customStorage) {
  const storage = getStorage(customStorage);
  if (storage && typeof storage.removeItem === 'function') {
    try {
      storage.removeItem(DEMO_WORKSPACE_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }
  const fresh = buildInitialDemoWorkspace();
  saveDemoWorkspace(fresh, storage);
  return fresh;
}

function mutateDemoWorkspace(mutator, customStorage) {
  const current = loadDemoWorkspace(customStorage);
  const next = mutator(current);
  saveDemoWorkspace(next, customStorage);
  return next;
}

export function createManagementDataAdapter({ mode, storage } = {}) {
  const activeMode = getDataMode(mode);

  return {
    mode: activeMode,
    isDemo: activeMode === 'demo',
    isSupabase: activeMode === 'supabase',
    demoMeta: bundledDemoDataset.metadata,

    async loadWorkspace() {
      if (activeMode === 'supabase') {
        try {
          const live = await supabaseDataAdapter.loadWorkspace(bundledDemoDataset);
          // Cache latest snapshot locally so offline staff view has fresh read-only Shared Queues
          saveDemoWorkspace({ ...loadDemoWorkspace(storage), ...live, version: DEMO_DATASET_VERSION }, storage);
          return live;
        } catch (err) {
          const cached = loadDemoWorkspace(storage);
          return {
            ...cached,
            mode: 'supabase',
            backendStatus: 'offline',
            backendError: err?.message || 'Supabase request failed — showing cached data.'
          };
        }
      }

      const ws = loadDemoWorkspace(storage);
      return {
        mode: 'demo',
        backendStatus: 'demo',
        backendError: '',
        ...ws
      };
    },

    async loadCustomerOrders() {
      if (activeMode === 'supabase') {
        return supabaseDataAdapter.loadCustomerOrders();
      }
      const ws = loadDemoWorkspace(storage);
      return ws.orders || [];
    },

    async createOrder(payload) {
      if (activeMode === 'supabase') {
        try {
          return await supabaseDataAdapter.createOrder(payload);
        } catch (err) {
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            throw new Error('Offline Mode: Creating shared queue orders requires internet connectivity.');
          }
          throw err;
        }
      }

      const nowIso = new Date().toISOString();
      const id = `AB-${String(Date.now()).slice(-6)}`;
      const source = payload.source || 'Walk-in';
      const requestedService = String(payload.service || '').trim();
      const isInstantWalkIn = source === 'Walk-in' && (!requestedService || requestedService === 'Walk-in');
      const service = isInstantWalkIn ? 'Walk-in' : (requestedService || 'Delivery');
      const ownership = payload.ownership === 'store'
        ? (payload.arrangement === 'purchase' ? 'sold' : 'lent')
        : (payload.ownership || 'own');
      const isStoreStock = ownership === 'lent' || ownership === 'sold';
      const arrangement = ownership === 'sold'
        ? 'purchase'
        : ownership === 'lent'
          ? 'returnable'
          : (payload.arrangement || 'refill');

      const methodKey = normalizePaymentMethodKey(payload.paymentMethod || 'cash');
      const methodLabel = getPaymentMethodMeta(methodKey).label;
      const isDigital = isDigitalPaymentMethod(methodKey);

      // Strict Payment Status Rule: Digital methods record as 'Pending Verification' until verified
      const status = isInstantWalkIn ? 'Completed' : (payload.status || (source === 'Walk-in' ? 'Confirmed' : 'Pending Confirmation'));
      const paymentStatus = isDigital
        ? 'Pending Verification'
        : isInstantWalkIn
          ? (payload.paymentStatus || 'Paid')
          : (payload.paymentStatus || 'Unpaid');
      const deliveryFee = isInstantWalkIn || service === 'Drop-off for Later Pickup' ? 0 : Math.max(0, Number(payload.deliveryFee || 0) || 0);

      const items = (payload.items || []).map((it) => {
        const unitPrice = getCatalogUnitPrice(it.sizeId, ownership, arrangement);
        const qty = Number(it.quantity) || 0;
        return {
          sizeId: it.sizeId,
          quantity: qty,
          unit_price_cents: unitPrice * 100,
          line_total_cents: qty * unitPrice * 100,
          ownership,
          arrangement
        };
      });
      const subtotal = items.reduce((s, it) => s + Math.round(it.line_total_cents / 100), 0);
      const amount = subtotal + deliveryFee;
      const businessDate = payload.date || new Date().toLocaleDateString('en-CA');
      const paymentSnapshot = buildPaymentSnapshot(methodKey, null, payload.reference);

      const latNum = Number(payload.latitude);
      const lngNum = Number(payload.longitude);
      const hasCoords = Number.isFinite(latNum) && Number.isFinite(lngNum) && (Math.abs(latNum) > 0.0001 || Math.abs(lngNum) > 0.0001);

      const record = {
        id,
        orderNumber: id,
        customerId: payload.customerId || null,
        customer: String(payload.customer || '').trim() || 'Walk-in Customer',
        phone: String(payload.phone || '').trim(),
        address: String(payload.address || '').trim(),
        latitude: hasCoords ? Number(latNum.toFixed(6)) : null,
        longitude: hasCoords ? Number(lngNum.toFixed(6)) : null,
        gallonLabel: String(payload.gallonLabel || payload.gallon_label || '').trim() || (isInstantWalkIn ? 'Walk-in Counter' : ''),
        source,
        service,
        status,
        paymentStatus,
        paymentMethod: methodLabel,
        paymentMethodKey: methodKey,
        method: methodLabel,
        reference: String(payload.reference || '').trim(),
        paymentSnapshot,
        amount,
        deliveryFee,
        totalCents: amount * 100,
        ownership,
        arrangement,
        assigned: payload.assigned || (isInstantWalkIn ? 'Station Counter' : 'Unassigned'),
        date: businessDate,
        business_date: businessDate,
        created_at: nowIso,
        createdAt: nowIso,
        updated_at: nowIso,
        completed_at: status === 'Completed' ? nowIso : null,
        notes: payload.notes || '',
        is_demo: true,
        items
      };

      const nextWs = mutateDemoWorkspace((ws) => {
        let nextStock = ws.stock;
        let nextLog = ws.stockLog;
        let nextContainerMov = ws.containerMovements || [];
        let nextLentAssets = ws.lentAssets || [];

        if (isStoreStock) {
          nextStock = ws.stock.map((s) => {
            const match = items.find((i) => i.sizeId === s.id);
            return match ? { ...s, quantity: Math.max(0, s.quantity - match.quantity) } : s;
          });
          const movEvents = items.map((it) => ({
            id: `${id}-${it.sizeId}`,
            productId: it.sizeId,
            type: 'OUT',
            quantity: it.quantity,
            reason: arrangement === 'returnable' ? 'Store-owned lent container issued' : 'Store-owned new container sold',
            orderId: id,
            automatic: true,
            date: businessDate,
            time: nowIso
          }));
          const cmovEvents = items.map((it) => ({
            id: `CMOV-${id}-${it.sizeId}`,
            customer_name: record.customer,
            order_id: id,
            product_id: it.sizeId,
            quantity: it.quantity,
            movement_type: arrangement === 'returnable' ? 'borrowed' : 'sold',
            related_movement_id: null,
            date: businessDate,
            recorded_at: nowIso
          }));
          nextLog = [...movEvents, ...ws.stockLog];
          nextContainerMov = [...cmovEvents, ...nextContainerMov];

          if (arrangement === 'returnable') {
            const totalLentQty = items.reduce((n, i) => n + i.quantity, 0);
            nextLentAssets = [{
              id: `GAL-${String(Date.now()).slice(-5)}`,
              assetType: 'Store-Owned Gallon',
              model: '5-Gallon Container (Lent)',
              customer: record.customer,
              gallonLabel: record.gallonLabel || record.customer,
              quantity: totalLentQty,
              status: 'With Customer',
              updatedAt: businessDate,
              notes: `Issued via order ${id}`
            }, ...nextLentAssets];
          }
        }

        return {
          ...ws,
          orders: [record, ...ws.orders],
          stock: nextStock,
          stockLog: nextLog,
          containerMovements: nextContainerMov,
          lentAssets: nextLentAssets
        };
      }, storage);

      return { order: record, workspace: nextWs };
    },

    async updateOrder(id, patch) {
      if (activeMode === 'supabase') {
        return supabaseDataAdapter.updateOrder(id, patch);
      }

      const nowIso = new Date().toISOString();
      const normalizedPatch = patch.paymentMethod !== undefined
        ? {
            ...patch,
            paymentMethod: getPaymentMethodMeta(patch.paymentMethod).label,
            paymentMethodKey: normalizePaymentMethodKey(patch.paymentMethod)
          }
        : patch;
      let updated = null;
      const nextWs = mutateDemoWorkspace((ws) => ({
        ...ws,
        orders: ws.orders.map((o) => {
          if (o.id !== id) return o;
          const completedAt = ['Completed', 'Delivered', 'Picked Up'].includes(normalizedPatch.status) && !o.completed_at
            ? nowIso
            : o.completed_at;
          updated = { ...o, ...normalizedPatch, updated_at: nowIso, completed_at: completedAt };
          return updated;
        })
      }), storage);

      return { order: updated, workspace: nextWs };
    },

    async completeMyTaskWithOfflineSupport(event) {
      // Always update local cache immediately for instant UI feedback
      if (event.orderId && event.patch) {
        mutateDemoWorkspace((ws) => ({
          ...ws,
          orders: ws.orders.map((o) => (o.id === event.orderId ? { ...o, ...event.patch, updated_at: new Date().toISOString() } : o))
        }), storage);
      }

      const isBrowserOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      let syncError = '';
      if (activeMode === 'supabase' && !isBrowserOffline) {
        try {
          await supabaseDataAdapter.syncOfflineTaskCompletion(event);
          return { synced: true, queued: false, error: '' };
        } catch (err) {
          syncError = err?.message || 'Supabase sync failed';
        }
      }

      if (activeMode === 'supabase' || isBrowserOffline) {
        enqueueOfflineTaskEvent({ ...event, lastError: syncError });
        return {
          synced: false,
          queued: true,
          pendingCount: getPendingOutboxCount(),
          error: syncError
        };
      }

      return { synced: true, queued: false, error: '' };
    },

    async flushOutbox() {
      return flushOfflineOutbox(async (event) => {
        if (activeMode === 'supabase') {
          await supabaseDataAdapter.syncOfflineTaskCompletion(event);
        } else if (event.orderId && event.patch) {
          await this.updateOrder(event.orderId, event.patch);
        }
      });
    },

    async recordInventoryMovement({ productId, type, quantity, reason }) {
      if (activeMode === 'supabase') {
        return supabaseDataAdapter.recordInventoryMovement({ productId, type, quantity, reason });
      }

      const nowIso = new Date().toISOString();
      const qty = Number(quantity);
      const movement = {
        id: `MAN-${Date.now()}`,
        productId,
        type,
        quantity: qty,
        reason,
        orderId: null,
        automatic: false,
        date: new Date().toLocaleDateString('en-CA'),
        time: nowIso
      };

      const nextWs = mutateDemoWorkspace((ws) => ({
        ...ws,
        stock: ws.stock.map((s) =>
          s.id === productId
            ? {
                ...s,
                quantity: type === 'ADJUST' ? Math.max(0, qty) : Math.max(0, s.quantity + (type === 'IN' ? qty : -qty))
              }
            : s
        ),
        stockLog: [movement, ...ws.stockLog]
      }), storage);

      return { movement, workspace: nextWs };
    },

    async createLentAsset(payload) {
      if (activeMode === 'supabase') {
        return supabaseDataAdapter.createLentAsset(payload);
      }
      const asset = {
        id: `${payload.assetType === 'Water Dispenser' ? 'DISP' : 'GAL'}-${String(Date.now()).slice(-5)}`,
        assetType: payload.assetType || 'Store-Owned Gallon',
        model: payload.model || '5-Gallon Container',
        customer: payload.customer,
        gallonLabel: payload.gallonLabel || '',
        quantity: Number(payload.quantity) || 1,
        status: payload.status || 'With Customer',
        notes: payload.notes || '',
        updatedAt: new Date().toLocaleDateString('en-CA')
      };
      const nextWs = mutateDemoWorkspace((ws) => ({
        ...ws,
        lentAssets: [asset, ...(ws.lentAssets || [])]
      }), storage);
      return { asset, workspace: nextWs };
    },

    async updateLentAsset(id, patch) {
      if (activeMode === 'supabase') {
        return supabaseDataAdapter.updateLentAsset(id, patch);
      }
      let updated = null;
      const nextWs = mutateDemoWorkspace((ws) => ({
        ...ws,
        lentAssets: (ws.lentAssets || []).map((a) => {
          if (a.id !== id) return a;
          updated = { ...a, ...patch, updatedAt: new Date().toLocaleDateString('en-CA') };
          return updated;
        })
      }), storage);
      return { asset: updated, workspace: nextWs };
    },

    async createExpense(payload) {
      if (activeMode === 'supabase') {
        return supabaseDataAdapter.createExpense(payload);
      }

      const methodKey = normalizePaymentMethodKey(payload.paymentMethod || 'cash');
      const expense = {
        ...payload,
        paymentMethod: getPaymentMethodMeta(methodKey).label,
        paymentMethodKey: methodKey,
        receiptReference: payload.receiptReference ?? payload.reference ?? '',
        reference: payload.reference ?? payload.receiptReference ?? '',
        id: `EXP-DEMO-${Date.now()}`,
        amount: Number(payload.amount),
        active: true
      };
      const nextWs = mutateDemoWorkspace((ws) => ({
        ...ws,
        expenses: [expense, ...ws.expenses]
      }), storage);
      return { expense, workspace: nextWs };
    },

    async updateExpense(id, patch) {
      if (activeMode === 'supabase') {
        return supabaseDataAdapter.updateExpense(id, patch);
      }

      const normalizedPatch = patch.paymentMethod !== undefined
        ? {
            ...patch,
            paymentMethod: getPaymentMethodMeta(patch.paymentMethod).label,
            paymentMethodKey: normalizePaymentMethodKey(patch.paymentMethod)
          }
        : patch;

      let updated = null;
      const nextWs = mutateDemoWorkspace((ws) => ({
        ...ws,
        expenses: ws.expenses.map((e) => {
          if (e.id !== id) return e;
          updated = { ...e, ...normalizedPatch };
          return updated;
        })
      }), storage);
      return { expense: updated, workspace: nextWs };
    },

    persistTrips(nextTrips) {
      mutateDemoWorkspace((ws) => ({ ...ws, trips: nextTrips }), storage);
    },

    async loadAuditLogs(context = {}) {
      return loadAuditHistory(context);
    },

    async recordAuditEvent(payload) {
      return recordAuditEvent(payload);
    },

    async loadOperatingSchedule() {
      return loadOperatingSchedule();
    },

    async saveOperatingSchedule(schedule, actorName) {
      const saved = await saveOperatingSchedule(schedule, actorName);
      await recordAuditEvent({
        category: 'Settings',
        action: 'operating_schedule_updated',
        entityType: 'business_settings',
        entityId: 'operating_schedule',
        actorName: actorName || 'Owner / Super Admin',
        actorRole: 'owner',
        description: `Updated operating schedule (${saved.openTime}–${saved.closeTime}, ${saved.closedDays.length ? 'closed day(s) configured' : 'open daily'})`,
        details: saved
      });
      return saved;
    },

    resetDemoData() {
      return resetDemoWorkspace(storage);
    }
  };
}

export const managementDataAdapter = createManagementDataAdapter();
