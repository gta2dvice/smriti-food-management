import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  CASHFREE_API_VERSION,
  buildCashfreeReturnUrl,
  classifyCashfreeAttempts,
  parseCashfreeWebhookPayload,
  resolveCashfreeReturnOrigin,
  validateCashfreePayment,
  verifyCashfreeWebhookSignature
} from '../supabase/functions/_shared/cashfree.mjs';
import {
  fetchCashfreeOrderAndPayments,
  isCashfreeOrderRetryable,
  isCashfreeOrderTerminalEvidence,
  terminateExpiredCashfreeOrder
} from '../supabase/functions/_shared/cashfreeRecovery.mjs';
import { readRequestTextLimited } from '../supabase/functions/_shared/http.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

test('Cashfree uses approved loopback origins only in sandbox and otherwise uses configured HTTPS', () => {
  const appPublicUrl = 'https://smriti.example.com';
  const sandbox = (requestUrl) => resolveCashfreeReturnOrigin({ cashfreeMode: 'sandbox', requestUrl, configuredUrl: appPublicUrl });
  for (const local of ['http://localhost:5173', 'http://localhost:5174', 'http://127.0.0.1:5173']) {
    assert.equal(sandbox(local), local);
    assert.equal(resolveCashfreeReturnOrigin({ cashfreeMode: 'production', requestUrl: local, configuredUrl: appPublicUrl }), appPublicUrl);
  }
  for (const origin of [appPublicUrl, 'https://external.example', 'http://localhost:8000', 'http://localhost:5173@evil.example']) {
    assert.equal(sandbox(origin), appPublicUrl);
  }
  for (const invalid of [null, 'http://localhost:5173', 'https://smriti.example.com/admin', 'https://user@smriti.example.com']) {
    assert.equal(resolveCashfreeReturnOrigin({
      cashfreeMode: 'production', requestUrl: 'http://localhost:5173', configuredUrl: invalid
    }), null);
  }
});

test('Cashfree return URL carries the database order ID on Student Orders', () => {
  const orderId = '11111111-1111-4111-8111-111111111111';
  const url = new URL(buildCashfreeReturnUrl('http://localhost:5173', orderId));
  assert.equal(url.origin, 'http://localhost:5173');
  assert.equal(url.pathname, '/student/orders');
  assert.equal(url.searchParams.get('smriti_order_id'), orderId);
  assert.equal(url.searchParams.get('order_id'), '{order_id}');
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

test('Cashfree webhook request body reader enforces its byte limit for declared and streamed bodies', async () => {
  const declaredTooLarge = await readRequestTextLimited(
    new Request('https://smriti.test/webhook', {
      method: 'POST',
      headers: { 'content-length': '9' },
      body: '123456789'
    }),
    8
  );
  assert.deepEqual(declaredTooLarge, { ok: false, reason: 'BODY_TOO_LARGE' });

  const streamedTooLarge = await readRequestTextLimited(
    new Request('https://smriti.test/webhook', {
      method: 'POST',
      duplex: 'half',
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('1234'));
          controller.enqueue(new TextEncoder().encode('5678'));
          controller.close();
        }
      })
    }),
    7
  );
  assert.deepEqual(streamedTooLarge, { ok: false, reason: 'BODY_TOO_LARGE' });

  const accepted = await readRequestTextLimited(
    new Request('https://smriti.test/webhook', { method: 'POST', body: 'paid ✓' }),
    16
  );
  assert.deepEqual(accepted, { ok: true, text: 'paid ✓' });
});

