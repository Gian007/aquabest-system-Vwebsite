import { supabase, supabaseConfigured } from './supabaseClient.js';
import { normalizePhonePH } from './customerAuth.js';

export async function loadMyCustomer() {
  if (!supabaseConfigured || !supabase) return null;
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return null;

  const { data, error } = await supabase
    .from('customers')
    .select('id, first_name, last_name, suffix, email, phone, gallon_label, customer_addresses(street, barangay, city, landmark, is_default)')
    .eq('auth_user_id', user.id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;

  const addresses = data.customer_addresses ?? [];
  const address = addresses.find((a) => a.is_default) ?? addresses[0] ?? {};
  return {
    id: data.id,
    email: data.email,
    phone: data.phone,
    fullName: [data.first_name, data.last_name, data.suffix].filter(Boolean).join(' '),
    firstName: data.first_name || '',
    lastName: data.last_name || '',
    suffix: data.suffix || '',
    gallonLabel: data.gallon_label || '',
    emailVerified: Boolean(user.email_confirmed_at),
    address: {
      street: address.street ?? '',
      barangay: address.barangay ?? 'Fairview',
      city: address.city ?? 'Quezon City',
      landmark: address.landmark ?? ''
    }
  };
}

export async function createMyCustomer({ firstName = '', lastName = '', suffix = '', fullName, phone, address, gallonLabel = '' }) {
  if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) throw new Error('You are not logged in.');
  const contactPhone = normalizePhonePH(phone);
  if (!contactPhone) throw new Error('Enter a valid Philippine mobile number starting with 09 or +639.');
  const resolvedFirstName = String(firstName || fullName?.trim().split(/\s+/)[0] || '').trim();
  const resolvedLastName = String(lastName || fullName?.trim().split(/\s+/).slice(1).join(' ') || '').trim();
  if (!resolvedFirstName || !resolvedLastName) throw new Error('Enter both the customer first and last name.');

  const { data: customer, error } = await supabase
    .from('customers')
    .insert({
      auth_user_id: user.id,
      first_name: resolvedFirstName,
      last_name: resolvedLastName,
      suffix: suffix || null,
      email: user.email,
      phone: contactPhone,
      gallon_label: gallonLabel || null
    })
    .select('id')
    .single();
  if (error) throw new Error(error.message);

  const { error: addressError } = await supabase.from('customer_addresses').insert({
    customer_id: customer.id,
    label: 'Home',
    street: address.street,
    barangay: address.barangay,
    city: address.city || 'Quezon City',
    landmark: address.landmark || null,
    is_default: true
  });
  if (addressError) throw new Error(addressError.message);
  return loadMyCustomer();
}
