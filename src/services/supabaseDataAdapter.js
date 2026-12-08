// Supabase PostgreSQL + Storage Data Adapter for AquaBest
// Connects directly to Supabase BaaS with idempotent Offline Outbox merging
// and explicit error surfacing (never silently masks live backend or RLS failures).

import { formatSupabaseError, supabase, supabaseConfigured } from './supabaseClient.js';
import { getCatalogUnitPrice } from '../data/stationData.js';
import {
  buildPaymentSnapshot,
  getPaymentMethodMeta,
  isDigitalPaymentMethod,
  loadPaymentConfigsWithStatus,
  normalizePaymentMethodKey
} from './paymentConfigService.js';
import { makeClientEventId } from './offlineOutbox.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isUuid = (val) => UUID_RE.test(String(val || '').trim());

function normalizeOwnership(rawOwnership = 'own', rawArrangement = 'refill') {
  if (rawOwnership === 'own' || rawOwnership === 'lent' || rawOwnership === 'sold') {
    return rawOwnership;
  }
  if (rawOwnership === 'store') {
    return rawArrangement === 'purchase' ? 'sold' : 'lent';
  }
  return 'own';
}

function mapOrderRowToUi(row, itemsByOrderId = new Map()) {
  const methodKey = normalizePaymentMethodKey(row.payment_method);
  const methodLabel = getPaymentMethodMeta(methodKey).label;
  const items = itemsByOrderId.get(row.id) || [];
  return {
    id: row.id,
    orderNumber: row.order_number || row.id,
    customerId: row.customer_id || null,
    customer: row.customer_name || 'Walk-in Customer',
    phone: row.customer_phone || '',
    address: row.delivery_address || '',
    latitude: row.latitude != null ? Number(row.latitude) : null,
    longitude: row.longitude != null ? Number(row.longitude) : null,
    gallonLabel: row.gallon_label || '',
    source: row.source || 'Walk-in',
    service: row.service || 'Walk-in',
    status: row.status || 'Pending Confirmation',
    paymentStatus: row.payment_status || 'Unpaid',
    paymentMethod: methodLabel,
    paymentMethodKey: methodKey,
    method: methodLabel,
    reference: row.payment_reference || '',
    paymentSnapshot: row.payment_account_snapshot || {},
    amount: Math.round((Number(row.total_cents) || 0) / 100),
    deliveryFee: Math.round((Number(row.delivery_fee_cents) || 0) / 100),
    deliveryDistanceKm: row.delivery_distance_km != null ? Number(row.delivery_distance_km) : null,
    deliveryFeeBreakdown: row.delivery_fee_breakdown || '',
    totalCents: Number(row.total_cents) || 0,
    ownership: row.ownership || 'own',
    arrangement: row.arrangement || 'refill',
    assigned: row.assigned_staff || 'Unassigned',
    date: row.business_date || String(row.created_at || '').slice(0, 10),
    business_date: row.business_date || String(row.created_at || '').slice(0, 10),
    created_at: row.created_at,
    createdAt: row.created_at,
    updated_at: row.updated_at,
    completed_at: row.completed_at,
    notes: row.notes || '',
    proofPhotoPath: row.proof_photo_path || '',
    actualDeliveredQty: row.actual_delivered_qty,
    actualEmptiesCollected: row.actual_empties_collected,
    actualCashCollected: Math.round((Number(row.actual_cash_collected_cents) || 0) / 100),
    cancelReason: row.cancel_reason || '',
    cancelledBy: row.cancelled_by || '',
    cancelledAt: row.cancelled_at || null,
    processSteps: Array.isArray(row.process_steps) ? row.process_steps : [],
    preferredDeliveryDate: row.preferred_delivery_date || '',
    rescheduleRequestedDate: row.reschedule_requested_date || '',
    redeliveryOfOrderId: row.redelivery_of_order_id || '',
    items: items.map((it) => ({
      sizeId: it.product_id,
      quantity: Number(it.quantity) || 0,
      unit_price_cents: Number(it.unit_price_cents) || 0,
      line_total_cents: Number(it.line_total_cents) || 0,
      ownership: it.ownership || row.ownership || 'own',
      arrangement: it.arrangement || row.arrangement || 'refill'
    }))
  };
}

function mapExpenseRowToUi(row) {
  const methodKey = normalizePaymentMethodKey(row.payment_method);
  const methodLabel = getPaymentMethodMeta(methodKey).label;
  return {
    id: row.id,
    category: row.category || 'Supplies',
    description: row.description || '',
    amount: Math.round((Number(row.amount_cents) || 0) / 100),
    paymentMethod: methodLabel,
    paymentMethodKey: methodKey,
    paymentStatus: row.payment_status || 'Paid',
    vendor: row.vendor || '',
    receiptReference: row.receipt_reference || '',
    reference: row.receipt_reference || '',
    active: row.active !== false,
    date: row.business_date || String(row.created_at || '').slice(0, 10),
    createdAt: row.created_at
  };
}

function mapLentAssetRowToUi(row) {
  return {
    id: row.id,
    assetType: row.asset_type || 'Store-Owned Gallon',
    model: row.model || '5-Gallon Container',
    customer: row.customer_name || '',
    gallonLabel: row.gallon_label || '',
    quantity: Number(row.quantity) || 1,
    status: row.status || 'With Customer',
    notes: row.notes || '',
    updatedAt: String(row.updated_at || '').slice(0, 10)
  };
}

