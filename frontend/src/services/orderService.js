import { load } from '@cashfreepayments/cashfree-js';
import { supabase, supabaseConfigStatus } from '../lib/supabase.js';

let cashfreeInstance = null;

async function getCashfreeSdk() {
  if (!cashfreeInstance) {
    const mode = supabaseConfigStatus.cashfreeEnv === 'production' ? 'production' : 'sandbox';
    cashfreeInstance = await load({ mode });
  }
  return cashfreeInstance;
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
  specialInstructions = ''
}) {
  if (!supabase) return { error: new Error('Supabase not configured') };

  const { data, error } = await supabase.functions.invoke('cashfree-initiate', {
    body: {
      shop_id: shopId,
      counter_id: counterId,
      items: items.map((i) => ({ food_item_id: i.id, quantity: i.quantity })),
      special_instructions: specialInstructions,
      return_base_url: window.location.origin
    }
  });

  if (error || data?.error || !data?.payment_session_id) {
    return {
      error: new Error(data?.message || error?.message || 'Unable to initiate payment.')
    };
  }

  const cashfree = await getCashfreeSdk();
  const sdkResult = await cashfree.checkout({
    paymentSessionId: data.payment_session_id,
    redirectTarget: '_self'
  });

  if (sdkResult?.error) {
    return { error: new Error(sdkResult.error.message || 'Checkout failed.') };
  }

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
  if (!supabase || !studentId) return { data: [], error: null };
  return supabase
    .from('orders')
    .select(
      '*, shops(name_en, name_hi), order_items(*), order_events(*)'
    )
    .eq('student_id', studentId)
    .order('placed_at', { ascending: false });
}

export async function fetchShopOrders(shopId) {
  if (!supabase || !shopId) return { data: [], error: null };
  return supabase
    .from('orders')
    .select(
      '*, order_items(*), order_events(*)'
    )
    .eq('shop_id', shopId)
    .order('placed_at', { ascending: false })
    .limit(200);
}

export async function acceptOrder(orderId) {
  if (!supabase) return { error: new Error('Supabase not configured') };
  return supabase.rpc('accept_order', { p_order_id: orderId });
}

export async function rejectOrder(orderId, reason) {
  if (!supabase) return { error: new Error('Supabase not configured') };
  return supabase.rpc('reject_order', { p_order_id: orderId, p_reason: reason });
}

export async function markOrderPreparing(orderId) {
  if (!supabase) return { error: new Error('Supabase not configured') };
  return supabase.rpc('mark_order_preparing', { p_order_id: orderId });
}

export async function markOrderReady(orderId) {
  if (!supabase) return { error: new Error('Supabase not configured') };
  return supabase.rpc('mark_order_ready', { p_order_id: orderId });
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
  onReconnectResync
}) {
  if (!supabase) return () => {};

  let hasSubscribedOnce = false;

  const channel = supabase
    .channel(channelName)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'orders', ...(filter ? { filter } : {}) },
      (payload) => onOrderEvent?.(payload)
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'refunds' },
      (payload) => onOrderEvent?.(payload)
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
