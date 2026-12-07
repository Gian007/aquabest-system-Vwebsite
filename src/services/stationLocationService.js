// Admin-Editable AquaBest Station Map Pin Service
// Default: Milan Residenze Fairview (628 Quirino Hwy cor. Maligaya Dr, Fairview, QC 1118).
// Persists to Supabase `business_settings` (`setting_key = 'station_location'`) with localStorage sync.

import { supabase, supabaseConfigured } from './supabaseClient.js';
import {
  AQUABEST_STATION,
  clearLocalStationLocation,
  getActiveStationLocation,
  saveLocalStationLocation
} from '../utils/stationMapConfig.js';
import { recordAuditEvent } from './auditLogService.js';

export const STATION_SETTINGS_KEY = 'station_location';

export async function loadStationLocation() {
  const local = getActiveStationLocation();
  if (!supabaseConfigured || !supabase) return local;
  try {
    const { data, error } = await supabase
      .from('business_settings')
      .select('setting_value')
      .eq('setting_key', STATION_SETTINGS_KEY)
      .maybeSingle();
    if (!error && data?.setting_value) {
      return saveLocalStationLocation(data.setting_value);
    }
  } catch {
    // Fall back to local cache or Milan Residenze default
  }
  return local;
}

export async function saveStationLocation(location, actorName = 'Owner / Super Admin') {
  const normalized = saveLocalStationLocation(location);

  if (supabaseConfigured && supabase) {
    try {
      await supabase.from('business_settings').upsert(
        {
          setting_key: STATION_SETTINGS_KEY,
          setting_value: normalized,
          updated_by_name: actorName,
          updated_at: new Date().toISOString()
        },
        { onConflict: 'setting_key' }
      );
    } catch {
      // Keep local update safely if offline or table not yet migrated
    }
  }

  await recordAuditEvent({
    category: 'Settings',
    action: 'station_location_updated',
    entityType: 'business_settings',
    entityId: STATION_SETTINGS_KEY,
    description: `Updated station map pin: ${normalized.name} (${normalized.latitude.toFixed(5)}, ${normalized.longitude.toFixed(5)})`,
    actorName,
    actorRole: 'owner',
    details: normalized
  });

  return normalized;
}

export async function resetStationLocation(actorName = 'Owner / Super Admin') {
  clearLocalStationLocation();
  return saveStationLocation({ ...AQUABEST_STATION }, actorName);
}
