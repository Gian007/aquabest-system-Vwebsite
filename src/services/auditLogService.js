// Persistent Audit & Activity Log Service (Supabase `audit_logs` + Demo localStorage fallback)
// Also merges Payment Config audit logs and operational order/expense/stock history
// so the Audit & Activity Logs page is always informative and never falsely blank.

import { supabase, supabaseConfigured } from './supabaseClient.js';
import { loadPaymentConfigAuditLogs } from './paymentConfigService.js';
import { formatMoney, formatOrderTitle } from '../data/managerDemo.js';

export const AUDIT_LOGS_STORAGE_KEY = 'aquabest-audit-logs-v1';

export const AUDIT_FILTER_CATEGORIES = ['All', 'Employees', 'Products', 'Expenses', 'Payments', 'Settings'];

export function classifyAuditCategory(entry = {}) {
  const explicit = String(entry.category || '').trim();
  if (AUDIT_FILTER_CATEGORIES.includes(explicit) && explicit !== 'All') return explicit;
  const text = `${entry.entityType || ''} ${entry.action || ''} ${entry.description || ''}`.toLowerCase();
  if (/employee|staff|role|account|profile|directory|access/.test(text)) return 'Employees';
  if (/product|catalog|price|stock|inventory|bottle|container/.test(text)) return 'Products';
  if (/expense|rent|fuel|electricity|wage|voided/.test(text)) return 'Expenses';
  if (/payment|gcash|bpi|bdo|cash|remittance|qr|cod|paid/.test(text)) return 'Payments';
  if (/setting|schedule|operating|dashboard|customize|hours|closed/.test(text)) return 'Settings';
  return 'Operations';
}

