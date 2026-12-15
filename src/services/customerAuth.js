import { authFeedback, isAccountExistenceResponse } from './authFeedback.js';
import { supabase, supabaseConfigured } from './supabaseClient.js';

export const CUSTOMER_ACCOUNTS_STORAGE_KEY = 'aquabest-customer-accounts-v1';
export const CUSTOMER_SESSION_STORAGE_KEY = 'aquabest-customer-session-v1';

export const normalizeEmail = (value) => String(value ?? '').trim().toLowerCase();
export const isValidEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalizeEmail(value));

export function isDemoCustomerMode() {
  const env = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {};
  return !supabaseConfigured && env.MODE === 'demo' && env.VITE_DATA_MODE === 'demo';
}

export const DEMO_CUSTOMER_PROFILE = Object.freeze({
  id: 'demo-customer-001',
  customerRecordId: 'CUST-DEMO-MARIA',
  firstName: 'Maria Clara',
  lastName: 'Santos',
  suffix: '',
  fullName: 'Maria Clara Santos',
  email: 'demo.customer@aquabest.local',
  phone: '09171234567',
  gallonLabel: 'T9-508',
  address: {
    locationType: 'milan',
    tower: 'Tower 9',
    floorNo: '5F',
    unitNo: '508',
    businessName: '',
    buildingArea: '',
    deliveryInstructions: 'Leave with lobby concierge if unavailable',
    street: 'Milan Residenze Tower 9, Floor 5F, Unit 508',
    barangay: 'Fairview',
    city: 'Quezon City',
    landmark: 'Near Main Gate',
    latitude: 14.733611,
    longitude: 121.059806
  },
  emailVerified: true,
  verifiedAt: '2026-12-01T08:00:00.000Z'
});

function requireSupabaseEmailAuth(forceLocal) {
  if (forceLocal || isDemoCustomerMode()) return;
  if (!supabaseConfigured || !supabase) {
    throw new Error('Account registration is unavailable on this site right now. Please try again later or contact the system administrator.');
  }
}

// Accepts 09XXXXXXXXX, +639XXXXXXXXX, or 639XXXXXXXXX (with spaces/dashes); stores normalized 09XXXXXXXXX.
export function normalizePhonePH(input) {
  const digits = String(input ?? '').replace(/[\s()-]/g, '');
  if (/^09\d{9}$/.test(digits)) return digits;
  if (/^\+639\d{9}$/.test(digits)) return '0' + digits.slice(3);
  if (/^639\d{9}$/.test(digits)) return '0' + digits.slice(2);
  return null;
}

// Extracts strictly up to 9 digits following +639 / 639 / 09 (prevents duplicated prefixes on type/paste).
export function extractPHMobileSuffix(input) {
  let digits = String(input ?? '').replace(/\D/g, '');
  if (digits.startsWith('639')) {
    digits = digits.slice(3);
  } else if (digits.startsWith('09')) {
    digits = digits.slice(2);
  } else if (digits.startsWith('63') && digits.length > 9) {
    digits = digits.slice(2);
    if (digits.startsWith('9')) digits = digits.slice(1);
  } else if (digits.startsWith('0') && digits.length >= 10) {
    digits = digits.slice(1);
    if (digits.startsWith('9')) digits = digits.slice(1);
  } else if (digits.startsWith('9') && digits.length === 10) {
    digits = digits.slice(1);
  }
  return digits.slice(0, 9);
}

// Formats a valid Philippine mobile number cleanly into standard E.164 `+639XXXXXXXXX`.
export function formatPhoneE164PH(input) {
  const suffix = extractPHMobileSuffix(input);
  return suffix.length === 9 ? `+639${suffix}` : null;
}

export function validatePasswordStrength(password) {
  const raw = String(password ?? '');
  const errors = [];
  if (raw.length < 8) errors.push('At least 8 characters');
  if (!/[A-Za-z]/.test(raw)) errors.push('At least one letter');
  if (!/\d/.test(raw)) errors.push('At least one number');
  const hasUpper = /[A-Z]/.test(raw);
  const hasSymbol = /[^A-Za-z0-9]/.test(raw);
  const score = Math.min(4, (raw.length >= 8 ? 1 : 0) + (/[A-Za-z]/.test(raw) && /\d/.test(raw) ? 1 : 0) + (hasUpper ? 1 : 0) + (hasSymbol || raw.length >= 12 ? 1 : 0));
  const label = score >= 4 ? 'Strong' : score === 3 ? 'Good' : score === 2 ? 'Fair' : 'Weak';
  return { valid: errors.length === 0, errors, score, label };
}

