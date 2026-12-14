import { jsonResponse } from '../_shared/cors.ts';
import { createServiceClient } from '../_shared/auth.ts';
import { readRequestTextLimited } from '../_shared/http.mjs';
import {
  parseCashfreeWebhookPayload,
  verifyCashfreeWebhookSignature
} from '../_shared/cashfree.mjs';

const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024;

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405);
  }

  try {
    const bodyResult = await readRequestTextLimited(req, MAX_WEBHOOK_BODY_BYTES);
    if (!bodyResult.ok) {
      const tooLarge = bodyResult.reason === 'BODY_TOO_LARGE';
      return jsonResponse(
        { error: tooLarge ? 'PAYLOAD_TOO_LARGE' : 'INVALID_REQUEST' },
        tooLarge ? 413 : 400
      );
    }

    // Keep the exact decoded request body for Cashfree's timestamp + raw-body HMAC.
    const rawBody = bodyResult.text;
    const timestamp = req.headers.get('x-webhook-timestamp') || '';
    const signature = req.headers.get('x-webhook-signature') || '';
    const secret = Deno.env.get('CASHFREE_WEBHOOK_SECRET') || Deno.env.get('CASHFREE_SECRET_KEY') || '';

    const sigCheck = await verifyCashfreeWebhookSignature({
      timestamp,
      rawBody,
      signature,
      secret
    });

    if (!sigCheck.ok) {
      // This endpoint is public by design. Do not let arbitrary invalid requests
      // create service-role audit rows; that would turn signature probing into
      // unbounded privileged database writes.
      return jsonResponse({ error: 'INVALID_WEBHOOK_SIGNATURE' }, 401);
    }

    const adminClient = createServiceClient();
    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return jsonResponse({ error: 'INVALID_PAYLOAD' }, 400);
    }
    const parsed = parseCashfreeWebhookPayload(payload);

    if (!parsed.ok) {
      return jsonResponse({ error: parsed.reason }, 400);
    }

    if (parsed.kind === 'IGNORED') {
      return jsonResponse({ ok: true, ignored: parsed.eventType }, 200);
    }

    if (parsed.kind === 'PAYMENT') {
      const eventInput = {
        p_provider_order_id: parsed.providerOrderId,
        p_provider_payment_id: parsed.providerPaymentId,
        p_event_key: parsed.eventKey,
        p_event_type: parsed.eventType,
        p_raw_payload: payload
      };
      const { data, error } = parsed.outcome === 'FAILED'
        ? await adminClient.rpc('record_cashfree_payment_failure', eventInput)
        : await adminClient.rpc('process_payment_event', {
          ...eventInput,
          p_payment_outcome: parsed.outcome,
          p_amount_paise: parsed.amountPaise,
          p_currency: parsed.currency
        });

      if (error) {
        return jsonResponse({ error: 'WEBHOOK_PROCESSING_FAILED' }, 500);
      }

      // The paid-order trigger and existing email dispatcher handle pickup
      // tickets without delaying Cashfree's webhook acknowledgement.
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
      return jsonResponse({ error: 'REFUND_WEBHOOK_FAILED' }, 500);
    }

    return jsonResponse({ ok: true, refund: refundData }, 200);
  } catch (err) {
    return jsonResponse(
      { error: 'INTERNAL_ERROR' },
      500
    );
  }
});
