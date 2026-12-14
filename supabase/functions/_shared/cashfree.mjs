export const CASHFREE_API_VERSION = '2025-01-01';
export const DEFAULT_WEBHOOK_TOLERANCE_MS = 5 * 60 * 1000; // 5 minutes

export function getCashfreeBaseUrl(mode = 'sandbox') {
  return String(mode).toLowerCase() === 'production'
    ? 'https://api.cashfree.com/pg'
    : 'https://sandbox.cashfree.com/pg';
}

const LOCAL_CHECKOUT_ORIGINS = new Set([
  'http://localhost:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5174'
]);

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * @param {{ cashfreeMode?: string, requestUrl?: string | null, configuredUrl?: string | null }} [opts]
 */
export function resolveCashfreeReturnOrigin({ cashfreeMode = 'sandbox', requestUrl, configuredUrl } = {}) {
  if (String(cashfreeMode).toLowerCase() === 'sandbox' && LOCAL_CHECKOUT_ORIGINS.has(requestUrl)) {
    return requestUrl;
  }

  try {
    const configured = new URL(configuredUrl);
    if (configured.protocol === 'https:' && !configured.username && !configured.password &&
        configured.pathname === '/' && !configured.search && !configured.hash) {
      return configured.origin;
    }
  } catch {
    // An invalid or missing deployment origin cannot be used for checkout.
  }
  return null;
}

export function buildCashfreeReturnUrl(returnOrigin, orderId) {
  if (!UUID_PATTERN.test(String(orderId || ''))) {
    throw new Error('Invalid Smriti order reference.');
  }
  const origin = resolveCashfreeReturnOrigin({ configuredUrl: returnOrigin, requestUrl: returnOrigin });
  if (!origin) throw new Error('Invalid payment return origin.');
  return `${origin}/student/orders?smriti_order_id=${encodeURIComponent(orderId)}&order_id={order_id}`;
}

export function paiseToCashfreeAmount(paise) {
  return Number((Number(paise) / 100).toFixed(2));
}

export function cashfreeAmountToPaise(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

/** Validate payment facts returned by Cashfree, without local-value defaults. */
export function validateCashfreePayment({ payment, expectedProviderOrderId, providerOrderId } = {}) {
  if (!payment || typeof payment !== 'object') return { ok: false, reason: 'MISSING_PAYMENT' };
  const paymentId = String(payment.cf_payment_id ?? '').trim();
  const resolvedOrderId = String(providerOrderId ?? payment.order_id ?? '').trim();
  const expectedOrderId = String(expectedProviderOrderId ?? '').trim();
  const amountPaise = cashfreeAmountToPaise(payment.payment_amount);
  const currency = String(payment.payment_currency ?? '').trim().toUpperCase();
  if (!paymentId) return { ok: false, reason: 'MISSING_PAYMENT_ID' };
  if (!expectedOrderId || !resolvedOrderId || resolvedOrderId !== expectedOrderId) {
    return { ok: false, reason: 'PROVIDER_ORDER_MISMATCH' };
  }
  if (amountPaise === null || amountPaise <= 0) return { ok: false, reason: 'MISSING_PAYMENT_AMOUNT' };
  if (currency !== 'INR') return { ok: false, reason: 'MISSING_OR_INVALID_CURRENCY' };
  return { ok: true, paymentId, providerOrderId: resolvedOrderId, amountPaise, currency };
}

export function classifyCashfreeAttempts(payments) {
  if (!Array.isArray(payments)) return 'UNKNOWN';
  const statuses = payments.map((entry) => String(entry?.payment_status || '').toUpperCase());
  if (statuses.includes('SUCCESS')) return 'SUCCESS';
  if (statuses.includes('PENDING')) return 'PENDING';
  if (statuses.every((status) =>
    ['FAILED', 'USER_DROPPED', 'NOT_ATTEMPTED', 'VOID', 'CANCELLED']
      .includes(status))) {
    return statuses.some((status) => status !== 'NOT_ATTEMPTED') ? 'FAILED' : 'NO_ATTEMPTS';
  }
  return 'UNKNOWN';
}

function timingSafeEqualBytes(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return globalThis.btoa(binary);
}

/**
 * Verifies Cashfree webhook HMAC-SHA256 signature over (x-webhook-timestamp + rawBody)
 * and rejects timestamps outside the replay tolerance window.
 * Supports both millisecond and second Unix timestamps sent in x-webhook-timestamp.
 */
export async function verifyCashfreeWebhookSignature({
  timestamp,
  rawBody,
  signature,
  secret,
  nowMs = Date.now(),
  toleranceMs = DEFAULT_WEBHOOK_TOLERANCE_MS
}) {
  if (!timestamp || !rawBody || !signature || !secret) {
    return { ok: false, reason: 'MISSING_SIGNATURE_OR_HEADERS' };
  }

  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum)) {
    return { ok: false, reason: 'INVALID_TIMESTAMP' };
  }

  const tsMs = tsNum < 1e12 ? tsNum * 1000 : tsNum;
  if (Math.abs(nowMs - tsMs) > toleranceMs) {
    return { ok: false, reason: 'TIMESTAMP_OUT_OF_WINDOW' };
  }

  const encoder = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const signedPayload = `${String(timestamp)}${String(rawBody)}`;
  const macBuffer = await globalThis.crypto.subtle.sign('HMAC', key, encoder.encode(signedPayload));
  const computedBase64 = bytesToBase64(new Uint8Array(macBuffer));

  const valid = timingSafeEqualBytes(
    encoder.encode(computedBase64),
    encoder.encode(String(signature).trim())
  );

  return valid ? { ok: true, reason: null } : { ok: false, reason: 'SIGNATURE_MISMATCH' };
}

