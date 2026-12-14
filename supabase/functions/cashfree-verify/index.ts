import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { HttpAuthError, requireAuthenticatedUser } from '../_shared/auth.ts';
import { getCashfreeBaseUrl, validateCashfreePayment } from '../_shared/cashfree.mjs';
import {
  isCashfreeOrderRetryable,
  isCashfreeOrderTerminalEvidence,
  terminateExpiredCashfreeOrder
} from '../_shared/cashfreeRecovery.mjs';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405);

  try {
    const { adminClient, callerId, role } = await requireAuthenticatedUser(req);
    if (role !== 'SUPER_ADMIN' && role !== 'STUDENT') {
      return jsonResponse({ error: 'FORBIDDEN', message: 'Not authorised to verify student orders.' }, 403);
    }
    const body = await req.json().catch(() => null);
    const orderId = body?.order_id;
    if (!orderId) return jsonResponse({ error: 'INVALID_REQUEST', message: 'order_id is required.' }, 400);

    const { data: order, error: orderError } = await adminClient.from('orders')
      .select('id, student_id, status, payment_status, total_paise, checkout_expires_at')
      .eq('id', orderId).maybeSingle();
    if (orderError || !order) return jsonResponse({ error: 'ORDER_NOT_FOUND' }, 404);
    if (role === 'STUDENT' && order.student_id !== callerId) {
      return jsonResponse({ error: 'FORBIDDEN', message: 'Not authorised for this order.' }, 403);
    }

    const { data: payment, error: paymentError } = await adminClient.from('payments')
      .select('provider_order_id, amount_paise, currency')
      .eq('order_id', order.id).order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (paymentError) return jsonResponse({ error: 'PAYMENT_STATUS_UNAVAILABLE', message: 'Payment status could not be loaded.' }, 503);
    if (!payment) return jsonResponse({ error: 'PAYMENT_STATUS_UNAVAILABLE', message: 'This checkout has no verified payment session yet.' }, 503);
    if (payment.amount_paise !== order.total_paise || payment.currency !== 'INR') {
      return jsonResponse({ error: 'PAYMENT_STATUS_UNAVAILABLE', message: 'This checkout needs payment review before it can change.' }, 503);
    }

    const cfClientId = Deno.env.get('CASHFREE_APP_ID');
    const cfClientSecret = Deno.env.get('CASHFREE_SECRET_KEY');
    const cfMode = Deno.env.get('CASHFREE_ENV') || 'sandbox';
    if (!cfClientId || !cfClientSecret) {
      return jsonResponse({ error: 'PAYMENT_STATUS_UNAVAILABLE', message: 'Payment verification is temporarily unavailable.' }, 503);
    }

    const evidence = await terminateExpiredCashfreeOrder({
      baseUrl: getCashfreeBaseUrl(cfMode), providerOrderId: payment.provider_order_id,
      amountPaise: payment.amount_paise, currency: payment.currency,
      clientId: cfClientId, clientSecret: cfClientSecret,
      checkoutExpiresAt: order.checkout_expires_at
    });
    if (!evidence.ok) {
      return jsonResponse({ error: 'PAYMENT_STATUS_UNAVAILABLE', message: 'Payment status could not be confirmed. Your checkout remains recoverable.' }, 503);
    }

    let processingError = false;
    if (evidence.attemptState === 'SUCCESS') {
      const successAttempt = evidence.payments.find((entry: any) => String(entry?.payment_status || '').toUpperCase() === 'SUCCESS');
      const verified = validateCashfreePayment({
        payment: successAttempt,
        expectedProviderOrderId: payment.provider_order_id,
        providerOrderId: evidence.order.order_id
      });
      if (!verified.ok) {
        return jsonResponse({ error: 'PAYMENT_EVIDENCE_INCOMPLETE', message: 'The provider response is incomplete. No order was fulfilled.' }, 502);
      }
      const { data, error } = await adminClient.rpc('process_payment_event', {
        p_provider_order_id: verified.providerOrderId,
        p_provider_payment_id: verified.paymentId,
        p_event_key: `verify:${verified.providerOrderId}:SUCCESS:${verified.paymentId}`,
        p_event_type: 'VERIFY_SUCCESS',
        p_payment_outcome: 'SUCCESS',
        p_amount_paise: verified.amountPaise,
        p_currency: verified.currency,
        p_raw_payload: { order: evidence.order, payment: successAttempt }
      });
      if (error || data?.rejected) {
        return jsonResponse({ error: 'PAYMENT_VERIFICATION_FAILED', message: 'Payment was not applied. Please check Orders again.' }, 500);
      }
      // The paid-order trigger queues its ticket; the existing pg_cron email
      // dispatcher sends it independently. Email latency must not hold up a
      // verified payment response.
    } else if (evidence.attemptState === 'PENDING') {
      const pending = evidence.payments.find((entry: any) => String(entry?.payment_status || '').toUpperCase() === 'PENDING');
      const verified = validateCashfreePayment({
        payment: pending,
        expectedProviderOrderId: payment.provider_order_id,
        providerOrderId: evidence.order.order_id
      });
      if (verified.ok) {
        const { error } = await adminClient.rpc('record_cashfree_payment_pending', {
          p_provider_order_id: verified.providerOrderId,
          p_provider_payment_id: verified.paymentId,
          p_event_key: `verify:${verified.providerOrderId}:PENDING:${verified.paymentId}`,
          p_event_type: 'VERIFY_PENDING',
          p_raw_payload: { order: evidence.order, payment: pending }
        });
        processingError = Boolean(error);
      }
    } else if (evidence.attemptState === 'FAILED') {
      const failed = [...evidence.payments].reverse().find((entry: any) => ['FAILED', 'USER_DROPPED'].includes(String(entry?.payment_status || '').toUpperCase()));
      const verified = validateCashfreePayment({
        payment: failed,
        expectedProviderOrderId: payment.provider_order_id,
        providerOrderId: evidence.order.order_id
      });
      if (verified.ok) {
        const { error } = await adminClient.rpc('record_cashfree_payment_failure', {
          p_provider_order_id: verified.providerOrderId,
          p_provider_payment_id: verified.paymentId,
          p_event_key: `verify:${verified.providerOrderId}:${String(failed.payment_status).toUpperCase()}:${verified.paymentId}`,
          p_event_type: `VERIFY_${String(failed.payment_status).toUpperCase()}`,
          p_raw_payload: { order: evidence.order, payment: failed }
        });
        processingError = Boolean(error);
      }
    }
    if (processingError) return jsonResponse({ error: 'PAYMENT_VERIFICATION_FAILED', message: 'Payment status could not be saved. Please retry shortly.' }, 500);

    let checkoutFinalized = false;
    if (isCashfreeOrderTerminalEvidence(evidence.order, evidence.attemptState)) {
      const { data, error } = await adminClient.rpc('finalize_expired_cashfree_checkout', {
        p_order_id: order.id,
        p_provider_order_id: payment.provider_order_id,
        p_provider_order_status: evidence.order.order_status,
        p_provider_attempts: evidence.payments,
        p_evidence: { order_status: evidence.order.order_status, attempts: evidence.payments }
      });
      if (error) return jsonResponse({ error: 'CHECKOUT_RECOVERY_FAILED', message: 'Checkout cleanup will be retried.' }, 500);
      checkoutFinalized = Boolean(data?.finalized);
    }

    const { data: freshOrder, error: freshError } = await adminClient.from('orders')
      .select('status, payment_status').eq('id', order.id).single();
    if (freshError || !freshOrder) return jsonResponse({ error: 'ORDER_REFRESH_FAILED' }, 500);

    const continueAvailable = !checkoutFinalized && freshOrder.status === 'PENDING_PAYMENT' &&
      ['UNPAID', 'INITIATED', 'FAILED'].includes(freshOrder.payment_status) &&
      isCashfreeOrderRetryable(evidence.order, evidence.attemptState) && !evidence.terminationRequested;
    const checkoutState = freshOrder.payment_status === 'PAID'
      ? 'PAID'
      : ['REFUND_ELIGIBLE', 'REFUND_PENDING', 'REFUNDED'].includes(freshOrder.payment_status)
      ? 'REFUND'
      : freshOrder.status === 'CANCELLED' || checkoutFinalized
      ? (String(evidence.order.order_status).toUpperCase() === 'EXPIRED' ? 'EXPIRED' : 'CANCELLED')
      : evidence.attemptState === 'PENDING'
      ? 'PROCESSING'
      : evidence.attemptState === 'FAILED'
      ? 'FAILED'
      : evidence.attemptState === 'NO_ATTEMPTS' && String(evidence.order.order_status).toUpperCase() === 'ACTIVE'
      ? 'UNPAID'
      : 'UNAVAILABLE';

    return jsonResponse({
      order_status: freshOrder.status,
      payment_status: freshOrder.payment_status,
      checkout_state: checkoutState,
      continue_available: continueAvailable,
      cancel_available: continueAvailable,
      retry_available: continueAvailable,
      checkout_finalized: checkoutFinalized
    }, 200);
  } catch (err) {
    if (err instanceof HttpAuthError) return jsonResponse({ error: err.code, message: err.message }, err.status);
    return jsonResponse({ error: 'INTERNAL_ERROR', message: 'Unexpected server error.' }, 500);
  }
});
