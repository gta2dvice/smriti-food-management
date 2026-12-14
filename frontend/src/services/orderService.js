import { DASHBOARD_ORDER_WINDOW_MS, retryEarlyReadiness } from '../lib/shopkeeperOperations.js';
import { supabase, supabaseConfigStatus } from '../lib/supabase.js';
import { savePaymentCartSnapshot, savePendingPaymentOrderId } from '../lib/paymentReturn.js';

let cashfreeInstance = null;

function sanitizedOrderDiagnostic(error) {
  const sanitize = (value, limit = 240) => String(value || '')
    .replace(/[\w.+-]+@[\w.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[redacted-id]')
    .slice(0, limit);

  return {
    code: sanitize(error?.code || 'UNKNOWN', 80),
    status: Number.isFinite(Number(error?.status ?? error?.statusCode))
      ? Number(error?.status ?? error?.statusCode)
      : null,
    message: sanitize(error?.message),
    details: sanitize(error?.details),
    hint: sanitize(error?.hint, 160)
  };
}

async function getCashfreeSdk() {
  if (!cashfreeInstance) {
    const { load } = await import('@cashfreepayments/cashfree-js');
    const mode = supabaseConfigStatus.cashfreeEnv === 'production' ? 'production' : 'sandbox';
    cashfreeInstance = await load({ mode });
  }
  return cashfreeInstance;
}

async function openCashfreeCheckout(paymentSessionId) {
  const cashfree = await getCashfreeSdk();
  const sdkResult = await cashfree.checkout({
    paymentSessionId,
    redirectTarget: '_self'
  });
  if (sdkResult?.error) return { error: new Error(sdkResult.error.message || 'Checkout failed.') };
  return { error: null };
}

/**
 * Initiates checkout securely:
 * 1. Calls cashfree-initiate Edge Function (DB computes prices & reserves stock).
 * 2. Launches Cashfree Web SDK with paymentSessionId.
 */
export async function initiateCheckoutAndPay({
  shopId,
  counterId = null,
  items,
  specialInstructions = '',
  studentId = ''
}) {
  if (!supabase) return { error: new Error('Supabase not configured') };

  const { data, error } = await supabase.functions.invoke('cashfree-initiate', {
    body: {
      shop_id: shopId,
      counter_id: counterId,
      items: items.map((i) => ({ food_item_id: i.id, quantity: i.quantity })),
      special_instructions: specialInstructions
    }
  });

  if (!error && data?.existing_order && data?.order_id) {
    savePendingPaymentOrderId(data.order_id);
    return { error: null, data };
  }

  if (error || data?.error || !data?.payment_session_id) {
    if (data?.order_id) savePendingPaymentOrderId(data.order_id);
    return {
      error: new Error(data?.message || error?.message || 'Unable to initiate payment.'),
      data
    };
  }

  savePendingPaymentOrderId(data.order_id);
  savePaymentCartSnapshot(data.order_id, items, studentId);
  const checkout = await openCashfreeCheckout(data.payment_session_id);
  if (checkout.error) return { error: checkout.error, data };

  return { data };
}

/** Reopens Cashfree for a server-verified failed attempt on the existing order. */
export async function retryCheckoutPayment(orderId) {
  if (!supabase) return { error: new Error('Supabase not configured') };
  const { data, error } = await supabase.functions.invoke('cashfree-initiate', {
    body: { order_id: orderId }
  });
  if (error || data?.error || !data?.payment_session_id || data?.order_id !== orderId) {
    return {
      error: new Error(data?.message || error?.message || 'Unable to retry this payment.'),
      data
    };
  }
  savePendingPaymentOrderId(data.order_id);
  const checkout = await openCashfreeCheckout(data.payment_session_id);
  if (checkout.error) return { error: checkout.error, data };
  return { data };
}

export async function verifyOrderPayment(orderId) {
  if (!supabase) return { error: new Error('Supabase not configured') };
  return supabase.functions.invoke('cashfree-verify', {
    body: { order_id: orderId }
  });
}

export async function cancelStudentOrder(orderId, reason = 'Cancelled by student') {
  if (!supabase) return { error: new Error('Supabase not configured') };
  return supabase.rpc('cancel_order_by_student', {
    p_order_id: orderId,
    p_reason: reason
  });
}

export async function fetchStudentOrders(studentId) {
  if (!supabase) return { data: null, error: new Error('Supabase is not configured') };
  if (!studentId) return { data: null, error: new Error('Student account is unavailable') };

  let result;
  try {
    result = await supabase
      .from('orders')
      .select('*, shops(name_en, name_hi), order_items(*), order_events(*)')
      .eq('student_id', studentId)
      .order('placed_at', { ascending: false });
  } catch (error) {
    console.error('[orders] Student order retrieval threw unexpectedly', sanitizedOrderDiagnostic(error));
    return { data: null, error };
  }

  const { data, error } = result;

  if (error) {
    console.error('[orders] Student order retrieval failed', sanitizedOrderDiagnostic(error));
    return { data: null, error };
  }

  const orders = data || [];
  if (!orders.length) return { data: orders, error: null };

  // Ratings are optional history metadata. A not-yet-deployed ratings migration must
  // never make the primary, owner-scoped order history query fail.
  const orderIds = orders.map((order) => order.id).filter(Boolean);
  let ratingResult;
  try {
    ratingResult = await supabase
      .from('order_ratings')
      .select('id, order_id, rating, feedback, created_at')
      .in('order_id', orderIds);
  } catch (error) {
    console.warn('[orders] Optional order ratings request threw', sanitizedOrderDiagnostic(error));
    return {
      data: orders.map((order) => ({ ...order, order_ratings: [] })),
      error: null
    };
  }
  const { data: ratings, error: ratingsError } = ratingResult;

  if (ratingsError) {
    console.warn('[orders] Optional order ratings unavailable', sanitizedOrderDiagnostic(ratingsError));
    return {
      data: orders.map((order) => ({ ...order, order_ratings: [] })),
      error: null
    };
  }

  const ratingsByOrder = new Map();
  for (const rating of ratings || []) {
    const existing = ratingsByOrder.get(rating.order_id) || [];
    existing.push(rating);
    ratingsByOrder.set(rating.order_id, existing);
  }

  return {
    data: orders.map((order) => ({ ...order, order_ratings: ratingsByOrder.get(order.id) || [] })),
    error: null
  };
}

/** Returns only this student's active paid order IDs and aggregate queue counts. */
export async function fetchMyOrderQueueEstimates() {
  if (!supabase) return { data: [], error: null };
  return supabase.rpc('get_my_order_queue_estimates');
}

/** Rating writes are constrained by the order_ratings RLS policy and unique order constraint. */
export async function submitOrderRating({ orderId, rating, feedback }) {
  if (!supabase) return { data: null, error: new Error('Unable to submit rating.') };
  return supabase
    .from('order_ratings')
    .insert({ order_id: orderId, rating, feedback: feedback?.trim() || null })
    .select('id, order_id, rating, feedback, created_at')
    .single();
}

/** Admin-only RLS permits this page to view rating and feedback without student identity fields. */
export async function fetchAdminRatings() {
  if (!supabase) return { data: [], error: null };
  return supabase
    .from('order_ratings')
    .select('id, rating, feedback, created_at, orders!inner(order_number, shop_id, shops(name_en, name_hi))')
    .order('created_at', { ascending: false })
    .limit(200);
}

/** Aggregate count and average over all verified completed-order ratings; Super Admin-only. */
export async function fetchAdminRatingSummary() {
  if (!supabase) return { data: null, error: null };
  return supabase.rpc('get_admin_rating_summary');
}

/** Shopkeepers receive only aggregate ratings for an assigned shop. */
export async function fetchShopRatingSummary(shopId) {
  if (!supabase || !shopId) return { data: null, error: null };
  return supabase.rpc('get_shop_rating_summary', { p_shop_id: shopId });
}

export async function fetchShopOrders(shopId) {
  if (!supabase || !shopId) return { data: [], error: null };
  const pageSize = 200;
  const selectOrderDetails = '*, order_items(*), order_events(*)';
  const recentPage = (offset) => supabase
    .from('orders')
    .select(selectOrderDetails)
    .eq('shop_id', shopId)
    .in('payment_status', ['PAID', 'REFUND_ELIGIBLE', 'REFUND_PENDING', 'REFUNDED'])
    .order('placed_at', { ascending: false })
    .order('id', { ascending: false })
    .range(offset, offset + pageSize - 1);
  const [recentResult, firstActivePage] = await Promise.all([
    recentPage(0),
    supabase
      .from('orders')
      .select(selectOrderDetails)
      .eq('shop_id', shopId)
      .eq('payment_status', 'PAID')
      .in('status', ['NEW', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP'])
      .order('placed_at', { ascending: true })
      .range(0, pageSize - 1)
  ]);

  if (recentResult.error) return recentResult;
  if (firstActivePage.error) return firstActivePage;

  const activeOrders = [...(firstActivePage.data || [])];
  for (let offset = pageSize; (firstActivePage.data || []).length === pageSize; offset += pageSize) {
    const { data, error } = await supabase
      .from('orders')
      .select(selectOrderDetails)
      .eq('shop_id', shopId)
      .eq('payment_status', 'PAID')
      .in('status', ['NEW', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP'])
      .order('placed_at', { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) return { data: null, error };
    activeOrders.push(...(data || []));
    if ((data || []).length < pageSize) break;
  }

  const cutoff = Date.now() - DASHBOARD_ORDER_WINDOW_MS;
  let page = recentResult.data || [];
  const recentOrders = [...page];
  while (page.length === pageSize && Date.parse(page.at(-1).placed_at) > cutoff) {
    const result = await recentPage(recentOrders.length);
    if (result.error) return { data: null, error: result.error };
    page = result.data || [];
    recentOrders.push(...page);
  }

  const ordersById = new Map();
  for (const order of [...activeOrders, ...recentOrders]) ordersById.set(order.id, order);
  const data = [...ordersById.values()].sort((a, b) => Date.parse(b.placed_at) - Date.parse(a.placed_at));
  return { data, error: null };
}

export async function acceptOrder(orderId) {
  if (!supabase) return { error: new Error('Supabase not configured') };
  return supabase.rpc('accept_order', { p_order_id: orderId });
}

export async function rejectOrder(orderId, reason, unavailableItemIds = []) {
  if (!supabase) return { error: new Error('Supabase not configured') };
  if (unavailableItemIds.length) {
    return supabase.rpc('reject_order_with_unavailable_items', {
      p_order_id: orderId, p_reason: reason, p_item_ids: unavailableItemIds
    });
  }
  return supabase.rpc('reject_order', { p_order_id: orderId, p_reason: reason });
}

export async function markOrderPreparing(orderId) {
  if (!supabase) return { error: new Error('Supabase not configured') };
  return supabase.rpc('mark_order_preparing', { p_order_id: orderId });
}

export async function markOrderReady(orderId) {
  if (!supabase) return { error: new Error('Supabase not configured') };
  return retryEarlyReadiness(() => supabase.rpc('mark_order_ready', { p_order_id: orderId }));
}

export async function initiateOrderRefund(orderId) {
  if (!supabase) return { error: new Error('Supabase not configured') };
  return supabase.functions.invoke('cashfree-refund', {
    body: { order_id: orderId }
  });
}

export async function reconcilePendingPayments() {
  if (!supabase) return { error: new Error('Supabase not configured') };
  return supabase.functions.invoke('reconcile-payments', { body: {} });
}

export async function fetchDailySummary(shopId, dateStr = null) {
  if (!supabase || !shopId) return { data: null, error: null };
  return supabase.rpc('get_daily_summary', {
    p_shop_id: shopId,
    p_date: dateStr
  });
}

/**
 * Subscribes to authorized Realtime updates on orders (and refunds) with reconnect resync.
 */
export function subscribeToOrdersRealtime({
  channelName,
  filter,
  onOrderEvent,
  onStatusChange,
  onReconnectResync,
  onNewOrder
}) {
  if (!supabase) return () => {};

  let hasSubscribedOnce = false;

  const channel = supabase
    .channel(channelName)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'orders', ...(filter ? { filter } : {}) },
      (payload) => {
        onOrderEvent?.(payload);
        onNewOrder?.(payload);
      }
    )
    .subscribe((status) => {
      onStatusChange?.(status);
      if (status === 'SUBSCRIBED') {
        if (hasSubscribedOnce) {
          onReconnectResync?.();
        }
        hasSubscribedOnce = true;
      }
    });

  return () => {
    supabase.removeChannel(channel);
  };
}
