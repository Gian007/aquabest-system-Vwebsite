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
    if (!product.name?.trim() || !Number.isFinite(price) || price < 0 || !Number.isFinite(purchasePrice) || purchasePrice < 0) {
      throw new Error('Enter a product name and valid prices.');
    }
    const id = String(product.id || product.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')).slice(0, 80);
    const row = {
      id,
      name: product.name.trim(),
      container_type: product.containerType || product.category || 'Water Refill',
      refill_price_cents: Math.round(price * 100),
      purchase_price_cents: Math.round(purchasePrice * 100),
      category: product.category || 'Water Refill',
      description: product.description || '',
      image_url: product.image || '',
      availability: product.availability || 'Walk-in & Online',
      active: product.active !== false,
      updated_at: new Date().toISOString()
    };
    const { data, error } = await supabase.from('products').upsert(row).select('*').single();
    if (error) throw new Error(formatSupabaseError(error, 'products'));
    return {
      id: data.id, name: data.name, category: data.category, description: data.description,
      price: data.refill_price_cents / 100, purchasePrice: data.purchase_price_cents / 100,
      active: Boolean(data.active), image: data.image_url || '', availability: data.availability
    };
  },

  async updateProduct(id, patch) {
    if (!supabaseConfigured || !supabase) throw new Error('Supabase is not configured.');
    const row = { updated_at: new Date().toISOString() };
    if (patch.active !== undefined) row.active = Boolean(patch.active);
    const { data, error } = await supabase.from('products').update(row).eq('id', id).select('id, active').single();
    if (error) throw new Error(formatSupabaseError(error, 'products'));
    return data;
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
      category: p.category || 'Water Refill',
      description: p.description || '',
      price: Number(p.refill_price_cents || 0) / 100,
      purchasePrice: Number(p.purchase_price_cents || 0) / 100,
      active: p.active !== false,
      image: p.image_url || '',
      availability: p.availability || 'Walk-in & Online'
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
      employeesRes,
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
      employeesRequest,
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
      ['employees', employeesRes.error],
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

    const orders = (ordersRes.data || []).map((row) => mapOrderRowToUi(row, itemsByOrder));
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
    const trips = (tripsRes.data || []).map((t) => ({
      id: t.id,
      orderId: t.id,
      customer: `Trip ${String(t.id).slice(0, 8)}`,
      address: '',
      items: `${t.bottles_loaded || 0} bottle(s)`,
      status: t.trip_status || 'Active',
      paymentStatus: t.remittance_status === 'Verified' ? 'Paid' : 'Unpaid',
      amount: Math.round((Number(t.collected_cash_cents) || 0) / 100),
      driver: t.assigned_staff_name || 'Unassigned',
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

    return {
      mode: 'supabase',
      backendStatus: tableErrors.length ? 'degraded' : 'online',
      backendError: tableErrors.join(' | '),
      tableErrors,
      metadata: { name: 'AquaBest Supabase BaaS', synthetic: false },
      refreshedAt: new Date().toISOString(),
      operationalSettings: null,
      employees,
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
      const unitPrice = getCatalogUnitPrice(it.sizeId, ownership, arrangement);
      const qty = Number(it.quantity) || 0;
      return {
        sizeId: it.sizeId,
        quantity: qty,
        unit_price_cents: unitPrice * 100,
        line_total_cents: qty * unitPrice * 100,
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

    const { error: payErr } = await supabase.from('payments').insert({
      order_id: id,
      payment_method: methodKey,
      amount_cents: totalCents,
      status: paymentStatus,
      reference_number: String(payload.reference || '').trim(),
      account_name_snapshot: paymentSnapshot.accountName,
      account_number_snapshot: paymentSnapshot.accountNumber,
      client_event_id: makeClientEventId('pay', id)
    });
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

    const { data, error } = await supabase
      .from('orders')
      .update(dbPatch)
      .eq('id', id)
      .select()
      .maybeSingle();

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
