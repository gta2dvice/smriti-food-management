import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildSignedQrPayload,
  computeTokenHash,
  parseRawQrString,
  verifySignedQrPayload
} from '../supabase/functions/_shared/qr.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

test('QR payload signing, verification, tamper rejection, and expiry enforcement', async () => {
  const tokenId = '11111111-1111-4111-8111-111111111111';
  const orderId = '22222222-2222-4222-8222-222222222222';
  const nonce = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
  const secret = 'server_only_qr_signing_secret_256bit';
  const nowMs = 1764750000000;
  const expiresAtMs = nowMs + 3600 * 1000;

  const rawQr = await buildSignedQrPayload({ tokenId, orderId, nonce, expiresAtMs, secret });
  // Reopening a ticket signs the same persistent inputs and must yield identical bytes.
  assert.equal(
    await buildSignedQrPayload({ tokenId, orderId, nonce, expiresAtMs, secret }),
    rawQr
  );

  // QR payload never embeds raw nonce or DB token_hash
  assert.ok(!rawQr.includes(nonce));
  const hash = await computeTokenHash(tokenId, nonce);
  assert.equal(hash.length, 64);
  assert.ok(!rawQr.includes(hash));

  const parsed = parseRawQrString(rawQr);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.tokenId, tokenId);
  assert.equal(parsed.orderId, orderId);

  const valid = await verifySignedQrPayload({
    rawQr,
    nonce,
    expectedOrderId: orderId,
    secret,
    nowMs
  });
  assert.equal(valid.ok, true);

  // Tampered signature rejected
  const tampered = `${rawQr.slice(0, -4)}XXXX`;
  const badSig = await verifySignedQrPayload({
    rawQr: tampered,
    nonce,
    expectedOrderId: orderId,
    secret,
    nowMs
  });
  assert.equal(badSig.ok, false);
  assert.equal(badSig.code, 'QR_INVALID_SIGNATURE');

  // Wrong order ID rejected
  const wrongOrder = await verifySignedQrPayload({
    rawQr,
    nonce,
    expectedOrderId: '33333333-3333-4333-8333-333333333333',
    secret,
    nowMs
  });
  assert.equal(wrongOrder.ok, false);

  // Expired token rejected
  const expired = await verifySignedQrPayload({
    rawQr,
    nonce,
    expectedOrderId: orderId,
    secret,
    nowMs: expiresAtMs + 1000
  });
  assert.equal(expired.ok, false);
  assert.equal(expired.code, 'QR_EXPIRED');
});

test('202612030008_qr_pickup.sql enforces CSPRNG nonces, atomic FOR UPDATE handover, and server-only access', () => {
  const qrSql = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/202612030008_qr_pickup.sql'),
    'utf8'
  );

  assert.match(qrSql, /gen_random_bytes\(32\)/);
  assert.match(qrSql, /digest\(v_token_id::text \|\| ':' \|\| v_nonce, 'sha256'\)/);
  assert.match(qrSql, /FOR UPDATE/);
  assert.match(qrSql, /AND status = 'ACTIVE'::public\.qr_token_status/);
  assert.match(qrSql, /INSERT INTO public\.pickup_records/);
  assert.match(qrSql, /QR_ALREADY_COLLECTED/);
  assert.match(qrSql, /QR_PICKUP_CONFIRMED/);

  // Server-only execution for verify & confirm RPCs
  assert.match(qrSql, /REVOKE ALL ON FUNCTION public\.confirm_pickup_qr\(TEXT, UUID, UUID\) FROM PUBLIC, anon, authenticated;/);
  assert.match(qrSql, /GRANT EXECUTE ON FUNCTION public\.confirm_pickup_qr\(TEXT, UUID, UUID\) TO service_role;/);

  const fnCount = (qrSql.match(/CREATE OR REPLACE FUNCTION/g) || []).length;
  const searchPathCount = (qrSql.match(/SET search_path = public, extensions, pg_temp/g) || []).length;
  assert.equal(searchPathCount, fnCount);

  // Frontend scanner disables verification/handover when offline
  const scannerUi = fs.readFileSync(
    path.join(ROOT, 'frontend/src/pages/shopkeeper/ShopkeeperQrScanPage.jsx'),
    'utf8'
  );
  assert.match(scannerUi, /if \(!isOnline/);
  assert.match(scannerUi, /qr:scanner\.offlineWarning/);
});

