import { supabase } from './supabaseClient.js';
import { AQUABEST_STATION, haversineDistanceKm, normalizeCoordinate } from '../utils/stationMapConfig.js';

export const addressLookupEnabled = import.meta.env?.MODE === 'demo'
  || Boolean(supabase && import.meta.env?.VITE_ENABLE_ADDRESS_LOOKUP === 'true');

export function addressLookupText(value) {
  const street = value.locationType === 'milan' ? 'Milan Residenze'
    : value.locationType === 'ayala' ? 'Ayala Fairview' : value.street;
  return [street, value.barangay, value.city].filter(Boolean).map(part => part.trim()).filter(Boolean).join(', ');
}

export function applyAddressMatch(value, match, { reverse = false, explicit = false } = {}) {
  const pin = reverse ? normalizeCoordinate(value.latitude, value.longitude) : normalizeCoordinate(match.latitude, match.longitude);
  if (!pin) return value;
  const patch = { ...value, ...pin };
  if (value.locationType === 'other' && match.street && (explicit || !reverse || !value.street?.trim())) patch.street = match.street;
  if (match.barangay && (explicit || !reverse || !value.barangay?.trim())) patch.barangay = match.barangay;
  if (match.city && (explicit || !reverse || !value.city?.trim())) patch.city = match.city;
  return patch;
}

export function canAutoFillReverseAddress(input, match) {
  if (!['building','street'].includes(match?.resultType) || !match.street) return false;
  const pin = normalizeCoordinate(input.latitude, input.longitude);
  const matchPin = normalizeCoordinate(match.latitude, match.longitude);
  return Boolean(pin && matchPin && haversineDistanceKm(pin, matchPin) <= 0.15);
}

export async function lookupDeliveryAddress(input, { signal } = {}) {
  if (signal?.aborted) return [];
  if (import.meta.env?.MODE === 'demo') {
    const station = AQUABEST_STATION;
    const coordinates = normalizeCoordinate(input.latitude, input.longitude);
    const nearStation = coordinates && Math.abs(coordinates.latitude - station.latitude) < 0.002
      && Math.abs(coordinates.longitude - station.longitude) < 0.002;
    if (!nearStation && !/milan residenze|quirino highway/i.test(input.text || '')) return [];
    return [{ latitude: station.latitude, longitude: station.longitude, label: station.address,
      street: 'Milan Residenze, Quirino Highway', barangay: 'Fairview', city: 'Quezon City', resultType: 'building' }];
  }
  if (!addressLookupEnabled) throw new Error('Address suggestions are unavailable. You can still position the pin manually.');
  const { data, error } = await supabase.functions.invoke('delivery-address-lookup', { body: input, signal });
  if (error || !Array.isArray(data?.candidates)) throw new Error('Address suggestions are unavailable. Confirm the address manually.');
  return data.candidates;
}
