export const CASHFREE_API_VERSION = '2025-01-01';
export const DEFAULT_WEBHOOK_TOLERANCE_MS = 5 * 60 * 1000; // 5 minutes

export function getCashfreeBaseUrl(mode = 'sandbox') {
  return String(mode).toLowerCase() === 'production'
    ? 'https://api.cashfree.com/pg'
    : 'https://sandbox.cashfree.com/pg';
}

const LOCAL_RETURN_HOSTS = new Set(['localhost', '127.0.0.1']);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Resolve a trusted return origin. Hosted deployments must configure APP_PUBLIC_URL;
 * without it, only a local development origin supplied by the local frontend is accepted.
 */
export function resolveCashfreeReturnOrigin({ configuredUrl = '', requestUrl = '', cashfreeMode = 'sandbox' } = {}) {
  const configured = String(configuredUrl || '').trim();
  const candidate = configured || String(requestUrl || '').trim();
  if (!candidate) return null;

  try {
    const url = new URL(candidate);
    const localHost = LOCAL_RETURN_HOSTS.has(url.hostname.toLowerCase());
    const isLocalHttp = url.protocol === 'http:' && localHost;
    const isHttps = url.protocol === 'https:';
    if ((!isHttps && !isLocalHttp) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      return null;
    }
    if (isLocalHttp && String(cashfreeMode).toLowerCase() === 'production') return null;
    if (!configured && !isLocalHttp) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Cashfree adds its own `order_id`; keep Smriti's database UUID in a distinct parameter. */
export function buildCashfreeReturnUrl(returnOrigin, smritiOrderId) {
  if (!UUID_PATTERN.test(String(smritiOrderId || ''))) {
    throw new Error('Invalid Smriti order reference.');
  }
  const origin = resolveCashfreeReturnOrigin({ configuredUrl: returnOrigin });
  if (!origin) throw new Error('Invalid payment return origin.');
  return `${origin}/student/orders?smriti_order_id=${encodeURIComponent(smritiOrderId)}&order_id={order_id}`;
}

export function paiseToCashfreeAmount(paise) {
  return Number((Number(paise) / 100).toFixed(2));
}

export function cashfreeAmountToPaise(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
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
    const amountPaise = cashfreeAmountToPaise(payment.payment_amount ?? order.order_amount);
    const currency = String(payment.payment_currency || order.order_currency || '').toUpperCase();

    if (!providerOrderId || amountPaise === null) {
      return { ok: false, reason: 'MISSING_ORDER_OR_AMOUNT' };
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

    const eventKey = `${providerOrderId}:${eventType}:${providerPaymentId || cfStatus}`;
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
