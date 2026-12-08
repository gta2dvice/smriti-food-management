import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildCashfreeReturnUrl,
  CASHFREE_API_VERSION,
  parseCashfreeWebhookPayload,
  resolveCashfreeReturnOrigin,
  verifyCashfreeWebhookSignature
} from '../supabase/functions/_shared/cashfree.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

test('Cashfree uses approved loopback origins only in sandbox and otherwise uses configured HTTPS', () => {
  const appPublicUrl = 'https://smriti.example.com';
  const sandbox = (requestOrigin) => resolveCashfreeReturnOrigin({ mode: 'sandbox', requestOrigin, appPublicUrl });
  for (const local of ['http://localhost:5173', 'http://localhost:5174', 'http://127.0.0.1:5173']) {
    assert.equal(sandbox(local), local);
    assert.equal(resolveCashfreeReturnOrigin({ mode: 'production', requestOrigin: local, appPublicUrl }), appPublicUrl);
  }
  for (const origin of [appPublicUrl, 'https://external.example', 'http://localhost:8000', 'http://localhost:5173@evil.example']) {
    assert.equal(sandbox(origin), appPublicUrl);
  }
  for (const invalid of [null, 'http://localhost:5173', 'https://smriti.example.com/admin', 'https://user@smriti.example.com']) {
    assert.equal(resolveCashfreeReturnOrigin({
      mode: 'production', requestOrigin: 'http://localhost:5173', appPublicUrl: invalid
    }), null);
  }
});

test('Cashfree return URL carries the database order ID on Student Orders', () => {
  const orderId = '11111111-1111-4111-8111-111111111111';
  const providerId = `cf_${orderId.replace(/-/g, '')}`;
  const url = new URL(buildCashfreeReturnUrl('http://localhost:5173', orderId, providerId));
  assert.equal(url.origin, 'http://localhost:5173');
  assert.equal(url.pathname, '/student/orders');
  assert.equal(url.searchParams.get('smriti_order_id'), orderId);
  assert.equal(url.searchParams.get('cf_order_id'), providerId);
});

test('Cashfree webhook signature verification accepts valid HMAC-SHA256 and blocks tampering/replay', async () => {
  const secret = 'cf_test_secret_key_12345';
  const nowMs = 1764750000000;
  const timestamp = String(nowMs);
  const rawBody = JSON.stringify({
    type: 'PAYMENT_SUCCESS_WEBHOOK',
    data: {
      order: { order_id: 'cf_123', order_amount: 50.0, order_currency: 'INR' },
      payment: { cf_payment_id: '999', payment_status: 'SUCCESS', payment_amount: 50.0, payment_currency: 'INR' }
    }
  });

  const validSig = crypto
    .createHmac('sha256', secret)
    .update(timestamp + rawBody)
    .digest('base64');

  const okRes = await verifyCashfreeWebhookSignature({
    timestamp,
    rawBody,
    signature: validSig,
    secret,
    nowMs
  });
  assert.equal(okRes.ok, true);

  // Tampered body must fail
  const tamperedRes = await verifyCashfreeWebhookSignature({
    timestamp,
    rawBody: rawBody.replace('"order_amount":50', '"order_amount":1'),
    signature: validSig,
    secret,
    nowMs
  });
  assert.equal(tamperedRes.ok, false);
  assert.equal(tamperedRes.reason, 'SIGNATURE_MISMATCH');

  // Replayed old timestamp (> 5 minutes) must fail
  const replayRes = await verifyCashfreeWebhookSignature({
    timestamp,
    rawBody,
    signature: validSig,
    secret,
    nowMs: nowMs + 10 * 60 * 1000
  });
  assert.equal(replayRes.ok, false);
  assert.equal(replayRes.reason, 'TIMESTAMP_OUT_OF_WINDOW');
});

