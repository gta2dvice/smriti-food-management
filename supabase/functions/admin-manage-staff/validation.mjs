const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const ASSIGNABLE_STAFF_ROLES = new Set(['SHOPKEEPER', 'KITCHEN_STAFF']);

/**
 * Validates payloads for admin-manage-staff Edge Function.
 * Never permits assigning SUPER_ADMIN via API.
 */
/**
 * @param {any} payload
 * @returns {{ ok: true, data: Record<string, any> } | ({ ok: false } & Record<string, any>)}
 */
export function validateAdminStaffPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    return { ok: false, code: 'INVALID_BODY', message: 'Request body must be a JSON object.' };
  }

  const { action } = payload;

  if (action === 'provision_staff') {
    const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
    const fullName = typeof payload.full_name === 'string' ? payload.full_name.trim() : '';
    const phone = typeof payload.phone === 'string' && payload.phone.trim() ? payload.phone.trim() : null;
    const password = typeof payload.password === 'string' ? payload.password : '';
    const shopId = typeof payload.shop_id === 'string' ? payload.shop_id.trim() : '';
    const counterId = typeof payload.counter_id === 'string' && payload.counter_id.trim()
      ? payload.counter_id.trim()
      : null;
    const staffRole = typeof payload.staff_role === 'string' ? payload.staff_role.trim().toUpperCase() : '';
    const isAuthorized = payload.is_authorized === undefined ? true : Boolean(payload.is_authorized);

    if (!EMAIL_RE.test(email)) {
      return { ok: false, code: 'INVALID_EMAIL', message: 'A valid staff email is required.' };
    }
    if (fullName.length < 2) {
      return { ok: false, code: 'INVALID_NAME', message: 'Full name must be at least 2 characters.' };
    }
    if (!UUID_RE.test(shopId)) {
      return { ok: false, code: 'INVALID_SHOP', message: 'A valid shop_id is required.' };
    }
    if (counterId !== null && !UUID_RE.test(counterId)) {
      return { ok: false, code: 'INVALID_COUNTER', message: 'counter_id must be a valid UUID.' };
    }
    if (!ASSIGNABLE_STAFF_ROLES.has(staffRole)) {
      return {
        ok: false,
        code: 'INVALID_STAFF_ROLE',
        message: 'staff_role must be SHOPKEEPER or KITCHEN_STAFF.'
      };
    }
    if (password && password.length < 8) {
      return {
        ok: false,
        code: 'WEAK_PASSWORD',
        message: 'Password must be at least 8 characters when creating a new user.'
      };
    }

    return {
      ok: true,
      data: {
        action: 'provision_staff',
        email,
        fullName,
        phone,
        password: password || null,
        shopId,
        counterId,
        staffRole,
        isAuthorized
      }
    };
  }

  if (action === 'update_authorization') {
    const staffId = typeof payload.staff_id === 'string' ? payload.staff_id.trim() : '';
    const counterId = payload.counter_id === undefined
      ? undefined
      : (typeof payload.counter_id === 'string' && payload.counter_id.trim() ? payload.counter_id.trim() : null);
    const staffRole = payload.staff_role === undefined
      ? undefined
      : (typeof payload.staff_role === 'string' ? payload.staff_role.trim().toUpperCase() : '');

    if (!UUID_RE.test(staffId)) {
      return { ok: false, code: 'INVALID_STAFF_ID', message: 'A valid staff_id is required.' };
    }
    if (typeof payload.is_authorized !== 'boolean') {
      return { ok: false, code: 'INVALID_AUTH_FLAG', message: 'is_authorized must be a boolean.' };
    }
    if (counterId !== undefined && counterId !== null && !UUID_RE.test(counterId)) {
      return { ok: false, code: 'INVALID_COUNTER', message: 'counter_id must be a valid UUID or null.' };
    }
    if (staffRole !== undefined && !ASSIGNABLE_STAFF_ROLES.has(staffRole)) {
      return {
        ok: false,
        code: 'INVALID_STAFF_ROLE',
        message: 'staff_role must be SHOPKEEPER or KITCHEN_STAFF.'
      };
    }

    return {
      ok: true,
      data: {
        action: 'update_authorization',
        staffId,
        isAuthorized: payload.is_authorized,
        counterId,
        staffRole
      }
    };
  }

  return { ok: false, code: 'UNSUPPORTED_ACTION', message: 'Unsupported action.' };
}