function getStorage(customStorage) {
  if (customStorage !== undefined) return customStorage;
  return typeof window !== 'undefined' ? window.localStorage : null;
}

function simpleHash(email, password) {
  const input = `${normalizeEmail(email)}::aquabest-v1::${String(password)}`;
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `h1_${(hash >>> 0).toString(16)}`;
}

function generateSixDigitCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

const LEGACY_DEMO_EMAIL = 'liza.navarro@aquabest.demo';

function toPublicProfile(account) {
  if (!account) return null;
  const lat = Number(account.address?.latitude);
  const lng = Number(account.address?.longitude);
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng) && (Math.abs(lat) > 0.0001 || Math.abs(lng) > 0.0001);
  return {
    id: account.id,
    customerRecordId: account.customerRecordId || account.id,
    fullName: account.fullName,
    firstName: account.firstName || '',
    lastName: account.lastName || '',
    suffix: account.suffix || '',
    email: account.email,
    phone: account.phone,
    gallonLabel: account.gallonLabel || '',
    address: {
      locationType: account.address?.locationType || 'other',
      tower: account.address?.tower || '',
      floorNo: account.address?.floorNo || '',
      unitNo: account.address?.unitNo || '',
      businessName: account.address?.businessName || '',
      buildingArea: account.address?.buildingArea || '',
      deliveryInstructions: account.address?.deliveryInstructions || '',
      street: account.address?.street || '',
      barangay: account.address?.barangay || 'Fairview',
      city: account.address?.city || 'Quezon City',
      landmark: account.address?.landmark || '',
      latitude: hasCoords ? Number(lat.toFixed(6)) : null,
      longitude: hasCoords ? Number(lng.toFixed(6)) : null
    },
    emailVerified: Boolean(account.emailVerified),
    verifiedAt: account.verifiedAt || null
  };
}

function readLocalAccounts(customStorage) {
  const storage = getStorage(customStorage);
  if (!storage || typeof storage.getItem !== 'function') return [];
  try {
    const raw = storage.getItem(CUSTOMER_ACCOUNTS_STORAGE_KEY);
    if (!raw) {
      storage.setItem(CUSTOMER_ACCOUNTS_STORAGE_KEY, '[]');
      return [];
    }
    const parsed = JSON.parse(raw);
    const originalCount = Array.isArray(parsed) ? parsed.length : 0;
    const accounts = Array.isArray(parsed)
      ? parsed.filter((account) => normalizeEmail(account?.email) !== LEGACY_DEMO_EMAIL)
      : [];
    if (accounts.length !== originalCount) storage.setItem(CUSTOMER_ACCOUNTS_STORAGE_KEY, JSON.stringify(accounts));
    return accounts;
  } catch {
    return [];
  }
}

function writeLocalAccounts(accounts, customStorage) {
  const storage = getStorage(customStorage);
  if (!storage || typeof storage.setItem !== 'function') return;
  try {
    storage.setItem(CUSTOMER_ACCOUNTS_STORAGE_KEY, JSON.stringify(accounts));
  } catch {
    // Ignore quota errors
  }
}

