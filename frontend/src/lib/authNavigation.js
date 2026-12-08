import { ROLES, STAFF_ROLES } from './roles.js';
import { isSafePaymentReturnPath } from './paymentReturn.js';
export { isSafePaymentReturnPath as isStudentPaymentReturnPath };

export const AUTH_RETURN_STORAGE_KEY = 'smriti_auth_return_to';

const allowedReturnPath = (path) =>
  path === '/cart' ||
  isSafePaymentReturnPath(path) ||
  /^\/student\/orders\?pickup_order_id=[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(path) ||
  /^\/student\/(?:orders|profile|account)$/.test(path) ||
  /^\/shopkeeper(?:\/(?:orders\/(?:new|preparing|ready|completed)|scan|menu|summary|account))?$/.test(path) ||
  /^\/admin(?:\/(?:staff|account|ratings|polls))?$/.test(path);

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