test('invalid Cashfree webhook signatures are rejected before service-role database access', () => {
  const webhook = fs.readFileSync(
    path.join(ROOT, 'supabase/functions/cashfree-webhook/index.ts'),
    'utf8'
  );
  const signatureFailure = webhook.indexOf("if (!sigCheck.ok)");
  const serviceClient = webhook.indexOf('const adminClient = createServiceClient()');
  assert.ok(signatureFailure >= 0);
  assert.ok(serviceClient > signatureFailure);
  assert.doesNotMatch(webhook.slice(signatureFailure, serviceClient), /from\(['"]audit_logs['"]\)/);
  assert.match(webhook, /MAX_WEBHOOK_BODY_BYTES = 1024 \* 1024/);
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

test('Cashfree payment facts require the actual provider ID, amount, currency, and matching order', () => {
  const expected = {
    expectedProviderOrderId: 'cf_order_1',
    payment: {
      cf_payment_id: 'cfpay_1', order_id: 'cf_order_1', payment_amount: 35.25, payment_currency: 'INR'
    }
  };
  assert.deepEqual(validateCashfreePayment(expected), {
    ok: true, paymentId: 'cfpay_1', providerOrderId: 'cf_order_1', amountPaise: 3525, currency: 'INR'
  });
  assert.equal(validateCashfreePayment({ ...expected, payment: { ...expected.payment, cf_payment_id: '' } }).reason, 'MISSING_PAYMENT_ID');
  assert.equal(validateCashfreePayment({ ...expected, payment: { ...expected.payment, payment_amount: undefined } }).reason, 'MISSING_PAYMENT_AMOUNT');
  assert.equal(validateCashfreePayment({ ...expected, payment: { ...expected.payment, payment_currency: '' } }).reason, 'MISSING_OR_INVALID_CURRENCY');
  assert.equal(validateCashfreePayment({ ...expected, payment: { ...expected.payment, order_id: 'cf_other' } }).reason, 'PROVIDER_ORDER_MISMATCH');

  const noFallbackSuccess = parseCashfreeWebhookPayload({
    type: 'PAYMENT_SUCCESS_WEBHOOK',
    data: {
      order: { order_id: 'cf_order_1', order_amount: 35.25, order_currency: 'INR' },
      payment: { cf_payment_id: 'cfpay_1', payment_status: 'SUCCESS', payment_currency: 'INR' }
    }
  });
  assert.equal(noFallbackSuccess.ok, false);
});

test('Cashfree attempt classification retains pending and unknown states and distinguishes no attempts', () => {
  assert.equal(classifyCashfreeAttempts([]), 'NO_ATTEMPTS');
  assert.equal(classifyCashfreeAttempts([{ payment_status: 'FAILED' }, { payment_status: 'USER_DROPPED' }]), 'FAILED');
  assert.equal(classifyCashfreeAttempts([{ payment_status: 'NOT_ATTEMPTED' }]), 'NO_ATTEMPTS');
  assert.equal(classifyCashfreeAttempts([{ payment_status: 'VOID' }, { payment_status: 'CANCELLED' }]), 'FAILED');
  assert.equal(classifyCashfreeAttempts([{ payment_status: 'FAILED' }, { payment_status: 'PENDING' }]), 'PENDING');
  assert.equal(classifyCashfreeAttempts([{ payment_status: 'FAILED' }, { payment_status: 'AUTHORIZED' }]), 'UNKNOWN');
  assert.equal(classifyCashfreeAttempts([{ payment_status: 'SUCCESS' }]), 'SUCCESS');
});

test('Cashfree order evidence verifies provider order identity, amount, currency and terminal state', async () => {
  const responses = [
    new Response(JSON.stringify({ order_id: 'cf_order_1', order_amount: 50, order_currency: 'INR', order_status: 'EXPIRED' })),
    new Response(JSON.stringify([{ cf_payment_id: 'attempt-1', payment_status: 'FAILED' }]))
  ];
  const evidence = await fetchCashfreeOrderAndPayments({
    fetchImpl: async () => responses.shift(), baseUrl: 'https://cashfree.test/pg',
    providerOrderId: 'cf_order_1', amountPaise: 5000, clientId: 'test-id', clientSecret: 'test-secret'
  });
  assert.equal(evidence.ok, true);
  assert.equal(evidence.attemptState, 'FAILED');
  assert.equal(isCashfreeOrderTerminalEvidence(evidence.order, evidence.attemptState), true);
  assert.equal(isCashfreeOrderRetryable(evidence.order, evidence.attemptState), false);

  const mismatch = await fetchCashfreeOrderAndPayments({
    fetchImpl: async () => new Response(JSON.stringify({ order_id: 'other', order_amount: 50, order_currency: 'INR' })),
    baseUrl: 'https://cashfree.test/pg', providerOrderId: 'cf_order_1', amountPaise: 5000,
    clientId: 'test-id', clientSecret: 'test-secret'
  });
  assert.equal(mismatch.reason, 'PROVIDER_ORDER_MISMATCH');

  assert.equal(isCashfreeOrderTerminalEvidence({ order_status: 'EXPIRED' }, 'PENDING'), false);
  assert.equal(isCashfreeOrderTerminalEvidence({ order_status: 'EXPIRED' }, 'UNKNOWN'), false);
  assert.equal(isCashfreeOrderRetryable({ order_status: 'ACTIVE', payment_session_id: 'session' }, 'NO_ATTEMPTS'), true);
});

test('checkout recovery migration keeps unresolved orders reserved and gates success on complete allocations', () => {
  const migration = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/202612110002_checkout_payment_fulfillment_recovery.sql'),
    'utf8'
  );
  const initiate = fs.readFileSync(path.join(ROOT, 'supabase/functions/cashfree-initiate/index.ts'), 'utf8');
  const verify = fs.readFileSync(path.join(ROOT, 'supabase/functions/cashfree-verify/index.ts'), 'utf8');
  const reconcile = fs.readFileSync(path.join(ROOT, 'supabase/functions/reconcile-payments/index.ts'), 'utf8');
  const refund = fs.readFileSync(path.join(ROOT, 'supabase/functions/cashfree-refund/index.ts'), 'utf8');

  const uniqueIndexMigration = fs.readFileSync(path.join(ROOT, 'supabase/migrations/202612080006_one_active_checkout_per_student.sql'), 'utf8');
  assert.match(uniqueIndexMigration, /CREATE UNIQUE INDEX IF NOT EXISTS orders_one_active_checkout_per_student/);
  assert.doesNotMatch(migration, /DROP INDEX[^;]*orders_one_active_checkout_per_student/i);
  assert.match(migration, /o\.status <> 'PENDING_PAYMENT'/);
  assert.match(migration, /finalize_expired_cashfree_checkout/);
  assert.match(migration, /p_provider_order_status/);
  assert.match(migration, /payment_attempt_unresolved/);
  assert.match(migration, /ensure_order_inventory_allocations/);
  assert.match(migration, /surplus_offer_sales/);
  assert.match(migration, /PAID_ORDER_UNFULFILLABLE_REFUND_REQUIRED/);
  assert.match(migration, /refund_provider_attempts/);
  assert.match(migration, /claim_cashfree_refund/);
  assert.match(migration, /FROM PUBLIC, anon, authenticated[\s\S]*TO service_role/);
  const publicOffersStart = migration.indexOf('CREATE OR REPLACE FUNCTION public.get_public_surplus_offers()');
  const publicOffersEnd = migration.indexOf('REVOKE ALL ON FUNCTION public.get_public_surplus_offers()', publicOffersStart);
  const publicOffers = migration.slice(publicOffersStart, publicOffersEnd);
  assert.match(publicOffers, /LANGUAGE sql\s+STABLE\s+SECURITY DEFINER/);
  assert.match(publicOffers, /'is_available'/);
  assert.doesNotMatch(publicOffers, /expire_surplus_offers|'remaining_quantity'/);

  for (const edge of [initiate, verify, reconcile]) {
    assert.match(edge, /terminateExpiredCashfreeOrder/);
    assert.match(edge, /validateCashfreePayment/);
    assert.doesNotMatch(edge, /payment_amount\s*\?\?\s*[^\n]*amount_paise/);
    assert.doesNotMatch(edge, /payment_currency\s*\|\|\s*['"]INR/);
  }
  assert.match(reconcile, /counters\.reconciled \+= 1/);
  assert.match(reconcile, /operationError/);
  assert.match(refund, /claim_cashfree_refund/);
  assert.match(refund, /existingRefundRes\.status !== 404/);
  assert.match(refund, /x-idempotency-key/);
});

test('expired ACTIVE Cashfree orders terminate only when every attempt is terminal, then require a confirmed terminal status', async () => {
  const calls = [];
  const responses = [
    new Response(JSON.stringify({ order_id: 'cf_order_1', order_amount: 50, order_currency: 'INR', order_status: 'ACTIVE', payment_session_id: 'session' })),
    new Response(JSON.stringify([{ cf_payment_id: 'failed-1', payment_status: 'FAILED' }])),
    new Response(JSON.stringify({ order_status: 'TERMINATED' })),
    new Response(JSON.stringify({ order_id: 'cf_order_1', order_amount: 50, order_currency: 'INR', order_status: 'TERMINATED' })),
    new Response(JSON.stringify([{ cf_payment_id: 'failed-1', payment_status: 'FAILED' }]))
  ];
  const evidence = await terminateExpiredCashfreeOrder({
    fetchImpl: async (url, options) => { calls.push({ url: String(url), method: options?.method || 'GET', body: options?.body }); return responses.shift(); },
    baseUrl: 'https://cashfree.test/pg', providerOrderId: 'cf_order_1', amountPaise: 5000,
    clientId: 'test-id', clientSecret: 'test-secret',
    checkoutExpiresAt: '2026-12-01T00:00:00.000Z', now: Date.parse('2026-12-02T00:00:00.000Z')
  });
  assert.equal(evidence.ok, true);
  assert.equal(evidence.order.order_status, 'TERMINATED');
  assert.equal(isCashfreeOrderTerminalEvidence(evidence.order, evidence.attemptState), true);
  assert.equal(calls.filter((call) => call.method === 'PATCH').length, 1);
  assert.deepEqual(JSON.parse(calls.find((call) => call.method === 'PATCH').body), { order_status: 'TERMINATED' });

  const unresolvedCalls = [];
  const unresolved = await terminateExpiredCashfreeOrder({
    fetchImpl: async (url, options) => {
      unresolvedCalls.push(options?.method || 'GET');
      if (unresolvedCalls.length === 1) return new Response(JSON.stringify({ order_id: 'cf_order_1', order_amount: 50, order_currency: 'INR', order_status: 'ACTIVE', payment_session_id: 'session' }));
      return new Response(JSON.stringify([{ cf_payment_id: 'pending-1', payment_status: 'PENDING' }]));
    },
    baseUrl: 'https://cashfree.test/pg', providerOrderId: 'cf_order_1', amountPaise: 5000,
    clientId: 'test-id', clientSecret: 'test-secret',
    checkoutExpiresAt: '2026-12-01T00:00:00.000Z', now: Date.parse('2026-12-02T00:00:00.000Z')
  });
  assert.equal(unresolved.ok, true);
  assert.equal(unresolved.attemptState, 'PENDING');
  assert.equal(unresolvedCalls.includes('PATCH'), false);
});

test('explicit cart replacement terminates only an unpaid active provider order', async () => {
  const calls = [];
  const responses = [
    { order_id: 'cf_order_1', order_amount: 25, order_currency: 'INR', order_status: 'ACTIVE', payment_session_id: 'old-session' },
    [],
    { order_status: 'TERMINATED' },
    { order_id: 'cf_order_1', order_amount: 25, order_currency: 'INR', order_status: 'TERMINATED' },
    []
  ];
  const evidence = await terminateExpiredCashfreeOrder({
    fetchImpl: async (_url, options) => {
      calls.push(options?.method || 'GET');
      return new Response(JSON.stringify(responses.shift()));
    },
    baseUrl: 'https://cashfree.test/pg', providerOrderId: 'cf_order_1', amountPaise: 2500,
    clientId: 'test-id', clientSecret: 'test-secret', forceTerminate: true,
    checkoutExpiresAt: '2026-12-15T00:00:00.000Z', now: Date.parse('2026-12-14T00:00:00.000Z')
  });
  assert.equal(evidence.ok, true);
  assert.equal(isCashfreeOrderTerminalEvidence(evidence.order, evidence.attemptState), true);
  assert.equal(calls.filter((method) => method === 'PATCH').length, 1);

  for (const paymentStatus of ['SUCCESS', 'PENDING']) {
    const protectedCalls = [];
    const protectedEvidence = await terminateExpiredCashfreeOrder({
      fetchImpl: async (_url, options) => {
        protectedCalls.push(options?.method || 'GET');
        return new Response(JSON.stringify(protectedCalls.length === 1
          ? { order_id: 'cf_order_1', order_amount: 25, order_currency: 'INR', order_status: 'ACTIVE', payment_session_id: 'old-session' }
          : [{ payment_status: paymentStatus }]));
      },
      baseUrl: 'https://cashfree.test/pg', providerOrderId: 'cf_order_1', amountPaise: 2500,
      clientId: 'test-id', clientSecret: 'test-secret', forceTerminate: true,
      checkoutExpiresAt: '2026-12-15T00:00:00.000Z', now: Date.parse('2026-12-14T00:00:00.000Z')
    });
    assert.equal(protectedEvidence.attemptState, paymentStatus);
    assert.equal(protectedCalls.includes('PATCH'), false);
  }
});

test('a rejected termination rechecks Cashfree before cancelling an order that became paid', async () => {
  const calls = [];
  const responses = [
    new Response(JSON.stringify({ order_id: 'cf_order_1', order_amount: 25, order_currency: 'INR', order_status: 'ACTIVE', payment_session_id: 'old-session' })),
    new Response(JSON.stringify([])),
    new Response(JSON.stringify({ message: 'Payment is complete' }), { status: 409 }),
    new Response(JSON.stringify({ order_id: 'cf_order_1', order_amount: 25, order_currency: 'INR', order_status: 'PAID' })),
    new Response(JSON.stringify([{ cf_payment_id: 'paid-1', payment_status: 'SUCCESS', order_id: 'cf_order_1', payment_amount: 25, payment_currency: 'INR' }]))
  ];
  const evidence = await terminateExpiredCashfreeOrder({
    fetchImpl: async (_url, options) => {
      calls.push(options?.method || 'GET');
      return responses.shift();
    },
    baseUrl: 'https://cashfree.test/pg', providerOrderId: 'cf_order_1', amountPaise: 2500,
    clientId: 'test-id', clientSecret: 'test-secret', forceTerminate: true
  });
  assert.equal(evidence.ok, true);
  assert.equal(evidence.attemptState, 'SUCCESS');
  assert.equal(isCashfreeOrderTerminalEvidence(evidence.order, evidence.attemptState), false);
  assert.deepEqual(calls, ['GET', 'GET', 'PATCH', 'GET', 'GET']);
});

test('provider status lookup has a bounded timeout', async () => {
  const result = await fetchCashfreeOrderAndPayments({
    fetchImpl: async (_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    }),
    baseUrl: 'https://cashfree.test/pg', providerOrderId: 'cf_order_1', amountPaise: 2500,
    clientId: 'test-id', clientSecret: 'test-secret', timeoutMs: 10
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'PROVIDER_TIMEOUT');
});

test('Cashfree callback uses a trusted site origin and distinct provider/Smriti order references', () => {
  const smritiOrderId = '550e8400-e29b-41d4-a716-446655440000';
  assert.equal(resolveCashfreeReturnOrigin({
    configuredUrl: 'https://smriti.example',
    requestUrl: 'https://attacker.example',
    cashfreeMode: 'production'
  }), 'https://smriti.example');
  assert.equal(resolveCashfreeReturnOrigin({ requestUrl: 'https://attacker.example' }), null);
  assert.equal(resolveCashfreeReturnOrigin({ requestUrl: 'http://localhost:5173', cashfreeMode: 'sandbox' }), 'http://localhost:5173');
  assert.equal(resolveCashfreeReturnOrigin({ requestUrl: 'http://localhost:5173', cashfreeMode: 'production' }), null);

  const returnUrl = buildCashfreeReturnUrl('https://smriti.example', smritiOrderId);
  assert.match(returnUrl, /^https:\/\/smriti\.example\/student\/orders\?/);
  const parsedUrl = new URL(returnUrl);
  assert.equal(parsedUrl.searchParams.get('smriti_order_id'), smritiOrderId);
  assert.equal(parsedUrl.searchParams.get('order_id'), '{order_id}');
  assert.throws(() => buildCashfreeReturnUrl('https://smriti.example', 'not-an-order-id'));
});

test('payment failure recovery keeps the reservation retryable and service-role only', () => {
  const migration = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/202612080001_cashfree_payment_return_recovery.sql'),
    'utf8'
  );
  const initiate = fs.readFileSync(path.join(ROOT, 'supabase/functions/cashfree-initiate/index.ts'), 'utf8');
  const verify = fs.readFileSync(path.join(ROOT, 'supabase/functions/cashfree-verify/index.ts'), 'utf8');

  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.record_cashfree_payment_failure/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.record_cashfree_payment_pending/);
  assert.match(migration, /Leave the order in PENDING_PAYMENT and its reservations HELD/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.record_cashfree_payment_failure[\s\S]*FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.begin_cashfree_payment_retry[\s\S]*TO service_role/);
  assert.match(migration, /v_order\.payment_status <> 'FAILED'::public\.payment_status[\s\S]*v_payment\.status <> 'FAILED'::public\.payment_status/);
  assert.match(initiate, /isCashfreeOrderRetryable/);
  assert.match(initiate, /evidence\.attemptState === 'SUCCESS'/);
  assert.match(verify, /evidence\.attemptState === 'PENDING'/);
  assert.match(verify, /record_cashfree_payment_pending/);
  assert.match(verify, /const continueAvailable =[\s\S]*isCashfreeOrderRetryable/);
  assert.match(verify, /retry_available: continueAvailable/);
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
  assert.match(refundFn, /claim_cashfree_refund/);
  assert.match(refundFn, /'x-idempotency-key': refundKey/);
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
