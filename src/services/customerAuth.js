import { formatSupabaseError, supabase, supabaseConfigured } from './supabaseClient.js';

export const CUSTOMER_ACCOUNTS_STORAGE_KEY = 'aquabest-customer-accounts-v1';
export const CUSTOMER_SESSION_STORAGE_KEY = 'aquabest-customer-session-v1';

export const normalizeEmail = (value) => String(value ?? '').trim().toLowerCase();
export const isValidEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalizeEmail(value));

function requireSupabaseEmailAuth(forceLocal) {
  if (forceLocal) return;
  if (!supabaseConfigured || !supabase) {
    throw new Error('Email verification is unavailable because Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY, then rebuild the app.');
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

function friendlyError(error, context = 'auth') {
  const msg = String(error?.message || '').toLowerCase();
  // Never hide API key, CORS, network, or server configuration errors behind generic auth copy
  if (msg.includes('api key') || msg.includes('apikey') || msg.includes('failed to fetch') || msg.includes('network')) {
    return formatSupabaseError(error, `supabase:${context}`);
  }
  if (error?.status === 429 || msg.includes('rate limit') || msg.includes('over_email_send_rate_limit')) {
    return `Too many requests (${error?.message || 'rate limited'}). Please wait a minute and try again.`;
  }
  if (
    msg.includes('invalid login') ||
    msg.includes('invalid credentials') ||
    (context === 'signin' && Number(error?.status || error?.statusCode || 0) === 400)
  ) {
    return 'Invalid email or password';
  }
  if (msg.includes('email not confirmed')) {
    return 'Your email address is not verified yet. Check your inbox or resend your verification email.';
  }
  if (msg.includes('already registered') || msg.includes('already exists')) {
    return 'An account with this email already exists. Please sign in instead.';
  }
  if (context === 'verify' && (msg.includes('expired') || msg.includes('otp') || msg.includes('token'))) {
    return `That verification code is invalid or expired (${error?.message || 'invalid token'}). Request a new one.`;
  }
  return formatSupabaseError(error, `supabase:${context}`);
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
        if (fallbackProfile.address?.street) {
          const addrPayload = {
            customer_id: customerRecordId,
            label: 'Home',
            street: fallbackProfile.address.street,
            barangay: fallbackProfile.address.barangay || 'Fairview',
            city: fallbackProfile.address.city || 'Quezon City',
            landmark: fallbackProfile.address.landmark || '',
            ...(fallbackProfile.address.latitude != null && fallbackProfile.address.longitude != null
              ? {
                  latitude: fallbackProfile.address.latitude,
                  longitude: fallbackProfile.address.longitude
                }
              : {}),
            is_default: true
          };
          const { error: addrErr } = await supabase.from('customer_addresses').insert(addrPayload);
          if (addrErr && /latitude|longitude|column/i.test(String(addrErr.message || ''))) {
            const { latitude: _lat, longitude: _lng, ...legacyAddr } = addrPayload;
            await supabase.from('customer_addresses').insert(legacyAddr);
          }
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

    return {
      ...fallbackProfile,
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
    if (error) throw new Error(friendlyError(error, 'signup'));
    // With email confirmation enabled, Supabase may return an obfuscated user
    // rather than an error for an address that is already registered.
    if (Array.isArray(data.user?.identities) && data.user.identities.length === 0) {
      throw new Error('An account with this email is already registered. Sign in instead.');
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

  if (supabaseConfigured && supabase && !forceLocal) {
    const { data, error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
    if (error) throw new Error(friendlyError(error, 'signin'));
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
  const found = accounts.find((a) => normalizeEmail(a.email) === cleanEmail);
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
    if (error) throw new Error(friendlyError(error, 'verify'));
    const current = readLocalSession(storage);
    let verifiedProfile = {
      ...(current || {
        id: data.user?.id,
        email: cleanEmail,
        fullName: cleanEmail.split('@')[0],
        firstName: data.user?.user_metadata?.first_name || '',
        lastName: data.user?.user_metadata?.last_name || '',
        suffix: data.user?.user_metadata?.suffix || '',
        phone: '',
        address: { street: '', barangay: 'Fairview', city: 'Quezon City', landmark: '' }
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
    if (error) throw new Error(friendlyError(error, 'resend'));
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

export function getCustomerSession({ storage } = {}) {
  return readLocalSession(storage);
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
    try {
      await supabase.auth.updateUser({
        data: {
          gallon_label: cleanLabel,
          address: nextAddress
        }
      });
      if (customer.customerRecordId) {
        const addrPayload = {
          street: cleanStreet,
          barangay: cleanBarangay,
          city: cleanCity,
          landmark: cleanLandmark,
          gallon_label: cleanLabel,
          ...(hasCoords ? { latitude: nextAddress.latitude, longitude: nextAddress.longitude } : { latitude: null, longitude: null })
        };
        const { error: updErr } = await supabase
          .from('customer_addresses')
          .update(addrPayload)
          .eq('customer_id', customer.customerRecordId)
          .eq('is_default', true);
        if (updErr && /latitude|longitude|column/i.test(String(updErr.message || ''))) {
          const { latitude: _lat, longitude: _lng, ...legacyAddr } = addrPayload;
          await supabase
            .from('customer_addresses')
            .update(legacyAddr)
            .eq('customer_id', customer.customerRecordId)
            .eq('is_default', true);
        }
      }
    } catch {
      // Retain local session update safely if offline
    }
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
    const { data, error } = await supabase
      .from('customers')
      .update({
        first_name: cleanFirstName,
        last_name: cleanLastName,
        suffix: cleanSuffix || null,
        phone: cleanPhone,
        updated_at: new Date().toISOString()
      })
      .eq('auth_user_id', userResult.user.id)
      .select('id')
      .maybeSingle();
    if (error) throw new Error(formatSupabaseError(error, 'customers'));
    if (!data?.id) throw new Error('Your customer profile was not found. Sign out and sign in again, then retry.');
    id = data.id;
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

  if (supabaseConfigured && supabase && !forceLocal) {
    const redirectTo =
      typeof window !== 'undefined'
        ? `${window.location.origin}${window.location.pathname || '/'}?recovery=1`
        : undefined;
    const { error } = await supabase.auth.resetPasswordForEmail(
      cleanEmail,
      redirectTo ? { redirectTo } : undefined
    );
    if (error) {
      if (Number(error?.status || 0) === 429 || /rate limit/i.test(String(error?.message || ''))) {
        throw new Error('Too many reset requests. Please wait a minute and try again.');
      }
      throw new Error('Could not send password reset email right now. Please try again shortly.');
    }
    return { sent: true, email: cleanEmail, mode: 'supabase' };
  }

  return { sent: true, email: cleanEmail, mode: 'local' };
}

export async function completeCustomerPasswordRecovery(newPassword, { email = '', storage, forceLocal = false } = {}) {
  const strength = validatePasswordStrength(newPassword);
  if (!strength.valid) throw new Error(`Password requirements: ${strength.errors.join(', ')}.`);

  if (supabaseConfigured && supabase && !forceLocal) {
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) {
      throw new Error(error?.message || 'Reset link expired or invalid. Request a new password reset email.');
    }
    return { updated: true, mode: 'supabase' };
  }

  const cleanEmail = normalizeEmail(email);
  const accounts = readLocalAccounts(storage);
  const idx = accounts.findIndex((a) => normalizeEmail(a.email) === cleanEmail);
  if (idx < 0) throw new Error('Account not found for that email address.');
  const next = accounts.map((a, i) => (i === idx ? { ...a, passwordHash: simpleHash(cleanEmail, newPassword) } : a));
  writeLocalAccounts(next, storage);
  return { updated: true, mode: 'local' };
}