/**
 * Parses official Cashfree PG 2025-01-01 webhook payloads into deterministic domain events.
 */
export function parseCashfreeWebhookPayload(payload) {
  if (!payload || typeof payload !== 'object' || typeof payload.type !== 'string') {
    return { ok: false, reason: 'INVALID_PAYLOAD' };
  }

  const eventType = payload.type;
  const data = payload.data || {};

  if (
    eventType === 'PAYMENT_SUCCESS_WEBHOOK' ||
    eventType === 'PAYMENT_FAILED_WEBHOOK' ||
    eventType === 'PAYMENT_USER_DROPPED_WEBHOOK'
  ) {
    const order = data.order || {};
    const payment = data.payment || {};
    const providerOrderId = String(order.order_id || '').trim();
    const providerPaymentId = payment.cf_payment_id ? String(payment.cf_payment_id).trim() : '';
    const cfStatus = String(payment.payment_status || '').toUpperCase();
    const amountPaise = cashfreeAmountToPaise(payment.payment_amount);
    const currency = String(payment.payment_currency || '').trim().toUpperCase();

    if (!providerOrderId || !providerPaymentId) {
      return { ok: false, reason: 'MISSING_PROVIDER_PAYMENT_IDENTITY' };
    }

    let outcome = 'PENDING';
    if (eventType === 'PAYMENT_SUCCESS_WEBHOOK' && cfStatus === 'SUCCESS') {
      outcome = 'SUCCESS';
    } else if (
      eventType === 'PAYMENT_FAILED_WEBHOOK' ||
      eventType === 'PAYMENT_USER_DROPPED_WEBHOOK' ||
      cfStatus === 'FAILED' ||
      cfStatus === 'USER_DROPPED'
    ) {
      outcome = 'FAILED';
    }
    if (outcome === 'SUCCESS' && (amountPaise === null || amountPaise <= 0 || currency !== 'INR')) {
      return { ok: false, reason: 'MISSING_PROVIDER_PAYMENT_FACTS' };
    }

    const eventKey = `${providerOrderId}:${eventType}:${providerPaymentId}`;
    return {
      ok: true,
      kind: 'PAYMENT',
      eventType,
      eventKey,
      providerOrderId,
      providerPaymentId,
      outcome,
      amountPaise,
      currency
    };
  }

  if (eventType === 'REFUND_STATUS_WEBHOOK') {
    const refund = data.refund || {};
    const refundIdempotencyKey = String(refund.refund_id || '').trim();
    const providerRefundId = refund.cf_refund_id ? String(refund.cf_refund_id).trim() : '';
    const cfRefundStatus = String(refund.refund_status || '').toUpperCase();

    if (!refundIdempotencyKey) {
      return { ok: false, reason: 'MISSING_REFUND_ID' };
    }
    let mappedStatus = 'PROCESSING';
    if (cfRefundStatus === 'SUCCESS') mappedStatus = 'SUCCESS';
    else if (cfRefundStatus === 'CANCELLED' || cfRefundStatus === 'FAILED') mappedStatus = 'FAILED';
    if (!providerRefundId && mappedStatus !== 'FAILED') {
      return { ok: false, reason: 'MISSING_PROVIDER_REFUND_ID' };
    }

    return {
      ok: true,
      kind: 'REFUND',
      eventType,
      refundIdempotencyKey,
      providerRefundId,
      refundStatus: mappedStatus
    };
  }

  return { ok: true, kind: 'IGNORED', eventType };
}
