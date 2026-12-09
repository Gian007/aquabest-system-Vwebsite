// Uniform 6-digit display & generator utility for AquaBest entities
// Replaces long UUID strings (e.g. AB-58f49e35-4b23-4dc7-ae90-ed94b7d9472f) with clean,
// deterministic 6-digit codes while keeping existing short numeric IDs intact and preserving
// underlying database primary/foreign keys untouched.

const UUID_FRAGMENT_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const LONG_HEX_SUFFIX_RE = /^[0-9a-f]{8,}$/i;

// Deterministic FNV-1a 32-bit hash mapped into 100000..999999 (always 6 digits)
export function hashToSixDigits(input) {
  const str = String(input || '').trim().toLowerCase();
  if (!str) return '100000';
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const normalized = ((hash >>> 0) % 900000) + 100000;
  return String(normalized);
}

// Cryptographically random 6-digit numeric string in 100000..999999
export function generateSixDigitCode() {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return String((buf[0] % 900000) + 100000);
  }
  return String(100000 + Math.floor(Math.random() * 900000));
}

export function generateShortOrderId() {
  return `AB-${generateSixDigitCode()}`;
}

export function generateShortBottleId(existingIds = []) {
  const taken = new Set(
    (existingIds || []).map((item) =>
      String(typeof item === 'string' ? item : item?.id || '').trim().toUpperCase()
    )
  );
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const candidate = `AB-BTL-${generateSixDigitCode()}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `AB-BTL-${String(Date.now()).slice(-6)}`;
}

function isLongOrUuidToken(token) {
  const clean = String(token || '').trim();
  if (!clean) return false;
  if (UUID_FRAGMENT_RE.test(clean)) return true;
  if (clean.length > 8 && LONG_HEX_SUFFIX_RE.test(clean.replace(/-/g, ''))) return true;
  return false;
}

// Formats an Order ID / Order Number into a clean display ref (e.g. AB-411086).
// Long UUIDs become deterministic AB-XXXXXX; existing short numeric refs (e.g. AB-7701, AB-411086) remain intact.
export function formatShortOrderId(rawId) {
  const raw = String(rawId || '').trim();
  if (!raw) return '';
  const stripped = raw.replace(/^AB-/i, '').replace(/^DEMO-/i, '').trim();
  if (/^\d{3,6}$/.test(stripped)) {
    return /^AB-/i.test(raw) ? `AB-${stripped}` : raw;
  }
  if (isLongOrUuidToken(stripped) || UUID_FRAGMENT_RE.test(raw) || stripped.length > 10) {
    return `AB-${hashToSixDigits(stripped || raw)}`;
  }
  return raw;
}

// Formats a Receipt ID into a clean RCPT-XXXXXX string without exposing raw UUIDs.
export function formatShortReceiptId(rawOrderIdOrReceiptId) {
  const raw = String(rawOrderIdOrReceiptId || '').trim();
  if (!raw) return `RCPT-${generateSixDigitCode()}`;
  const withoutPrefix = raw
    .replace(/^RCPT-/i, '')
    .replace(/^AB-/i, '')
    .replace(/^DEMO-/i, '')
    .trim();
  if (/^\d{3,6}$/.test(withoutPrefix)) {
    return `RCPT-${withoutPrefix}`;
  }
  if (isLongOrUuidToken(withoutPrefix) || UUID_FRAGMENT_RE.test(raw) || withoutPrefix.length > 10) {
    return `RCPT-${hashToSixDigits(withoutPrefix || raw)}`;
  }
  return `RCPT-${withoutPrefix}`;
}

// Formats a Bottle ID into a clean AB-BTL-XXXXXX string without exposing raw UUIDs.
export function formatShortBottleId(rawBottleId) {
  const raw = String(rawBottleId || '').trim();
  if (!raw) return '';
  const withoutPrefix = raw.replace(/^AB-BTL-/i, '').replace(/^BTL-/i, '').trim();
  if (/^\d{3,6}$/.test(withoutPrefix)) {
    return /^AB-BTL-/i.test(raw) ? `AB-BTL-${withoutPrefix}` : raw;
  }
  if (isLongOrUuidToken(withoutPrefix) || UUID_FRAGMENT_RE.test(raw) || withoutPrefix.length > 10) {
    return `AB-BTL-${hashToSixDigits(withoutPrefix || raw)}`;
  }
  return raw;
}

// General entity ID formatter for Audit Logs / Trips / Expenses / Loans
export function formatShortEntityId(rawId, fallbackPrefix = '') {
  const raw = String(rawId || '').trim();
  if (!raw) return '';
  if (/^AB-BTL-/i.test(raw)) return formatShortBottleId(raw);
  if (/^RCPT-/i.test(raw)) return formatShortReceiptId(raw);
  if (/^AB-/i.test(raw)) return formatShortOrderId(raw);
  if (isLongOrUuidToken(raw)) {
    const code = hashToSixDigits(raw);
    return fallbackPrefix ? `${fallbackPrefix}-${code}` : code;
  }
  return raw;
}
