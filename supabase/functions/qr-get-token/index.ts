import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { HttpAuthError, requireAuthenticatedUser } from '../_shared/auth.ts';
import { buildSignedQrPayload } from '../_shared/qr.mjs';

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

    const qrSecret = Deno.env.get('QR_SIGNING_SECRET');
    if (!qrSecret) {
      return jsonResponse({ error: 'QR_SIGNING_NOT_CONFIGURED' }, 503);
    }

    const { data: order, error: orderErr } = await adminClient
      .from('orders')
      .select('id, order_number, customer_token_number, token_business_date, student_id, status, payment_status')
      .eq('id', orderId)
      .maybeSingle();

    if (orderErr) {
      console.error('Pickup QR order lookup failed', { code: orderErr.code });
      return jsonResponse({ error: 'QR_ISSUE_FAILED' }, 500);
    }
    if (!order) {
      return jsonResponse({ error: 'ORDER_NOT_FOUND' }, 404);
    }

    if (order.student_id !== callerId && role !== 'SUPER_ADMIN') {
      return jsonResponse({ error: 'FORBIDDEN' }, 403);
    }

    if (order.payment_status !== 'PAID') {
      return jsonResponse(
        { error: 'QR_INELIGIBLE', message: 'Pickup QR is only available for paid orders.' },
        409
      );
    }

    interface EnsureQrTokenRow {
      id: string;
      order_id: string;
      status: string;
      nonce: string;
      expires_at: string;
    }

    const { data: qrRowRaw, error: tokenErr } = await adminClient.rpc('ensure_order_qr_token', {
      p_order_id: order.id
    }).single();
    const qrRow = qrRowRaw as EnsureQrTokenRow | null;

    if (tokenErr || !qrRow || qrRow.order_id !== order.id) {
      console.error('Pickup QR token lookup failed', { code: tokenErr?.code ?? 'INVALID_TOKEN_ROW' });
      return jsonResponse({ error: 'QR_ISSUE_FAILED', message: 'Pickup QR could not be issued.' }, 500);
    }

    if (qrRow.status !== 'ACTIVE') {
      return jsonResponse({ error: `QR_${qrRow.status}` }, 409);
    }

    const expiresAtMs = new Date(qrRow.expires_at).getTime();
    if (!Number.isFinite(expiresAtMs)) {
      return jsonResponse({ error: 'QR_ISSUE_FAILED' }, 500);
    }
    if (expiresAtMs <= Date.now()) {
      return jsonResponse({ error: 'QR_EXPIRED' }, 409);
    }
    const qrPayload = await buildSignedQrPayload({
      tokenId: qrRow.id,
      orderId: order.id,
      nonce: qrRow.nonce,
      expiresAtMs,
      secret: qrSecret
    });

    return jsonResponse(
      {
        qr_payload: qrPayload,
        expires_at: qrRow.expires_at,
        order_number: order.order_number,
        customer_token_number: order.customer_token_number,
        token_business_date: order.token_business_date
      },
      200
    );
  } catch (err) {
    if (err instanceof HttpAuthError) {
      return jsonResponse({ error: err.code, message: err.message }, err.status);
    }
    return jsonResponse({ error: 'INTERNAL_ERROR' }, 500);
  }
});
