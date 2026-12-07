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

    // Lock / claim only PENDING_INITIATION or FAILED refund rows to prevent double-refunding
    const { data: refundRow } = await adminClient
      .from('refunds')
      .select('id, order_id, refund_idempotency_key, amount_paise, reason, status, payments(provider_order_id)')
      .eq('order_id', order.id)
      .maybeSingle();

    if (!refundRow) {
      return jsonResponse({ error: 'REFUND_NOT_ELIGIBLE', message: 'No refund record found for order.' }, 404);
    }

    if (refundRow.status === 'SUCCESS' || refundRow.status === 'PROCESSING') {
      return jsonResponse({ ok: true, refund: safeRefundSummary(refundRow), duplicate: true }, 200);
    }

    // Atomically mark PROCESSING before hitting gateway
    const { data: claimed } = await adminClient
      .from('refunds')
      .update({ status: 'PROCESSING' })
      .eq('id', refundRow.id)
      .in('status', ['PENDING_INITIATION', 'FAILED'])
      .select('id, order_id, amount_paise, status, created_at, settled_at')
      .maybeSingle();

    if (!claimed) {
      return jsonResponse({ ok: true, duplicate: true }, 200);
    }

    const cfClientId = Deno.env.get('CASHFREE_APP_ID');
    const cfClientSecret = Deno.env.get('CASHFREE_SECRET_KEY');
    const cfMode = Deno.env.get('CASHFREE_ENV') || 'sandbox';

    if (!cfClientId || !cfClientSecret) {
      await adminClient
        .from('refunds')
        .update({ status: 'PENDING_INITIATION' })
        .eq('id', refundRow.id);
      return jsonResponse({ error: 'PAYMENT_GATEWAY_NOT_CONFIGURED' }, 503);
    }

    const providerOrderId = refundRow.payments?.provider_order_id;
    const cfRes = await fetch(`${getCashfreeBaseUrl(cfMode)}/orders/${providerOrderId}/refunds`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-version': CASHFREE_API_VERSION,
        'x-client-id': cfClientId,
        'x-client-secret': cfClientSecret,
        'x-idempotency-key': refundRow.refund_idempotency_key
      },
      body: JSON.stringify({
        refund_amount: paiseToCashfreeAmount(refundRow.amount_paise),
        refund_id: refundRow.refund_idempotency_key,
        refund_note: refundRow.reason.slice(0, 250),
        refund_speed: 'STANDARD'
      })
    });

    const cfJson = await cfRes.json().catch(() => ({}));
    if (!cfRes.ok) {
      await adminClient.rpc('process_refund_event', {
        p_refund_idempotency_key: refundRow.refund_idempotency_key,
        p_provider_refund_id: null,
        p_refund_status: 'FAILED',
        p_raw_payload: cfJson
      });
      return jsonResponse({ error: 'CASHFREE_REFUND_FAILED', message: 'Refund could not be started. Please try again.' }, 502);
    }

    const mappedStatus = cfJson.refund_status === 'SUCCESS' ? 'SUCCESS' : 'PROCESSING';
    const { data: updatedRefund } = await adminClient.rpc('process_refund_event', {
      p_refund_idempotency_key: refundRow.refund_idempotency_key,
      p_provider_refund_id: cfJson.cf_refund_id ? String(cfJson.cf_refund_id) : null,
      p_refund_status: mappedStatus,
      p_raw_payload: cfJson
    });

    return jsonResponse({ ok: true, refund: safeRefundSummary(updatedRefund) }, 200);
  } catch (err) {
    if (err instanceof HttpAuthError) {
      return jsonResponse({ error: err.code, message: err.message }, err.status);
    }
    return jsonResponse({ error: 'INTERNAL_ERROR', message: 'Unexpected server error.' }, 500);
  }
});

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
