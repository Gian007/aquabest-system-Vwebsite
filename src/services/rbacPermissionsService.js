// AquaBest Strict Role-Based Access Control (RBAC) & Granular Operational Permissions (REV-01 / REV-06 / REV-08)
// Four primary access types: Customer, Staff, Manager, Admin (internal DB key 'owner').
// Higher-level roles do NOT automatically inherit operational permissions:
// - Admin ('owner') is strictly monitoring, reporting, configuration, account/permission administration, and audit.
//   Admin is hard-blocked from operating POS, preparing orders, delivering orders, or collecting operational payments.
// - Manager supervises daily operations, queues, task assignment, exceptions, inventory/remittance, and payment verification.
//   Manager POS access requires explicit `can_pos = true` assignment by Admin.
// - Staff performs assigned operational duties (POS, preparation, bottle handling, delivery, optional payment verification).

import { supabase, supabaseConfigured } from './supabaseClient.js';
import { recordAuditEvent } from './auditLogService.js';

export const EMPLOYEE_PERMISSIONS_SETTING_KEY = 'employee_permissions_map';
export const EMPLOYEE_PERMISSIONS_STORAGE_KEY = 'aquabest-employee-permissions-v1';
export const EMPLOYEE_PERMISSIONS_EVENT = 'aquabest:employeePermissionsUpdated';

export const OPERATIONAL_PERMISSION_META = Object.freeze([
  {
    key: 'can_pos',
    label: 'POS / Cashier Operations',
    description: 'Create Walk-in, Phone, and Messenger POS transactions and counter sales.',
    applicableRoles: ['staff', 'manager']
  },
  {
    key: 'can_prepare',
    label: 'Order Preparation & Refill',
    description: 'Claim and prepare orders (washing, refilling, sealing, ready for dispatch/pickup).',
    applicableRoles: ['staff']
  },
  {
    key: 'can_handle_bottles',
    label: 'Bottle Custody & Handling',
    description: 'Issue, swap, collect, and return tracked station bottles.',
    applicableRoles: ['staff', 'manager']
  },
  {
    key: 'can_deliver',
    label: 'Delivery & Handover',
    description: 'Run delivery trips, upload delivery proof, and collect handover balances.',
    applicableRoles: ['staff']
  },
  {
    key: 'can_verify_payment',
    label: 'Electronic Payment Verification',
    description: 'Verify customer electronic payment references (GCash, BPI, BDO) to release orders. Disabled by default for Staff unless explicitly granted by Admin.',
    applicableRoles: ['staff', 'manager']
  },
  {
    key: 'can_approve_orders',
    label: 'Flagged Order Verification & Approval',
    description: 'Approve or reject high-value (≥ ₱300) or anti-spam flagged orders in the For Approval queue. Disabled by default for Staff unless explicitly granted by Admin.',
    applicableRoles: ['staff', 'manager']
  }
]);

export const ADMIN_FORBIDDEN_OPERATIONS = Object.freeze({
  can_pos: false,
  can_prepare: false,
  can_handle_bottles: false,
  can_deliver: false,
  can_verify_payment: false,
  can_approve_orders: false
});

export function normalizePrimaryRole(role) {
  const clean = String(role || '').trim().toLowerCase();
  if (clean === 'owner' || clean === 'admin' || clean === 'super admin') return 'owner';
  if (clean === 'manager') return 'manager';
  if (clean === 'staff' || clean === 'delivery') return 'staff';
  if (clean === 'customer') return 'customer';
  return 'staff';
}

export function getRoleDefaultPermissions(role) {
  const normalized = normalizePrimaryRole(role);
  if (normalized === 'owner') {
    // Admin is strictly monitoring + configuration. Never inherits operational POS/fulfillment.
    return { ...ADMIN_FORBIDDEN_OPERATIONS };
  }
  if (normalized === 'manager') {
    // Manager POS access MUST be explicitly assigned by Admin (default false).
    return {
      can_pos: false,
      can_prepare: false,
      can_handle_bottles: true,
      can_deliver: false,
      can_verify_payment: true,
      can_approve_orders: true
    };
  }
  if (normalized === 'staff') {
    return {
      can_pos: true,
      can_prepare: true,
      can_handle_bottles: true,
      can_deliver: true,
      can_verify_payment: false,
      can_approve_orders: false
    };
  }
  return { ...ADMIN_FORBIDDEN_OPERATIONS };
}

export function sanitizePermissionsForRole(role, rawPermissions = null) {
  const normalized = normalizePrimaryRole(role);
  if (normalized === 'owner' || normalized === 'customer') {
    // Prevent privilege escalation: Admin cannot be assigned operational POS/delivery permissions.
    return { ...ADMIN_FORBIDDEN_OPERATIONS };
  }
  const defaults = getRoleDefaultPermissions(normalized);
  if (!rawPermissions || typeof rawPermissions !== 'object') {
    return defaults;
  }
  const next = { ...defaults };
  for (const meta of OPERATIONAL_PERMISSION_META) {
    if (!meta.applicableRoles.includes(normalized)) {
      next[meta.key] = false;
    } else if (rawPermissions[meta.key] !== undefined) {
      next[meta.key] = Boolean(rawPermissions[meta.key]);
    }
  }
  return next;
}

function getStorage(customStorage) {
  if (customStorage !== undefined) return customStorage;
  return typeof window !== 'undefined' ? window.localStorage : null;
}

