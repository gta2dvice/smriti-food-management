// Edge Function non-2xx bodies live on error.context rather than data.
// Only known states may drive checkout recovery UI.
const PAYMENT_RECOVERY_CODES = new Set([
  'CHECKOUT_EXPIRED',
  'CHECKOUT_RECOVERY_PENDING',
  'PAYMENT_STATUS_UNAVAILABLE',
  'PAYMENT_VERIFICATION_FAILED',
  'PAYMENT_RETRY_NOT_AVAILABLE'
]);

export async function paymentResponseData(data, error) {
  if (!error) return data;
  try {
    const body = await error.context?.clone?.().json();
    const code = String(body?.error || '');
    if (PAYMENT_RECOVERY_CODES.has(code)) return { ...data, error: code };
  } catch {
    // The provider response may be absent or not JSON.
  }
  return data;
}