export function readLocalAuditLogs() {
  const storage = typeof globalThis !== 'undefined' ? globalThis.localStorage : null;
  if (!storage) return [];
  try {
    const raw = storage.getItem(AUDIT_LOGS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeLocalAuditLogs(logs) {
  const storage = typeof globalThis !== 'undefined' ? globalThis.localStorage : null;
  if (!storage) return logs;
  try {
    storage.setItem(AUDIT_LOGS_STORAGE_KEY, JSON.stringify(logs.slice(0, 200)));
  } catch {
    // Ignore storage quota errors
  }
  return logs;
}

export async function recordAuditEvent({
  description,
  category,
  action = 'update',
  entityType = 'workspace',
  entityId = 'station',
  actorName = 'Owner / Super Admin',
  actorRole = 'owner',
  details = {}
}) {
  const nowIso = new Date().toISOString();
  const resolvedCategory = classifyAuditCategory({ category, entityType, action, description });
  const entry = {
    id: `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    category: resolvedCategory,
    action,
    entityType,
    entityId: String(entityId || 'station'),
    description: String(description || action),
    actorName,
    actorRole,
    details,
    createdAt: nowIso,
    source: supabaseConfigured ? 'unconfirmed' : 'local'
  };

  if (supabaseConfigured && supabase) {
    try {
      const { error } = await supabase.from('audit_logs').insert({
        actor_name: actorName,
        actor_role: actorRole,
        category: resolvedCategory,
        entity_type: entityType,
        entity_id: String(entityId || 'station'),
        action,
        details: {
          ...details,
          category: resolvedCategory,
          description: entry.description
        },
        created_at: nowIso
      });
      if (!error) entry.source = 'supabase';
    } catch {
      // Retain local event safely if offline or RLS blocks anonymous write
    }
  }

  writeLocalAuditLogs([entry, ...readLocalAuditLogs()].slice(0, 200));
  return entry;
}

export async function loadAuditHistory({
  orders = [],
  expenses = [],
  stockLog = [],
  employees = []
} = {}) {
  const localLogs = readLocalAuditLogs();
  let remoteLogs = [];

  if (supabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from('audit_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(120);
      if (!error && Array.isArray(data)) {
        remoteLogs = data.map((row) => {
          const det = row.details && typeof row.details === 'object' ? row.details : {};
          const desc = det.description || `${row.action} (${row.entity_type}: ${row.entity_id})`;
          return {
            id: `sb-${row.id}`,
            category: classifyAuditCategory({
              category: row.category || det.category,
              entityType: row.entity_type,
              action: row.action,
              description: desc
            }),
            action: row.action || 'update',
            entityType: row.entity_type || 'workspace',
            entityId: row.entity_id || '',
            description: desc,
            actorName: row.actor_name || 'System',
            actorRole: row.actor_role || 'staff',
            details: det,
            createdAt: row.created_at,
            source: 'supabase'
          };
        });
      }
    } catch {
      // Fall back cleanly to local + derived operational history
    }
  }

  const paymentConfigLogs = (await loadPaymentConfigAuditLogs().catch(() => [])).map((p) => ({
    id: `paycfg-${p.id}`,
    category: 'Payments',
    action: 'payment_config_updated',
    entityType: 'payment_config',
    entityId: String(p.methodId || '').toUpperCase(),
    description: `${p.action} (${String(p.methodId || '').toUpperCase()})`,
    actorName: p.changedByName || 'Owner / Super Admin',
    actorRole: 'owner',
    details: p.newValues || {},
    createdAt: p.createdAt,
    source: supabaseConfigured ? 'supabase' : 'local'
  }));

  // Derive operational timeline items from persisted orders, expenses, stock movements & directory
  const derivedOrders = (Array.isArray(orders) ? orders : []).slice(0, 30).map((o) => {
    const isPaymentEvent = o.paymentStatus === 'Paid' || o.paymentStatus === 'Pending Verification';
    return {
      id: `op-ord-${o.id}`,
      category: isPaymentEvent ? 'Payments' : 'Operations',
      action: o.status || 'Order Recorded',
      entityType: 'order',
      entityId: o.id,
      description: `${o.status || 'Order'} · ${formatOrderTitle(o.customer, o.id)} — ${formatMoney(o.amount)} (${o.paymentMethod || 'Cash'} · ${o.paymentStatus || 'Unpaid'})`,
      actorName: o.assigned && o.assigned !== 'Unassigned' ? o.assigned : o.source || 'Station',
      actorRole: o.source === 'Online' ? 'customer' : 'staff',
      createdAt: o.updated_at || o.completed_at || o.created_at || o.createdAt || (o.date ? `${o.date}T09:00:00+08:00` : ''),
      source: 'activity'
    };
  });

  const derivedExpenses = (Array.isArray(expenses) ? expenses : []).slice(0, 20).map((e) => ({
    id: `op-exp-${e.id}`,
    category: 'Expenses',
    action: e.active === false ? 'Expense Voided' : 'Expense Recorded',
    entityType: 'expense',
    entityId: e.id,
    description: `${e.active === false ? 'Voided' : 'Logged'} ${e.category || 'Expense'}: ${e.description || 'Station expense'} — ${formatMoney(e.amount)} (${e.paymentStatus || 'Paid'})`,
    actorName: 'Station Management',
    actorRole: 'manager',
    createdAt: e.createdAt || (e.date ? `${e.date}T12:00:00+08:00` : ''),
    source: 'activity'
  }));

  const derivedStock = (Array.isArray(stockLog) ? stockLog : []).slice(0, 20).map((m) => ({
    id: `op-stk-${m.id}`,
    category: 'Products',
    action: m.type === 'IN' ? 'Stock Restocked' : 'Stock Issued',
    entityType: 'inventory',
    entityId: m.productId || m.id,
    description: `Container ${m.type === 'IN' ? 'IN' : 'OUT'} (${m.quantity} qty · ${m.productId}): ${m.reason || 'Inventory movement'}`,
    actorName: m.automatic ? 'POS Auto-Sync' : 'Station Management',
    actorRole: 'staff',
    createdAt: m.time || (m.date ? `${m.date}T10:00:00+08:00` : ''),
    source: 'activity'
  }));

  const derivedEmployees = (Array.isArray(employees) ? employees : []).slice(0, 10).map((emp) => ({
    id: `op-emp-${emp.id}`,
    category: 'Employees',
    action: 'Active Roster',
    entityType: 'employee',
    entityId: emp.id || emp.name,
    description: `${emp.name || emp.fullName || 'Team Member'} (${emp.role || 'Staff'}) — Status: ${emp.status || 'Active'}`,
    actorName: 'Super Admin',
    actorRole: 'owner',
    createdAt: emp.updatedAt || emp.createdAt || '',
    source: 'activity'
  }));

  // Deduplicate by id + description+timestamp and sort newest first
  const seen = new Set();
  const combined = [
    ...remoteLogs,
    ...localLogs,
    ...paymentConfigLogs,
    ...derivedOrders,
    ...derivedExpenses,
    ...derivedStock,
    ...derivedEmployees
  ].filter((item) => {
    const key = `${item.id}|${item.description}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  combined.sort((a, b) => {
    const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
  });

  return combined;
}
