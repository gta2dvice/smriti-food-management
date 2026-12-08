import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { HttpAuthError, requireAuthenticatedUser } from '../_shared/auth.ts';
import {
  CASHFREE_API_VERSION,
  buildCashfreeReturnUrl,
  cashfreeAmountToPaise,
  getCashfreeBaseUrl,
  paiseToCashfreeAmount,
  resolveCashfreeReturnOrigin
} from '../_shared/cashfree.mjs';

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
    const body = await req.json().catch(() => null);

    const cfClientId = Deno.env.get('CASHFREE_APP_ID');
    const cfClientSecret = Deno.env.get('CASHFREE_SECRET_KEY');
    const cfMode = Deno.env.get('CASHFREE_ENV') || 'sandbox';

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
        .select('id, student_id, order_number, status, payment_status, total_paise')
        .eq('id', orderId)
        .maybeSingle();
      if (!order || order.student_id !== callerId) {
        return jsonResponse({ error: 'ORDER_NOT_FOUND', message: 'Order not found.' }, 404);
      }
      if (order.status !== 'PENDING_PAYMENT' ||
          order.payment_status !== 'FAILED') {
        return jsonResponse({ error: 'PAYMENT_RETRY_NOT_AVAILABLE', message: 'Check this order’s payment status before retrying.' }, 409);
      }

      const { data: payment } = await adminClient
        .from('payments')
        .select('provider_order_id, amount_paise, currency, status')
        .eq('order_id', order.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!payment || payment.status !== 'FAILED' ||
          payment.currency !== 'INR' || payment.amount_paise !== order.total_paise) {
        return jsonResponse({ error: 'PAYMENT_RETRY_NOT_AVAILABLE', message: 'Check this order’s payment status before retrying.' }, 409);
      }

      const existingOrderRes = await fetch(
        `${getCashfreeBaseUrl(cfMode)}/orders/${encodeURIComponent(payment.provider_order_id)}`,
        {
          headers: {
            'x-api-version': CASHFREE_API_VERSION,
            'x-client-id': cfClientId,
            'x-client-secret': cfClientSecret
          }
        }
      );
      const existingOrder = await existingOrderRes.json().catch(() => ({}));
      if (!existingOrderRes.ok || existingOrder?.order_status !== 'ACTIVE' ||
          cashfreeAmountToPaise(existingOrder?.order_amount) !== payment.amount_paise ||
          String(existingOrder?.order_currency || '').toUpperCase() !== 'INR' ||
          !existingOrder?.payment_session_id) {
        return jsonResponse({ error: 'PAYMENT_RETRY_NOT_AVAILABLE', message: 'This payment can no longer be retried. Check My Orders for its latest status.' }, 409);
      }

      // A Cashfree order can have multiple attempts. Never reopen checkout when
      // any attempt is still pending or has already succeeded.
      const providerPaymentsRes = await fetch(
        `${getCashfreeBaseUrl(cfMode)}/orders/${encodeURIComponent(payment.provider_order_id)}/payments`,
        {
          headers: {
            'x-api-version': CASHFREE_API_VERSION,
            'x-client-id': cfClientId,
            'x-client-secret': cfClientSecret
          }
        }
      );
      const providerPayments = await providerPaymentsRes.json().catch(() => null);
      if (!providerPaymentsRes.ok || !Array.isArray(providerPayments)) {
        return jsonResponse({ error: 'PAYMENT_STATUS_UNAVAILABLE', message: 'Check this order’s payment status before retrying.' }, 503);
      }
      const providerStatuses = providerPayments.map((entry) => String(entry?.payment_status || '').toUpperCase());
      const hasUnresolvedPayment = providerStatuses.some((status) => status === 'PENDING');
      const hasSuccessfulPayment = providerStatuses.some((status) => status === 'SUCCESS');
      const onlyTerminalFailures = providerStatuses.every((status) => ['FAILED', 'USER_DROPPED'].includes(status));
      if (hasUnresolvedPayment || hasSuccessfulPayment || providerStatuses.length === 0 || !onlyTerminalFailures) {
        return jsonResponse({ error: 'PAYMENT_RETRY_NOT_AVAILABLE', message: 'Check this order’s payment status before retrying.' }, 409);
      }

      const { error: retryErr } = await adminClient.rpc('begin_cashfree_payment_retry', {
        p_order_id: order.id,
        p_student_id: callerId
      });
      if (retryErr) {
        return jsonResponse({ error: 'PAYMENT_RETRY_NOT_AVAILABLE', message: 'This payment can no longer be retried. Check My Orders for its latest status.' }, 409);
      }

      return jsonResponse({
        order_id: order.id,
        order_number: order.order_number,
        total_paise: order.total_paise,
        provider_order_id: payment.provider_order_id,
        payment_session_id: existingOrder.payment_session_id,
        retry_available: false
      }, 200);
    }

    if (!body || !body.shop_id || !Array.isArray(body.items) || body.items.length === 0) {
      return jsonResponse({ error: 'INVALID_REQUEST', message: 'shop_id and non-empty items are required.' }, 400);
    }

    const { data: existingPendingOrder } = await adminClient
      .from('orders')
      .select('id, status, payment_status')
      .eq('student_id', callerId)
      .eq('status', 'PENDING_PAYMENT')
      .in('payment_status', ['UNPAID', 'INITIATED', 'PENDING', 'FAILED'])
      .order('placed_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (existingPendingOrder) {
      return jsonResponse({
        existing_order: true,
        message: 'An order is already awaiting payment confirmation.',
        order_id: existingPendingOrder.id
      }, 200);
    }

    const returnBaseUrl = resolveCashfreeReturnOrigin({
      configuredUrl: Deno.env.get('APP_PUBLIC_URL') || '',
      requestUrl: body.return_base_url || '',
      cashfreeMode: cfMode
    });
    if (!returnBaseUrl) {
      return jsonResponse({
        error: 'APP_PUBLIC_URL_NOT_CONFIGURED',
        message: 'Set APP_PUBLIC_URL to the deployed Smriti HTTPS origin before starting payment.'
      }, 503);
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

    // 2. Call Cashfree Create Order API (v2025-01-01)
    const cfRes = await fetch(`${getCashfreeBaseUrl(cfMode)}/orders`, {
      method: 'POST',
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
        customer_details: {
          customer_id: callerId,
          customer_name: customer?.full_name || 'Student',
          customer_email: customer?.email || undefined,
          customer_phone: safePhone
        },
        order_meta: {
          return_url: buildCashfreeReturnUrl(returnBaseUrl, order.id),
          notify_url: `${Deno.env.get('SUPABASE_URL')}/functions/v1/cashfree-webhook`
        }
      })
    });

    const cfJson = await cfRes.json().catch(() => ({}));

    if (!cfRes.ok || !cfJson?.payment_session_id) {
      // Failed gateway initiation must release held inventory immediately
      await userClient.rpc('cancel_order_by_student', {
        p_order_id: order.id,
        p_reason: 'Payment session initiation failed'
      });

      return jsonResponse(
        {
          error: 'CASHFREE_INITIATE_FAILED',
          message: 'Unable to start payment. Please try again.'
        },
        502
      );
    }

    // 3. Persist INITIATED payment record and update order payment_status
    const { error: payInsertErr } = await adminClient.from('payments').insert({
      order_id: order.id,
      provider: 'CASHFREE',
      provider_order_id: providerOrderId,
      amount_paise: order.total_paise,
      currency: 'INR',
      status: 'INITIATED',
      idempotency_key: idempotencyKey,
      raw_payload: cfJson
    });

    if (payInsertErr) {
      // No payment session is returned to the student, so release the order's
      // temporary stock hold instead of leaving an unreachable checkout behind.
      await userClient.rpc('cancel_order_by_student', {
        p_order_id: order.id,
        p_reason: 'Payment record initialization failed'
      });
      return jsonResponse({ error: 'PAYMENT_RECORD_FAILED', message: 'Unable to start payment. Please try again.' }, 500);
    }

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
