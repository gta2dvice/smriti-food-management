import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { HttpAuthError, requireAuthenticatedUser } from '../_shared/auth.ts';
import {
  CASHFREE_API_VERSION,
  getCashfreeBaseUrl,
  paiseToCashfreeAmount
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
      .select('id, shop_id, payment_status')
      .eq('id', orderId)
      .single();

    if (orderErr || !order) {
      return jsonResponse({ error: 'ORDER_NOT_FOUND', message: 'Order not found.' }, 404);
    }

    let authorized = role === 'SUPER_ADMIN';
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
      return jsonResponse({ error: 'FORBIDDEN', message: 'Not authorised to initiate refund.' }, 403);
    }

    const { data: refundRow } = await adminClient
      .from('refunds')
      .select('id, order_id, refund_idempotency_key, amount_paise, reason, status, payments(provider_order_id)')
      .eq('order_id', order.id)
      .maybeSingle();

    if (!refundRow) {
      return jsonResponse({ error: 'REFUND_NOT_ELIGIBLE', message: 'No refund record found for order.' }, 404);
    }

    if (refundRow.status === 'SUCCESS') {
      return jsonResponse({ ok: true, refund: safeRefundSummary(refundRow), duplicate: true }, 200);
    }

    const cfClientId = Deno.env.get('CASHFREE_APP_ID');
    const cfClientSecret = Deno.env.get('CASHFREE_SECRET_KEY');
    const cfMode = Deno.env.get('CASHFREE_ENV') || 'sandbox';

    if (!cfClientId || !cfClientSecret) {
      return jsonResponse({ error: 'PAYMENT_GATEWAY_NOT_CONFIGURED' }, 503);
    }

    const paymentRel = Array.isArray(refundRow.payments)
      ? refundRow.payments[0]
      : refundRow.payments;
    const providerOrderId = paymentRel?.provider_order_id;
    if (!providerOrderId || !Number.isSafeInteger(refundRow.amount_paise) || refundRow.amount_paise <= 0) {
      return jsonResponse({ error: 'REFUND_DATA_INVALID' }, 409);
    }

    // The database claim is atomic and allows an expired processing lease to
    // recover with the exact same provider idempotency key.
    const { data: claim, error: claimError } = await adminClient.rpc('claim_cashfree_refund', {
      p_refund_id: refundRow.id
    });
    if (claimError) return jsonResponse({ error: 'REFUND_CLAIM_FAILED' }, 500);
    if (!claim?.claimed) {
      return jsonResponse({ ok: true, refund: safeRefundSummary(refundRow), duplicate: true, processing: Boolean(claim?.processing) }, 200);
    }
    const refundKey = String(claim.idempotency_key || '');
    if (!refundKey) return jsonResponse({ error: 'REFUND_CLAIM_FAILED' }, 500);

    const apiBase = `${getCashfreeBaseUrl(cfMode)}/orders/${encodeURIComponent(providerOrderId)}/refunds`;
    const apiHeaders = {
      'Content-Type': 'application/json',
      'x-api-version': CASHFREE_API_VERSION,
      'x-client-id': cfClientId,
      'x-client-secret': cfClientSecret
    };

    // A timed-out earlier request may already have created the refund. Read it
    // first; only a confirmed 404 permits retrying with the same idempotency key.
    const existingRefundRes = await fetch(`${apiBase}/${encodeURIComponent(refundKey)}`, {
      headers: apiHeaders
    }).catch(() => null);
    if (!existingRefundRes) {
      return jsonResponse({ error: 'REFUND_STATUS_UNAVAILABLE', message: 'Refund status is being checked.' }, 503);
    }
    if (existingRefundRes.ok) {
      const existing = await existingRefundRes.json().catch(() => ({}));
      const result = await saveProviderRefund(adminClient, refundKey, existing);
      if (result.error) return jsonResponse({ error: 'REFUND_STATUS_SAVE_FAILED' }, 500);
      return jsonResponse({ ok: true, refund: safeRefundSummary(result.data), recovered: true }, 200);
    }
    if (existingRefundRes.status !== 404) {
      return jsonResponse({ error: 'REFUND_STATUS_UNAVAILABLE', message: 'Refund status is being checked.' }, 503);
    }

    const cfRes = await fetch(apiBase, {
      method: 'POST',
      headers: {
        ...apiHeaders,
        'x-idempotency-key': refundKey
      },
      body: JSON.stringify({
        refund_amount: paiseToCashfreeAmount(refundRow.amount_paise),
        refund_id: refundKey,
        refund_note: refundRow.reason.slice(0, 250),
        refund_speed: 'STANDARD'
      })
    });

    const cfJson = await cfRes.json().catch(() => ({}));
    if (!cfRes.ok) {
      if (cfRes.status >= 500 || cfRes.status === 429 || cfRes.status === 409) {
        return jsonResponse({ error: 'CASHFREE_REFUND_STATUS_UNKNOWN', message: 'Refund status is being checked. Do not submit another request.' }, 503);
      }
      if (cfRes.status === 400 || cfRes.status === 422) {
        const { error: saveError } = await adminClient.rpc('process_refund_event', {
          p_refund_idempotency_key: refundKey,
          p_provider_refund_id: null,
          p_refund_status: 'FAILED',
          p_raw_payload: cfJson
        });
        if (saveError) return jsonResponse({ error: 'REFUND_STATUS_SAVE_FAILED' }, 500);
      }
      return jsonResponse({ error: 'CASHFREE_REFUND_FAILED', message: 'Refund could not be completed. Check its status before retrying.' }, 502);
    }

    const result = await saveProviderRefund(adminClient, refundKey, cfJson);
    if (result.error) return jsonResponse({ error: 'REFUND_STATUS_SAVE_FAILED' }, 500);

    return jsonResponse({ ok: true, refund: safeRefundSummary(result.data) }, 200);
  } catch (err) {
    if (err instanceof HttpAuthError) {
      return jsonResponse({ error: err.code, message: err.message }, err.status);
    }
    return jsonResponse({ error: 'INTERNAL_ERROR', message: 'Unexpected server error.' }, 500);
  }
});

async function saveProviderRefund(adminClient: any, refundKey: string, payload: any) {
  const statusText = String(payload?.refund_status || '').toUpperCase();
  const mappedStatus = ['SUCCESS'].includes(statusText)
    ? 'SUCCESS'
    : ['FAILED', 'CANCELLED', 'REJECTED'].includes(statusText)
      ? 'FAILED'
      : 'PROCESSING';
  const providerRefundId = String(payload?.cf_refund_id ?? '').trim();
  if (!providerRefundId && mappedStatus !== 'FAILED') {
    return { data: null, error: new Error('Provider refund identifier is missing.') };
  }
  return adminClient.rpc('process_refund_event', {
    p_refund_idempotency_key: refundKey,
    p_provider_refund_id: providerRefundId || null,
    p_refund_status: mappedStatus,
    p_raw_payload: payload
  });
}

function safeRefundSummary(refund: Record<string, unknown> | null) {
  if (!refund) return null;
  return {
    id: refund.id,
    order_id: refund.order_id,
    status: refund.status,
    amount_paise: refund.amount_paise,
    created_at: refund.created_at,
    settled_at: refund.settled_at
  };
}