function writeLocalSession(profile, customStorage) {
  const storage = getStorage(customStorage);
  if (!storage || typeof storage.setItem !== 'function') return;
  try {
    if (!profile) storage.removeItem(CUSTOMER_SESSION_STORAGE_KEY);
    else storage.setItem(CUSTOMER_SESSION_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage errors
  }
}

function readLocalSession(customStorage) {
  const storage = getStorage(customStorage);
  if (!storage || typeof storage.getItem !== 'function') return null;
  try {
    const raw = storage.getItem(CUSTOMER_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.email) return null;
    // Reconcile latest verification state from local demo accounts list only when not a Supabase UUID user
    if (!supabaseConfigured) {
      const accounts = readLocalAccounts(customStorage);
      const live = accounts.find((a) => normalizeEmail(a.email) === normalizeEmail(parsed.email));
      return live ? toPublicProfile(live) : parsed;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function syncSupabaseCustomerProfile(user, fallbackProfile) {
  if (!supabase || !user?.id) return fallbackProfile;
  try {
    const { data: existing, error: readErr } = await supabase
      .from('customers')
      .select('id, email, phone, first_name, last_name, suffix')
      .eq('auth_user_id', user.id)
      .maybeSingle();

    if (readErr) return fallbackProfile;

    let customerRecordId = existing?.id || null;
    if (!customerRecordId) {
      const insertPayload = {
        auth_user_id: user.id,
        first_name: fallbackProfile.firstName || null,
        last_name: fallbackProfile.lastName || null,
        suffix: fallbackProfile.suffix || null,
        email: fallbackProfile.email,
        phone: fallbackProfile.phone || null
      };
      const { data: created } = await supabase
        .from('customers')
        .insert(insertPayload)
        .select('id')
        .maybeSingle();
      if (created?.id) {
        customerRecordId = created.id;
        if (fallbackProfile.address?.street && user.email_confirmed_at) {
          await supabase.rpc('save_default_customer_address', {
            p_address: { ...fallbackProfile.address, gallonLabel: fallbackProfile.gallonLabel }
          });
        }
      }
    } else {
      const missingNameParts = {
        ...(!existing.first_name && fallbackProfile.firstName ? { first_name: fallbackProfile.firstName } : {}),
        ...(!existing.last_name && fallbackProfile.lastName ? { last_name: fallbackProfile.lastName } : {}),
        ...(!existing.suffix && fallbackProfile.suffix ? { suffix: fallbackProfile.suffix } : {})
      };
      if (Object.keys(missingNameParts).length) {
        await supabase.from('customers').update(missingNameParts).eq('id', existing.id);
      }
    }

    const { data: savedAddress } = customerRecordId
      ? await supabase.from('customer_addresses').select('*').eq('customer_id', customerRecordId)
        .eq('is_default', true).order('created_at').order('id').limit(1).maybeSingle()
      : {};
    return {
      ...fallbackProfile,
      ...(savedAddress ? { gallonLabel: savedAddress.gallon_label || '', address: {
        street: savedAddress.street, barangay: savedAddress.barangay, city: savedAddress.city,
        landmark: savedAddress.landmark, latitude: savedAddress.latitude, longitude: savedAddress.longitude,
        locationType: savedAddress.location_type || 'other', tower: savedAddress.tower || '',
        floorNo: savedAddress.floor_no || '', unitNo: savedAddress.unit_no || '',
        businessName: savedAddress.business_name || '', buildingArea: savedAddress.building_area || '',
        deliveryInstructions: savedAddress.delivery_instructions || ''
      } } : {}),
      firstName: existing?.first_name || fallbackProfile.firstName || '',
      lastName: existing?.last_name || fallbackProfile.lastName || '',
      suffix: existing?.suffix || fallbackProfile.suffix || '',
      phone: existing?.phone || fallbackProfile.phone || '',
      fullName: [
        existing?.first_name || fallbackProfile.firstName,
        existing?.last_name || fallbackProfile.lastName,
        existing?.suffix || fallbackProfile.suffix
      ].filter(Boolean).join(' '),
      ...(customerRecordId ? { customerRecordId } : {})
    };
  } catch {
    return fallbackProfile;
  }
}

export async function signUpCustomer(
  { firstName, lastName, suffix = '', fullName, phone, email, password, confirmPassword, address, gallonLabel = '' },
  { storage, forceLocal = false } = {}
) {
  const legacyNameParts = String(fullName ?? '').trim().split(/\s+/).filter(Boolean);
  const cleanFirstName = String(firstName ?? '').trim() || legacyNameParts[0] || '';
  const cleanLastName = String(lastName ?? '').trim() || legacyNameParts.slice(1).join(' ');
  const cleanSuffix = String(suffix ?? '').trim();
  const cleanName = [cleanFirstName, cleanLastName, cleanSuffix].filter(Boolean).join(' ');
  const cleanEmail = normalizeEmail(email);
  const cleanPhone = normalizePhonePH(phone);
  const cleanStreet = String(address?.street ?? '').trim();
  const cleanBarangay = String(address?.barangay ?? '').trim();
  const cleanCity = String(address?.city ?? 'Quezon City').trim() || 'Quezon City';
  const cleanLandmark = String(address?.landmark ?? '').trim();
  const cleanLabel = String(gallonLabel ?? '').trim();
  const latNum = Number(address?.latitude);
  const lngNum = Number(address?.longitude);
  const hasCoords = Number.isFinite(latNum) && Number.isFinite(lngNum) && (Math.abs(latNum) > 0.0001 || Math.abs(lngNum) > 0.0001);
  const cleanAddress = {
    locationType: String(address?.locationType ?? 'other').trim() || 'other',
    tower: String(address?.tower ?? '').trim(),
    floorNo: String(address?.floorNo ?? '').trim(),
    unitNo: String(address?.unitNo ?? '').trim(),
    businessName: String(address?.businessName ?? '').trim(),
    buildingArea: String(address?.buildingArea ?? '').trim(),
    deliveryInstructions: String(address?.deliveryInstructions ?? '').trim(),
    street: cleanStreet,
    barangay: cleanBarangay,
    city: cleanCity,
    landmark: cleanLandmark,
    latitude: hasCoords ? Number(latNum.toFixed(6)) : null,
    longitude: hasCoords ? Number(lngNum.toFixed(6)) : null
  };

  if (cleanFirstName.length < 1 || cleanLastName.length < 1) throw new Error('Enter both your first and last name.');
  if (!cleanPhone) throw new Error('Enter a valid Philippine mobile number (09XXXXXXXXX or +639XXXXXXXXX).');
  if (!isValidEmail(cleanEmail)) throw new Error('Enter a valid email address.');
  const strength = validatePasswordStrength(password);
  if (!strength.valid) throw new Error(`Password requirements: ${strength.errors.join(', ')}.`);
  if (password !== confirmPassword) throw new Error('Passwords do not match.');
  if (!cleanStreet || !cleanBarangay) throw new Error('Enter your default delivery street/unit and barangay.');

  requireSupabaseEmailAuth(forceLocal);

  if (supabaseConfigured && supabase && !forceLocal) {
    const { data, error } = await supabase.auth.signUp({
      email: cleanEmail,
      password,
      options: {
        data: {
          role: 'customer',
          first_name: cleanFirstName,
          last_name: cleanLastName,
          suffix: cleanSuffix || null,
          phone: cleanPhone,
          gallon_label: cleanLabel,
          address: cleanAddress
        }
      }
    });
    if (error) {
      if (isAccountExistenceResponse(error)) {
        throw new Error('An account with this email already exists. Please sign in instead.');
      }
      throw new Error(authFeedback(error, 'signup'));
    }
    if (Array.isArray(data?.user?.identities) && data.user.identities.length === 0) {
      throw new Error('An account with this email already exists. Please sign in instead.');
    }
    // Keep the same public verification flow for duplicate and new addresses.
    if (!data?.session) {
      return { customer: { email: cleanEmail }, requiresVerification: true, mode: 'supabase' };
    }
    const verified = Boolean(data.user?.email_confirmed_at);
    let profile = {
      id: data.user?.id || `cust-${Date.now()}`,
      fullName: cleanName,
      firstName: cleanFirstName,
      lastName: cleanLastName,
      suffix: cleanSuffix,
      email: cleanEmail,
      phone: cleanPhone,
      gallonLabel: cleanLabel,
      address: cleanAddress,
      emailVerified: verified,
      verifiedAt: data.user?.email_confirmed_at || null
    };
    if (data.session && data.user) {
      profile = await syncSupabaseCustomerProfile(data.user, profile);
    }
    writeLocalSession(profile, storage);
    return { customer: profile, requiresVerification: !verified, mode: 'supabase' };
  }

  const accounts = readLocalAccounts(storage);
  if (accounts.some((a) => normalizeEmail(a.email) === cleanEmail)) {
    throw new Error('An account with this email already exists. Please sign in instead.');
  }

  const code = generateSixDigitCode();
  const newAccount = {
    id: `CUST-${String(Date.now()).slice(-6)}`,
    fullName: cleanName,
    firstName: cleanFirstName,
    lastName: cleanLastName,
    suffix: cleanSuffix,
    email: cleanEmail,
    phone: cleanPhone,
    gallonLabel: cleanLabel,
    address: cleanAddress,
    passwordHash: simpleHash(cleanEmail, password),
    emailVerified: false,
    verifiedAt: null,
    verificationCode: code,
    verificationSentAt: new Date().toISOString(),
    createdAt: new Date().toISOString()
  };

  writeLocalAccounts([newAccount, ...accounts], storage);
  const profile = toPublicProfile(newAccount);
  writeLocalSession(profile, storage);
  return {
    customer: profile,
    requiresVerification: true,
    localVerificationCode: code,
    mode: 'local'
  };
}

export async function signInCustomer({ email, password }, { storage, forceLocal = false } = {}) {
  const cleanEmail = normalizeEmail(email);
  if (!isValidEmail(cleanEmail)) throw new Error('Enter a valid email address.');
  if (!password) throw new Error('Enter your password.');

  requireSupabaseEmailAuth(forceLocal);
  if (supabaseConfigured && supabase && !forceLocal) {
    const { data, error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
    if (error) throw new Error(authFeedback(error, 'signin'));
    const authRole = String(data.user?.user_metadata?.role || '').trim().toLowerCase();
    const employeeRoles = new Set(['owner', 'admin', 'manager', 'staff', 'delivery']);
    if (employeeRoles.has(authRole)) {
      writeLocalSession(null, storage);
      await supabase.auth.signOut().catch(() => {});
      throw new Error('This is an AquaBest employee account. Sign in through the Station Staff / Business Portal.');
    }
    const { data: accountProfile, error: profileError } = await supabase.rpc('get_my_account_profile');
    if (profileError) {
      writeLocalSession(null, storage);
      await supabase.auth.signOut().catch(() => {});
      throw new Error('We could not verify this as a customer account. Please try again or use the correct employee portal.');
    }
    if (String(accountProfile?.role || '').trim().toLowerCase() !== 'customer') {
      writeLocalSession(null, storage);
      await supabase.auth.signOut().catch(() => {});
      if (employeeRoles.has(String(accountProfile?.role || '').trim().toLowerCase())) {
        throw new Error('This is an AquaBest employee account. Sign in through the Station Staff / Business Portal.');
      }
      throw new Error('No active customer account is linked to this login. Create a customer account or contact the station administrator.');
    }
    const meta = data.user?.user_metadata || {};
    let profile = {
      id: data.user.id,
      fullName: [meta.first_name, meta.last_name, meta.suffix].filter(Boolean).join(' ') || cleanEmail.split('@')[0],
      firstName: meta.first_name || '',
      lastName: meta.last_name || '',
      suffix: meta.suffix || '',
      email: data.user.email,
      phone: meta.phone || '',
      gallonLabel: meta.gallon_label || '',
      address: meta.address || { street: '', barangay: 'Fairview', city: 'Quezon City', landmark: '' },
      emailVerified: Boolean(data.user.email_confirmed_at),
      verifiedAt: data.user.email_confirmed_at || null
    };
    profile = await syncSupabaseCustomerProfile(data.user, profile);
    writeLocalSession(profile, storage);
    return { customer: profile, requiresVerification: !profile.emailVerified, mode: 'supabase' };
  }

  const accounts = readLocalAccounts(storage);
  let found = accounts.find((a) => normalizeEmail(a.email) === cleanEmail);
  if (!found && isDemoCustomerMode() && cleanEmail === normalizeEmail(DEMO_CUSTOMER_PROFILE.email) && password === 'Demo1234!') {
    const profile = loginDemoCustomer({ storage });
    return { customer: profile, requiresVerification: false, localVerificationCode: null, mode: 'local' };
  }
  if (!found || found.passwordHash !== simpleHash(cleanEmail, password)) {
    throw new Error('Invalid email or password');
  }

  const profile = toPublicProfile(found);
  writeLocalSession(profile, storage);
  return {
    customer: profile,
    requiresVerification: !found.emailVerified,
    localVerificationCode: found.emailVerified ? null : found.verificationCode,
    mode: 'local'
  };
}

export async function verifyCustomerEmail({ email, code }, { storage, forceLocal = false } = {}) {
  const cleanEmail = normalizeEmail(email);
  const cleanCode = String(code ?? '').trim();
  if (!isValidEmail(cleanEmail)) throw new Error('Enter a valid email address.');
  if (!/^\d{6}$/.test(cleanCode)) throw new Error('Enter the 6-digit verification code sent to your email.');

  requireSupabaseEmailAuth(forceLocal);

  if (supabaseConfigured && supabase && !forceLocal) {
    const { data, error } = await supabase.auth.verifyOtp({ email: cleanEmail, token: cleanCode, type: 'signup' });
    if (error) throw new Error(authFeedback(error, 'verify'));
    const sessionProfile = readLocalSession(storage);
    const current = sessionProfile?.id === data.user?.id ? sessionProfile : null;
    const metadata = data.user?.user_metadata || {};
    let verifiedProfile = {
      ...(current || {
        id: data.user?.id,
        email: cleanEmail,
        fullName: cleanEmail.split('@')[0],
        firstName: data.user?.user_metadata?.first_name || '',
        lastName: data.user?.user_metadata?.last_name || '',
        suffix: data.user?.user_metadata?.suffix || '',
        phone: metadata.phone || '',
        gallonLabel: metadata.gallon_label || '',
        address: metadata.address || { street: '', barangay: 'Fairview', city: 'Quezon City', landmark: '' }
      }),
      emailVerified: true,
      verifiedAt: new Date().toISOString()
    };
    if (data.user) {
      verifiedProfile = await syncSupabaseCustomerProfile(data.user, verifiedProfile);
    }
    writeLocalSession(verifiedProfile, storage);
    return { customer: verifiedProfile, mode: 'supabase' };
  }

  const accounts = readLocalAccounts(storage);
  const idx = accounts.findIndex((a) => normalizeEmail(a.email) === cleanEmail);
  if (idx < 0) throw new Error('Account not found. Please sign up first.');
  const target = accounts[idx];
  if (target.emailVerified) {
    const profile = toPublicProfile(target);
    writeLocalSession(profile, storage);
    return { customer: profile, mode: 'local' };
  }
  if (target.verificationCode !== cleanCode) {
    throw new Error('Verification code does not match. Check the code or tap Resend Verification Email.');
  }

  const updated = {
    ...target,
    emailVerified: true,
    verifiedAt: new Date().toISOString(),
    verificationCode: null
  };
  const nextAccounts = accounts.map((a, i) => (i === idx ? updated : a));
  writeLocalAccounts(nextAccounts, storage);
  const profile = toPublicProfile(updated);
  writeLocalSession(profile, storage);
  return { customer: profile, mode: 'local' };
}

export async function resendVerificationEmail(email, { storage, forceLocal = false } = {}) {
  const cleanEmail = normalizeEmail(email);
  if (!isValidEmail(cleanEmail)) throw new Error('Enter a valid email address.');

  requireSupabaseEmailAuth(forceLocal);

  if (supabaseConfigured && supabase && !forceLocal) {
    const { error } = await supabase.auth.resend({ type: 'signup', email: cleanEmail });
    if (error && !isAccountExistenceResponse(error)) throw new Error(authFeedback(error, 'resend'));
    return { sent: true, mode: 'supabase', sentAt: new Date().toISOString() };
  }

  const accounts = readLocalAccounts(storage);
  const idx = accounts.findIndex((a) => normalizeEmail(a.email) === cleanEmail);
  if (idx < 0) throw new Error('Account not found for that email address.');
  const nextCode = generateSixDigitCode();
  const nextAccounts = accounts.map((a, i) =>
    i === idx ? { ...a, verificationCode: nextCode, verificationSentAt: new Date().toISOString() } : a
  );
  writeLocalAccounts(nextAccounts, storage);
  return {
    sent: true,
    localVerificationCode: nextCode,
    mode: 'local',
    sentAt: new Date().toISOString()
  };
}

export function loginDemoCustomer({ storage } = {}) {
  if (!isDemoCustomerMode()) {
    throw new Error('Demo customer sign-in is only available in local demo mode.');
  }
  const accounts = readLocalAccounts(storage);
  let existing = accounts.find((a) => normalizeEmail(a.email) === normalizeEmail(DEMO_CUSTOMER_PROFILE.email));
  if (!existing) {
    existing = {
      ...DEMO_CUSTOMER_PROFILE,
      passwordHash: simpleHash(DEMO_CUSTOMER_PROFILE.email, 'Demo1234!'),
      verificationCode: null,
      createdAt: DEMO_CUSTOMER_PROFILE.verifiedAt
    };
    writeLocalAccounts([existing, ...accounts], storage);
  }
  const profile = toPublicProfile(existing);
  writeLocalSession(profile, storage);
  return profile;
}

export function getCustomerSession({ storage } = {}) {
  return readLocalSession(storage);
}

export function clearCustomerSession({ storage } = {}) {
  writeLocalSession(null, storage);
}

export async function signOutCustomer({ storage } = {}) {
  if (supabaseConfigured && supabase) {
    try {
      await supabase.auth.signOut();
    } catch {
      // Ignore network failure during logout
    }
  }
  writeLocalSession(null, storage);
}

export function canCustomerPlaceOrder(customer) {
  return Boolean(customer && customer.email && customer.emailVerified === true);
}

export async function updateCustomerAddress(
  customer,
  {
    locationType = 'other',
    tower = '',
    floorNo = '',
    unitNo = '',
    businessName = '',
    buildingArea = '',
    deliveryInstructions = '',
    street,
    barangay,
    city = 'Quezon City',
    landmark = '',
    gallonLabel = '',
    latitude = null,
    longitude = null
  } = {},
  { storage, forceLocal = false } = {}
) {
  if (!customer || !customer.email) throw new Error('Sign in to update your saved address.');
  const cleanStreet = String(street ?? '').trim();
  const cleanBarangay = String(barangay ?? '').trim();
  const cleanCity = String(city ?? 'Quezon City').trim() || 'Quezon City';
  const cleanLandmark = String(landmark ?? '').trim();
  const cleanLabel = String(gallonLabel ?? customer.gallonLabel ?? '').trim();
  if (!cleanStreet || !cleanBarangay) {
    throw new Error('Enter both your house/unit street address and barangay.');
  }
  const latNum = Number(latitude);
  const lngNum = Number(longitude);
  const hasCoords = Number.isFinite(latNum) && Number.isFinite(lngNum) && (Math.abs(latNum) > 0.0001 || Math.abs(lngNum) > 0.0001);
  const nextAddress = {
    locationType: String(locationType || 'other').trim() || 'other',
    tower: String(tower || '').trim(),
    floorNo: String(floorNo || '').trim(),
    unitNo: String(unitNo || '').trim(),
    businessName: String(businessName || '').trim(),
    buildingArea: String(buildingArea || '').trim(),
    deliveryInstructions: String(deliveryInstructions || '').trim(),
    street: cleanStreet,
    barangay: cleanBarangay,
    city: cleanCity,
    landmark: cleanLandmark,
    latitude: hasCoords ? Number(latNum.toFixed(6)) : null,
    longitude: hasCoords ? Number(lngNum.toFixed(6)) : null
  };

  const nextProfile = toPublicProfile({
    ...customer,
    gallonLabel: cleanLabel,
    address: nextAddress
  });

  if (supabaseConfigured && supabase && !forceLocal) {
    const { data, error } = await supabase.rpc('save_default_customer_address', {
      p_address: { ...nextAddress, gallonLabel: cleanLabel }
    });
    if (error || !data?.id) throw new Error(error?.message || 'The server did not acknowledge the saved address.');
  } else {
    const accounts = readLocalAccounts(storage);
    const nextAccounts = accounts.map((a) =>
      normalizeEmail(a.email) === normalizeEmail(customer.email)
        ? { ...a, gallonLabel: cleanLabel, address: nextAddress }
        : a
    );
    writeLocalAccounts(nextAccounts, storage);
  }

  writeLocalSession(nextProfile, storage);
  return nextProfile;
}

export async function updateCustomerProfile(
  customer,
  { firstName, lastName, suffix = '', phone } = {},
  { storage, forceLocal = false } = {}
) {
  if (!customer?.email) throw new Error('Sign in to update your account.');
  const cleanFirstName = String(firstName ?? '').trim();
  const cleanLastName = String(lastName ?? '').trim();
  const cleanSuffix = String(suffix ?? '').trim();
  const cleanPhone = normalizePhonePH(phone);
  if (!cleanFirstName || !cleanLastName) throw new Error('Enter your first and last name.');
  if (!cleanPhone) throw new Error('Enter a valid Philippine mobile number.');

  let id = customer.customerRecordId || null;
  if (supabaseConfigured && supabase && !forceLocal) {
    const { data: userResult, error: userError } = await supabase.auth.getUser();
    if (userError || !userResult?.user?.id) throw new Error('Sign in again before updating your account.');
    const { data, error } = await supabase.rpc('save_my_account_details', {
      p_name: null, p_first: cleanFirstName, p_last: cleanLastName, p_suffix: cleanSuffix, p_phone: cleanPhone
    });
    if (error) throw new Error('Could not save your profile details. Check your connection or sign in again and retry.');
    if (!data?.account_id || data.role !== 'customer') throw new Error('Your customer profile was not found.');
    id = data.account_id;
  } else {
    const accounts = readLocalAccounts(storage);
    const index = accounts.findIndex((account) => normalizeEmail(account.email) === normalizeEmail(customer.email));
    if (index < 0) throw new Error('Your account was not found in this browser.');
    const nextAccounts = accounts.map((account, accountIndex) => accountIndex === index
      ? { ...account, firstName: cleanFirstName, lastName: cleanLastName, suffix: cleanSuffix, fullName: [cleanFirstName, cleanLastName, cleanSuffix].filter(Boolean).join(' '), phone: cleanPhone }
      : account);
    writeLocalAccounts(nextAccounts, storage);
  }

  const updated = {
    ...customer,
    id: customer.id,
    customerRecordId: id || customer.customerRecordId,
    firstName: cleanFirstName,
    lastName: cleanLastName,
    suffix: cleanSuffix,
    fullName: [cleanFirstName, cleanLastName, cleanSuffix].filter(Boolean).join(' '),
    phone: cleanPhone
  };
  writeLocalSession(updated, storage);
  return updated;
}

export async function requestCustomerPasswordReset(email, { forceLocal = false } = {}) {
  const cleanEmail = normalizeEmail(email);
  if (!isValidEmail(cleanEmail)) throw new Error('Enter a valid email address.');

  requireSupabaseEmailAuth(forceLocal);
  if (supabaseConfigured && supabase && !forceLocal) {
    const redirectTo =
      typeof window !== 'undefined'
        ? `${window.location.origin}${window.location.pathname || '/'}?recovery=1`
        : undefined;
    const { error } = await supabase.auth.resetPasswordForEmail(
      cleanEmail,
      redirectTo ? { redirectTo } : undefined
    );
    if (error && !isAccountExistenceResponse(error)) throw new Error(authFeedback(error, 'recovery'));
    return { sent: true, email: cleanEmail, mode: 'supabase' };
  }

  return { sent: true, email: cleanEmail, mode: 'local' };
}

export async function completeCustomerPasswordRecovery(newPassword, { email = '', storage, forceLocal = false } = {}) {
  const strength = validatePasswordStrength(newPassword);
  if (!strength.valid) throw new Error(`Password requirements: ${strength.errors.join(', ')}.`);

  requireSupabaseEmailAuth(forceLocal);
  if (supabaseConfigured && supabase && !forceLocal) {
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) {
      throw new Error(authFeedback(error, 'reset'));
    }
    const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' });
    writeLocalSession(null, storage);
    return { updated: true, mode: 'supabase', recoverySessionClosed: !signOutError };
  }

  const cleanEmail = normalizeEmail(email);
  const accounts = readLocalAccounts(storage);
  const idx = accounts.findIndex((a) => normalizeEmail(a.email) === cleanEmail);
  if (idx < 0) throw new Error('Account not found for that email address.');
  const next = accounts.map((a, i) => (i === idx ? { ...a, passwordHash: simpleHash(cleanEmail, newPassword) } : a));
  writeLocalAccounts(next, storage);
  return { updated: true, mode: 'local' };
}