test('order-specific QR confirmation checks the selected order inside the locked handover transaction', () => {
  const migration = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/202612070004_atomic_order_specific_qr_pickup.sql'),
    'utf8'
  );
  const confirmFunction = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION public.confirm_pickup_qr_for_order'));
  const mismatchCheck = confirmFunction.indexOf("v_order.id <> p_expected_order_id");
  const existingConfirmation = confirmFunction.indexOf('RETURN public.confirm_pickup_qr(');
  assert.ok(mismatchCheck > 0 && mismatchCheck < existingConfirmation);
  assert.match(confirmFunction, /SELECT \* INTO v_token[\s\S]*?FOR UPDATE/);
  assert.match(confirmFunction, /SELECT \* INTO v_order[\s\S]*?FOR UPDATE/);
  assert.match(confirmFunction, /outcome', 'MISMATCH', 'code', 'QR_ORDER_MISMATCH'/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.confirm_pickup_qr_for_order\(TEXT, UUID, UUID, UUID\) FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.confirm_pickup_qr_for_order\(TEXT, UUID, UUID, UUID\) TO service_role/);

  const edgeFunction = fs.readFileSync(path.join(ROOT, 'supabase/functions/qr-confirm/index.ts'), 'utf8');
  const verifyFunction = fs.readFileSync(path.join(ROOT, 'supabase/functions/qr-verify/index.ts'), 'utf8');
  const frontendService = fs.readFileSync(path.join(ROOT, 'frontend/src/services/qrService.js'), 'utf8');
  assert.match(edgeFunction, /expected_order_id/);
  assert.match(edgeFunction, /p_expected_order_id = expectedOrderId/);
  assert.match(edgeFunction, /expectedOrderId \? 'confirm_pickup_qr_for_order' : 'confirm_pickup_qr'/);
  assert.match(verifyFunction, /qrRow\.order_id !== expectedOrderId/);
  assert.match(frontendService, /expected_order_id: expectedOrderId/);
});

test('inspection is read-only, scoped to verified paid orders, and separate from strict pickup', () => {
  const migration = fs.readFileSync(path.join(ROOT, 'supabase/migrations/202612080007_read_only_order_qr_inspection.sql'), 'utf8');
  assert.match(migration, /STABLE/);
  assert.match(migration, /v_order\.shop_id IS DISTINCT FROM p_shop_id/);
  assert.match(migration, /v_order\.id <> p_expected_order_id/);
  assert.match(migration, /status = 'PAID' AND verified_at IS NOT NULL/);
  assert.match(migration, /NOT IN \('NEW', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP'\)/);
  assert.doesNotMatch(migration, /\b(?:INSERT INTO|UPDATE|DELETE FROM|FOR UPDATE|confirm_pickup_qr)\b/i);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.inspect_order_qr\(TEXT, UUID, UUID\) FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.inspect_order_qr\(TEXT, UUID, UUID\) TO service_role/);
  const edge = fs.readFileSync(path.join(ROOT, 'supabase/functions/qr-verify/index.ts'), 'utf8');
  assert.match(edge, /if \(!authorized\)[\s\S]*?if \(!sigCheck\.ok\)[\s\S]*?rpc\('inspect_order_qr'/);
  assert.match(edge, /rpc\('verify_pickup_qr'/);
  const ticket = fs.readFileSync(path.join(ROOT, 'frontend/src/components/student/OrderTracker.jsx'), 'utf8');
  assert.match(ticket, /<QRCodeSVG[\s\S]*?marginSize=\{4\}[\s\S]*?fgColor="#000000" bgColor="#ffffff"/);
});
