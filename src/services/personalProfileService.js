import { authFeedback } from './authFeedback.js';
import { DEMO_BUSINESS_ACCOUNTS, isDemoBusinessMode, updateDemoBusinessSession } from './businessAuth.js';
import { DEMO_CUSTOMER_PROFILE, getCustomerSession, isDemoCustomerMode, validatePasswordStrength } from './customerAuth.js';
import { supabase, supabaseConfigured } from './supabaseClient.js';

const AVATAR_BUCKET = 'profile-avatars';
const MAX_INPUT_BYTES = 5 * 1024 * 1024;
const AVATAR_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const DEMO_PROFILES_KEY = 'aquabest-demo-personal-profiles-v1';

export function isDemoProfileMode() {
  return !supabaseConfigured && (isDemoBusinessMode() || isDemoCustomerMode());
}

function readDemoStore() {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(DEMO_PROFILES_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeDemoStore(store) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DEMO_PROFILES_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors
  }
}

function defaultDemoProfileFor(userId) {
  const biz = DEMO_BUSINESS_ACCOUNTS.find((a) => a.userId === userId);
  const theme = typeof document !== 'undefined' ? (document.documentElement.dataset.theme || 'light') : 'light';
  if (biz) {
    return {
      account_id: biz.employeeId,
      role: biz.role,
      name: biz.label,
      first_name: biz.label.split(/\s+/)[0] || biz.label,
      last_name: biz.label.split(/\s+/).slice(1).join(' '),
      suffix: '',
      email: biz.email,
      phone: biz.phone || '',
      email_verified: true,
      avatar_path: null,
      avatar_data_url: '',
      theme
    };
  }
  const cust = getCustomerSession() || DEMO_CUSTOMER_PROFILE;
  return {
    account_id: cust.customerRecordId || cust.id || userId,
    role: 'customer',
    name: cust.fullName || 'AquaBest Customer',
    first_name: cust.firstName || '',
    last_name: cust.lastName || '',
    suffix: cust.suffix || '',
    email: cust.email || DEMO_CUSTOMER_PROFILE.email,
    phone: cust.phone || '',
    email_verified: cust.emailVerified !== false,
    avatar_path: null,
    avatar_data_url: '',
    theme
  };
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the prepared profile picture.'));
    reader.readAsDataURL(blob);
  });
}

async function command(name, args) {
  if (!supabase) throw new Error('Connect to the account server to save your profile.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) {
    if (/profile picture changed/i.test(error.message || '')) throw new Error('Your profile picture changed on another device. Reopen Account and try again.');
    throw new Error(authFeedback(error, 'profile'));
  }
  if (data == null) throw new Error('The account server did not acknowledge the request.');
  return data;
}

export async function loadPersonalProfile(userId = '') {
  if (isDemoProfileMode()) {
    const store = readDemoStore();
    const base = defaultDemoProfileFor(userId);
    const saved = userId && store[userId] ? store[userId] : {};
    return { ...base, ...saved };
  }
  return command('get_my_account_profile');
}

export async function savePersonalTheme(theme, userId = '') {
  const cleanTheme = theme === 'dark' ? 'dark' : 'light';
  if (isDemoProfileMode()) {
    const store = readDemoStore();
    const current = { ...defaultDemoProfileFor(userId), ...(store[userId] || {}) };
    store[userId] = { ...current, theme: cleanTheme };
    writeDemoStore(store);
    return store[userId];
  }
  return command('save_my_account_theme', { p_theme: cleanTheme });
}

export async function saveEmployeeDetails(name, phone, userId = '') {
  const cleanName = String(name || '').trim();
  if (cleanName.length < 2) throw new Error('Enter your full name.');
  if (isDemoProfileMode()) {
    const store = readDemoStore();
    const current = { ...defaultDemoProfileFor(userId), ...(store[userId] || {}) };
    const next = {
      ...current,
      name: cleanName,
      first_name: cleanName.split(/\s+/)[0] || cleanName,
      last_name: cleanName.split(/\s+/).slice(1).join(' '),
      phone: phone || ''
    };
    store[userId] = next;
    writeDemoStore(store);
    updateDemoBusinessSession({ label: cleanName, phone: phone || '' });
    return next;
  }
  return command('save_my_account_details', {
    p_name: cleanName, p_first: null, p_last: null, p_suffix: null, p_phone: phone
  });
}

