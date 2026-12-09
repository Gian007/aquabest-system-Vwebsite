// Standardized user-facing role labels and personalized greetings across all AquaBest portals.
// Keeps internal role identifiers ('owner' | 'manager' | 'staff' | 'customer') intact while
// presenting clean, consistent labels ("Admin", "Manager", "Staff", "Customer").

export function formatRoleLabel(role) {
  const clean = String(role || '').trim().toLowerCase();
  if (clean === 'owner' || clean === 'admin' || clean === 'super admin') return 'Admin';
  if (clean === 'manager') return 'Manager';
  if (clean === 'staff' || clean === 'delivery') return 'Staff';
  if (clean === 'customer') return 'Customer';
  return 'User';
}

export function getFirstName(fullName, fallback = '') {
  const raw = String(fullName || '').trim();
  if (!raw || raw.includes('@')) {
    const emailName = raw.split('@')[0]?.split(/[._-]+/)[0] || '';
    if (emailName) {
      return emailName.charAt(0).toUpperCase() + emailName.slice(1);
    }
    return fallback;
  }
  const ignored = new Set(['owner', 'admin', 'super', 'manager', 'staff', 'operations', 'aquabest']);
  const first = raw.split(/\s+/)[0] || '';
  if (!first || ignored.has(first.toLowerCase())) return fallback;
  return first;
}

export function buildWelcomeGreeting(fullName, role = '') {
  const fallback = formatRoleLabel(role);
  const firstName = getFirstName(fullName, fallback);
  return firstName ? `Welcome back, ${firstName}` : 'Welcome back';
}