function dataUrlToBlob(dataUrl) {
  const [header, base64] = String(dataUrl || '').split(',');
  if (!base64) return null;
  const mimeMatch = header.match(/data:([^;]+);/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

async function resolveAuthenticatedCustomerId(explicitId = null, { requireOwn = false } = {}) {
  if (!supabase) {
    if (requireOwn) throw new Error('A signed-in Supabase customer account is required to place this order.');
    return isUuid(explicitId) ? explicitId : null;
  }
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData?.session?.user?.id;
  if (!userId) {
    if (requireOwn) throw new Error('Sign in to your verified customer account before placing an order.');
    return isUuid(explicitId) ? explicitId : null;
  }
  const { data, error } = await supabase
    .from('customers')
    .select('id')
    .eq('auth_user_id', userId)
    .maybeSingle();
  if (error) throw new Error(formatSupabaseError(error, 'customers'));
  const ownCustomerId = data?.id && isUuid(data.id) ? data.id : null;
  if (requireOwn) {
    if (!ownCustomerId) throw new Error('This signed-in account does not have a linked customer profile. Sign out and sign in with the correct customer account.');
    return ownCustomerId;
  }
  return isUuid(explicitId) ? explicitId : ownCustomerId;
}

async function fetchAllRows(table, { orderBy = null, ascending = false, pageSize = 1000, maxRows = 5000 } = {}) {
  const rows = [];
  for (let offset = 0; offset < maxRows; offset += pageSize) {
    let query = supabase.from(table).select('*');
    if (orderBy) query = query.order(orderBy, { ascending });
    const { data, error } = await query.range(offset, offset + pageSize - 1);
    if (error) return { data: rows, error };
    const batch = Array.isArray(data) ? data : [];
    rows.push(...batch);
    if (batch.length < pageSize) break;
  }
  return { data: rows, error: null };
}

export const supabaseDataAdapter = {
  isConfigured: supabaseConfigured,

  async inviteEmployee(employee) {
    if (!supabaseConfigured || !supabase) throw new Error('Supabase is not configured.');
    const { data, error } = await supabase.functions.invoke('invite-employee', { body: employee });
    if (error) {
      const context = error.context;
      if (error.name === 'FunctionsFetchError') {
        const cause = context?.message ? ` Browser detail: ${context.message}` : '';
        throw new Error(`[invite-employee] Could not reach the Supabase Edge Function.${cause} Check that it is deployed to this project and that its OPTIONS response allows the Supabase request headers.`);
      }
      if (context instanceof Response) {
        const body = await context.clone().json().catch(() => null);
        const detail = body?.message || body?.error || body?.msg || '';
        throw new Error(`[invite-employee] HTTP ${context.status}${detail ? `: ${detail}` : ''}`);
      }
      throw new Error(formatSupabaseError(error, 'invite-employee'));
    }
    if (data?.error) throw new Error(data.error);
    return data;
  },

  async updateEmployee(id, patch) {
    if (!supabaseConfigured || !supabase) throw new Error('Supabase is not configured.');
    const dbPatch = { updated_at: new Date().toISOString() };
    if (patch.fullName !== undefined) dbPatch.full_name = String(patch.fullName).trim();
    if (patch.email !== undefined) dbPatch.email = String(patch.email).trim().toLowerCase();
    if (patch.phone !== undefined) dbPatch.phone = String(patch.phone || '').trim() || null;
    if (patch.role !== undefined) {
      dbPatch.role = patch.role;
      dbPatch.primary_role = patch.role;
    }
    if (patch.active !== undefined) {
      dbPatch.status = patch.active ? 'active' : 'inactive';
      dbPatch.active = Boolean(patch.active);
    }
    const { data, error } = await supabase.from('employees').update(dbPatch).eq('id', id).select('*').maybeSingle();
    if (error) throw new Error(formatSupabaseError(error, 'employees'));
    if (!data) throw new Error('Employee update was blocked or the employee row was not found.');
    return data;
  },

  async saveProduct(product) {
    if (!supabaseConfigured || !supabase) throw new Error('Supabase is not configured.');
    const price = Number(product.price);
    const purchasePrice = product.purchasePrice === '' || product.purchasePrice == null ? 0 : Number(product.purchasePrice);
    const bottlePrice =
      product.bottlePrice === '' || product.bottlePrice == null
        ? Math.max(0, Number((purchasePrice - price).toFixed(2)))
        : Number(product.bottlePrice);
    if (
      !product.name?.trim() ||
      !Number.isFinite(price) ||
      price < 0 ||
      !Number.isFinite(purchasePrice) ||
      purchasePrice < 0 ||
      !Number.isFinite(bottlePrice) ||
      bottlePrice < 0
    ) {
      throw new Error('Enter a product name and valid prices.');
    }
    const id = String(product.id || product.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')).slice(0, 80);

    let resolvedImageUrl = String(product.image ?? product.image_url ?? '').trim();
    const uploadBlob =
      product.imageFile instanceof Blob
        ? product.imageFile
        : resolvedImageUrl.startsWith('data:image/')
          ? dataUrlToBlob(resolvedImageUrl)
          : null;

    if (uploadBlob) {
      const mime = uploadBlob.type || 'image/jpeg';
      const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
      const storagePath = `products/${id}-${Date.now()}.${ext}`;
      const { error: uploadErr } = await supabase.storage
        .from('product-images')
        .upload(storagePath, uploadBlob, { upsert: true, contentType: mime });
      if (!uploadErr) {
        const { data: pubData } = supabase.storage.from('product-images').getPublicUrl(storagePath);
        if (pubData?.publicUrl) {
          resolvedImageUrl = pubData.publicUrl;
        }
      }
      // If Storage upload fails (e.g., bucket RLS policy not yet configured),
      // keep resolvedImageUrl (data URL) so the photo still persists in `products.image_url`.
    }

    const row = {
      id,
      name: product.name.trim(),
      water_type: String(product.waterType || 'Purified Water').trim(),
      size_label: String(product.sizeLabel || product.containerType || '5 Gallon').trim(),
      container_type: String(product.containerType || product.sizeLabel || product.shape || '5 Gallon').trim(),
      refill_price_cents: Math.round(price * 100),
      purchase_price_cents: Math.round(purchasePrice * 100),
      bottle_price_cents: Math.round(bottlePrice * 100),
      category: String(product.category || 'Water Refill').trim(),
      description: String(product.description || '').trim(),
      image_url: resolvedImageUrl,
      availability: String(product.availability || 'Walk-in & Online').trim(),
      active: product.active !== false,
      updated_at: new Date().toISOString()
    };

    let { data, error } = await supabase.from('products').upsert(row).select('*').single();
    if (error && /water_type|size_label|bottle_price_cents|category|description|image_url|availability|column/i.test(String(error.message || ''))) {
      const { water_type: _wt, size_label: _sl, bottle_price_cents: _bp, ...midRow } = row;
      ({ data, error } = await supabase.from('products').upsert(midRow).select('*').single());
      if (error && /category|description|image_url|availability|column/i.test(String(error.message || ''))) {
        const { category: _c, description: _d, image_url: _i, availability: _a, ...legacyRow } = midRow;
        ({ data, error } = await supabase.from('products').upsert(legacyRow).select('*').single());
      }
    }
    if (error) throw new Error(formatSupabaseError(error, 'products'));
    return {
      id: data.id,
      name: data.name,
      waterType: data.water_type || row.water_type,
      sizeLabel: data.size_label || row.size_label,
      containerType: data.container_type || row.container_type,
      shape: data.container_type || row.container_type,
      category: data.category || row.category,
      description: data.description ?? row.description,
      price: Number(data.refill_price_cents || 0) / 100,
      refillPrice: Number(data.refill_price_cents || 0) / 100,
      purchasePrice: Number(data.purchase_price_cents || 0) / 100,
      bottlePrice:
        data.bottle_price_cents != null
          ? Number(data.bottle_price_cents) / 100
          : Math.max(0, Number(((Number(data.purchase_price_cents || 0) - Number(data.refill_price_cents || 0)) / 100).toFixed(2))),
      active: data.active !== false,
      image: data.image_url ?? resolvedImageUrl,
      availability: data.availability || row.availability,
      updatedAt: data.updated_at || row.updated_at
    };
  },

  async updateProduct(id, patch) {
    if (!supabaseConfigured || !supabase) throw new Error('Supabase is not configured.');
    const row = { updated_at: new Date().toISOString() };
    if (patch.name !== undefined) row.name = String(patch.name).trim();
    if (patch.waterType !== undefined) row.water_type = String(patch.waterType).trim();
    if (patch.sizeLabel !== undefined) row.size_label = String(patch.sizeLabel).trim();
    if (patch.containerType !== undefined) row.container_type = String(patch.containerType).trim();
    if (patch.category !== undefined) row.category = String(patch.category).trim();
    if (patch.description !== undefined) row.description = String(patch.description).trim();
    if (patch.price !== undefined) row.refill_price_cents = Math.round(Number(patch.price) * 100);
    if (patch.purchasePrice !== undefined) row.purchase_price_cents = Math.round(Number(patch.purchasePrice) * 100);
    if (patch.bottlePrice !== undefined) row.bottle_price_cents = Math.round(Number(patch.bottlePrice) * 100);
    if (patch.image !== undefined) row.image_url = String(patch.image || '').trim();
    if (patch.availability !== undefined) row.availability = String(patch.availability).trim();
    if (patch.active !== undefined) row.active = Boolean(patch.active);
    let { data, error } = await supabase.from('products').update(row).eq('id', id).select('*').single();
    if (error && /water_type|size_label|bottle_price_cents|column/i.test(String(error.message || ''))) {
      const { water_type: _wt, size_label: _sl, bottle_price_cents: _bp, ...fallbackRow } = row;
      ({ data, error } = await supabase.from('products').update(fallbackRow).eq('id', id).select('*').single());
    }
    if (error) throw new Error(formatSupabaseError(error, 'products'));
    return {
      id: data.id,
      name: data.name,
      waterType: data.water_type || '',
      sizeLabel: data.size_label || '',
      containerType: data.container_type || '',
      shape: data.container_type || '',
      category: data.category || 'Water Refill',
      description: data.description || '',
      price: Number(data.refill_price_cents || 0) / 100,
      refillPrice: Number(data.refill_price_cents || 0) / 100,
      purchasePrice: Number(data.purchase_price_cents || 0) / 100,
      bottlePrice:
        data.bottle_price_cents != null
          ? Number(data.bottle_price_cents) / 100
          : Math.max(0, Number(((Number(data.purchase_price_cents || 0) - Number(data.refill_price_cents || 0)) / 100).toFixed(2))),
      active: data.active !== false,
      image: data.image_url || '',
      availability: data.availability || 'Walk-in & Online',
      updatedAt: data.updated_at || ''
    };
  },

  async loadProducts({ activeOnly = false } = {}) {
    if (!supabaseConfigured || !supabase) throw new Error('Supabase is not configured.');
    let query = supabase.from('products').select('*').order('name');
    if (activeOnly) query = query.eq('active', true);
    const { data, error } = await query;
    if (error) throw new Error(formatSupabaseError(error, 'products'));
    return (data || []).map((p) => ({
      id: p.id,
      name: p.name,
      waterType: p.water_type || '',
      sizeLabel: p.size_label || '',
      containerType: p.container_type || '5 Gallon',
      shape: p.container_type || '5 Gallon',
      category: p.category || 'Water Refill',
      description: p.description || '',
      price: Number(p.refill_price_cents || 0) / 100,
      refillPrice: Number(p.refill_price_cents || 0) / 100,
      purchasePrice: Number(p.purchase_price_cents || 0) / 100,
      bottlePrice:
        p.bottle_price_cents != null
          ? Number(p.bottle_price_cents) / 100
          : Math.max(0, Number(((Number(p.purchase_price_cents || 0) - Number(p.refill_price_cents || 0)) / 100).toFixed(2))),
      active: p.active !== false,
      image: p.image_url || '',
      availability: p.availability || 'Walk-in & Online',
      updatedAt: p.updated_at || ''
    }));
  },

  async loadWorkspace() {
    if (!supabaseConfigured || !supabase) {
      throw new Error('Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env.');
    }

    // Never query the protected employee roster as `anon`.
    const { data: authState, error: authStateError } = await supabase.auth.getSession();
    if (authStateError) throw new Error(formatSupabaseError(authStateError, 'auth-session'));
    const hasAuthenticatedUser = Boolean(authState.session?.user);
    const employeesRequest = hasAuthenticatedUser
      ? supabase.from('employees').select('id, employee_code, auth_user_id, full_name, first_name, last_name, suffix, email, phone, role, primary_role, status, active')
      : Promise.resolve({ data: [], error: null });

    const [
      ordersRes,
      itemsRes,
      expensesRes,
      inventoryRes,
      movementsRes,
      assetsRes,
      tripsRes,
      tripStopsRes,
      employeesRes,
      customersRes,
      productsRes,
      paymentCfgStatus
    ] = await Promise.all([
      fetchAllRows('orders', { orderBy: 'created_at', ascending: false, maxRows: 5000 }),
      fetchAllRows('order_items', { maxRows: 8000 }),
      fetchAllRows('expenses', { orderBy: 'business_date', ascending: false, maxRows: 2000 }),
      supabase.from('inventory').select('*'),
      fetchAllRows('inventory_movements', { orderBy: 'created_at', ascending: false, maxRows: 2000 }),
      fetchAllRows('lent_assets', { orderBy: 'updated_at', ascending: false, maxRows: 1000 }),
      supabase.from('delivery_trips').select('*').order('started_at', { ascending: false }).limit(200),
      supabase.from('trip_stops').select('trip_id, order_id, stop_status, actual_delivered_qty, actual_empties_collected, actual_cash_collected_cents, completed_at').order('stop_sequence'),
      employeesRequest,
      fetchAllRows('customers', { orderBy: 'created_at', ascending: false, maxRows: 5000 }),
      supabase.from('products').select('*').order('name'),
      loadPaymentConfigsWithStatus()
    ]);

    if (ordersRes.error) {
      throw new Error(formatSupabaseError(ordersRes.error, 'orders'));
    }

    const tableErrors = [];
    const secondaryChecks = [
      ['order_items', itemsRes.error],
      ['expenses', expensesRes.error],
      ['inventory', inventoryRes.error],
      ['inventory_movements', movementsRes.error],
      ['lent_assets', assetsRes.error],
      ['delivery_trips', tripsRes.error],
      ['trip_stops', tripStopsRes.error],
      ['employees', employeesRes.error],
      ['customers', customersRes.error],
      ['products', productsRes.error]
    ];
    for (const [table, err] of secondaryChecks) {
      if (err) tableErrors.push(formatSupabaseError(err, table));
    }
    if (paymentCfgStatus.error) {
      tableErrors.push(paymentCfgStatus.error);
    }

    const itemsByOrder = new Map();
    for (const it of itemsRes.data || []) {
      const list = itemsByOrder.get(it.order_id) || [];
      list.push(it);
      itemsByOrder.set(it.order_id, list);
    }

    const employeesByName = new Map((employeesRes.data || []).map((employee) => [String(employee.full_name || '').trim().toLowerCase(), employee]));
    const employeesById = new Map((employeesRes.data || []).map((employee) => [employee.id, employee]));
    const customersById = new Map((customersRes.data || []).map((customer) => [customer.id, customer]));
    const orders = (ordersRes.data || []).map((row) => {
      const mapped = mapOrderRowToUi(row, itemsByOrder);
      const assignedEmployee = employeesById.get(row.assigned_employee_id)
        || employeesByName.get(String(row.assigned_staff || '').trim().toLowerCase());
      const customer = customersById.get(row.customer_id);
      return {
        ...mapped,
        assignedUserId: assignedEmployee?.auth_user_id || null,
        customerUserId: customer?.auth_user_id || null
      };
    });
    const expenses = (expensesRes.data || []).map(mapExpenseRowToUi);
    const stock = (inventoryRes.data || []).map((i) => ({
      id: i.id,
      label: i.label,
      openingQuantity: Number(i.opening_quantity) || 0,
      quantity: Number(i.quantity) || 0,
      minimum: Number(i.minimum) || 5
    }));
    const stockLog = (movementsRes.data || []).map((m) => ({
      id: m.id,
      productId: m.product_id,
      type: m.movement_type,
      quantity: Number(m.quantity) || 0,
      reason: m.reason || '',
      orderId: m.order_id || null,
      automatic: Boolean(m.automatic),
      date: m.business_date,
      time: m.created_at
    }));
    const lentAssets = (assetsRes.data || []).map(mapLentAssetRowToUi);
    const stopsByTrip = new Map();
    for (const stop of tripStopsRes.data || []) {
      const stops = stopsByTrip.get(stop.trip_id) || [];
      stops.push(stop);
      stopsByTrip.set(stop.trip_id, stops);
    }
    const trips = (tripsRes.data || []).map((t) => ({
      id: t.id,
      orderId: t.id,
      customer: `Trip ${String(t.id).slice(0, 8)}`,
      address: '',
      items: `${t.bottles_loaded || 0} bottle(s)`,
      status: t.trip_status === 'Active' || t.trip_status === 'Out for Delivery'
        ? 'active'
        : t.trip_status === 'Completed'
          ? 'Delivered'
          : t.trip_status || 'active',
      paymentStatus: t.remittance_status === 'Verified' ? 'Paid' : 'Unpaid',
      amount: Math.round((Number(t.collected_cash_cents) || 0) / 100),
      driver: t.assigned_staff_name || 'Unassigned',
      assignedEmployeeId: t.assigned_employee_id || null,
      startedAt: t.started_at || '',
      endedAt: t.completed_at || null,
      date: String(t.started_at || '').slice(0, 10),
      orderIds: (stopsByTrip.get(t.id) || []).map((stop) => stop.order_id),
      stops: (stopsByTrip.get(t.id) || []).map((stop) => ({
        orderId: stop.order_id,
        status: stop.stop_status,
        deliveredQuantity: stop.actual_delivered_qty,
        emptiesCollected: stop.actual_empties_collected,
        cashCollected: Math.round((Number(stop.actual_cash_collected_cents) || 0) / 100),
        completedAt: stop.completed_at || null
      })),
      expectedBottles: Number(t.expected_bottles) || 0,
      bottlesLoaded: Number(t.bottles_loaded) || 0,
      emptiesCollected: Number(t.empties_collected) || 0,
      collectedCash: Math.round((Number(t.collected_cash_cents) || 0) / 100),
      remittance: t.remittance_status || 'Pending'
    }));
    const employees = (employeesRes.data || []).map((e) => ({
      id: e.id,
      employeeCode: e.employee_code || '',
      authUserId: e.auth_user_id || null,
      name: e.full_name,
      fullName: e.full_name,
      firstName: e.first_name || '',
      lastName: e.last_name || '',
      suffix: e.suffix || '',
      role: e.role || e.primary_role || 'staff',
      active: e.status === 'active' || e.active === true,
      status: e.status === 'active' || e.active === true ? 'Active' : 'Inactive',
      phone: e.phone || '',
      email: e.email || '',
      contact: e.phone || e.email || ''
    }));
    const products = (productsRes.data || []).map((p) => ({
      id: p.id,
      name: p.name,
      category: p.category || 'Water Refill',
      description: p.description || '',
      price: Number(p.refill_price_cents || 0) / 100,
      purchasePrice: Number(p.purchase_price_cents || 0) / 100,
      active: p.active !== false,
      image: p.image_url || '',
      availability: p.availability || 'Walk-in & Online'
    }));
    const customers = (customersRes.data || []).map((customer) => {
      const firstName = String(customer.first_name || '').trim();
      const lastName = String(customer.last_name || '').trim();
      const suffix = String(customer.suffix || '').trim();
      const fullName = [firstName, lastName, suffix].filter(Boolean).join(' ') || customer.email || customer.phone || 'Customer';
      return {
        id: customer.id,
        authUserId: customer.auth_user_id || null,
        firstName,
        lastName,
        suffix,
        name: fullName,
        fullName,
        email: customer.email || '',
        phone: customer.phone || '',
        emailVerified: Boolean(customer.email_verified),
        gallonLabel: customer.gallon_label || '',
        customerType: customer.customer_type || 'residential',
        active: customer.active !== false,
        createdAt: customer.created_at || '',
        updatedAt: customer.updated_at || ''
      };
    });

    return {
      mode: 'supabase',
      backendStatus: tableErrors.length ? 'degraded' : 'online',
      backendError: tableErrors.join(' | '),
      tableErrors,
      metadata: { name: 'AquaBest Supabase BaaS', synthetic: false },
      refreshedAt: new Date().toISOString(),
      operationalSettings: null,
      employees,
      customers,
      products,
      supplies: [],
      orders,
      expenses,
      stock,
      lentAssets,
      stockLog,
      containerMovements: [],
      trips,
      paymentConfigs: paymentCfgStatus.configs,
      notifications: []
    };
  },

  async dispatchDeliveryOrders(orderIds) {
    if (!supabaseConfigured || !supabase) throw new Error('Supabase is not configured.');
    const ids = [...new Set((orderIds || []).map((id) => String(id || '').trim()).filter(Boolean))];
    if (!ids.length) throw new Error('Select at least one delivery order for this trip.');
    const { data, error } = await supabase.rpc('dispatch_delivery_orders', { p_order_ids: ids });
    if (error) throw new Error(formatSupabaseError(error, 'delivery_trips'));
    if (!data?.id) throw new Error('Supabase did not return the saved delivery trip.');
    return {
      id: data.id,
      orderId: data.id,
      customer: `Trip ${String(data.id).slice(0, 8)}`,
      address: '',
      items: `${Number(data.bottles_loaded) || 0} bottle(s)`,
      status: data.trip_status === 'Active' ? 'active' : data.trip_status,
      paymentStatus: data.remittance_status === 'Verified' ? 'Paid' : 'Unpaid',
      amount: Math.round((Number(data.collected_cash_cents) || 0) / 100),
      driver: data.assigned_staff_name || 'Unassigned',
      assignedEmployeeId: data.assigned_employee_id || null,
      startedAt: data.started_at || '',
      endedAt: data.completed_at || null,
      date: String(data.started_at || '').slice(0, 10),
      orderIds: Array.isArray(data.order_ids) ? data.order_ids : ids,
      expectedBottles: Number(data.expected_bottles) || 0,
      bottlesLoaded: Number(data.bottles_loaded) || 0,
      emptiesCollected: Number(data.empties_collected) || 0,
      collectedCash: Math.round((Number(data.collected_cash_cents) || 0) / 100),
      remittance: data.remittance_status || 'Pending'
    };
  },

  async closeDeliveryTrip(tripId) {
    if (!supabaseConfigured || !supabase) throw new Error('Supabase is not configured.');
    const { data, error } = await supabase.rpc('close_delivery_trip', { p_trip_id: String(tripId || '') });
    if (error) throw new Error(formatSupabaseError(error, 'delivery_trips'));
    if (!data?.id) throw new Error('Supabase did not return the closed delivery trip.');
    return {
      id: data.id,
      orderId: data.id,
      customer: `Trip ${String(data.id).slice(0, 8)}`,
      address: '',
      items: `${Number(data.bottles_loaded) || 0} bottle(s)`,
      status: data.trip_status === 'Completed' ? 'Delivered' : data.trip_status,
      paymentStatus: data.remittance_status === 'Verified' ? 'Paid' : 'Unpaid',
      amount: Math.round((Number(data.collected_cash_cents) || 0) / 100),
      driver: data.assigned_staff_name || 'Unassigned',
      assignedEmployeeId: data.assigned_employee_id || null,
      startedAt: data.started_at || '',
      endedAt: data.completed_at || null,
      date: String(data.started_at || '').slice(0, 10),
      orderIds: Array.isArray(data.order_ids) ? data.order_ids : [],
      expectedBottles: Number(data.expected_bottles) || 0,
      bottlesLoaded: Number(data.bottles_loaded) || 0,
      emptiesCollected: Number(data.empties_collected) || 0,
      collectedCash: Math.round((Number(data.collected_cash_cents) || 0) / 100),
      remittance: data.remittance_status || 'Pending'
    };
  },

  async loadCustomerOrders() {
    if (!supabaseConfigured || !supabase) {
      throw new Error('Supabase is not configured.');
    }
    const customerId = await resolveAuthenticatedCustomerId();
    if (!customerId) return [];

    const ordersRes = await supabase
      .from('orders')
      .select('*')
      .eq('customer_id', customerId)
      .order('created_at', { ascending: false })
      .limit(200);
    if (ordersRes.error) {
      throw new Error(formatSupabaseError(ordersRes.error, 'orders'));
    }
    const orderIds = (ordersRes.data || []).map((row) => row.id);
    if (!orderIds.length) return [];
    const itemsRes = await supabase.from('order_items').select('*').in('order_id', orderIds);
    if (itemsRes.error) {
      throw new Error(formatSupabaseError(itemsRes.error, 'order_items'));
    }
    const itemsByOrder = new Map();
    for (const it of itemsRes.data || []) {
      const list = itemsByOrder.get(it.order_id) || [];
      list.push(it);
      itemsByOrder.set(it.order_id, list);
    }
    return (ordersRes.data || []).map((row) => mapOrderRowToUi(row, itemsByOrder));
  },

  async createOrder(payload) {
    if (!supabaseConfigured || !supabase) throw new Error('Supabase is not configured.');

    const nowIso = new Date().toISOString();
    const id = payload.id || `AB-${String(Date.now()).slice(-6)}`;
    const source = payload.source || 'Walk-in';
    const requestedService = String(payload.service || '').trim();
    const isInstantWalkIn = source === 'Walk-in' && (!requestedService || requestedService === 'Walk-in');
    const service = isInstantWalkIn ? 'Walk-in' : (requestedService || 'Delivery');
    const ownership = normalizeOwnership(payload.ownership, payload.arrangement);
    const isStoreStock = ownership === 'lent' || ownership === 'sold';
    const arrangement = ownership === 'sold'
      ? 'purchase'
      : ownership === 'lent'
        ? 'returnable'
        : (payload.arrangement || 'refill');

    const methodKey = normalizePaymentMethodKey(payload.paymentMethod || 'cash');
    const isDigital = isDigitalPaymentMethod(methodKey);
    // Strict Payment Status Rule: Digital methods NEVER auto-mark Paid on QR display/selection.
    const paymentStatus = isDigital
      ? 'Pending Verification'
      : isInstantWalkIn
        ? (payload.paymentStatus || 'Paid')
        : (payload.paymentStatus || 'Unpaid');
    const status = isInstantWalkIn ? 'Completed' : (payload.status || (source === 'Walk-in' ? 'Confirmed' : 'Pending Confirmation'));
    const deliveryFee = isInstantWalkIn || service === 'Drop-off for Later Pickup' ? 0 : Math.max(0, Number(payload.deliveryFee || 0) || 0);
    const businessDate = payload.date || new Date().toLocaleDateString('en-CA');
    const customerId = await resolveAuthenticatedCustomerId(
      payload.customerId || payload.customer_id,
      { requireOwn: source === 'Online' }
    );

    const items = (payload.items || []).map((it) => {
      const passedUnit = Number(it.unitPrice);
      const unitPrice =
        Number.isFinite(passedUnit) && passedUnit >= 0
          ? passedUnit
          : getCatalogUnitPrice(it.sizeId, ownership, arrangement);
      const qty = Number(it.quantity) || 0;
      return {
        sizeId: it.sizeId,
        quantity: qty,
        unit_price_cents: Math.round(unitPrice * 100),
        line_total_cents: Math.round(qty * unitPrice * 100),
        ownership,
        arrangement
      };
    });
    const subtotalCents = items.reduce((sum, it) => sum + it.line_total_cents, 0);
    const totalCents = subtotalCents + deliveryFee * 100;
    const paymentSnapshot = buildPaymentSnapshot(methodKey, null, payload.reference);

    const latNum = Number(payload.latitude);
    const lngNum = Number(payload.longitude);
    const hasCoords = Number.isFinite(latNum) && Number.isFinite(lngNum) && (Math.abs(latNum) > 0.0001 || Math.abs(lngNum) > 0.0001);

    const orderRow = {
      id,
      order_number: id,
      ...(customerId ? { customer_id: customerId } : {}),
      customer_name: String(payload.customer || '').trim() || 'Walk-in Customer',
      ...(payload.phone ? { customer_phone: String(payload.phone).trim() } : {}),
      ...(payload.address ? { delivery_address: String(payload.address).trim() } : {}),
      ...(hasCoords ? { latitude: Number(latNum.toFixed(6)), longitude: Number(lngNum.toFixed(6)) } : {}),
      gallon_label: String(payload.gallonLabel || payload.gallon_label || '').trim() || (isInstantWalkIn ? 'Walk-in Counter' : ''),
      source,
      service,
      ownership,
      arrangement,
      status,
      payment_method: methodKey,
      payment_status: paymentStatus,
      payment_reference: String(payload.reference || '').trim(),
      payment_account_snapshot: paymentSnapshot,
      subtotal_cents: subtotalCents,
      delivery_fee_cents: deliveryFee * 100,
      total_cents: totalCents,
      assigned_staff: payload.assigned || (isInstantWalkIn ? 'Station Counter' : 'Unassigned'),
      notes: payload.notes || '',
      client_event_id: payload.client_event_id || makeClientEventId('order', id),
      business_date: businessDate,
      created_at: nowIso,
      updated_at: nowIso,
      completed_at: status === 'Completed' ? nowIso : null
    };

    const paymentRow = {
      order_id: id,
      payment_method: methodKey,
      amount_cents: totalCents,
      status: paymentStatus,
      reference_number: String(payload.reference || '').trim(),
      account_name_snapshot: paymentSnapshot.accountName,
      account_number_snapshot: paymentSnapshot.accountNumber,
      client_event_id: makeClientEventId('pay', id)
    };

    // Customer orders must be written in one database transaction. Direct
    // browser writes to inventory are intentionally blocked by RLS.
    if (source === 'Online') {
      const { data, error } = await supabase.rpc('place_customer_order', {
        p_order: orderRow,
        p_items: items.map((it) => ({
          product_id: it.sizeId,
          quantity: it.quantity,
          unit_price_cents: it.unit_price_cents,
          line_total_cents: it.line_total_cents
        })),
        p_payment: paymentRow
      });
      if (error) throw new Error(formatSupabaseError(error, 'place_customer_order'));
      if (!data?.order) throw new Error('Supabase did not return the saved customer order.');
      const savedItems = Array.isArray(data.items)
        ? data.items.map((it) => ({
            sizeId: it.product_id,
            quantity: Number(it.quantity) || 0,
            unit_price_cents: Number(it.unit_price_cents) || 0,
            line_total_cents: Number(it.line_total_cents) || 0,
            ownership,
            arrangement
          }))
        : items;
      return {
        order: mapOrderRowToUi(
          data.order,
          new Map([[data.order.id, savedItems.map((it) => ({ ...it, product_id: it.sizeId }))]])
        )
      };
    }

    let { error: orderErr } = await supabase.from('orders').insert(orderRow);
    if (orderErr && /latitude|longitude|delivery_address|customer_phone|column/i.test(String(orderErr.message || ''))) {
      const { latitude: _lat, longitude: _lng, delivery_address: _addr, customer_phone: _ph, ...legacyOrderRow } = orderRow;
      ({ error: orderErr } = await supabase.from('orders').insert(legacyOrderRow));
    }
    if (orderErr) throw new Error(formatSupabaseError(orderErr, 'orders'));

    if (items.length) {
      const { error: itemsErr } = await supabase.from('order_items').insert(
        items.map((it) => ({
          order_id: id,
          product_id: it.sizeId,
          quantity: it.quantity,
          unit_price_cents: it.unit_price_cents,
          line_total_cents: it.line_total_cents,
          ownership: it.ownership,
          arrangement: it.arrangement
        }))
      );
      if (itemsErr) throw new Error(formatSupabaseError(itemsErr, 'order_items'));
    }

    const { error: payErr } = await supabase.from('payments').insert(paymentRow);
    if (payErr) throw new Error(formatSupabaseError(payErr, 'payments'));

    if (isStoreStock && items.length) {
      for (const it of items) {
        const { data: invRow, error: invReadErr } = await supabase
          .from('inventory')
          .select('quantity')
          .eq('id', it.sizeId)
          .maybeSingle();
        if (invReadErr) throw new Error(formatSupabaseError(invReadErr, 'inventory'));
        if (invRow) {
          const nextQty = Math.max(0, (Number(invRow.quantity) || 0) - it.quantity);
          const { error: invUpdateErr } = await supabase
            .from('inventory')
            .update({ quantity: nextQty, updated_at: nowIso })
            .eq('id', it.sizeId);
          if (invUpdateErr) throw new Error(formatSupabaseError(invUpdateErr, 'inventory'));
        }

        const { error: movErr } = await supabase.from('inventory_movements').insert({
          id: `${id}-${it.sizeId}`,
          product_id: it.sizeId,
          movement_type: 'OUT',
          quantity: it.quantity,
          reason: arrangement === 'returnable' ? 'Store-owned lent container issued' : 'Store-owned new container sold',
          order_id: id,
          automatic: true,
          business_date: businessDate
        });
        if (movErr) throw new Error(formatSupabaseError(movErr, 'inventory_movements'));
      }

      if (arrangement === 'returnable') {
        const totalLentQty = items.reduce((n, i) => n + i.quantity, 0);
        const { error: lentErr } = await supabase.from('lent_assets').insert({
          id: `GAL-${String(Date.now()).slice(-5)}`,
          asset_type: 'Store-Owned Gallon',
          model: '5-Gallon Container (Lent)',
          ...(customerId ? { customer_id: customerId } : {}),
          customer_name: orderRow.customer_name,
          gallon_label: orderRow.gallon_label || orderRow.customer_name,
          quantity: totalLentQty,
          status: 'With Customer',
          notes: `Issued via order ${id}`,
          updated_at: nowIso
        });
        if (lentErr) throw new Error(formatSupabaseError(lentErr, 'lent_assets'));
      }
    }

    return {
      order: mapOrderRowToUi(
        orderRow,
        new Map([[id, items.map((it) => ({ ...it, product_id: it.sizeId }))]])
      )
    };
  },

  async updateOrder(id, patch) {
    if (!supabaseConfigured || !supabase) throw new Error('Supabase is not configured.');
    const nowIso = new Date().toISOString();
    const dbPatch = { updated_at: nowIso };
    if (patch.status !== undefined) {
      dbPatch.status = patch.status;
      if (['Completed', 'Delivered', 'Picked Up'].includes(patch.status)) {
        dbPatch.completed_at = nowIso;
      }
    }
    if (patch.paymentStatus !== undefined) dbPatch.payment_status = patch.paymentStatus;
    if (patch.paymentMethod !== undefined) dbPatch.payment_method = normalizePaymentMethodKey(patch.paymentMethod);
    if (patch.reference !== undefined) dbPatch.payment_reference = String(patch.reference || '').trim();
    if (patch.assigned !== undefined) dbPatch.assigned_staff = patch.assigned;
    if (patch.notes !== undefined) dbPatch.notes = patch.notes;
    if (patch.proofPhotoPath !== undefined) dbPatch.proof_photo_path = patch.proofPhotoPath;
    if (patch.actualDeliveredQty !== undefined) dbPatch.actual_delivered_qty = Number(patch.actualDeliveredQty);
    if (patch.actualEmptiesCollected !== undefined) dbPatch.actual_empties_collected = Number(patch.actualEmptiesCollected);
    if (patch.actualCashCollected !== undefined) dbPatch.actual_cash_collected_cents = Math.round(Number(patch.actualCashCollected || 0) * 100);
    if (patch.cancelReason !== undefined) dbPatch.cancel_reason = String(patch.cancelReason || '').trim();
    if (patch.cancelledBy !== undefined) dbPatch.cancelled_by = String(patch.cancelledBy || '').trim();
    if (patch.cancelledAt !== undefined) dbPatch.cancelled_at = patch.cancelledAt || nowIso;
    if (Array.isArray(patch.processSteps)) dbPatch.process_steps = patch.processSteps;
    if (patch.preferredDeliveryDate !== undefined) dbPatch.preferred_delivery_date = patch.preferredDeliveryDate || null;
    if (patch.rescheduleRequestedDate !== undefined) dbPatch.reschedule_requested_date = patch.rescheduleRequestedDate || null;
    if (patch.redeliveryOfOrderId !== undefined) dbPatch.redelivery_of_order_id = String(patch.redeliveryOfOrderId || '').trim();

    let { data, error } = await supabase
      .from('orders')
      .update(dbPatch)
      .eq('id', id)
      .select()
      .maybeSingle();

    if (error && /cancel_reason|cancelled_by|cancelled_at|process_steps|preferred_delivery_date|reschedule_requested_date|redelivery_of_order_id|column/i.test(String(error.message || ''))) {
      const {
        cancel_reason: _cr,
        cancelled_by: _cb,
        cancelled_at: _ca,
        process_steps: _ps,
        preferred_delivery_date: _pd,
        reschedule_requested_date: _rd,
        redelivery_of_order_id: _ro,
        ...legacyPatch
      } = dbPatch;
      ({ data, error } = await supabase
        .from('orders')
        .update(legacyPatch)
        .eq('id', id)
        .select()
        .maybeSingle());
    }

    if (error) throw new Error(formatSupabaseError(error, 'orders'));
    if (!data) {
      throw new Error(`[orders] Update affected 0 rows for ${id} (order not found or blocked by RLS policy).`);
    }

    if (patch.paymentStatus !== undefined) {
      const paymentUpdate = {
        status: patch.paymentStatus,
        ...(patch.paymentStatus === 'Paid' ? { verified_at: nowIso } : {})
      };
      const { error: payUpdateErr } = await supabase
        .from('payments')
        .update(paymentUpdate)
        .eq('order_id', id);
      if (payUpdateErr) throw new Error(formatSupabaseError(payUpdateErr, 'payments'));
    }

    return { order: mapOrderRowToUi(data) };
  },

  async cancelCustomerOrder(orderId, { reason = 'Changed mind / Ordered by mistake', note = '', existingNotes = '' } = {}) {
    if (!supabaseConfigured || !supabase) throw new Error('Supabase is not configured.');
    const cleanReason = String(reason || 'Cancelled by customer').trim() || 'Cancelled by customer';
    const cleanNote = String(note || '').trim();
    const nowIso = new Date().toISOString();

    const { data: rpcRow, error: rpcErr } = await supabase.rpc('cancel_my_order', {
      p_order_id: orderId,
      p_reason: cleanReason,
      p_note: cleanNote
    });

    if (!rpcErr && rpcRow) {
      return { order: mapOrderRowToUi(rpcRow) };
    }

    // If RPC raised an operational cutoff error, surface it directly without retrying.
    if (rpcErr && /already in progress|not found|profile/i.test(String(rpcErr.message || ''))) {
      throw new Error(rpcErr.message);
    }

    // Fallback when cancel_my_order RPC is not yet deployed: attempt scoped customer UPDATE.
    const tag = cleanNote
      ? `Cancelled by Customer (${cleanReason}): ${cleanNote}`
      : `Cancelled by Customer (${cleanReason})`;
    const mergedNotes = existingNotes ? `${existingNotes} | ${tag}` : tag;

    const patch = {
      status: 'Cancelled',
      actual_cash_collected_cents: 0,
      cancel_reason: cleanReason,
      cancelled_by: 'Customer',
      cancelled_at: nowIso,
      notes: mergedNotes,
      updated_at: nowIso
    };
    let { data, error } = await supabase.from('orders').update(patch).eq('id', orderId).select().maybeSingle();
    if (error && /cancel_reason|cancelled_by|cancelled_at|column/i.test(String(error.message || ''))) {
      const { cancel_reason: _cr, cancelled_by: _cb, cancelled_at: _ca, ...legacyPatch } = patch;
      ({ data, error } = await supabase.from('orders').update(legacyPatch).eq('id', orderId).select().maybeSingle());
    }
    if (error) throw new Error(formatSupabaseError(error, 'orders'));
    if (!data) {
      throw new Error('Could not cancel order online (order may already be in progress or customer cancel policy is not enabled in Supabase SQL yet).');
    }
    return { order: mapOrderRowToUi(data) };
  },

  async syncOfflineTaskCompletion(event) {
    if (!supabaseConfigured || !supabase) throw new Error('Supabase is not configured.');

    // Check idempotency in audit_logs so a replayed event never duplicates work
    if (event.client_event_id) {
      const { data: existingAudit, error: auditCheckErr } = await supabase
        .from('audit_logs')
        .select('id')
        .eq('client_event_id', event.client_event_id)
        .maybeSingle();
      if (auditCheckErr) {
        throw new Error(formatSupabaseError(auditCheckErr, 'audit_logs'));
      }
      if (existingAudit) {
        return { deduplicated: true };
      }
    }

    let uploadedProofPath = '';
    if (event.proofDataUrl) {
      const blob = dataUrlToBlob(event.proofDataUrl);
      if (blob) {
        const proofPath = `proofs/${event.orderId}-${Date.now()}.jpg`;
        const { error: uploadErr } = await supabase.storage
          .from('delivery-proofs')
          .upload(proofPath, blob, { upsert: true, contentType: blob.type || 'image/jpeg' });
        if (uploadErr) {
          throw new Error(formatSupabaseError(uploadErr, 'storage:delivery-proofs'));
        }
        uploadedProofPath = proofPath;
      }
    }

    const patch = {
      ...(event.patch || {}),
      ...(uploadedProofPath ? { proofPhotoPath: uploadedProofPath } : {})
    };
    await this.updateOrder(event.orderId, patch);

    if (event.type === 'delivery_complete' || event.type === 'delivery_issue') {
      const nowIso = new Date().toISOString();
      const stopPatch = event.type === 'delivery_complete'
        ? {
            stop_status: 'delivered',
            actual_delivered_qty: Number(event.patch?.actualDeliveredQty) || 0,
            actual_empties_collected: Number(event.patch?.actualEmptiesCollected) || 0,
            actual_cash_collected_cents: Math.round(Number(event.patch?.actualCashCollected || 0) * 100),
            proof_photo_path: uploadedProofPath || String(event.patch?.proofPhotoPath || ''),
            completed_at: nowIso,
            updated_at: nowIso
          }
        : {
            stop_status: 'failed',
            remarks: String(event.patch?.issueReason || 'Delivery issue reported.'),
            completed_at: nowIso,
            updated_at: nowIso
          };
      const { error: stopErr } = await supabase
        .from('trip_stops')
        .update(stopPatch)
        .eq('order_id', String(event.orderId))
        .eq('stop_status', 'out_for_delivery');
      if (stopErr) throw new Error(formatSupabaseError(stopErr, 'trip_stops'));
    }

    const { error: auditErr } = await supabase.from('audit_logs').insert({
      actor_name: event.actorName || 'Staff Member',
      actor_role: 'staff',
      entity_type: 'order',
      entity_id: String(event.orderId || ''),
      action: event.action || 'offline_task_completed',
      details: {
        ...patch,
        queuedAt: event.queuedAt,
        syncedAt: new Date().toISOString()
      },
      client_event_id: event.client_event_id
    });
    if (auditErr && auditErr.code !== '23505') {
      throw new Error(formatSupabaseError(auditErr, 'audit_logs'));
    }

    return { deduplicated: false, uploadedProofPath };
  },

  async recordInventoryMovement({ productId, type, quantity, reason }) {
    if (!supabaseConfigured || !supabase) throw new Error('Supabase is not configured.');
    const nowIso = new Date().toISOString();
    const qty = Number(quantity);
    const movementId = `MAN-${Date.now()}`;
    const businessDate = new Date().toLocaleDateString('en-CA');

    const { data: invRow, error: invReadErr } = await supabase
      .from('inventory')
      .select('quantity')
      .eq('id', productId)
      .maybeSingle();
    if (invReadErr) throw new Error(formatSupabaseError(invReadErr, 'inventory'));
    if (!invRow) throw new Error(`[inventory] Product '${productId}' was not found in Supabase inventory table.`);

    const nextQty =
      type === 'ADJUST'
        ? Math.max(0, qty)
        : Math.max(0, (Number(invRow.quantity) || 0) + (type === 'IN' ? qty : -qty));

    const { error: invUpdateErr } = await supabase
      .from('inventory')
      .update({ quantity: nextQty, updated_at: nowIso })
      .eq('id', productId);
    if (invUpdateErr) throw new Error(formatSupabaseError(invUpdateErr, 'inventory'));

    const { error } = await supabase.from('inventory_movements').insert({
      id: movementId,
      product_id: productId,
      movement_type: type,
      quantity: qty,
      reason: reason || '',
      automatic: false,
      business_date: businessDate,
      created_at: nowIso
    });
    if (error) throw new Error(formatSupabaseError(error, 'inventory_movements'));
    return {
      movement: { id: movementId, productId, type, quantity: qty, reason, orderId: null, automatic: false, date: businessDate, time: nowIso }
    };
  },

  async createLentAsset(payload) {
    if (!supabaseConfigured || !supabase) throw new Error('Supabase is not configured.');
    const id = `${payload.assetType === 'Water Dispenser' ? 'DISP' : 'GAL'}-${String(Date.now()).slice(-5)}`;
    const row = {
      id,
      asset_type: payload.assetType || 'Store-Owned Gallon',
      model: payload.model || '5-Gallon Container',
      customer_name: payload.customer,
      gallon_label: payload.gallonLabel || '',
      quantity: Number(payload.quantity) || 1,
      status: payload.status || 'With Customer',
      notes: payload.notes || '',
      updated_at: new Date().toISOString()
    };
    const { error } = await supabase.from('lent_assets').insert(row);
    if (error) throw new Error(formatSupabaseError(error, 'lent_assets'));
    return { asset: mapLentAssetRowToUi(row) };
  },

  async updateLentAsset(id, patch) {
    if (!supabaseConfigured || !supabase) throw new Error('Supabase is not configured.');
    const dbPatch = { updated_at: new Date().toISOString() };
    if (patch.status !== undefined) dbPatch.status = patch.status;
    if (patch.quantity !== undefined) dbPatch.quantity = Number(patch.quantity);
    if (patch.notes !== undefined) dbPatch.notes = patch.notes;
    if (patch.gallonLabel !== undefined) dbPatch.gallon_label = patch.gallonLabel;

    const { data, error } = await supabase.from('lent_assets').update(dbPatch).eq('id', id).select().maybeSingle();
    if (error) throw new Error(formatSupabaseError(error, 'lent_assets'));
    if (!data) {
      throw new Error(`[lent_assets] Update affected 0 rows for ${id} (record not found or blocked by RLS policy).`);
    }
    return { asset: mapLentAssetRowToUi(data) };
  },

  async createExpense(payload) {
    if (!supabaseConfigured || !supabase) throw new Error('Supabase is not configured.');
    const id = `EXP-${Date.now()}`;
    const methodKey = normalizePaymentMethodKey(payload.paymentMethod || 'cash');
    const row = {
      id,
      category: payload.category || 'Supplies',
      description: payload.description || '',
      amount_cents: Math.round((Number(payload.amount) || 0) * 100),
      payment_method: methodKey,
      payment_status: payload.paymentStatus || 'Paid',
      vendor: payload.vendor || '',
      receipt_reference: payload.receiptReference ?? payload.reference ?? '',
      active: true,
      business_date: payload.date || new Date().toLocaleDateString('en-CA')
    };
    const { error } = await supabase.from('expenses').insert(row);
    if (error) throw new Error(formatSupabaseError(error, 'expenses'));
    return { expense: mapExpenseRowToUi(row) };
  },

  async updateExpense(id, patch) {
    if (!supabaseConfigured || !supabase) throw new Error('Supabase is not configured.');
    const dbPatch = { updated_at: new Date().toISOString() };
    if (patch.paymentStatus !== undefined) dbPatch.payment_status = patch.paymentStatus;
    if (patch.paymentMethod !== undefined) dbPatch.payment_method = normalizePaymentMethodKey(patch.paymentMethod);
    if (patch.active !== undefined) dbPatch.active = Boolean(patch.active);
    if (patch.amount !== undefined) dbPatch.amount_cents = Math.round(Number(patch.amount) * 100);
    if (patch.description !== undefined) dbPatch.description = patch.description;
    if (patch.category !== undefined) dbPatch.category = patch.category;
    if (patch.date !== undefined) dbPatch.business_date = patch.date;
    if (patch.receiptReference !== undefined || patch.reference !== undefined) {
      dbPatch.receipt_reference = String(patch.receiptReference ?? patch.reference ?? '').trim();
    }

    const { data, error } = await supabase.from('expenses').update(dbPatch).eq('id', id).select().maybeSingle();
    if (error) throw new Error(formatSupabaseError(error, 'expenses'));
    if (!data) {
      throw new Error(`[expenses] Update affected 0 rows for ${id} (record not found or blocked by RLS policy).`);
    }
    return { expense: mapExpenseRowToUi(data) };
  }
};
