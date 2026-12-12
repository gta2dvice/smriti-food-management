import {
  CASHFREE_API_VERSION,
  cashfreeAmountToPaise,
  classifyCashfreeAttempts
} from './cashfree.mjs';

/**
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   baseUrl: string,
 *   providerOrderId: string,
 *   amountPaise: number,
 *   currency?: string,
 *   clientId: string,
 *   clientSecret: string
 * }} [opts]
 * @returns {Promise<({ ok: true, order: any, payments: any[], attemptState?: string } & Record<string, any>) | ({ ok: false, reason: string, status?: number } & Record<string, any>)>}
 */
export async function fetchCashfreeOrderAndPayments({
  fetchImpl = globalThis.fetch,
  baseUrl,
  providerOrderId,
  amountPaise,
  currency = 'INR',
  clientId,
  clientSecret
} = {}) {
  if (!fetchImpl || !baseUrl || !providerOrderId || !clientId || !clientSecret) {
    return { ok: false, reason: 'CONFIGURATION_MISSING' };
  }
  const headers = {
    'x-api-version': CASHFREE_API_VERSION,
    'x-client-id': clientId,
    'x-client-secret': clientSecret
  };
  let orderResponse;
  try {
    orderResponse = await fetchImpl(`${baseUrl}/orders/${encodeURIComponent(providerOrderId)}`, { headers });
  } catch {
    return { ok: false, reason: 'PROVIDER_UNAVAILABLE' };
  }
  if (!orderResponse.ok) return { ok: false, reason: 'ORDER_LOOKUP_FAILED', status: orderResponse.status };
  const order = await orderResponse.json().catch(() => null);
  if (!order || String(order.order_id ?? '').trim() !== providerOrderId ||
      cashfreeAmountToPaise(order.order_amount) !== amountPaise ||
      String(order.order_currency ?? '').trim().toUpperCase() !== currency.toUpperCase()) {
    return { ok: false, reason: 'PROVIDER_ORDER_MISMATCH' };
  }

  let paymentsResponse;
  try {
    paymentsResponse = await fetchImpl(
      `${baseUrl}/orders/${encodeURIComponent(providerOrderId)}/payments`, { headers }
    );
  } catch {
    return { ok: false, reason: 'PROVIDER_UNAVAILABLE' };
  }
  if (!paymentsResponse.ok) return { ok: false, reason: 'PAYMENT_LOOKUP_FAILED', status: paymentsResponse.status };
  const payments = await paymentsResponse.json().catch(() => null);
  if (!Array.isArray(payments)) return { ok: false, reason: 'INVALID_PAYMENT_LIST' };
  return {
    ok: true,
    order,
    payments,
    attemptState: classifyCashfreeAttempts(payments)
  };
}

export function isCashfreeOrderTerminalEvidence(order, attemptState) {
  return ['EXPIRED', 'TERMINATED'].includes(String(order?.order_status ?? '').toUpperCase()) &&
    ['FAILED', 'NO_ATTEMPTS'].includes(attemptState);
}

export function isCashfreeOrderRetryable(order, attemptState) {
  return String(order?.order_status ?? '').toUpperCase() === 'ACTIVE' &&
    ['FAILED', 'NO_ATTEMPTS'].includes(attemptState) &&
    Boolean(order?.payment_session_id);
}

/**
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   baseUrl: string,
 *   providerOrderId: string,
 *   amountPaise: number,
 *   currency?: string,
 *   clientId: string,
 *   clientSecret: string,
 *   checkoutExpiresAt?: string | null,
 *   now?: number
 * }} [opts]
 * @returns {Promise<({ ok: true, order: any, payments: any[], attemptState?: string, terminationRequested?: boolean } & Record<string, any>) | ({ ok: false, reason: string, status?: number } & Record<string, any>)>}
 */
export async function terminateExpiredCashfreeOrder({
  fetchImpl = globalThis.fetch,
  baseUrl,
  providerOrderId,
  amountPaise,
  currency = 'INR',
  clientId,
  clientSecret,
  checkoutExpiresAt,
  now = Date.now()
} = {}) {
  let evidence = await fetchCashfreeOrderAndPayments({
    fetchImpl, baseUrl, providerOrderId, amountPaise, currency, clientId, clientSecret
  });
  if (!evidence.ok) return evidence;
  if (isCashfreeOrderTerminalEvidence(evidence.order, evidence.attemptState)) return evidence;
  const isExpiredLocally = Number.isFinite(Date.parse(checkoutExpiresAt)) && Date.parse(checkoutExpiresAt) <= now;
  if (!isExpiredLocally || !isCashfreeOrderRetryable(evidence.order, evidence.attemptState)) return evidence;

  let terminateResponse;
  try {
    terminateResponse = await fetchImpl(`${baseUrl}/orders/${encodeURIComponent(providerOrderId)}`, {
      method: 'PATCH',
      headers: {
        'x-api-version': CASHFREE_API_VERSION,
        'x-client-id': clientId,
        'x-client-secret': clientSecret,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ order_status: 'TERMINATED' })
    });
  } catch {
    return { ok: false, reason: 'TERMINATION_UNAVAILABLE' };
  }
  if (!terminateResponse.ok) return { ok: false, reason: 'TERMINATION_FAILED', status: terminateResponse.status };
  const termination = await terminateResponse.json().catch(() => null);
  if (String(termination?.order_status ?? '').toUpperCase() !== 'TERMINATED') {
    return { ...evidence, terminationRequested: true, terminationStatus: termination?.order_status ?? 'UNKNOWN' };
  }
  evidence = await fetchCashfreeOrderAndPayments({
    fetchImpl, baseUrl, providerOrderId, amountPaise, currency, clientId, clientSecret
  });
  if (!evidence.ok) return evidence;
  return { ...evidence, terminationRequested: false };
}
