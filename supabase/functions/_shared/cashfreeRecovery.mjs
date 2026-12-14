import {
  CASHFREE_API_VERSION,
  cashfreeAmountToPaise,
  classifyCashfreeAttempts
} from './cashfree.mjs';

// A recovery check can make five sequential provider calls (lookup, attempts,
// termination, and a fresh lookup/attempts pair). Keep the whole operation
// within the frontend's bounded status-check window.
const CASHFREE_REQUEST_TIMEOUT_MS = 5000;

async function fetchWithTimeout(fetchImpl, url, options, timeoutMs) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new DOMException('Cashfree request timed out', 'AbortError'));
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      (async () => {
        const response = await fetchImpl(url, { ...options, signal: controller.signal });
        return { ok: response.ok, status: response.status, body: await response.json().catch(() => null) };
      })(),
      timeout
    ]);
  } finally {
    clearTimeout(timer);
  }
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
 *   timeoutMs?: number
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
  clientSecret,
  timeoutMs = CASHFREE_REQUEST_TIMEOUT_MS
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
    orderResponse = await fetchWithTimeout(fetchImpl, `${baseUrl}/orders/${encodeURIComponent(providerOrderId)}`, { headers }, timeoutMs);
  } catch (error) {
    return { ok: false, reason: error?.name === 'AbortError' ? 'PROVIDER_TIMEOUT' : 'PROVIDER_UNAVAILABLE' };
  }
  if (!orderResponse.ok) return { ok: false, reason: 'ORDER_LOOKUP_FAILED', status: orderResponse.status };
  const order = orderResponse.body;
  if (!order || String(order.order_id ?? '').trim() !== providerOrderId ||
      cashfreeAmountToPaise(order.order_amount) !== amountPaise ||
      String(order.order_currency ?? '').trim().toUpperCase() !== currency.toUpperCase()) {
    return { ok: false, reason: 'PROVIDER_ORDER_MISMATCH' };
  }

  let paymentsResponse;
  try {
    paymentsResponse = await fetchWithTimeout(
      fetchImpl, `${baseUrl}/orders/${encodeURIComponent(providerOrderId)}/payments`, { headers }, timeoutMs
    );
  } catch (error) {
    return { ok: false, reason: error?.name === 'AbortError' ? 'PROVIDER_TIMEOUT' : 'PROVIDER_UNAVAILABLE' };
  }
  if (!paymentsResponse.ok) return { ok: false, reason: 'PAYMENT_LOOKUP_FAILED', status: paymentsResponse.status };
  const payments = paymentsResponse.body;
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
 *   now?: number,
 *   forceTerminate?: boolean,
 *   timeoutMs?: number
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
  now = Date.now(),
  forceTerminate = false,
  timeoutMs = CASHFREE_REQUEST_TIMEOUT_MS
} = {}) {
  let evidence = await fetchCashfreeOrderAndPayments({
    fetchImpl, baseUrl, providerOrderId, amountPaise, currency, clientId, clientSecret, timeoutMs
  });
  if (!evidence.ok) return evidence;
  if (isCashfreeOrderTerminalEvidence(evidence.order, evidence.attemptState)) return evidence;
  const isExpiredLocally = Number.isFinite(Date.parse(checkoutExpiresAt)) && Date.parse(checkoutExpiresAt) <= now;
  if ((!isExpiredLocally && !forceTerminate) || !isCashfreeOrderRetryable(evidence.order, evidence.attemptState)) return evidence;

  let terminateResponse;
  let terminationFailure;
  try {
    terminateResponse = await fetchWithTimeout(fetchImpl, `${baseUrl}/orders/${encodeURIComponent(providerOrderId)}`, {
      method: 'PATCH',
      headers: {
        'x-api-version': CASHFREE_API_VERSION,
        'x-client-id': clientId,
        'x-client-secret': clientSecret,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ order_status: 'TERMINATED' })
    }, timeoutMs);
  } catch (error) {
    terminationFailure = error?.name === 'AbortError' ? 'TERMINATION_TIMEOUT' : 'TERMINATION_UNAVAILABLE';
  }
  // A payment can succeed between our first lookup and the termination call.
  // A rejected or timed-out PATCH is never evidence that the order is unpaid.
  // Re-read the provider before deciding whether to confirm or keep the slot.
  if (terminationFailure || !terminateResponse?.ok) {
    const refreshed = await fetchCashfreeOrderAndPayments({
      fetchImpl, baseUrl, providerOrderId, amountPaise, currency, clientId, clientSecret, timeoutMs
    });
    return refreshed.ok ? refreshed : {
      ok: false,
      reason: terminationFailure || 'TERMINATION_FAILED',
      status: terminateResponse?.status
    };
  }
  const termination = terminateResponse.body;
  evidence = await fetchCashfreeOrderAndPayments({
    fetchImpl, baseUrl, providerOrderId, amountPaise, currency, clientId, clientSecret, timeoutMs
  });
  if (!evidence.ok) return evidence;
  return {
    ...evidence,
    terminationRequested: String(termination?.order_status ?? '').toUpperCase() !== 'TERMINATED' &&
      !isCashfreeOrderTerminalEvidence(evidence.order, evidence.attemptState)
  };
}
