import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { HttpAuthError, requireAuthenticatedUser } from '../_shared/auth.ts';
import {
  CASHFREE_API_VERSION,
  cashfreeAmountToPaise,
  getCashfreeBaseUrl
} from '../_shared/cashfree.mjs';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405);
  }

  try {
    const { adminClient, callerId, role } = await requireAuthenticatedUser(req);
    const body = await req.json().catch(() => null);
    const orderId = body?.order_id;

    if (!orderId) {
      return jsonResponse({ error: 'INVALID_REQUEST', message: 'order_id is required.' }, 400);
    }

    const { data: order, error: orderErr } = await adminClient
      .from('orders')
      .select('id, student_id, shop_id, status, payment_status')
      .eq('id', orderId)
      .single();

    if (orderErr || !order) {
      return jsonResponse({ error: 'ORDER_NOT_FOUND', message: 'Order not found.' }, 404);
    }

    // Verify caller owns the order, is authorised shopkeeper, or is super_admin
    let authorized = role === 'SUPER_ADMIN' || order.student_id === callerId;
    if (!authorized && role === 'SHOPKEEPER') {
      const { data: staff } = await adminClient
        .from('shop_staff')
        .select('id')
        .eq('user_id', callerId)
        .eq('shop_id', order.shop_id)
        .eq('staff_role', 'SHOPKEEPER')
        .eq('is_authorized', true)
        .maybeSingle();
      authorized = Boolean(staff);
    }

    if (!authorized) {
      return jsonResponse({ error: 'FORBIDDEN', message: 'Not authorised for this order.' }, 403);
    }

    const { data: payment } = await adminClient
      .from('payments')
      .select('*')
      .eq('order_id', order.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!payment) {
      return jsonResponse({ order, payment: null }, 200);
    }

    const cfClientId = Deno.env.get('CASHFREE_APP_ID');
    const cfClientSecret = Deno.env.get('CASHFREE_SECRET_KEY');
    const cfMode = Deno.env.get('CASHFREE_ENV') || 'sandbox';

    if (!cfClientId || !cfClientSecret) {
      return jsonResponse({ order, payment, note: 'Gateway credentials absent' }, 200);
    }

    // Query Cashfree server-to-server for authoritative payment records
    const cfPaymentsRes = await fetch(
      `${getCashfreeBaseUrl(cfMode)}/orders/${payment.provider_order_id}/payments`,
      {
        headers: {
          'x-api-version': CASHFREE_API_VERSION,
          'x-client-id': cfClientId,
          'x-client-secret': cfClientSecret
        }
      }
    );

    const paymentsList = await cfPaymentsRes.json().catch(() => []);
    if (cfPaymentsRes.ok && Array.isArray(paymentsList) && paymentsList.length > 0) {
      const successTxn = paymentsList.find((p) => p.payment_status === 'SUCCESS');
      const latestTxn = successTxn || paymentsList[0];
      const cfStatus = String(latestTxn.payment_status || '').toUpperCase();

      let outcome = 'PENDING';
      if (cfStatus === 'SUCCESS') outcome = 'SUCCESS';
      else if (cfStatus === 'FAILED' || cfStatus === 'USER_DROPPED') outcome = 'FAILED';

      if (outcome !== 'PENDING') {
        const cfPaymentId = latestTxn.cf_payment_id ? String(latestTxn.cf_payment_id) : '';
        await adminClient.rpc('process_payment_event', {
          p_provider_order_id: payment.provider_order_id,
          p_provider_payment_id: cfPaymentId,
          p_event_key: `verify:${payment.provider_order_id}:${cfStatus}:${cfPaymentId}`,
          p_event_type: `VERIFY_${cfStatus}`,
          p_payment_outcome: outcome,
          p_amount_paise: cashfreeAmountToPaise(latestTxn.payment_amount ?? payment.amount_paise / 100),
          p_currency: String(latestTxn.payment_currency || 'INR'),
          p_raw_payload: latestTxn
        });
      }
    }

    const { data: freshOrder } = await adminClient
      .from('orders')
      .select('*')
      .eq('id', order.id)
      .single();

    return jsonResponse({ order: freshOrder, payment_status: freshOrder?.payment_status }, 200);
  } catch (err) {
    if (err instanceof HttpAuthError) {
      return jsonResponse({ error: err.code, message: err.message }, err.status);
    }
    return jsonResponse({ error: 'INTERNAL_ERROR', message: 'Unexpected server error.' }, 500);
  }
});
