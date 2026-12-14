import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { HttpAuthError, requireAuthenticatedUser } from '../_shared/auth.ts';
import {
  CASHFREE_API_VERSION,
  buildCashfreeReturnUrl,
  cashfreeAmountToPaise,
  getCashfreeBaseUrl,
  paiseToCashfreeAmount,
  resolveCashfreeReturnOrigin,
  validateCashfreePayment
} from '../_shared/cashfree.mjs';
import {
  isCashfreeOrderRetryable,
  isCashfreeOrderTerminalEvidence,
  terminateExpiredCashfreeOrder
} from '../_shared/cashfreeRecovery.mjs';

async function applyVerifiedSuccess(adminClient: any, providerOrderId: string, order: any, attempt: any, eventPrefix: string) {
  const verified = validateCashfreePayment({
    payment: attempt,
    expectedProviderOrderId: providerOrderId,
    providerOrderId
  });
  if (!verified.ok) return { error: 'PROVIDER_PAYMENT_EVIDENCE_MISSING' };
  const { data, error } = await adminClient.rpc('process_payment_event', {
    p_provider_order_id: providerOrderId,
    p_provider_payment_id: verified.paymentId,
    p_event_key: `${eventPrefix}:${providerOrderId}:${verified.paymentId}`,
    p_event_type: `${eventPrefix}_SUCCESS`,
    p_payment_outcome: 'SUCCESS',
    p_amount_paise: verified.amountPaise,
    p_currency: verified.currency,
    p_raw_payload: { order, payment: attempt }
  });
  return { data, error };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'METHOD_NOT_ALLOWED', message: 'Use POST.' }, 405);
  }

  try {
    const { adminClient, userClient, callerId, role } = await requireAuthenticatedUser(req);
    if (role !== 'STUDENT') {
      return jsonResponse({ error: 'FORBIDDEN', message: 'Only students can start food-order payments.' }, 403);
    }

    // Server-side maintenance gate for both first-time checkout and Retry Payment.
    // Payment verification and Cashfree webhooks use separate functions and remain available.
    if (Deno.env.get('CASHFREE_CHECKOUT_ENABLED')?.trim().toLowerCase() === 'false') {
      return jsonResponse(
        { error: 'CHECKOUT_MAINTENANCE', message: 'Checkout is temporarily unavailable. Please try again shortly.' },
        503
      );
    }

    const body = await req.json().catch(() => null);
    const checkoutIntents = [body?.order_id, body?.replace_order_id, body?.cancel_order_id]
      .filter((value) => value !== undefined && value !== null);
    if (checkoutIntents.length > 1) {
      return jsonResponse({ error: 'INVALID_REQUEST', message: 'Choose one checkout action.' }, 400);
    }

    const cfClientId = Deno.env.get('CASHFREE_APP_ID');
    const cfClientSecret = Deno.env.get('CASHFREE_SECRET_KEY');
    const cfMode = Deno.env.get('CASHFREE_ENV') || 'sandbox';
    const returnOrigin = resolveCashfreeReturnOrigin({
      cashfreeMode: cfMode,
      requestUrl: req.headers.get('Origin'),
      configuredUrl: Deno.env.get('APP_PUBLIC_URL')
    });

    if (!cfClientId || !cfClientSecret) {
      return jsonResponse(
        { error: 'PAYMENT_GATEWAY_NOT_CONFIGURED', message: 'Cashfree server secrets are not configured.' },
        503
      );
    }

    // A retry reuses this student's still-active Smriti order and Cashfree order.
    // It never creates a second order or reserves inventory a second time.
    if (body?.order_id) {
      const orderId = String(body.order_id);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(orderId)) {
        return jsonResponse({ error: 'INVALID_REQUEST', message: 'A valid order reference is required.' }, 400);
      }

      const { data: order } = await adminClient
        .from('orders')
        .select('id, student_id, order_number, status, payment_status, total_paise, checkout_expires_at')
        .eq('id', orderId)
        .maybeSingle();
      if (!order || order.student_id !== callerId) {
        return jsonResponse({ error: 'ORDER_NOT_FOUND', message: 'Order not found.' }, 404);
      }
      if (order.payment_status === 'PAID') {
        return jsonResponse({ existing_order: true, order_id: order.id, payment_status: 'PAID', total_paise: order.total_paise, message: 'This order was already paid. Check My Orders.' }, 200);
      }
      if (order.status !== 'PENDING_PAYMENT' ||
          !['UNPAID', 'FAILED', 'INITIATED'].includes(order.payment_status)) {
        return jsonResponse({ error: 'PAYMENT_RETRY_NOT_AVAILABLE', message: 'Check this order’s payment status before retrying.' }, 409);
      }

      const { data: payment } = await adminClient
        .from('payments')
        .select('id, provider_order_id, amount_paise, currency, status')
        .eq('order_id', order.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!payment || !['FAILED', 'INITIATED'].includes(payment.status) ||
          payment.currency !== 'INR' || payment.amount_paise !== order.total_paise) {
        return jsonResponse({ error: 'PAYMENT_RETRY_NOT_AVAILABLE', message: 'Check this order’s payment status before retrying.' }, 409);
      }

      const evidence = await terminateExpiredCashfreeOrder({
        baseUrl: getCashfreeBaseUrl(cfMode), providerOrderId: payment.provider_order_id,
        amountPaise: payment.amount_paise, currency: payment.currency,
        clientId: cfClientId, clientSecret: cfClientSecret,
        checkoutExpiresAt: order.checkout_expires_at
      });
      if (!evidence.ok) {
        return jsonResponse({ error: 'PAYMENT_STATUS_UNAVAILABLE', message: 'This checkout is being checked. Please return to Orders shortly.' }, 503);
      }
      if (isCashfreeOrderTerminalEvidence(evidence.order, evidence.attemptState)) {
        const { data: finalized, error: finalizeError } = await adminClient.rpc('finalize_expired_cashfree_checkout', {
          p_order_id: order.id,
          p_provider_order_id: payment.provider_order_id,
          p_provider_order_status: evidence.order.order_status,
          p_provider_attempts: evidence.payments,
          p_evidence: { order_status: evidence.order.order_status, attempts: evidence.payments }
        });
        if (finalizeError || !finalized?.finalized) {
          return jsonResponse({ error: 'CHECKOUT_RECOVERY_PENDING', message: 'This checkout is still being reconciled. Please check Orders again.' }, 503);
        }
        return jsonResponse({ error: 'CHECKOUT_EXPIRED', message: 'This payment session has expired. Return to your cart to start a new checkout.' }, 409);
      }

      if (evidence.attemptState === 'SUCCESS') {
        const successAttempt = evidence.payments.find((entry) => String(entry?.payment_status || '').toUpperCase() === 'SUCCESS');
        const { data, error } = await applyVerifiedSuccess(adminClient, payment.provider_order_id, evidence.order, successAttempt, 'RETRY_VERIFY');
        if (error || data?.rejected) {
          return jsonResponse({ error: 'PAYMENT_VERIFICATION_FAILED', message: 'Payment needs support review. No new checkout was started.' }, 502);
        }
        const { data: refreshedOrder, error: refreshError } = await adminClient.from('orders')
          .select('payment_status').eq('id', order.id).single();
        if (refreshError || !refreshedOrder) {
          return jsonResponse({ error: 'ORDER_REFRESH_FAILED', order_id: order.id, message: 'The payment was checked, but the order must be refreshed.' }, 503);
        }
        return jsonResponse({ existing_order: true, order_id: order.id, payment_status: refreshedOrder.payment_status, total_paise: order.total_paise, message: 'Payment status was refreshed. Check Orders for the latest result.' }, 200);
      }
      if (!isCashfreeOrderRetryable(evidence.order, evidence.attemptState)) {
        return jsonResponse({ error: 'PAYMENT_RETRY_NOT_AVAILABLE', message: 'A payment attempt is still being verified. Please check Orders again shortly.' }, 409);
      }

      const { error: retryErr } = await adminClient.rpc('begin_cashfree_payment_retry', {
        p_order_id: order.id,
        p_student_id: callerId
      });
      if (retryErr) {
        return jsonResponse({ error: 'PAYMENT_RETRY_NOT_AVAILABLE', message: 'This payment can no longer be retried. Check My Orders for its latest status.' }, 409);
      }

      return jsonResponse({
        existing_order: true,
        order_id: order.id,
        order_number: order.order_number,
        total_paise: order.total_paise,
        provider_order_id: payment.provider_order_id,
        payment_session_id: evidence.order.payment_session_id,
        retry_available: false
      }, 200);
    }

    const cancelOrderId = body?.cancel_order_id;
    const replaceOrderId = body?.replace_order_id;
    const requestedTargetOrderId = cancelOrderId || replaceOrderId;
    if (requestedTargetOrderId &&
        (typeof requestedTargetOrderId !== 'string' ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestedTargetOrderId))) {
      return jsonResponse({ error: 'INVALID_REQUEST', message: 'A valid order reference is required.' }, 400);
    }
    if (!cancelOrderId && (!body || !body.shop_id || !Array.isArray(body.items) || body.items.length === 0)) {
      return jsonResponse({ error: 'INVALID_REQUEST', message: 'shop_id and non-empty items are required.' }, 400);
    }

    const { data: existingPendingOrder, error: existingPendingError } = await adminClient
      .from('orders')
      .select('id, order_number, status, payment_status, total_paise, checkout_expires_at')
      .eq('student_id', callerId)
      .eq('status', 'PENDING_PAYMENT')
      .in('payment_status', ['UNPAID', 'INITIATED', 'PENDING', 'FAILED'])
      .order('placed_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (existingPendingError) {
      return jsonResponse({ error: 'PAYMENT_STATUS_UNAVAILABLE', message: 'Your earlier checkout could not be checked. Please try again.' }, 503);
    }

    if (requestedTargetOrderId && (!existingPendingOrder || existingPendingOrder.id !== requestedTargetOrderId)) {
      const { data: targetOrder, error: targetError } = await adminClient.from('orders')
        .select('id, student_id, status, payment_status, total_paise')
        .eq('id', requestedTargetOrderId).maybeSingle();
      if (targetError || !targetOrder || targetOrder.student_id !== callerId) {
        return jsonResponse({ error: 'ORDER_NOT_FOUND', message: 'Order not found.' }, 404);
      }
      if (['PAID', 'REFUND_ELIGIBLE', 'REFUND_PENDING', 'REFUNDED'].includes(targetOrder.payment_status)) {
        return jsonResponse({ existing_order: true, order_id: targetOrder.id, payment_status: targetOrder.payment_status, total_paise: targetOrder.total_paise, message: 'This order was already paid. Check My Orders.' }, 200);
      }
      if (targetOrder.status !== 'CANCELLED') {
        return jsonResponse({ error: 'CHECKOUT_RECOVERY_PENDING', order_id: requestedTargetOrderId, message: 'This checkout still needs payment review. Check My Orders again.' }, 409);
      }
      if (existingPendingOrder) {
        return jsonResponse({ error: 'ACTIVE_CHECKOUT_EXISTS', order_id: existingPendingOrder.id, message: 'Another checkout is already active.' }, 409);
      }
      if (cancelOrderId) {
        return jsonResponse({ cancelled: true, order_id: targetOrder.id, order_status: 'CANCELLED' }, 200);
      }
      // A repeated replacement request may have already cancelled the old
      // checkout. The unique active-checkout index still prevents two new ones.
    }
    if (existingPendingOrder) {
      const { data: existingPayment } = await adminClient.from('payments')
        .select('provider_order_id, amount_paise, currency')
        .eq('order_id', existingPendingOrder.id)
        .order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (!existingPayment || existingPayment.amount_paise !== existingPendingOrder.total_paise ||
          existingPayment.currency !== 'INR') {
        return jsonResponse({ error: 'PAYMENT_STATUS_UNAVAILABLE', message: 'An earlier checkout is being recovered. Check Orders before starting another payment.', order_id: existingPendingOrder.id }, 503);
      }
      const evidence = await terminateExpiredCashfreeOrder({
        baseUrl: getCashfreeBaseUrl(cfMode), providerOrderId: existingPayment.provider_order_id,
        amountPaise: existingPayment.amount_paise, currency: existingPayment.currency,
        clientId: cfClientId, clientSecret: cfClientSecret,
        checkoutExpiresAt: existingPendingOrder.checkout_expires_at,
        forceTerminate: Boolean(requestedTargetOrderId)
      });
      if (!evidence.ok) {
        return jsonResponse({ error: 'PAYMENT_STATUS_UNAVAILABLE', message: 'An earlier payment is still being checked. Please check Orders shortly.', order_id: existingPendingOrder.id }, 503);
      }
      if (evidence.attemptState === 'SUCCESS') {
        const successAttempt = evidence.payments.find((entry) => String(entry?.payment_status || '').toUpperCase() === 'SUCCESS');
        const { data, error } = await applyVerifiedSuccess(adminClient, existingPayment.provider_order_id, evidence.order, successAttempt, 'INITIATE_VERIFY');
        if (error || data?.rejected) {
          return jsonResponse({ error: 'PAYMENT_VERIFICATION_FAILED', message: 'An earlier payment needs support review. No new checkout was started.', order_id: existingPendingOrder.id }, 502);
        }
        const { data: refreshedOrder, error: refreshError } = await adminClient.from('orders')
          .select('payment_status').eq('id', existingPendingOrder.id).single();
        if (refreshError || !refreshedOrder) {
          return jsonResponse({ error: 'ORDER_REFRESH_FAILED', order_id: existingPendingOrder.id, message: 'The payment was checked, but the order must be refreshed.' }, 503);
        }
        return jsonResponse({ existing_order: true, order_id: existingPendingOrder.id, payment_status: refreshedOrder.payment_status, total_paise: existingPendingOrder.total_paise, message: 'An earlier payment was verified. Check Orders for its status.' }, 200);
      }
      if (isCashfreeOrderTerminalEvidence(evidence.order, evidence.attemptState)) {
        const { data: finalized, error: finalizeError } = await adminClient.rpc('finalize_expired_cashfree_checkout', {
          p_order_id: existingPendingOrder.id,
          p_provider_order_id: existingPayment.provider_order_id,
          p_provider_order_status: evidence.order.order_status,
          p_provider_attempts: evidence.payments,
          p_evidence: { order_status: evidence.order.order_status, attempts: evidence.payments }
        });
        if (finalizeError || !finalized?.finalized) {
          return jsonResponse({ error: 'CHECKOUT_RECOVERY_PENDING', message: 'An earlier checkout is still being reconciled. Check Orders again shortly.', order_id: existingPendingOrder.id }, 503);
        }
        if (cancelOrderId) {
          return jsonResponse({ cancelled: true, order_id: existingPendingOrder.id, order_status: 'CANCELLED' }, 200);
        }
        // The unique checkout slot was released only after terminal provider
        // evidence. Continue with the new request below.
      } else {
        if (requestedTargetOrderId) {
          return jsonResponse({
            error: 'CHECKOUT_STILL_PAYABLE', order_id: existingPendingOrder.id,
            message: 'The earlier payment is still being processed. It cannot be safely cancelled yet.'
          }, 409);
        }
        if (evidence.attemptState === 'PENDING' || evidence.attemptState === 'UNKNOWN') {
          return jsonResponse({ error: 'PAYMENT_STATUS_UNAVAILABLE', order_id: existingPendingOrder.id, message: 'The earlier payment attempt is still being checked. Please try Check Payment Status shortly.' }, 409);
        }
        return jsonResponse({
          existing_order: true,
          message: 'An earlier order is still payable. Continue from Orders before starting another checkout.',
          order_id: existingPendingOrder.id,
          payment_status: existingPendingOrder.payment_status,
          total_paise: existingPendingOrder.total_paise
        }, 200);
      }
    }

    if (cancelOrderId) {
      return jsonResponse({ error: 'ORDER_NOT_FOUND', message: 'Order not found.' }, 404);
    }

    if (!returnOrigin) {
      return jsonResponse(
        { error: 'PAYMENT_RETURN_NOT_CONFIGURED', message: 'The payment return origin is not configured.' },
        503
      );
    }

    // 1. Create order + reserve inventory transactionally using authoritative DB prices
    const hasSurplusOffer = Array.isArray(body.items) && body.items.some((item: Record<string, unknown>) => Boolean(item?.surplus_offer_id));
    const createOrderRpc = hasSurplusOffer ? 'create_order_with_surplus_items' : 'create_order_with_items';
    const { data: orderResult, error: orderErr } = await userClient.rpc(createOrderRpc, {
      p_shop_id: body.shop_id,
      p_counter_id: body.counter_id || null,
      p_items: body.items,
      p_special_instructions: body.special_instructions || null
    });

    if (orderErr?.code === '23505') {
      // The database unique index is the concurrency authority. If another
      // request from this student won the race, return that pending order.
      const { data: concurrentOrder } = await adminClient
        .from('orders')
        .select('id, order_number')
        .eq('student_id', callerId)
        .eq('status', 'PENDING_PAYMENT')
        .in('payment_status', ['UNPAID', 'INITIATED', 'PENDING', 'FAILED'])
        .order('placed_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (concurrentOrder) {
        return jsonResponse({
          existing_order: true,
          message: 'An order is already awaiting payment confirmation.',
          order_id: concurrentOrder.id,
          order_number: concurrentOrder.order_number
        }, 200);
      }
    }

    if (orderErr || !orderResult?.order) {
      const internalMessage = orderErr?.message || '';
      const unavailable = internalMessage.includes('INSUFFICIENT_STOCK') || internalMessage.includes('ITEM_UNAVAILABLE') || internalMessage.includes('SURPLUS_UNAVAILABLE');
      return jsonResponse(
        {
          error: unavailable ? 'ITEMS_UNAVAILABLE' : 'ORDER_CREATION_FAILED',
          message: unavailable
            ? 'One or more selected items are no longer available. Review your cart and try again.'
            : 'Unable to create order. Please try again.'
        },
        unavailable ? 409 : 400
      );
    }

    const order = orderResult.order;
    const providerOrderId = `cf_${order.id.replace(/-/g, '')}`;
    const idempotencyKey = `init_${order.id}`;

    const { data: customer } = await adminClient
      .from('users')
      .select('full_name, email, phone')
      .eq('id', callerId)
      .single();

    const safePhone =
      customer?.phone && /^\d{10}$/.test(customer.phone.replace(/\D/g, '').slice(-10))
        ? customer.phone.replace(/\D/g, '').slice(-10)
        : '9999999999';

    // Persist the deterministic provider mapping before the network request.
    // A timeout after Cashfree creates the order can then be reconciled instead
    // of releasing stock while an unknown provider session remains payable.
    const { error: payInsertErr } = await adminClient.from('payments').insert({
      order_id: order.id,
      provider: 'CASHFREE',
      provider_order_id: providerOrderId,
      amount_paise: order.total_paise,
      currency: 'INR',
      status: 'INITIATED',
      idempotency_key: idempotencyKey,
      raw_payload: { provision_state: 'REQUEST_PENDING' }
    });

    if (payInsertErr) {
      await userClient.rpc('cancel_order_by_student', {
        p_order_id: order.id,
        p_reason: 'Payment record initialization failed before provider request'
      });
      return jsonResponse({ error: 'PAYMENT_RECORD_FAILED', message: 'Unable to start payment. Please try again.' }, 500);
    }

    // 2. Call Cashfree Create Order API (v2025-01-01)
    let cfJson: any = {};
    let createStatus = 0;
    try {
      const cfRes = await fetch(`${getCashfreeBaseUrl(cfMode)}/orders`, {
        method: 'POST',
        signal: AbortSignal.timeout(7000),
        headers: {
          'Content-Type': 'application/json',
          'x-api-version': CASHFREE_API_VERSION,
          'x-client-id': cfClientId,
          'x-client-secret': cfClientSecret
        },
        body: JSON.stringify({
          order_id: providerOrderId,
          order_amount: paiseToCashfreeAmount(order.total_paise),
          order_currency: 'INR',
          order_expiry_time: orderResult.reservation_expires_at,
          customer_details: {
            customer_id: callerId,
            customer_name: customer?.full_name || 'Student',
            customer_email: customer?.email || undefined,
            customer_phone: safePhone
          },
          order_meta: {
            return_url: buildCashfreeReturnUrl(returnOrigin, order.id),
            notify_url: `${Deno.env.get('SUPABASE_URL')}/functions/v1/cashfree-webhook`
          }
        })
      });
      createStatus = cfRes.status;
      cfJson = cfRes.ok ? await cfRes.json().catch(() => ({})) : {};
    } catch {
      // Network outcome is unknown: keep the unique checkout slot and stock
      // hold, then recover the deterministic provider order on the next check.
    }

    if (!cfJson?.payment_session_id || String(cfJson.order_id ?? '') !== providerOrderId ||
        cashfreeAmountToPaise(cfJson.order_amount) !== order.total_paise ||
        String(cfJson.order_currency ?? '').trim().toUpperCase() !== 'INR') {
      const evidence = await terminateExpiredCashfreeOrder({
        baseUrl: getCashfreeBaseUrl(cfMode), providerOrderId,
        amountPaise: order.total_paise, currency: 'INR',
        clientId: cfClientId, clientSecret: cfClientSecret,
        checkoutExpiresAt: orderResult.reservation_expires_at
      });
      if (evidence.ok && isCashfreeOrderRetryable(evidence.order, evidence.attemptState)) {
        cfJson = evidence.order;
      }
    }

    if (!cfJson?.payment_session_id) {
      await adminClient.from('payments').update({
        raw_payload: { create_http_status: createStatus || null, recovery_pending: true }
      }).eq('provider_order_id', providerOrderId);
      return jsonResponse(
        {
          error: 'CASHFREE_INITIATE_PENDING',
          message: 'Payment setup is being checked. Your items are reserved; check Orders before trying again.',
          order_id: order.id
        },
        503
      );
    }

    await adminClient.from('payments').update({ raw_payload: cfJson }).eq('provider_order_id', providerOrderId);

    await adminClient
      .from('orders')
      .update({ payment_status: 'INITIATED' })
      .eq('id', order.id);

    return jsonResponse(
      {
        order_id: order.id,
        order_number: order.order_number,
        total_paise: order.total_paise,
        provider_order_id: providerOrderId,
        payment_session_id: cfJson.payment_session_id,
        reservation_expires_at: orderResult.reservation_expires_at
      },
      200
    );
  } catch (err) {
    if (err instanceof HttpAuthError) {
      return jsonResponse({ error: err.code, message: err.message }, err.status);
    }
    return jsonResponse({ error: 'INTERNAL_ERROR', message: 'Unexpected server error.' }, 500);
  }
});
