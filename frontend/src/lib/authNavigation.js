import { ROLES, STAFF_ROLES } from './roles.js';
import { isSafePaymentReturnPath } from './paymentReturn.js';

export const AUTH_RETURN_STORAGE_KEY = 'smriti_auth_return_to';

const ORDER_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const PROVIDER_ORDER_ID = /^cf_[a-f0-9]{32}$/i;

export function getStudentPaymentOrderId(params) {
  const orderId = params.get('smriti_order_id') ?? params.get('order_id');
  return ORDER_ID.test(orderId) ? orderId : null;
}

export function isStudentPaymentReturnPath(path) {
  if (typeof path !== 'string' || !path.startsWith('/student/orders?') || path.includes('#')) {
    return false;
  }
  const params = new globalThis.URLSearchParams(path.slice('/student/orders?'.length));
  return Boolean(getStudentPaymentOrderId(params)) && [...params].every(([name, value]) => {
    if (name === 'smriti_order_id') return ORDER_ID.test(value);
    if (name === 'cf_order_id') return PROVIDER_ORDER_ID.test(value);
    return name === 'order_id' && (ORDER_ID.test(value) || PROVIDER_ORDER_ID.test(value));
  });
}

const allowedReturnPath = (path) =>
  path === '/cart' ||
  isStudentPaymentReturnPath(path) ||
  /^\/student\/(?:orders|profile|account)$/.test(path) ||
  /^\/shopkeeper(?:\/(?:orders\/(?:new|preparing|ready|completed)|scan|menu|summary|account))?$/.test(path) ||
  /^\/admin(?:\/(?:staff|account|ratings))?$/.test(path);

export function saveAuthReturnPath(path) {
  if (typeof window === 'undefined' || !allowedReturnPath(path)) return;
  try {
    window.localStorage.setItem(AUTH_RETURN_STORAGE_KEY, path);
  } catch {
    // Ignore storage errors in restricted browsing contexts.
  }
}

export function getSavedAuthReturnPath() {
  if (typeof window === 'undefined') return null;
  try {
    const path = window.localStorage.getItem(AUTH_RETURN_STORAGE_KEY);
    return allowedReturnPath(path) ? path : null;
  } catch {
    return null;
  }
}

export function clearAuthReturnPath() {
  try {
    window.localStorage.removeItem(AUTH_RETURN_STORAGE_KEY);
  } catch {
    // Ignore storage errors in restricted browsing contexts.
  }
}

export function resolveAuthReturnPath({ profile, staffAssignments = [], path }) {
  if (!profile || profile.is_active === false || !allowedReturnPath(path)) return null;

  if (profile.role === ROLES.STUDENT && (path === '/cart' || path.startsWith('/student/'))) {
    return path;
  }
  if (profile.role === ROLES.SUPER_ADMIN && path.startsWith('/admin')) return path;

  const hasAuthorizedShop = STAFF_ROLES.has(profile.role) && staffAssignments.some(
    (row) => row.is_authorized === true && row.staff_role === profile.role
  );
  return hasAuthorizedShop && path.startsWith('/shopkeeper') ? path : null;
}
