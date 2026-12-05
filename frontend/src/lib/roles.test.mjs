import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateRouteAccess, mapAuthError, resolvePostAuthDestination, ROLES } from './roles.js';

test('evaluateRouteAccess rejects unauthenticated and inactive users', () => {
  assert.deepEqual(evaluateRouteAccess({ profile: null }), {
    allowed: false,
    reason: 'UNAUTHENTICATED'
  });

  assert.deepEqual(
    evaluateRouteAccess({ profile: { role: ROLES.STUDENT, is_active: false } }),
    { allowed: false, reason: 'ACCOUNT_INACTIVE' }
  );
});

test('evaluateRouteAccess enforces allowedRoles', () => {
  const student = { profile: { role: ROLES.STUDENT, is_active: true }, staffAssignments: [] };
  assert.deepEqual(evaluateRouteAccess(student, { allowedRoles: [ROLES.SUPER_ADMIN] }), {
    allowed: false,
    reason: 'ROLE_FORBIDDEN'
  });
  assert.deepEqual(evaluateRouteAccess(student, { allowedRoles: [ROLES.STUDENT] }), {
    allowed: true,
    reason: null
  });
});

test('evaluateRouteAccess blocks unauthorised shopkeeper/kitchen staff when requireAuthorizedStaff=true', () => {
  const unauthShopkeeper = {
    profile: { role: ROLES.SHOPKEEPER, is_active: true },
    staffAssignments: [{ shop_id: 's1', staff_role: ROLES.SHOPKEEPER, is_authorized: false }]
  };
  assert.deepEqual(
    evaluateRouteAccess(unauthShopkeeper, {
      allowedRoles: [ROLES.SHOPKEEPER],
      requireAuthorizedStaff: true
    }),
    { allowed: false, reason: 'STAFF_NOT_AUTHORIZED' }
  );

  const authShopkeeper = {
    profile: { role: ROLES.SHOPKEEPER, is_active: true },
    staffAssignments: [{ shop_id: 's1', staff_role: ROLES.SHOPKEEPER, is_authorized: true }]
  };
  assert.deepEqual(
    evaluateRouteAccess(authShopkeeper, {
      allowedRoles: [ROLES.SHOPKEEPER],
      requireAuthorizedStaff: true
    }),
    { allowed: true, reason: null }
  );
});

test('mapAuthError returns localized EN and HI messages without exposing raw internals', () => {
  const enMsg = mapAuthError({ message: 'Invalid login credentials' }, 'en');
  const hiMsg = mapAuthError({ message: 'Invalid login credentials' }, 'hi');
  assert.match(enMsg, /Invalid email or password/);
  assert.match(hiMsg, /ईमेल या पासवर्ड गलत/);
});

test('resolvePostAuthDestination blocks students and unauthorised staff from /shop even if shopkeeper was selected in onboarding', () => {
  const studentProfile = { role: ROLES.STUDENT, is_active: true };
  assert.equal(
    resolvePostAuthDestination({ profile: studentProfile, staffAssignments: [], intendedRole: 'shopkeeper' }),
    '/shop-access-denied'
  );
  assert.equal(
    resolvePostAuthDestination({ profile: studentProfile, staffAssignments: [], intendedRole: 'student' }),
    '/student/menu'
  );

  const unauthShopkeeper = { role: ROLES.SHOPKEEPER, is_active: true };
  assert.equal(
    resolvePostAuthDestination({
      profile: unauthShopkeeper,
      staffAssignments: [{ shop_id: 's1', staff_role: ROLES.SHOPKEEPER, is_authorized: false }],
      intendedRole: 'shopkeeper'
    }),
    '/shop-access-denied'
  );

  const authShopkeeper = { role: ROLES.SHOPKEEPER, is_active: true };
  assert.equal(
    resolvePostAuthDestination({
      profile: authShopkeeper,
      staffAssignments: [{ shop_id: 's1', staff_role: ROLES.SHOPKEEPER, is_authorized: true }],
      intendedRole: 'shopkeeper'
    }),
    '/shop'
  );

  const admin = { role: ROLES.SUPER_ADMIN, is_active: true };
  assert.equal(
    resolvePostAuthDestination({ profile: admin, staffAssignments: [], intendedRole: 'shopkeeper' }),
    '/app'
  );
});
