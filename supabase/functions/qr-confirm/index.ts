import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { HttpAuthError, requireAuthenticatedUser } from '../_shared/auth.ts';
import { computeTokenHash, parseRawQrString, verifySignedQrPayload } from '../_shared/qr.mjs';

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
    const rawQr = body?.raw_qr;
    const shopId = body?.shop_id;
    const expectedOrderId = body?.expected_order_id || null;

    if (!rawQr || !shopId) {
      return jsonResponse({ error: 'INVALID_REQUEST', message: 'raw_qr and shop_id are required.' }, 400);
    }

    if (role !== 'SHOPKEEPER' && role !== 'SUPER_ADMIN') {
      return jsonResponse({ ok: false, outcome: 'FORBIDDEN', code: 'FORBIDDEN' }, 403);
    }

    let authorizedForShop = role === 'SUPER_ADMIN';
    if (!authorizedForShop && role === 'SHOPKEEPER') {
      const { data: staff } = await adminClient
        .from('shop_staff')
        .select('id')
        .eq('user_id', callerId)
        .eq('shop_id', shopId)
        .eq('staff_role', 'SHOPKEEPER')
        .eq('is_authorized', true)
        .maybeSingle();
      authorizedForShop = Boolean(staff);
    }
    if (!authorizedForShop) {
      return jsonResponse({ ok: false, outcome: 'FORBIDDEN', code: 'FORBIDDEN' }, 403);
    }

    const qrSecret = Deno.env.get('QR_SIGNING_SECRET');
    if (!qrSecret) {
      return jsonResponse({ error: 'QR_SIGNING_NOT_CONFIGURED' }, 503);
    }

    const parsed = parseRawQrString(rawQr);
    if (!parsed.ok) {
      return jsonResponse({ ok: false, outcome: 'INVALID', code: parsed.code }, 400);
    }

    const { data: qrRow, error: tokenError } = await adminClient
      .from('qr_tokens')
      .select('id, order_id, nonce')
      .eq('id', parsed.tokenId)
      .maybeSingle();

    if (tokenError) {
      return jsonResponse({ error: 'CONFIRM_FAILED' }, 500);
    }
    if (!qrRow) {
      return jsonResponse({ ok: false, outcome: 'INVALID', code: 'QR_INVALID' }, 404);
    }

    const sigCheck = await verifySignedQrPayload({
      rawQr,
      nonce: qrRow.nonce,
      expectedOrderId: qrRow.order_id,
      secret: qrSecret
    });

    if (!sigCheck.ok) {
      return jsonResponse({ ok: false, outcome: 'INVALID', code: sigCheck.code }, 400);
    }

    if (expectedOrderId && qrRow.order_id !== expectedOrderId) {
      return jsonResponse({ ok: false, outcome: 'MISMATCH', code: 'QR_ORDER_MISMATCH' }, 409);
    }

    const tokenHash = await computeTokenHash(qrRow.id, qrRow.nonce);
    const rpcName = expectedOrderId ? 'confirm_pickup_qr_for_order' : 'confirm_pickup_qr';
    const rpcArgs: Record<string, unknown> = {
      p_token_hash: tokenHash,
      p_staff_id: callerId,
      p_shop_id: shopId
    };
    if (expectedOrderId) rpcArgs.p_expected_order_id = expectedOrderId;
    const { data: result, error: rpcErr } = await adminClient.rpc(rpcName, rpcArgs);

    if (rpcErr) {
      return jsonResponse({ error: 'CONFIRM_FAILED', message: 'Pickup confirmation could not be completed.' }, 500);
    }

    if (result?.outcome === 'COMPLETED' || result?.outcome === 'ALREADY_COLLECTED') {
      const { data: orderToken } = await adminClient
        .from('orders')
        .select('customer_token_number, token_business_date')
        .eq('id', qrRow.order_id)
        .maybeSingle();
      if (orderToken) Object.assign(result, orderToken);
    }

    const status =
      result?.ok === true
        ? 200
        : result?.outcome === 'ALREADY_COLLECTED'
          ? 409
          : result?.outcome === 'FORBIDDEN' || result?.outcome === 'WRONG_SHOP'
            ? 403
            : result?.outcome === 'MISMATCH'
              ? 409
            : 400;

    return jsonResponse(result, status);
  } catch (err) {
    if (err instanceof HttpAuthError) {
      return jsonResponse({ error: err.code, message: err.message }, err.status);
    }
    return jsonResponse({ error: 'INTERNAL_ERROR' }, 500);
  }
});