test('Cashfree 2025-01-01 webhook payload parser handles payment success, failure, and refund events', () => {
  assert.equal(CASHFREE_API_VERSION, '2025-01-01');

  const success = parseCashfreeWebhookPayload({
    type: 'PAYMENT_SUCCESS_WEBHOOK',
    data: {
      order: { order_id: 'cf_ord_1', order_amount: 45.5, order_currency: 'INR' },
      payment: { cf_payment_id: '1453', payment_status: 'SUCCESS', payment_amount: 45.5, payment_currency: 'INR' }
    }
  });
  assert.equal(success.ok, true);
  assert.equal(success.outcome, 'SUCCESS');
  assert.equal(success.amountPaise, 4550);
  assert.equal(success.currency, 'INR');

  const failed = parseCashfreeWebhookPayload({
    type: 'PAYMENT_FAILED_WEBHOOK',
    data: {
      order: { order_id: 'cf_ord_2', order_amount: 20, order_currency: 'INR' },
      payment: { cf_payment_id: '1454', payment_status: 'FAILED', payment_amount: 20, payment_currency: 'INR' }
    }
  });
  assert.equal(failed.ok, true);
  assert.equal(failed.outcome, 'FAILED');

  const refund = parseCashfreeWebhookPayload({
    type: 'REFUND_STATUS_WEBHOOK',
    data: {
      refund: { refund_id: 'refund_abc', cf_refund_id: 987, refund_status: 'SUCCESS' }
    }
  });
  assert.equal(refund.ok, true);
  assert.equal(refund.kind, 'REFUND');
  assert.equal(refund.refundStatus, 'SUCCESS');
});

test('0006 & 0007 migrations enforce DB price calculation, atomic inventory reservation, state machine, delayed payment refunds, and no QR logic', () => {
  const enumSql = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/202612030006_order_status_enum.sql'),
    'utf8'
  );
  const ordersSql = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/202612030007_orders_and_payments.sql'),
    'utf8'
  );

  assert.match(enumSql, /ADD VALUE IF NOT EXISTS 'ACCEPTED'/);

  // Server-side price calculation & deadlock-free locking
  assert.match(ordersSql, /v_item\.price_paise \* v_req\.quantity/);
  assert.match(ordersSql, /ORDER BY \(elem ->> 'food_item_id'\)::uuid ASC/);
  assert.match(ordersSql, /INTERVAL '15 minutes'/);

  // Delayed payment success flags REFUND_ELIGIBLE instead of resurrecting cancelled order
  assert.match(ordersSql, /Delayed payment received after order cancellation\/expiry/);
  assert.match(ordersSql, /REFUND_ELIGIBLE/);

  // Amount & currency verification
  assert.match(ordersSql, /PAYMENT_AMOUNT_MISMATCH/);

  // Module 6 boundary: no qr_tokens writes or QR issuance in 0007
  assert.doesNotMatch(ordersSql, /qr_tokens/i);
  assert.doesNotMatch(ordersSql, /pickup_records/i);

  // Safe search_path on all functions in 0007
  const fnCount = (ordersSql.match(/CREATE OR REPLACE FUNCTION/g) || []).length;
  const searchPathCount = (ordersSql.match(/SET search_path = public, pg_temp/g) || []).length;
  assert.equal(searchPathCount, fnCount);

  // Refund idempotency claim check in Edge Function
  const refundFn = fs.readFileSync(
    path.join(ROOT, 'supabase/functions/cashfree-refund/index.ts'),
    'utf8'
  );
  assert.match(refundFn, /\.in\('status', \['PENDING_INITIATION', 'FAILED'\]\)/);
  assert.match(refundFn, /'x-idempotency-key': refundRow\.refund_idempotency_key/);
});

test('paid-order security migration scopes staff reads and blocks unpaid operational transitions', () => {
  const securitySql = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/202612070001_paid_order_visibility_and_shopkeeper_security.sql'),
    'utf8'
  );

  for (const tablePolicy of [
    'orders_select_scoped',
    'order_items_select_scoped',
    'payments_select_scoped',
    'refunds_select_scoped',
    'order_events_select_scoped',
    'pickup_records_select_scoped'
  ]) {
    assert.match(securitySql, new RegExp(`CREATE POLICY ${tablePolicy}[\\s\\S]*?payment_status IN`));
  }

  assert.match(securitySql, /CREATE POLICY inventory_select_scoped[\s\S]*?is_authorized_shop_staff\(fi\.shop_id\)/);
  assert.match(securitySql, /CREATE OR REPLACE FUNCTION public\.mark_order_preparing[\s\S]*?PAYMENT_REQUIRED/);
  assert.match(securitySql, /CREATE OR REPLACE FUNCTION public\.mark_order_ready[\s\S]*?PAYMENT_REQUIRED/);
  assert.match(securitySql, /CREATE OR REPLACE FUNCTION public\.get_daily_summary[\s\S]*?pending_payment_orders', 0/);
  assert.match(securitySql, /REFUND_ELIGIBLE'[\s\S]*?REFUND_PENDING'[\s\S]*?REFUNDED'/);
});
