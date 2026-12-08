import { supabase } from '../lib/supabase.js';

async function invokeQrFunction(fnName, body) {
  if (!supabase) {
    return { ok: false, outcome: 'OFFLINE', code: 'NOT_CONFIGURED' };
  }

  const { data, error } = await supabase.functions.invoke(fnName, { body });

  if (!error) {
    return data;
  }

  // Extract structured JSON payload from FunctionsHttpError (e.g. 409 ALREADY_COLLECTED, 403 WRONG_SHOP)
  if (error?.context && typeof error.context.json === 'function') {
    try {
      const errJson = await error.context.json();
      if (errJson && typeof errJson === 'object') {
        return errJson;
      }
    } catch {
      // Fall through to generic network/unknown error
    }
  }

  return {
    ok: false,
    outcome: 'ERROR',
    code: 'NETWORK_ERROR',
    message: 'Network error. Please try again.'
  };
}

export async function fetchOrderQrToken(orderId) {
  try {
    return await invokeQrFunction('qr-get-token', { order_id: orderId });
  } catch {
    return { ok: false, code: 'NETWORK_ERROR' };
  }
}

export async function verifyPickupQr(rawQr, shopId, expectedOrderId = null) {
  return invokeQrFunction('qr-verify', {
    raw_qr: rawQr,
    shop_id: shopId,
    expected_order_id: expectedOrderId
  });
}

export async function inspectOrderQr(rawQr, shopId, expectedOrderId = null) {
  return invokeQrFunction('qr-verify', {
    mode: 'inspect',
    raw_qr: rawQr,
    shop_id: shopId,
    expected_order_id: expectedOrderId
  });
}

export async function confirmPickupQr(rawQr, shopId, expectedOrderId = null) {
  return invokeQrFunction('qr-confirm', {
    raw_qr: rawQr,
    shop_id: shopId,
    expected_order_id: expectedOrderId
  });
}
