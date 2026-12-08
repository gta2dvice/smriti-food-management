const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CASHFREE_ORDER_ID_PATTERN = /^cf_[a-z0-9_-]{1,80}$/i;
const PENDING_ORDER_KEY = 'smriti_pending_paid_order_v1';

function isSmritiOrderId(value) {
  return UUID_PATTERN.test(String(value || ''));
}

/** Resolve Smriti's own order UUID, never Cashfree's order_id parameter. */
export function getSmritiOrderIdFromReturn(searchParams) {
  const params = searchParams instanceof globalThis.URLSearchParams
    ? searchParams
    : new globalThis.URLSearchParams(String(searchParams || '').replace(/^\?/, ''));
  const smritiOrderIds = params.getAll('smriti_order_id');
  if (smritiOrderIds.length === 1 && isSmritiOrderId(smritiOrderIds[0])) return smritiOrderIds[0];

  // Backward compatibility for callbacks created before the parameter was separated.
  const legacyOrderIds = params.getAll('order_id').filter(isSmritiOrderId);
  return legacyOrderIds.length === 1 ? legacyOrderIds[0] : '';
}

/** Allows only a same-site student order callback with a valid internal order reference. */
export function isSafePaymentReturnPath(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) return false;
  try {
    const url = new URL(path, 'https://smriti.invalid');
    if (url.origin !== 'https://smriti.invalid' || url.pathname !== '/student/orders' || url.hash) return false;
    const allowedKeys = new Set(['smriti_order_id', 'order_id', 'cf_order_id']);
    for (const [key, value] of url.searchParams.entries()) {
      if (!allowedKeys.has(key)) return false;
      if (key === 'smriti_order_id' && !isSmritiOrderId(value)) return false;
      if (key === 'order_id' && value !== '{order_id}' && !isSmritiOrderId(value) && !CASHFREE_ORDER_ID_PATTERN.test(value)) return false;
      if (key === 'cf_order_id' && !CASHFREE_ORDER_ID_PATTERN.test(value)) return false;
    }
    return Boolean(getSmritiOrderIdFromReturn(url.searchParams));
  } catch {
    return false;
  }
}

export function savePendingPaymentOrderId(orderId) {
  if (!isSmritiOrderId(orderId)) return false;
  try {
    window.sessionStorage.setItem(PENDING_ORDER_KEY, orderId);
    return true;
  } catch {
    return false;
  }
}

export function readPendingPaymentOrderId() {
  try {
    const orderId = window.sessionStorage.getItem(PENDING_ORDER_KEY) || '';
    return isSmritiOrderId(orderId) ? orderId : '';
  } catch {
    return '';
  }
}

export function clearPendingPaymentOrderId(orderId = '') {
  try {
    const current = window.sessionStorage.getItem(PENDING_ORDER_KEY) || '';
    if (!orderId || current === orderId) window.sessionStorage.removeItem(PENDING_ORDER_KEY);
  } catch {
    // Storage may be unavailable in restricted browser contexts.
  }
}

function cartSnapshotKey(orderId) {
  return `smriti_payment_cart_${orderId}`;
}

export function savePaymentCartSnapshot(orderId, items, studentId = '') {
  if (!isSmritiOrderId(orderId) || !Array.isArray(items)) return false;
  const snapshot = items
    .filter((item) => item?.id && Number.isInteger(Number(item.quantity)) && Number(item.quantity) > 0)
    .map((item) => ({ id: String(item.id), quantity: Number(item.quantity) }));
  if (!snapshot.length) return false;
  try {
    window.sessionStorage.setItem(cartSnapshotKey(orderId), JSON.stringify({
      studentId: String(studentId || ''),
      items: snapshot
    }));
    return true;
  } catch {
    return false;
  }
}

export function readPaymentCartSnapshot(orderId) {
  if (!isSmritiOrderId(orderId)) return { studentId: '', items: [] };
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(cartSnapshotKey(orderId)) || '{}');
    if (!Array.isArray(parsed.items)) return { studentId: '', items: [] };
    return {
      studentId: String(parsed.studentId || ''),
      items: parsed.items.filter((item) => item?.id && Number.isInteger(item.quantity) && item.quantity > 0)
    };
  } catch {
    return { studentId: '', items: [] };
  }
}

export function clearPaymentCartSnapshot(orderId) {
  if (!isSmritiOrderId(orderId)) return;
  try {
    window.sessionStorage.removeItem(cartSnapshotKey(orderId));
  } catch {
    // Storage may be unavailable in restricted browser contexts.
  }
}
