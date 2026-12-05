import { jsonResponse } from '../_shared/cors.ts';
import { createServiceClient } from '../_shared/auth.ts';
import {
  parseCashfreeWebhookPayload,
  verifyCashfreeWebhookSignature
} from '../_shared/cashfree.mjs';

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405);
  }

  try {
    // Capture exact unmodified raw body bytes before parsing JSON
    const rawBody = await req.text();
    const timestamp = req.headers.get('x-webhook-timestamp') || '';
    const signature = req.headers.get('x-webhook-signature') || '';
    const secret = Deno.env.get('CASHFREE_WEBHOOK_SECRET') || Deno.env.get('CASHFREE_SECRET_KEY') || '';

    const sigCheck = await verifyCashfreeWebhookSignature({
      timestamp,
      rawBody,
      signature,
      secret
    });

    const adminClient = createServiceClient();

    if (!sigCheck.ok) {
      await adminClient.from('audit_logs').insert({
        action: 'CASHFREE_WEBHOOK_SIGNATURE_INVALID',
        entity_type: 'payment_webhook',
        metadata: { reason: sigCheck.reason }
      });
      return jsonResponse({ error: sigCheck.reason }, 401);
    }

    const payload = JSON.parse(rawBody);
    const parsed = parseCashfreeWebhookPayload(payload);

    if (!parsed.ok) {
      return jsonResponse({ error: parsed.reason }, 400);
    }

    if (parsed.kind === 'IGNORED') {
      return jsonResponse({ ok: true, ignored: parsed.eventType }, 200);
    }

    if (parsed.kind === 'PAYMENT') {
      const { data, error } = await adminClient.rpc('process_payment_event', {
        p_provider_order_id: parsed.providerOrderId,
        p_provider_payment_id: parsed.providerPaymentId,
        p_event_key: parsed.eventKey,
        p_event_type: parsed.eventType,
        p_payment_outcome: parsed.outcome,
        p_amount_paise: parsed.amountPaise,
        p_currency: parsed.currency,
        p_raw_payload: payload
      });

      if (error) {
        return jsonResponse({ error: 'WEBHOOK_PROCESSING_FAILED', message: error.message }, 500);
      }

      return jsonResponse({ ok: true, result: data }, 200);
    }

    // parsed.kind === 'REFUND'
    const { data: refundData, error: refundErr } = await adminClient.rpc('process_refund_event', {
      p_refund_idempotency_key: parsed.refundIdempotencyKey,
      p_provider_refund_id: parsed.providerRefundId,
      p_refund_status: parsed.refundStatus,
      p_raw_payload: payload
    });

    if (refundErr) {
      return jsonResponse({ error: 'REFUND_WEBHOOK_FAILED', message: refundErr.message }, 500);
    }

    return jsonResponse({ ok: true, refund: refundData }, 200);
  } catch (err) {
    return jsonResponse(
      { error: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : 'Unexpected error' },
      500
    );
  }
});
