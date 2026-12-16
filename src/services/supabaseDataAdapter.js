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
import { generateShortOrderId, hashToSixDigits } from '../utils/shortIds.js';

export const isDispenserAsset = ({ id, assetType }) =>
  /^disp-/i.test(id || '') || /dispenser/i.test(assetType || '');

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

export function mapOrderRowToUi(row, itemsByOrderId = new Map()) {
  const methodKey = normalizePaymentMethodKey(row.payment_method);
  const methodLabel = getPaymentMethodMeta(methodKey).label;
  const items = itemsByOrderId.get(row.id) || [];
  const totalCents = Number(row.total_cents) || 0;
  const hasAmountPaidCents = row.amount_paid_cents !== undefined && row.amount_paid_cents !== null;
  const hasRemainingCents = row.remaining_balance_cents !== undefined && row.remaining_balance_cents !== null;
  const hasDownPaymentCents = row.down_payment_required_cents !== undefined && row.down_payment_required_cents !== null;
  const payStatus = row.payment_status || 'Unpaid';
  const isPaidRow = String(payStatus).trim().toLowerCase() === 'paid';

  // Authoritative centavo mapping: NEVER fabricate paid amounts for unverified orders,
  // and NEVER turn an authoritative Paid order into ₱0 paid when a pre-migration row has amount_paid_cents = 0/NULL.
  const amountPaidCents = hasAmountPaidCents
    ? (isPaidRow && Number(row.amount_paid_cents) === 0 && totalCents > 0 ? totalCents : Number(row.amount_paid_cents))
    : (isPaidRow ? totalCents : null);
  const remainingBalanceCents = hasRemainingCents
    ? (isPaidRow && Number(row.remaining_balance_cents) === totalCents && amountPaidCents === totalCents ? 0 : Number(row.remaining_balance_cents))
    : (amountPaidCents != null ? Math.max(0, totalCents - amountPaidCents) : null);
  const downPaymentRequiredCents = hasDownPaymentCents ? Math.max(0, Number(row.down_payment_required_cents)) : 0;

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
    paymentStatus: payStatus,
    payment_status: payStatus,
    paymentOption: row.payment_option || '',
    payment_option: row.payment_option || '',
    paymentMethod: methodLabel,
    paymentMethodKey: methodKey,
    method: methodLabel,
    reference: row.payment_reference || '',
    paymentReference: row.payment_reference || '',
    paymentReferenceReview: row.payment_reference_review || '',
    payment_reference_review: row.payment_reference_review || '',
    paymentReferenceReviewReason: row.payment_reference_review_reason || '',
    paymentSnapshot: row.payment_account_snapshot || {},
    paymentAccountSnapshot: row.payment_account_snapshot || {},
    amount: totalCents / 100,
    totalAmount: totalCents / 100,
    amountPaid: amountPaidCents != null ? amountPaidCents / 100 : null,
    amount_paid_cents: amountPaidCents,
    remainingBalance: remainingBalanceCents != null ? remainingBalanceCents / 100 : null,
    remaining_balance_cents: remainingBalanceCents,
    downPaymentRequired: downPaymentRequiredCents / 100,
    down_payment_required_cents: downPaymentRequiredCents,
    downPaymentPercent: row.down_payment_percent != null ? Number(row.down_payment_percent) : 0,
    isRush: Boolean(row.is_rush),
    rushFee: row.rush_fee_cents != null ? Number(row.rush_fee_cents) / 100 : 0,
    rushFeePercent: row.rush_fee_percent != null ? Number(row.rush_fee_percent) : 0,
    deliveryFee: (Number(row.delivery_fee_cents) || 0) / 100,
    deliveryDistanceKm: row.delivery_distance_km != null ? Number(row.delivery_distance_km) : null,
    deliveryFeeBreakdown: row.delivery_fee_breakdown || '',
    totalCents,
    ownership: row.ownership || 'own',
    arrangement: row.arrangement || 'refill',
    assigned: row.assigned_staff || 'Unassigned',
    assignedEmployeeId: row.assigned_employee_id || null,
    staffTaskKind: row.staff_task_kind || null,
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
    actualCashCollected: (Number(row.actual_cash_collected_cents) || 0) / 100,
    cancelReason: row.cancel_reason || '',
    cancelledBy: row.cancelled_by || '',
    cancelledAt: row.cancelled_at || null,
    cancellationRequestStatus: row.cancellation_request_status || '',
    cancellationRequestReason: row.customer_cancel_reason || '',
    cancellationRequestNote: row.customer_cancel_note || '',
    cancellationRequestedAt: row.customer_cancel_requested_at || null,
    cancellationReviewedBy: row.customer_cancel_reviewed_by || '',
    cancellationReviewedAt: row.customer_cancel_reviewed_at || null,
    cancellationReviewNote: row.customer_cancel_review_note || '',
    processSteps: Array.isArray(row.process_steps) ? row.process_steps : [],
    preferredDeliveryDate: row.preferred_delivery_date || '',
    rescheduleRequestedDate: row.reschedule_requested_date || '',
    redeliveryOfOrderId: row.redelivery_of_order_id || '',
    assignedBottleIds: Array.isArray(row.assigned_bottle_ids) ? row.assigned_bottle_ids : [],
    bottleChanges: Array.isArray(row.bottle_changes) ? row.bottle_changes : [],
    requiresManagerVerification: Boolean(row.requires_manager_verification),
    managerVerificationStatus: row.manager_verification_status || '',
    manager_verification_status: row.manager_verification_status || '',
    managerVerificationReasons: Array.isArray(row.manager_verification_reasons) ? row.manager_verification_reasons : [],
    managerVerifiedBy: row.manager_verified_by || '',
    managerVerifiedAt: row.manager_verified_at || null,
    managerVerificationNote: row.manager_verification_note || '',
    verificationClaimedBy: row.verification_claimed_by || null,
    verificationClaimedByName: row.verification_claimed_by_name || '',
    verificationClaimedAt: row.verification_claimed_at || null,
    verificationEscalatedAt: row.verification_escalated_at || null,
    verificationEscalationNote: row.verification_escalation_note || '',
    carriedOverAt: row.carried_over_at || null,
    carriedOverDays: Number(row.carried_over_days || 0),
    eodClassification: row.eod_classification || '',
    items: items.map((it) => ({
      sizeId: it.product_id,
      quantity: Number(it.quantity) || 0,
      unit_price_cents: Number(it.unit_price_cents) || 0,
      line_total_cents: Number(it.line_total_cents) || 0,
      unit_cost_snapshot_cents: it.unit_cost_snapshot_cents == null ? null : Number(it.unit_cost_snapshot_cents),
      product_name_snapshot: it.product_name_snapshot || '',
      ownership: it.ownership || row.ownership || 'own',
      arrangement: it.arrangement || row.arrangement || 'refill',
      isCustomRefill: Boolean(it.is_custom_refill),
      customCapacityLiters: it.custom_capacity_liters != null ? Number(it.custom_capacity_liters) : null,
      totalLiters: it.total_liters != null ? Number(it.total_liters) : null,
      waterType: it.water_type_snapshot || ''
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
    amount: (Number(row.amount_cents) || 0) / 100,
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
    customerId: row.customer_id || null,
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
    if (requireOwn) throw new Error('Sign in to your customer account before placing this order.');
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
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
    const { data, error } = await supabase.functions.invoke('invite-employee', { body: employee });
    if (error) {
      const context = error.context;
      if (error.name === 'FunctionsFetchError') {
        console.error('[AquaBest:invite-employee] Invitation service request failed', context || error);
        throw new Error('Could not reach the employee invitation service. Check your connection and try again.');
      }
      if (context instanceof Response) {
        const body = await context.clone().json().catch(() => null);
        const detail = body?.message || body?.error || body?.msg || '';
        console.error('[AquaBest:invite-employee] Invitation service rejected the request', {
          status: context.status,
          detail: detail || body
        });
        throw new Error('The employee invitation could not be sent. Check the employee details and try again.');
      }
      throw new Error(formatSupabaseError(error, 'invite-employee'));
    }
    if (data?.error) {
      console.error('[AquaBest:invite-employee] Invitation service returned an error', data.error);
      throw new Error('The employee invitation could not be sent. Check the employee details and try again.');
    }
    return data;
  },

  async updateEmployee(id, patch) {
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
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
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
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
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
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
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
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
      throw new Error('Shared station data is unavailable on this device. Contact the system administrator. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env.');
    }

    // Never query the protected employee roster as `anon`.
    const { data: authState, error: authStateError } = await supabase.auth.getSession();
    if (authStateError) throw new Error(formatSupabaseError(authStateError, 'auth-session'));
    const authUser = authState.session?.user || null;
    const hasAuthenticatedUser = Boolean(authUser);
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

    const teamAvatarUrls = new Map();
    if (hasAuthenticatedUser) {
      const signPaths = async (rows) => {
        if (!Array.isArray(rows) || !rows.length) return;
        await Promise.all(rows.map(async ({ auth_user_id: authUserId, avatar_path: avatarPath }) => {
          if (!authUserId || !avatarPath || teamAvatarUrls.has(authUserId)) return;
          const { data, error } = await supabase.storage.from('profile-avatars').createSignedUrl(avatarPath, 3600);
          if (!error && data?.signedUrl) teamAvatarUrls.set(authUserId, data.signedUrl);
        }));
      };
      try {
        const [teamRes, customerAvatarRes, myProfileRes] = await Promise.all([
          Promise.resolve(supabase.rpc('list_team_profile_avatars')).catch(() => ({ data: null, error: true })),
          Promise.resolve(supabase.rpc('list_customer_profile_avatars')).catch(() => ({ data: null, error: true })),
          Promise.resolve(supabase.rpc('get_my_account_profile')).catch(() => ({ data: null, error: true }))
        ]);
        if (!teamRes?.error && Array.isArray(teamRes?.data)) {
          await signPaths(teamRes.data);
        }
        if (!customerAvatarRes?.error && Array.isArray(customerAvatarRes?.data)) {
          await signPaths(customerAvatarRes.data);
        }
        if (!myProfileRes?.error && myProfileRes?.data?.avatar_path && authUser?.id && !teamAvatarUrls.has(authUser.id)) {
          await signPaths([{ auth_user_id: authUser.id, avatar_path: myProfileRes.data.avatar_path }]);
        }
      } catch {
        // Older deployments can continue rendering initials until the avatar access migration is applied.
      }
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
    const tripIdByOrder = new Map();
    for (const stop of tripStopsRes.data || []) {
      if (stop.order_id && !tripIdByOrder.has(stop.order_id)) tripIdByOrder.set(stop.order_id, stop.trip_id);
    }
    const orders = (ordersRes.data || []).map((row) => {
      const mapped = mapOrderRowToUi(row, itemsByOrder);
      const assignedEmployee = employeesById.get(row.assigned_employee_id)
        || employeesByName.get(String(row.assigned_staff || '').trim().toLowerCase());
      const customer = customersById.get(row.customer_id);
      return {
        ...mapped,
        tripId: tripIdByOrder.get(row.id) || null,
        assignedUserId: assignedEmployee?.auth_user_id || null,
        assignedAvatarUrl: assignedEmployee?.auth_user_id ? (teamAvatarUrls.get(assignedEmployee.auth_user_id) || '') : '',
        customerUserId: customer?.auth_user_id || null,
        customerAvatarUrl: customer?.auth_user_id ? (teamAvatarUrls.get(customer.auth_user_id) || '') : ''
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
      containerType: m.container_type || '',
      stockOrigin: m.stock_origin || '',
      bottleCondition: m.bottle_condition || '',
      acquiredYear: m.acquired_year ?? null,
      cycleCount: m.cycle_count ?? null,
      lifespanYears: m.lifespan_years ?? null,
      type: m.movement_type,
      quantity: Number(m.quantity) || 0,
      reason: m.reason || '',
      orderId: m.order_id || null,
      automatic: Boolean(m.automatic),
      date: m.business_date,
      time: m.created_at
    }));
    const lentAssets = (assetsRes.data || []).map(mapLentAssetRowToUi).filter((asset) => !isDispenserAsset(asset));
    const stopsByTrip = new Map();
    for (const stop of tripStopsRes.data || []) {
      const stops = stopsByTrip.get(stop.trip_id) || [];
      stops.push(stop);
      stopsByTrip.set(stop.trip_id, stops);
    }
    const trips = (tripsRes.data || []).map((t) => ({
      id: t.id,
      orderId: t.id,
      customer: `Trip ${hashToSixDigits(t.id)}`,
      address: '',
      items: `${t.bottles_loaded || 0} bottle(s)`,
      status: t.trip_status === 'Active' || t.trip_status === 'Out for Delivery'
        ? 'active'
        : t.trip_status === 'Completed'
          ? 'Delivered'
          : t.trip_status || 'active',
      paymentStatus: t.remittance_status === 'Verified' ? 'Paid' : 'Unpaid',
      amount: (Number(t.collected_cash_cents) || 0) / 100,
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
        cashCollected: (Number(stop.actual_cash_collected_cents) || 0) / 100,
        completedAt: stop.completed_at || null
      })),
      expectedBottles: Number(t.expected_bottles) || 0,
      bottlesLoaded: Number(t.bottles_loaded) || 0,
      emptiesCollected: Number(t.empties_collected) || 0,
      collectedCash: (Number(t.collected_cash_cents) || 0) / 100,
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
      // primary_role is the current employee profile field; role is retained for legacy rows.
      role: e.primary_role || e.role || 'staff',
      primaryRole: e.primary_role || e.role || 'staff',
      active: e.status === 'active' || e.active === true,
      status: e.status === 'active' || e.active === true ? 'Active' : 'Inactive',
      phone: e.phone || '',
      email: e.email || '',
      contact: e.phone || e.email || '',
      avatarUrl: teamAvatarUrls.get(e.auth_user_id) || ''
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
        avatarUrl: customer.auth_user_id ? (teamAvatarUrls.get(customer.auth_user_id) || '') : '',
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
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
    const ids = [...new Set((orderIds || []).map((id) => String(id || '').trim()).filter(Boolean))];
    if (!ids.length) throw new Error('Select at least one delivery order for this trip.');
    const { data, error } = await supabase.rpc('dispatch_delivery_orders', { p_order_ids: ids });
    if (error) throw new Error(formatSupabaseError(error, 'delivery_trips'));
    if (!data?.id) throw new Error('The delivery trip was not saved. Refresh and try again.');
    return {
      id: data.id,
      orderId: data.id,
      customer: `Trip ${hashToSixDigits(data.id)}`,
      address: '',
      items: `${Number(data.bottles_loaded) || 0} bottle(s)`,
      status: data.trip_status === 'Active' ? 'active' : data.trip_status,
      paymentStatus: data.remittance_status === 'Verified' ? 'Paid' : 'Unpaid',
      amount: (Number(data.collected_cash_cents) || 0) / 100,
      driver: data.assigned_staff_name || 'Unassigned',
      assignedEmployeeId: data.assigned_employee_id || null,
      startedAt: data.started_at || '',
      endedAt: data.completed_at || null,
      date: String(data.started_at || '').slice(0, 10),
      orderIds: Array.isArray(data.order_ids) ? data.order_ids : ids,
      expectedBottles: Number(data.expected_bottles) || 0,
      bottlesLoaded: Number(data.bottles_loaded) || 0,
      emptiesCollected: Number(data.empties_collected) || 0,
      collectedCash: (Number(data.collected_cash_cents) || 0) / 100,
      remittance: data.remittance_status || 'Pending'
    };
  },

  async closeDeliveryTrip(tripId) {
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
    const { data, error } = await supabase.rpc('close_delivery_trip', { p_trip_id: String(tripId || '') });
    if (error) throw new Error(formatSupabaseError(error, 'delivery_trips'));
    if (!data?.id) throw new Error('The delivery trip could not be closed. Refresh and try again.');
    return {
      id: data.id,
      orderId: data.id,
      customer: `Trip ${hashToSixDigits(data.id)}`,
      address: '',
      items: `${Number(data.bottles_loaded) || 0} bottle(s)`,
      status: data.trip_status === 'Completed' ? 'Delivered' : data.trip_status,
      paymentStatus: data.remittance_status === 'Verified' ? 'Paid' : 'Unpaid',
      amount: (Number(data.collected_cash_cents) || 0) / 100,
      driver: data.assigned_staff_name || 'Unassigned',
      assignedEmployeeId: data.assigned_employee_id || null,
      startedAt: data.started_at || '',
      endedAt: data.completed_at || null,
      date: String(data.started_at || '').slice(0, 10),
      orderIds: Array.isArray(data.order_ids) ? data.order_ids : [],
      expectedBottles: Number(data.expected_bottles) || 0,
      bottlesLoaded: Number(data.bottles_loaded) || 0,
      emptiesCollected: Number(data.empties_collected) || 0,
      collectedCash: (Number(data.collected_cash_cents) || 0) / 100,
      remittance: data.remittance_status || 'Pending'
    };
  },

  async loadCustomerOrders() {
    if (!supabaseConfigured || !supabase) {
      throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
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
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');

    const nowIso = new Date().toISOString();
    const id = payload.id || generateShortOrderId();
    const source = payload.source || 'Walk-in';
    const requestedService = String(payload.service || '').trim();
    const isInstantWalkIn = source === 'Walk-in' && (!requestedService || requestedService === 'Walk-in');
    const service = isInstantWalkIn ? 'Walk-in' : (requestedService || 'Delivery');
    const ownership = normalizeOwnership(payload.ownership, payload.arrangement);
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
      const isCustom = Boolean(it.isCustomRefill || it.is_custom_refill);
      const passedUnit = Number(it.unitPrice);
      const unitPrice =
        Number.isFinite(passedUnit) && passedUnit >= 0
          ? passedUnit
          : getCatalogUnitPrice(it.sizeId, ownership, arrangement);
      const qty = Number(it.quantity) || 0;
      const lineTotalCents =
        it.lineTotal != null && Number.isFinite(Number(it.lineTotal))
          ? Math.round(Number(it.lineTotal) * 100)
          : qty * Math.round(unitPrice * 100);
      return {
        sizeId: it.sizeId,
        quantity: qty,
        unit_price_cents: Math.round(unitPrice * 100),
        line_total_cents: lineTotalCents,
        ownership,
        arrangement,
        ...(isCustom
          ? {
              is_custom_refill: true,
              custom_capacity_liters: Number(it.customCapacityLiters ?? it.custom_capacity_liters ?? 0),
              total_liters: Number(it.totalLiters ?? it.total_liters ?? 0),
              price_per_liter_cents: Math.round(Number(it.pricePerLiter ?? 0) * 100),
              water_type_snapshot: String(it.waterType || it.water_type_snapshot || '').trim()
            }
          : {})
      };
    });
    const subtotalCents = items.reduce((sum, it) => sum + it.line_total_cents, 0);
    const deliveryFeeCents = Math.round(deliveryFee * 100);
    const isRush = Boolean(payload.isRush ?? payload.is_rush);
    const rushFeeCents = isRush ? Math.max(0, Math.round(Number(payload.rushFee || 0) * 100)) : 0;
    const totalCents = subtotalCents + deliveryFeeCents + rushFeeCents;
    const downPaymentRequiredCents = Math.min(
      totalCents,
      Math.max(0, Math.round(Number(payload.downPaymentRequired ?? 0) * 100))
    );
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
      delivery_fee_cents: deliveryFeeCents,
      is_rush: isRush,
      rush_fee_cents: rushFeeCents,
      rush_fee_percent: isRush ? Number(payload.rushFeePercent || 0) : 0,
      payment_option: payload.paymentOption || (isDigital ? 'full_online' : 'pos_standard'),
      down_payment_percent: Number(payload.downPaymentPercent || 0),
      down_payment_required_cents: downPaymentRequiredCents,
      total_cents: totalCents,
      assigned_staff: payload.assigned || (isInstantWalkIn ? 'Station Counter' : 'Unassigned'),
      notes: payload.notes || '',
      requires_manager_verification: Boolean(payload.requiresManagerVerification),
      manager_verification_status: payload.managerVerificationStatus || (payload.requiresManagerVerification ? 'pending' : 'none'),
      manager_verification_reasons: Array.isArray(payload.managerVerificationReasons) ? payload.managerVerificationReasons : [],
      preferred_delivery_date: payload.preferredDeliveryDate || null,
      redelivery_of_order_id: payload.redeliveryOfOrderId || null,
      client_event_id: payload.client_event_id || crypto.randomUUID(),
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

    const rpcItems = items.map((it) => ({
      product_id: it.sizeId,
      quantity: it.quantity,
      ...(it.is_custom_refill
        ? {
            is_custom_refill: true,
            custom_capacity_liters: it.custom_capacity_liters,
            total_liters: it.total_liters,
            price_per_liter_cents: it.price_per_liter_cents,
            water_type_snapshot: it.water_type_snapshot
          }
        : {})
    }));

    const { data, error } = await supabase.rpc('record_order_v2', {
      p_order: orderRow,
      p_items: rpcItems,
      p_payment: paymentRow
    });
    if (error) throw new Error(formatSupabaseError(error, 'record_order_v2'));
    if (!data?.order || !Array.isArray(data.items)) throw new Error('The server did not acknowledge this order.');
    if (ownership === 'lent') {
      // Bottle IDs are assigned by a deferred trigger after the RPC builds its response.
      const { data: savedOrder } = await supabase.from('orders')
        .select('assigned_bottle_ids')
        .eq('id', data.order.id)
        .maybeSingle();
      if (savedOrder) data.order.assigned_bottle_ids = savedOrder.assigned_bottle_ids;
    }
    return { order: mapOrderRowToUi(data.order, new Map([[data.order.id, data.items]])) };
  },

  async loadCashRemittances({ dateFrom = '', dateTo = '', limit = 500 } = {}) {
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
    const safeLimit = Math.min(1000, Math.max(1, Number(limit) || 500));
    let query = supabase
      .from('cash_remittances')
      .select('*')
      .not('order_id', 'is', null)
      .order('business_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(safeLimit);
    if (dateFrom) query = query.gte('business_date', dateFrom);
    if (dateTo) query = query.lte('business_date', dateTo);
    const { data, error } = await query;
    if (error) throw new Error(formatSupabaseError(error, 'cash_remittances'));
    return Array.isArray(data) ? data : [];
  },

  async loadCashHandoverBatches({ dateFrom = '', dateTo = '', limit = 500 } = {}) {
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
    const safeLimit = Math.min(1000, Math.max(1, Number(limit) || 500));
    let query = supabase
      .from('cash_handover_batches')
      .select('*')
      .order('business_date', { ascending: false })
      .order('batch_sequence', { ascending: false })
      .limit(safeLimit);
    if (dateFrom) query = query.gte('business_date', dateFrom);
    if (dateTo) query = query.lte('business_date', dateTo);
    const { data, error } = await query;
    if (error) {
      if (error.code === '42P01' || error.code === 'PGRST205' || /cash_handover_batches/i.test(String(error.message || ''))) {
        return { batches: [], unsupported: true };
      }
      throw new Error(formatSupabaseError(error, 'cash_handover_batches'));
    }
    return { batches: Array.isArray(data) ? data : [], unsupported: false };
  },

  async verifyLegacyCashHandoverGroup({ remittanceIds = [], countedCents, note = '', reportDiscrepancy = false }) {
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
    const cleanIds = [...new Set((Array.isArray(remittanceIds) ? remittanceIds : []).filter(Boolean))];
    if (!cleanIds.length) throw new Error('Select at least one cash remittance to verify.');
    const { data, error } = await supabase.rpc('verify_legacy_cash_handover_group', {
      p_remittance_ids: cleanIds,
      p_counted_cents: countedCents,
      p_note: String(note || '').trim(),
      p_report_discrepancy: Boolean(reportDiscrepancy)
    });
    if (error) {
      // Fallback ONLY when RPC migration 202612170002 is not yet applied AND there is a single remittance
      // (never reuse group counted total across multiple individual orders!)
      const missingRpc = error.code === 'PGRST202' || /verify_legacy_cash_handover_group/i.test(String(error.message || ''));
      if (missingRpc && cleanIds.length === 1) {
        return this.reviewCashRemittance(cleanIds[0], countedCents, String(note || '').trim(), Boolean(reportDiscrepancy));
      }
      if (missingRpc && cleanIds.length > 1) {
        throw new Error('Grouped legacy cash verification requires applying database migration 202612170002 so multi-order totals are never double-counted. Verify individual remittances or apply the pending migration.');
      }
      throw new Error(formatSupabaseError(error, 'verify_legacy_cash_handover_group'));
    }
    if (!data?.id) throw new Error('The grouped cash handover confirmation was not saved.');
    return data;
  },

  async submitCashRemittance(id) {
    const { data, error } = await supabase.rpc('submit_order_remittance_v2', { p_order_id: id });
    if (error || !data?.id) throw new Error(error?.message || 'The server did not acknowledge the handover.');
    return data;
  },

  async recordRemittanceFollowup(id, status, action, reason) {
    const { data, error } = await supabase.rpc('record_remittance_followup', {
      p_id: id, p_expected_status: status, p_action: action, p_reason: reason
    });
    if (error || !data?.id) throw new Error(error?.message || 'The server did not acknowledge the handover response.');
    return data;
  },

  async reviewCashRemittance(id, amountCents, note, disputed) {
    const { data, error } = await supabase.rpc('review_order_remittance_v2', {
      p_id: id, p_counted: amountCents, p_note: note, p_disputed: disputed
    });
    if (error || !data?.id) throw new Error(error?.message || 'The server did not acknowledge the review.');
    return data;
  },

  async claimOrderTasks(ids, kind) {
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
    const { data, error } = await supabase.rpc('claim_order_tasks', { p_ids: ids, p_kind: kind });
    if (error) {
      if (/selected order is not ready for this task/i.test(String(error.message || ''))) {
        throw new Error('This order changed before it could be claimed. Refresh the queue and try again. If it still appears unavailable, ask a manager to check its status.');
      }
      throw new Error(formatSupabaseError(error, 'claim_order_tasks'));
    }
    if (!Array.isArray(data) || data.length !== new Set(ids).size) throw new Error('The server did not acknowledge the selected tasks.');
    return data.map(row => mapOrderRowToUi(row));
  },

  async confirmCustomerOrder(id) {
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
    const { data, error } = await supabase.rpc('confirm_customer_order_v2', { p_order_id: id });
    if (error) throw new Error(formatSupabaseError(error, 'confirm_customer_order_v2'));
    if (data?.id !== id) throw new Error('The server did not acknowledge the order confirmation.');
    return mapOrderRowToUi(data);
  },

  async reviewPaymentReference(id, reference, decision, reason) {
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
    const { data, error } = await supabase.rpc('review_order_payment_reference', {
      p_order_id: id, p_expected_reference: reference, p_decision: decision, p_reason: reason
    });
    if (error) throw new Error(formatSupabaseError(error, 'review_order_payment_reference'));
    if (data?.id !== id) throw new Error('The server did not acknowledge the review.');
    return mapOrderRowToUi(data);
  },

  async submitPaymentReference(id, reference) {
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
    const { data, error } = await supabase.rpc('submit_order_payment_reference', {
      p_order_id: id, p_reference: reference
    });
    if (error) throw new Error(formatSupabaseError(error, 'submit_order_payment_reference'));
    if (data?.id !== id) throw new Error('The server did not acknowledge the payment reference.');
    return mapOrderRowToUi(data);
  },

  async updateOrder(id, patch) {
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
    if (patch.status === 'Cancelled') {
      const { data, error } = await supabase.rpc('cancel_unpaid_order_as_supervisor', {
        p_order_id: id,
        p_reason: patch.cancelReason || 'Order cancelled by the station',
        p_note: patch.cancelNote || ''
      });
      if (error) throw new Error(formatSupabaseError(error, 'cancel_unpaid_order_as_supervisor'));
      if (data?.id !== id) throw new Error('The server did not acknowledge cancellation.');
      return { order: mapOrderRowToUi(data) };
    }
    const nowIso = new Date().toISOString();
    const isFinalDelivery = ['Completed', 'Delivered', 'Picked Up'].includes(patch.status);
    const shouldVerifyPayment = patch.paymentStatus === 'Paid' || isFinalDelivery;
    const dbPatch = { updated_at: nowIso };
    if (patch.status !== undefined) {
      dbPatch.status = patch.status;
      if (isFinalDelivery) {
        dbPatch.completed_at = nowIso;
      }
    }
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
    if (patch.managerVerificationStatus !== undefined) dbPatch.manager_verification_status = patch.managerVerificationStatus;
    if (patch.managerVerifiedBy !== undefined) dbPatch.manager_verified_by = String(patch.managerVerifiedBy || '').trim();
    if (patch.managerVerifiedAt !== undefined) dbPatch.manager_verified_at = patch.managerVerifiedAt || null;
    if (patch.managerVerificationNote !== undefined) dbPatch.manager_verification_note = String(patch.managerVerificationNote || '').trim();

    if (shouldVerifyPayment) {
      // Phase B3: Read authoritative order state BEFORE mutating status so a failed payment verification
      // can NEVER leave a Delivered/Completed order half-committed or fabricate cash from total_cents.
      const currentRes = await supabase
        .from('orders')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (currentRes.error) throw new Error(formatSupabaseError(currentRes.error, 'orders'));
      const currentRow = currentRes.data;
      if (!currentRow) {
        throw new Error(`[orders] Order ${id} was not found or is restricted by permissions.`);
      }

      const methodKey = normalizePaymentMethodKey(currentRow.payment_method || 'cash');
      const isDigitalOrder = isDigitalPaymentMethod(methodKey);
      const alreadyPaid = currentRow.payment_status === 'Paid';

      // Verify/settle payment FIRST (unless already Paid and caller is only advancing operational status)
      let verifiedRow = currentRow;
      if (!alreadyPaid || patch.paymentStatus === 'Paid') {
        if (isFinalDelivery && isDigitalOrder && currentRow.payment_status !== 'Paid' && currentRow.payment_status !== 'Partially Paid' && patch.paymentStatus !== 'Paid') {
          throw new Error('Electronic payment must be verified before marking this order Delivered or Completed.');
        }

        const remainingCents = Math.max(
          0,
          Number(currentRow.total_cents || 0) - Number(currentRow.amount_paid_cents || 0)
        );

        let cashCents;
        if (!isDigitalOrder || currentRow.payment_status === 'Partially Paid') {
          if (patch.actualCashCollected !== undefined && patch.actualCashCollected !== null) {
            cashCents = Math.round(Number(patch.actualCashCollected) * 100);
          } else if (patch.paymentStatus === 'Paid') {
            cashCents = remainingCents;
          } else {
            throw new Error('Enter the exact cash amount collected before completing this order.');
          }
        }

        const verifyPayload = Object.fromEntries(Object.entries({
          notes: patch.notes,
          proof_photo_path: patch.proofPhotoPath,
          expected_reference: isDigitalOrder ? (patch.expectedReference ?? currentRow.payment_reference) : undefined,
          actual_cash_collected_cents: cashCents,
          actual_delivered_qty: patch.actualDeliveredQty,
          actual_empties_collected: patch.actualEmptiesCollected
        }).filter(([, value]) => value !== undefined));

        const { data: vData, error: vError } = await supabase.rpc('verify_order_payment', {
          p_order_id: id,
          p_change: verifyPayload
        });
        if (vError) throw new Error(formatSupabaseError(vError, 'verify_order_payment'));
        if (!vData?.id) throw new Error('The server did not acknowledge payment verification.');
        verifiedRow = vData;
      }

      // Only AFTER payment is verified/settled, apply non-payment operational fields (e.g., status, assigned_staff)
      const { actual_cash_collected_cents: _acc, ...safeOpPatch } = dbPatch;
      const hasOperationalChanges = Object.keys(safeOpPatch).length > 1;
      if (hasOperationalChanges) {
        const opRes = await supabase
          .from('orders')
          .update(safeOpPatch)
          .eq('id', id)
          .select()
          .maybeSingle();
        if (opRes.error) throw new Error(formatSupabaseError(opRes.error, 'orders'));
        if (opRes.data) verifiedRow = opRes.data;
      }

      return { order: mapOrderRowToUi(verifiedRow) };
    }
    if (patch.paymentMethod !== undefined || patch.reference !== undefined || patch.paymentStatus === 'Refunded') {
      throw new Error('Changing the recorded payment requires an authorized correction workflow.');
    }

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

    return { order: mapOrderRowToUi(data) };
  },

  async cancelCustomerOrder(orderId, { reason = 'Changed mind / Ordered by mistake', note = '' } = {}) {
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
    const { data, error } = await supabase.rpc('cancel_my_order', {
      p_order_id: orderId,
      p_reason: reason.trim(),
      p_note: note.trim()
    });
    if (error) throw new Error(formatSupabaseError(error, 'cancel_my_order'));
    if (!data?.id) throw new Error('The server did not acknowledge cancellation.');
    return { order: mapOrderRowToUi(data) };
  },

  async reviewCustomerCancellation(orderId, decision, note = '') {
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
    const { data, error } = await supabase.rpc('review_customer_order_cancellation', {
      p_order_id: orderId,
      p_decision: decision,
      p_note: String(note || '').trim()
    });
    if (error) throw new Error(formatSupabaseError(error, 'review_customer_order_cancellation'));
    if (!data?.id) throw new Error('The cancellation review was not saved. Refresh the order and try again.');
    return { order: mapOrderRowToUi(data) };
  },

  async autoCancelOverdueOrdersPast8pm() {
    if (!supabaseConfigured || !supabase) {
      return { ok: false, cancelledIds: [], error: 'Shared station data is unavailable on this device.' };
    }
    try {
      const { data, error } = await supabase.rpc('auto_cancel_overdue_orders_past_8pm');
      if (error) {
        return {
          ok: false,
          cancelledIds: [],
          error: formatSupabaseError(error, 'auto_cancel_overdue_orders_past_8pm')
        };
      }
      const ids = Array.isArray(data)
        ? data.map((row) => (typeof row === 'string' ? row : row?.id)).filter(Boolean)
        : [];
      return { ok: true, cancelledIds: ids, error: '' };
    } catch (err) {
      return {
        ok: false,
        cancelledIds: [],
        error: formatSupabaseError(err, 'auto_cancel_overdue_orders_past_8pm')
      };
    }
  },

  async syncOfflineTaskCompletion(event) {
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');

    if (event.type === 'delivery_complete' || event.type === 'delivery_issue') {
      const { data: session, error: userError } = await supabase.auth.getUser();
      if (userError || !session.user) throw new Error('Sign in to record this delivery.');
      const delivered = event.type === 'delivery_complete';
      let path = null;
      if (delivered) {
        const blob = dataUrlToBlob(event.proofDataUrl);
        if (!blob || !['image/jpeg', 'image/png', 'image/webp'].includes(blob.type)) throw new Error('Select a JPEG, PNG or WebP delivery photo.');
        const key = encodeURIComponent(event.client_event_id);
        path = 'proofs/' + session.user.id + '/' + key;
        const { error } = await supabase.storage.from('delivery-proofs').upload(path, blob, { upsert: false, contentType: blob.type });
        if (error && String(error.statusCode) !== '409' && error.error !== 'Duplicate') throw new Error(formatSupabaseError(error, 'storage:delivery-proofs'));
      }
      const { data, error } = await supabase.rpc('record_delivery_outcome_v2', {
        p_key: event.client_event_id, p_order_id: event.orderId,
        p_result: delivered ? 'delivered' : 'failed', p_delivered: delivered ? event.patch.actualDeliveredQty : null,
        p_cash: delivered ? Math.round(Number(event.patch.actualCashCollected ?? 0) * 100) : null,
        p_proof: path, p_note: delivered ? String(event.patch.notes || '').slice(0, 1500) : event.patch.issueReason
      });
      if (error || (!data?.order_id && !data?.stop_id)) {
        throw new Error(error ? formatSupabaseError(error, 'record_delivery_outcome_v2') : 'The server did not acknowledge delivery completion.');
      }
      return { uploadedProofPath: path, deliveryResult: data };
    }

    if (event.type === 'delivery_cancel') {
      const { data, error } = await supabase.rpc('cancel_delivery_order_as_staff', {
        p_order_id: event.orderId,
        p_reason: event.patch?.cancelReason || 'Customer unavailable / No receiver',
        p_note: event.patch?.cancelNote || event.patch?.notes || ''
      });
      if (error || !data?.id) throw new Error(formatSupabaseError(error, 'cancel_delivery_order_as_staff'));
      return { order: mapOrderRowToUi(data) };
    }

    const { data, error } = await supabase.rpc('record_staff_task_progress', {
      p_key: event.client_event_id,
      p_order_id: event.orderId,
      p_kind: event.type,
      p_qty: event.patch?.actualEmptiesCollected ?? null
    });
    if (error || !data?.id) throw new Error(error?.message || 'The server did not acknowledge this task.');
    return { order: mapOrderRowToUi(data) };
  },

  async recordInventoryMovement({
    productId,
    containerType = '',
    type,
    quantity,
    reason,
    stockOrigin = '',
    condition = '',
    acquiredYear = null,
    cycleCount = null,
    lifespanYears = null,
    rackLabel = '',
    requestKey = crypto.randomUUID()
  }) {
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
    const cleanQty = Number(quantity);
    const cleanReason = String(reason || '').trim();
    const isSecondHandIn = type === 'IN' && String(stockOrigin).toLowerCase() === 'second_hand';
    const isNewIn = type === 'IN' && String(stockOrigin).toLowerCase() === 'new';

    const v3Result = await supabase.rpc('record_stock_movement_v3', {
      p_key: requestKey,
      p_product: productId,
      p_type: type,
      p_quantity: cleanQty,
      p_reason: cleanReason,
      p_container_type: containerType || null,
      p_stock_origin: stockOrigin || null,
      p_bottle_condition: isSecondHandIn ? (condition || 'Good') : null,
      p_acquired_year: isSecondHandIn && acquiredYear ? Number(acquiredYear) : null,
      p_cycle_count: isSecondHandIn && cycleCount !== null && cycleCount !== '' ? Number(cycleCount) : null,
      p_lifespan_years: isSecondHandIn && lifespanYears ? Number(lifespanYears) : null,
      p_rack_label: isSecondHandIn ? (rackLabel || 'Station Rack') : null
    });

    if (!v3Result.error && Number.isInteger(v3Result.data?.quantity)) {
      return {
        movement: v3Result.data.movement,
        quantity: v3Result.data.quantity,
        createdBottleIds: v3Result.data.created_bottle_ids || []
      };
    }

    const missingV3 = v3Result.error && (
      v3Result.error.code === 'PGRST202' ||
      /record_stock_movement_v3/i.test(String(v3Result.error.message || ''))
    );
    if (v3Result.error && !missingV3) {
      throw new Error(formatSupabaseError(v3Result.error, 'record_stock_movement_v3'));
    }

    // Backward-compatible fallback to v2 RPC when v3 migration is not yet applied
    const metaTag = isSecondHandIn
      ? `[Second-Hand · ${condition || 'Good'}${acquiredYear ? ` · Yr ${acquiredYear}` : ''}${cycleCount !== null && cycleCount !== '' ? ` · ${cycleCount} cycles` : ''}] `
      : isNewIn
        ? '[New Stock · Untouched] '
        : '';
    const { data, error } = await supabase.rpc('record_stock_movement_v2', {
      p_key: requestKey,
      p_product: productId,
      p_type: type,
      p_quantity: cleanQty,
      p_reason: `${metaTag}${cleanReason}`.trim()
    });
    if (error) throw new Error(formatSupabaseError(error, 'record_stock_movement_v2'));
    if (!Number.isInteger(data?.quantity)) throw new Error('The server did not acknowledge the inventory balance.');
    return { movement: data.movement, quantity: data.quantity, createdBottleIds: [] };
  },

  async createExpense(payload) {
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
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
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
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
  },

  async listMyStaffActivityHistory(limit = 100) {
    if (!supabaseConfigured || !supabase) return [];
    const { data, error } = await supabase.rpc('list_my_staff_activity_history', { p_limit: limit });
    if (error) {
      if (error.code === 'PGRST202' || /list_my_staff_activity_history/i.test(String(error.message || ''))) return [];
      throw new Error(formatSupabaseError(error, 'list_my_staff_activity_history'));
    }
    const rows = Array.isArray(data) ? data : [];
    return rows.map((row) => {
      const details = row?.details && typeof row.details === 'object' ? row.details : {};
      const actionKey = String(row?.action || row?.event_type || 'activity');
      const orderRef = String(
        details.order_ref || details.order_id || (row?.entity_type === 'order' ? row?.entity_id : '') || ''
      ).trim();
      const customerName = String(details.customer_name || '').trim();
      const occurredAt = row?.created_at || row?.occurred_at || '';
      const eventId = String(row?.id || row?.event_id || `${actionKey}-${row?.entity_id || 'evt'}-${occurredAt}`);

      let summary = String(details.reason || details.note || details.summary || '').trim();
      if (!summary) {
        if (actionKey === 'task_reassigned') {
          summary = `Reassigned from ${details.previous_staff_name || 'previous staff'} to ${details.new_staff_name || 'new staff'}${details.reason ? ` (${details.reason})` : ''}`;
        } else if (actionKey === 'task_carried_over') {
          summary = `Carried over (${details.days_carried_over || 1}d · ${details.status || 'Active'})`;
        } else if (actionKey === 'handover_auto_recorded') {
          const php = Number(details.cash_cents || 0) / 100;
          summary = php > 0 ? `Auto-recorded ₱${php.toFixed(2)} cash handover` : 'Cash handover recorded';
        } else if (actionKey === 'cash_handover_verified' || actionKey === 'cash_handover_discrepancy') {
          const counted = Number(details.counted_cash_cents ?? 0) / 100;
          const expected = Number(details.expected_cash_cents ?? 0) / 100;
          summary = `Counted ₱${counted.toFixed(2)} vs expected ₱${expected.toFixed(2)}`;
        } else if (actionKey === 'bottle_handover_submitted' || actionKey === 'bottle_handover_verified' || actionKey === 'bottle_handover_discrepancy') {
          summary = `${details.verified_qty ?? details.reported_qty ?? 0} bottle(s) (${String(details.bottle_ownership || 'station').replace(/_/g, ' ')})`;
        } else if (actionKey === 'delivery_delivered') {
          const php = Number(details.cash_cents || 0) / 100;
          summary = php > 0 ? `Delivered · ₱${php.toFixed(2)} cash collected` : 'Delivered (prepaid)';
        }
      }

      return {
        id: eventId,
        event_id: eventId,
        created_at: occurredAt,
        occurred_at: occurredAt,
        action: actionKey,
        event_type: actionKey,
        category: row?.category || 'Operations',
        entity_type: row?.entity_type || 'order',
        entity_id: row?.entity_id || orderRef,
        order_ref: orderRef,
        customer_name: customerName,
        actor_name: row?.actor_name || '',
        actor_role: row?.actor_role || '',
        summary,
        details
      };
    });
  },

  async loadBottleHandoverBatches({ dateFrom = '', dateTo = '', limit = 300 } = {}) {
    if (!supabaseConfigured || !supabase) {
      return { batches: [], unsupported: true };
    }
    const safeLimit = Math.min(1000, Math.max(1, Number(limit) || 300));
    let query = supabase
      .from('bottle_handover_batches')
      .select('*')
      .order('business_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(safeLimit);
    if (dateFrom) query = query.gte('business_date', dateFrom);
    if (dateTo) query = query.lte('business_date', dateTo);
    const { data, error } = await query;
    if (error) {
      if (error.code === '42P01' || error.code === 'PGRST205' || /bottle_handover_batches/i.test(String(error.message || ''))) {
        return { batches: [], unsupported: true };
      }
      throw new Error(formatSupabaseError(error, 'bottle_handover_batches'));
    }
    return { batches: Array.isArray(data) ? data : [], unsupported: false };
  },

  async submitBottleHandover({
    requestKey = crypto.randomUUID(),
    bottleOwnership = 'station_loan_return',
    bottleType = '5gal_round',
    productId = 'purified_round5',
    reportedQty = 1,
    reportedDamagedQty = 0,
    reportedBottleIds = [],
    tripId = null,
    orderId = null,
    customerId = null,
    note = ''
  }) {
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
    const { data, error } = await supabase.rpc('submit_bottle_handover', {
      p_key: requestKey,
      p_bottle_ownership: bottleOwnership,
      p_bottle_type: bottleType,
      p_product_id: productId || null,
      p_reported_qty: Math.floor(Number(reportedQty) || 0),
      p_reported_damaged_qty: Math.floor(Number(reportedDamagedQty) || 0),
      p_reported_bottle_ids: Array.isArray(reportedBottleIds) ? reportedBottleIds : [],
      p_trip_id: tripId || null,
      p_order_id: orderId || null,
      p_customer_id: customerId || null,
      p_note: String(note || '').trim()
    });
    if (error) throw new Error(formatSupabaseError(error, 'submit_bottle_handover'));
    if (!data?.id) throw new Error('The bottle handover submission was not acknowledged.');
    return data;
  },

  async verifyBottleHandover({
    requestKey = crypto.randomUUID(),
    batchId,
    verifiedQty,
    verifiedDamagedQty = 0,
    verifiedBottleIds = [],
    note = '',
    reportDiscrepancy = false
  }) {
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
    const { data, error } = await supabase.rpc('verify_bottle_handover', {
      p_key: requestKey,
      p_batch_id: batchId,
      p_verified_qty: Math.floor(Number(verifiedQty) || 0),
      p_verified_damaged_qty: Math.floor(Number(verifiedDamagedQty) || 0),
      p_verified_bottle_ids: Array.isArray(verifiedBottleIds) ? verifiedBottleIds : [],
      p_note: String(note || '').trim(),
      p_report_discrepancy: Boolean(reportDiscrepancy)
    });
    if (error) throw new Error(formatSupabaseError(error, 'verify_bottle_handover'));
    if (!data?.id) throw new Error('The bottle handover verification was not acknowledged.');
    return data;
  },

  async reassignCarriedOverOrder(orderId, targetEmployeeId, reason) {
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
    const { data, error } = await supabase.rpc('reassign_carried_over_order', {
      p_order_id: orderId,
      p_target_employee_id: targetEmployeeId,
      p_reason: String(reason || '').trim()
    });
    if (error) throw new Error(formatSupabaseError(error, 'reassign_carried_over_order'));
    if (!data?.id) throw new Error('The reassignment was not saved. Refresh and try again.');
    return { order: mapOrderRowToUi(data) };
  },

  async claimOrderVerification(orderId) {
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
    const { data, error } = await supabase.rpc('claim_order_verification', { p_order_id: orderId });
    if (error) {
      const missingRpc = error.code === 'PGRST202' || /claim_order_verification/i.test(String(error.message || ''));
      if (missingRpc) {
        return { claimed: true, fallback: true, order: null };
      }
      throw new Error(formatSupabaseError(error, 'claim_order_verification'));
    }
    return { claimed: true, fallback: false, order: data ? mapOrderRowToUi(data) : null };
  },

  async verifyCashHandoverBatch({ batchId, countedCents, note = '', reportDiscrepancy = false }) {
    if (!supabaseConfigured || !supabase) throw new Error('Shared station data is unavailable on this device. Contact the system administrator.');
    const { data, error } = await supabase.rpc('verify_cash_handover_batch', {
      p_batch_id: batchId,
      p_counted_cents: countedCents,
      p_note: String(note || '').trim(),
      p_report_discrepancy: Boolean(reportDiscrepancy)
    });
    if (error) throw new Error(formatSupabaseError(error, 'verify_cash_handover_batch'));
    if (!data?.id) throw new Error('The cash handover confirmation was not saved.');
    return data;
  }
};
