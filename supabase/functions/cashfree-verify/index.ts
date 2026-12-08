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
    if (role !== 'SUPER_ADMIN' && role !== 'STUDENT') {
      return jsonResponse({ error: 'FORBIDDEN', message: 'Not authorised to verify student orders.' }, 403);
    }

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

    // Students may verify only their own checkout; Super Admins may support any order.
    if (role === 'STUDENT' && order.student_id !== callerId) {
      return jsonResponse({ error: 'FORBIDDEN', message: 'Not authorised for this order.' }, 403);
    }

    const { data: payment } = await adminClient
      .from('payments')
      .select('id, provider_order_id, amount_paise')
      .eq('order_id', order.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!payment) {
      return jsonResponse({ order_status: order.status, payment_status: order.payment_status }, 200);
    }

    const cfClientId = Deno.env.get('CASHFREE_APP_ID');
    const cfClientSecret = Deno.env.get('CASHFREE_SECRET_KEY');
    const cfMode = Deno.env.get('CASHFREE_ENV') || 'sandbox';

    if (!cfClientId || !cfClientSecret) {
      return jsonResponse({ order_status: order.status, payment_status: order.payment_status }, 200);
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
    let retryAvailable = false;
    if (cfPaymentsRes.ok && Array.isArray(paymentsList) && paymentsList.length > 0) {
      const successTxn = paymentsList.find((p) => p.payment_status === 'SUCCESS');
      const pendingTxn = paymentsList.find((p) => p.payment_status === 'PENDING');
      const allTerminalFailures = paymentsList.every((p) => ['FAILED', 'USER_DROPPED'].includes(String(p.payment_status || '').toUpperCase()));
      const latestTxn = successTxn || pendingTxn || paymentsList[0];
      const cfStatus = String(latestTxn.payment_status || '').toUpperCase();

      let outcome = 'PENDING';
      if (cfStatus === 'SUCCESS') outcome = 'SUCCESS';
      else if (!pendingTxn && allTerminalFailures) outcome = 'FAILED';
      else if (!pendingTxn) outcome = 'UNKNOWN';

      if (outcome === 'PENDING' || outcome === 'FAILED' || outcome === 'SUCCESS') {
        const cfPaymentId = latestTxn.cf_payment_id ? String(latestTxn.cf_payment_id) : '';
        const eventInput = {
          p_provider_order_id: payment.provider_order_id,
          p_provider_payment_id: cfPaymentId,
          p_event_key: `verify:${payment.provider_order_id}:${cfStatus}:${cfPaymentId}`,
          p_event_type: `VERIFY_${cfStatus}`,
          p_raw_payload: latestTxn
        };
        const { error: processError } = outcome === 'FAILED'
          ? await adminClient.rpc('record_cashfree_payment_failure', eventInput)
          : outcome === 'PENDING'
            ? await adminClient.rpc('record_cashfree_payment_pending', eventInput)
            : await adminClient.rpc('process_payment_event', {
              ...eventInput,
              p_payment_outcome: outcome,
              p_amount_paise: cashfreeAmountToPaise(latestTxn.payment_amount ?? payment.amount_paise / 100),
              p_currency: String(latestTxn.payment_currency || 'INR')
            });
        if (processError) {
          return jsonResponse({ error: 'PAYMENT_VERIFICATION_FAILED', message: 'Unable to verify payment right now.' }, 500);
        }
      }
      const { data: reservations, error: reservationError } = await adminClient
        .from('inventory_reservations')
        .select('status, expires_at')
        .eq('order_id', order.id);
      const reservationStateAllowsRetry = !reservationError && (reservations || []).every((reservation) =>
        reservation.status === 'HELD' && Date.parse(reservation.expires_at) > Date.now()
      );
      retryAvailable = !successTxn && !pendingTxn && allTerminalFailures && paymentsList.length > 0 &&
        order.status === 'PENDING_PAYMENT' && reservationStateAllowsRetry;
    }

    const { data: freshOrder } = await adminClient
      .from('orders')
      .select('status, payment_status')
      .eq('id', order.id)
      .single();

    return jsonResponse({
      order_status: freshOrder?.status,
      payment_status: freshOrder?.payment_status,
      retry_available: retryAvailable && freshOrder?.status === 'PENDING_PAYMENT'
    }, 200);
  } catch (err) {
    if (err instanceof HttpAuthError) {
      return jsonResponse({ error: err.code, message: err.message }, err.status);
    }
    return jsonResponse({ error: 'INTERNAL_ERROR', message: 'Unexpected server error.' }, 500);
  }
});
