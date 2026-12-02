// Admin Operating Schedule Service (Open Days, Closed Days, Operating Hours)
// Persists in Supabase `business_settings` when connected and falls back cleanly to localStorage.

import { supabase, supabaseConfigured } from './supabaseClient.js';
import { parseLocalDate } from '../utils/reportDateUtils.js';

export const OPERATING_SCHEDULE_STORAGE_KEY = 'aquabest-operating-schedule-v1';

export const WEEKDAY_OPTIONS = Object.freeze([
  { day: 1, short: 'Mon', label: 'Monday' },
  { day: 2, short: 'Tue', label: 'Tuesday' },
  { day: 3, short: 'Wed', label: 'Wednesday' },
  { day: 4, short: 'Thu', label: 'Thursday' },
  { day: 5, short: 'Fri', label: 'Friday' },
  { day: 6, short: 'Sat', label: 'Saturday' },
  { day: 0, short: 'Sun', label: 'Sunday' }
]);

export function getDefaultOperatingSchedule() {
  return {
    openDays: [1, 2, 3, 4, 5, 6], // Mon–Sat open; Sunday (0) closed by default
    closedDays: [0],
    openTime: '07:00',
    closeTime: '19:00',
    deliveryFee: '0',
    lowStock: '15',
    closedNote: 'Station closed on scheduled rest days (Sunday).',
    updatedBy: 'System Default',
    updatedAt: null
  };
}

export function normalizeOperatingSchedule(input = {}) {
  const defaults = getDefaultOperatingSchedule();
  const validDays = [0, 1, 2, 3, 4, 5, 6];
  const rawOpen = Array.isArray(input.openDays)
    ? Array.from(new Set(input.openDays.map(Number).filter((d) => validDays.includes(d))))
    : defaults.openDays;
  const openDays = rawOpen.length ? rawOpen : defaults.openDays;
  const closedDays = validDays.filter((d) => !openDays.includes(d));
  return {
    ...defaults,
    ...input,
    openDays,
    closedDays,
    openTime: String(input.openTime || defaults.openTime),
    closeTime: String(input.closeTime || defaults.closeTime),
    deliveryFee: String(input.deliveryFee ?? defaults.deliveryFee),
    lowStock: String(input.lowStock ?? defaults.lowStock),
    closedNote: String(input.closedNote ?? defaults.closedNote)
  };
}

export function formatTime12h(hhmm = '07:00') {
  const [hRaw, mRaw] = String(hhmm || '07:00').split(':');
  const h = Number(hRaw);
  const m = Number(mRaw || 0);
  if (!Number.isFinite(h)) return hhmm;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function formatOperatingScheduleSummary(schedule) {
  const norm = normalizeOperatingSchedule(schedule);
  const openLabels = WEEKDAY_OPTIONS.filter((w) => norm.openDays.includes(w.day)).map((w) => w.short);
  const closedLabels = WEEKDAY_OPTIONS.filter((w) => norm.closedDays.includes(w.day)).map((w) => w.short);
  const openStr =
    openLabels.length === 7
      ? 'Mon–Sun'
      : openLabels.join(', ') === 'Mon, Tue, Wed, Thu, Fri, Sat'
        ? 'Mon–Sat'
        : openLabels.join(', ') === 'Mon, Tue, Wed, Thu, Fri'
          ? 'Mon–Fri'
          : openLabels.join(', ');
  const closedStr = closedLabels.length ? `Closed: ${closedLabels.join(', ')}` : 'Open daily';
  return {
    hoursLabel: `${formatTime12h(norm.openTime)} – ${formatTime12h(norm.closeTime)}`,
    openLabel: openStr,
    closedLabel: closedStr,
    fullSummary: `${formatTime12h(norm.openTime)} – ${formatTime12h(norm.closeTime)} (${openStr}${closedLabels.length ? ` · ${closedStr}` : ''})`
  };
}

export function isDateClosedBySchedule(dateStr, schedule) {
  const parsed = parseLocalDate(dateStr);
  if (!parsed) return false;
  const norm = normalizeOperatingSchedule(schedule);
  return norm.closedDays.includes(parsed.getDay());
}

export function loadLocalOperatingSchedule() {
  if (typeof window === 'undefined' || !window.localStorage) return getDefaultOperatingSchedule();
  try {
    const raw = window.localStorage.getItem(OPERATING_SCHEDULE_STORAGE_KEY);
    return raw ? normalizeOperatingSchedule(JSON.parse(raw)) : getDefaultOperatingSchedule();
  } catch {
    return getDefaultOperatingSchedule();
  }
}

export function saveLocalOperatingSchedule(schedule) {
  const norm = normalizeOperatingSchedule(schedule);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(OPERATING_SCHEDULE_STORAGE_KEY, JSON.stringify(norm));
    } catch {
      // Ignore quota errors
    }
  }
  return norm;
}

export async function loadOperatingSchedule() {
  const local = loadLocalOperatingSchedule();
  if (!supabaseConfigured || !supabase) return local;
  try {
    const { data, error } = await supabase
      .from('business_settings')
      .select('*')
      .eq('setting_key', 'operating_schedule')
      .maybeSingle();
    if (error || !data?.setting_value) return local;
    const normalized = normalizeOperatingSchedule({
      ...data.setting_value,
      updatedBy: data.updated_by_name || 'Owner / Admin',
      updatedAt: data.updated_at
    });
    saveLocalOperatingSchedule(normalized);
    return normalized;
  } catch {
    return local;
  }
}

export async function saveOperatingSchedule(schedule, actorName = 'Owner / Super Admin') {
  const nowIso = new Date().toISOString();
  const normalized = normalizeOperatingSchedule({
    ...schedule,
    updatedBy: actorName,
    updatedAt: nowIso
  });
  saveLocalOperatingSchedule(normalized);

  if (supabaseConfigured && supabase) {
    try {
      await supabase.from('business_settings').upsert({
        setting_key: 'operating_schedule',
        setting_value: {
          openDays: normalized.openDays,
          closedDays: normalized.closedDays,
          openTime: normalized.openTime,
          closeTime: normalized.closeTime,
          deliveryFee: normalized.deliveryFee,
          lowStock: normalized.lowStock,
          closedNote: normalized.closedNote
        },
        updated_by_name: actorName,
        updated_at: nowIso
      });
    } catch {
      // Keep local persistence if table not yet migrated
    }
  }

  return normalized;
}