export async function loadAvatarBlob(path) {
  const { data, error } = await supabase.storage.from(AVATAR_BUCKET).download(path);
  if (error || !data) throw new Error('Could not load your profile picture.');
  return data;
}

export async function prepareAvatar(file) {
  if (!file || !AVATAR_TYPES[file.type] || !file.size || file.size > MAX_INPUT_BYTES) {
    throw new Error('Choose a JPEG, PNG, or WebP image up to 5 MB.');
  }
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('This picture could not be opened.');
  }
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    if (!side || bitmap.width * bitmap.height > 50_000_000) {
      throw new Error('Choose a picture below 50 megapixels.');
    }
    const canvas = document.createElement('canvas');
    canvas.width = Math.min(side, 384);
    canvas.height = canvas.width;
    const context = canvas.getContext('2d');
    context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side,
      0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.9));
    if (!blob || !AVATAR_TYPES[blob.type] || blob.size > 2097152) throw new Error('Could not prepare this picture.');
    return blob;
  } finally { bitmap.close(); }
}

export async function savePersonalAvatar(userId, currentPath, picture, onProgress) {
  if (isDemoProfileMode()) {
    onProgress?.(picture ? 'Saving demo picture…' : 'Removing picture…');
    const store = readDemoStore();
    const current = { ...defaultDemoProfileFor(userId), ...(store[userId] || {}) };
    if (picture) {
      const dataUrl = await blobToDataUrl(picture);
      const nextPath = `demo/${userId}/${Date.now()}.webp`;
      store[userId] = { ...current, avatar_path: nextPath, avatar_data_url: dataUrl };
      writeDemoStore(store);
      return nextPath;
    }
    store[userId] = { ...current, avatar_path: null, avatar_data_url: '' };
    writeDemoStore(store);
    return null;
  }

  const bucket = supabase.storage.from(AVATAR_BUCKET);
  let nextPath = null;
  if (picture) {
    nextPath = [userId, crypto.randomUUID() + '.' + AVATAR_TYPES[picture.type]].join('/');
    onProgress('Uploading picture…');
    const { error } = await bucket.upload(nextPath, picture, { contentType: picture.type, upsert: false, cacheControl: '60' });
    if (error) throw new Error('Could not upload this picture. Check your connection and try again.');
  }

  onProgress('Saving profile…');
  try {
    await command('save_my_account_avatar', { p_expected_path: currentPath, p_avatar_path: nextPath });
  } catch (error) {
    // A connection failure can follow a committed write. Keep the file until
    // the authoritative profile confirms whether it was selected.
    const latest = await loadPersonalProfile().catch(() => null);
    if (!latest || latest.avatar_path !== nextPath) {
      if (latest && nextPath) await bucket.remove([nextPath]).catch(() => {});
      throw error;
    }
  }
  // Only immutable, inactive files may be removed by this account.
  if (currentPath && currentPath !== nextPath) await bucket.remove([currentPath]).catch(() => {});
  return nextPath;
}

export async function requestPersonalEmailChange(email, business) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
    throw new Error('Enter a valid email address.');
  }
  if (isDemoProfileMode()) {
    throw new Error('Sign-in email changes require a connected Supabase Auth environment (demo emails are read-only).');
  }
  const url = new URL(import.meta.env.BASE_URL, window.location.origin);
  if (business) url.searchParams.set('view', 'business');
  const { error } = await supabase.auth.updateUser({ email: cleanEmail }, { emailRedirectTo: url.href });
  if (error) throw new Error(authFeedback(error, 'email'));
}

export async function changePersonalPassword(currentPassword, password, nonce = '') {
  const strength = validatePasswordStrength(password);
  if (!strength.valid) {
    throw new Error(`Password requirements: ${strength.errors.join(', ')}.`);
  }
  if (isDemoProfileMode()) {
    if (!currentPassword) throw new Error('Enter your current password.');
    return { updated: true, mode: 'demo' };
  }
  const { error } = await supabase.auth.updateUser({
    current_password: currentPassword, password, ...(nonce ? { nonce } : {})
  });
  if (error) throw new Error(authFeedback(error, 'reset'));
}

export async function requestPersonalPasswordCode() {
  if (isDemoProfileMode()) {
    return { sent: true, mode: 'demo' };
  }
  const { error } = await supabase.auth.reauthenticate();
  if (error) throw new Error(authFeedback(error, 'recovery'));
}