export function loadLocalEmployeePermissionsMap({ storage } = {}) {
  const store = getStorage(storage);
  if (!store || typeof store.getItem !== 'function') return {};
  try {
    const raw = store.getItem(EMPLOYEE_PERMISSIONS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function saveLocalEmployeePermissionsMap(map, { storage } = {}) {
  const safeMap = map && typeof map === 'object' && !Array.isArray(map) ? map : {};
  const store = getStorage(storage);
  if (store && typeof store.setItem === 'function') {
    try {
      store.setItem(EMPLOYEE_PERMISSIONS_STORAGE_KEY, JSON.stringify(safeMap));
    } catch {
      // Ignore quota errors
    }
  }
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent(EMPLOYEE_PERMISSIONS_EVENT, { detail: safeMap }));
    } catch {
      // Ignore non-browser dispatch
    }
  }
  return safeMap;
}

export async function loadEmployeePermissionsMap({ storage } = {}) {
  const local = loadLocalEmployeePermissionsMap({ storage });
  if (!supabaseConfigured || !supabase) return local;
  try {
    const { data, error } = await supabase
      .from('business_settings')
      .select('setting_value')
      .eq('setting_key', EMPLOYEE_PERMISSIONS_SETTING_KEY)
      .maybeSingle();
    if (error || !data?.setting_value || typeof data.setting_value !== 'object') return local;
    const merged = { ...local, ...data.setting_value };
    saveLocalEmployeePermissionsMap(merged, { storage });
    return merged;
  } catch {
    return local;
  }
}

export async function saveEmployeePermissions(
  employee,
  nextPermissions,
  { actorName = 'Admin', actorId = '', storage } = {}
) {
  if (!employee?.id) throw new Error('Employee identifier is required to update permissions.');
  const targetRole = normalizePrimaryRole(employee.role);
  if (targetRole === 'owner') {
    throw new Error('Admin accounts are strictly monitoring and configuration accounts and cannot hold operational POS or fulfillment permissions.');
  }
  if (actorId && (actorId === employee.id || actorId === employee.userId || actorId === employee.user_id)) {
    throw new Error('Self-assignment of operational permissions is blocked to prevent privilege escalation.');
  }

  const sanitized = sanitizePermissionsForRole(targetRole, nextPermissions);
  const currentMap = loadLocalEmployeePermissionsMap({ storage });
  const key = String(employee.id);
  const emailKey = employee.email ? String(employee.email).trim().toLowerCase() : '';
  const updatedMap = {
    ...currentMap,
    [key]: sanitized,
    ...(emailKey ? { [emailKey]: sanitized } : {})
  };

  let persistedToSupabase = false;
  if (supabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase.rpc('save_owner_station_settings', {
        p_key: EMPLOYEE_PERMISSIONS_SETTING_KEY,
        p_value: updatedMap
      });
      if (!error && data?.setting_key) {
        persistedToSupabase = true;
      }
    } catch {
      // Keep local update if DB migration / RPC is pending
    }
  }

  saveLocalEmployeePermissionsMap(updatedMap, { storage });

  try {
    await recordAuditEvent({
      category: 'Employees',
      action: 'update_employee_permissions',
      entityType: 'employee',
      entityId: key,
      description: `Updated operational permissions for ${employee.fullName || employee.name || employee.email || key} (${targetRole})`,
      actorName,
      actorRole: 'owner',
      details: { role: targetRole, permissions: sanitized }
    });
  } catch {
    // Non-blocking audit log
  }

  return { permissions: sanitized, persistedToSupabase };
}

export function resolveEmployeePermissions({ role, employeeId = '', userId = '', email = '', explicitPermissions = null, permissionsMap = null } = {}) {
  const normalized = normalizePrimaryRole(role);
  if (normalized === 'owner' || normalized === 'customer') {
    return { ...ADMIN_FORBIDDEN_OPERATIONS };
  }
  const map = permissionsMap || loadLocalEmployeePermissionsMap();
  const lookupKeys = [
    employeeId && String(employeeId),
    userId && String(userId),
    email && String(email).trim().toLowerCase()
  ].filter(Boolean);

  let stored = null;
  for (const key of lookupKeys) {
    if (map && map[key] && typeof map[key] === 'object') {
      stored = map[key];
      break;
    }
  }

  return sanitizePermissionsForRole(normalized, {
    ...(stored || {}),
    ...(explicitPermissions && typeof explicitPermissions === 'object' ? explicitPermissions : {})
  });
}

export function subscribeEmployeePermissions(onChange) {
  if (typeof window === 'undefined' || typeof onChange !== 'function') return () => {};
  const sync = () => onChange(loadLocalEmployeePermissionsMap());
  const onStorage = (e) => {
    if (!e || e.key === EMPLOYEE_PERMISSIONS_STORAGE_KEY) sync();
  };
  window.addEventListener(EMPLOYEE_PERMISSIONS_EVENT, sync);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(EMPLOYEE_PERMISSIONS_EVENT, sync);
    window.removeEventListener('storage', onStorage);
  };
}

export function isAdminMonitoringOnly(role) {
  return normalizePrimaryRole(role) === 'owner';
}

export function canOperatePos(role, permissions = null) {
  const normalized = normalizePrimaryRole(role);
  if (normalized === 'owner' || normalized === 'customer') return false;
  const effective = sanitizePermissionsForRole(normalized, permissions);
  return Boolean(effective.can_pos);
}

export function canVerifyManualPayments(role, permissions = null) {
  const normalized = normalizePrimaryRole(role);
  if (normalized === 'owner' || normalized === 'customer') return false;
  const effective = sanitizePermissionsForRole(normalized, permissions);
  return Boolean(effective.can_verify_payment);
}
