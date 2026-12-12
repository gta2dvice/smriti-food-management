import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePortalAccess, evaluateRouteAccess, getAuthErrorKind, mapAuthError, resolvePostAuthDestination, ROLES } from './roles.js';

test('student portal accepts active students and separates credential failures from account failures', () => {
  const access = (role, is_active = true) => evaluatePortalAccess({ profile: { role, is_active } }, 'student');
  assert.equal(access(ROLES.STUDENT).allowed, true);
  assert.equal(access(ROLES.STUDENT, false).reason, 'ACCOUNT_INACTIVE');
  assert.equal(access(ROLES.SUPER_ADMIN).reason, 'ROLE_FORBIDDEN');
  assert.equal(getAuthErrorKind({ code: 'invalid_credentials' }), 'invalid_credentials');
  assert.equal(getAuthErrorKind({ code: 'PROFILE_LOAD_FAILED' }), 'profile_failed');
  assert.equal(getAuthErrorKind({ code: 'PROFILE_ACCESS_FAILED' }), 'profile_access_failed');
  assert.equal(getAuthErrorKind({ code: 'SESSION_CHANGED' }), 'session_unavailable');
});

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

test('portal sign-in authorization uses database-backed roles and shop assignments', () => {
  assert.equal(evaluatePortalAccess({ profile: { role: ROLES.STUDENT, is_active: true } }, 'admin').allowed, false);
  assert.equal(evaluatePortalAccess({ profile: { role: ROLES.SHOPKEEPER, is_active: true } }, 'admin').allowed, false);
  assert.equal(evaluatePortalAccess({ profile: { role: ROLES.SUPER_ADMIN, is_active: true } }, 'admin').allowed, true);
  assert.equal(evaluatePortalAccess({ profile: { role: ROLES.STUDENT, is_active: true } }, 'shopkeeper').allowed, false);
  assert.equal(evaluatePortalAccess({
    profile: { role: ROLES.SHOPKEEPER, is_active: true },
    staffAssignments: [{ staff_role: ROLES.SHOPKEEPER, is_authorized: false }]
  }, 'shopkeeper').reason, 'STAFF_NOT_AUTHORIZED');
  assert.equal(evaluatePortalAccess({
    profile: { role: ROLES.SHOPKEEPER, is_active: true },
    staffAssignments: [{ staff_role: ROLES.SHOPKEEPER, is_authorized: true }]
  }, 'shopkeeper').allowed, true);
});

test('administrative routes are exclusive to active SUPER_ADMIN accounts', () => {
  const roles = [ROLES.STUDENT, ROLES.SHOPKEEPER, ROLES.KITCHEN_STAFF];
  for (const role of roles) {
    const account = { profile: { role, is_active: true }, staffAssignments: [] };
    for (const route of ['/admin', '/admin/staff']) {
      assert.deepEqual(evaluateRouteAccess(account, { allowedRoles: [ROLES.SUPER_ADMIN] }), {
        allowed: false,
        reason: 'ROLE_FORBIDDEN'
      }, `${role} must not access ${route}`);
    }
  }

  assert.deepEqual(
    evaluateRouteAccess({ profile: { role: ROLES.SUPER_ADMIN, is_active: true } }, { allowedRoles: [ROLES.SUPER_ADMIN] }),
    { allowed: true, reason: null }
  );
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

test('mapAuthError returns safe, localized invalid-credential messages', () => {
  const enMsg = mapAuthError({ message: 'Invalid login credentials' }, 'en');
  const hiMsg = mapAuthError({ message: 'Invalid login credentials' }, 'hi');
  assert.match(enMsg, /Incorrect email or password\. Please try again\./);
  assert.match(hiMsg, /ईमेल या पासवर्ड गलत/);
});

test('mapAuthError distinguishes actual rate limits from invalid credentials and generic wording', () => {
  assert.equal(mapAuthError({ status: 429, message: 'Invalid login credentials' }), 'Too many attempts. Please try again later.');
  assert.equal(mapAuthError({ code: 'over_request_rate_limit' }), 'Too many attempts. Please try again later.');
  assert.match(mapAuthError({ status: 400, code: 'invalid_credentials', message: 'Invalid login credentials' }), /Incorrect email or password/);
  assert.doesNotMatch(mapAuthError({ status: 400, message: 'Too many requests, please wait' }), /Too many attempts/);
});

test('mapAuthError localizes input, network, recovery, and unconfirmed-email errors safely', () => {
  assert.equal(mapAuthError({ code: 'email_address_invalid' }), 'Please enter a valid email address.');
  assert.equal(mapAuthError({ code: 'missing_password' }, 'hi'), 'कृपया अपना पासवर्ड दर्ज करें।');
  assert.equal(mapAuthError(new TypeError('Failed to fetch')), 'Check your internet connection and try again.');
  assert.equal(mapAuthError({ code: 'email_not_confirmed' }), 'Please verify your email address.');
  assert.equal(mapAuthError({ code: 'password_mismatch' }, 'hi'), 'दोनों पासवर्ड मेल नहीं खाते।');
  assert.equal(mapAuthError({ code: 'over_email_send_rate_limit' }, 'hi'), 'बहुत अधिक प्रयास हुए हैं। कृपया बाद में फिर प्रयास करें।');
});

test('signup duplicate responses do not reveal whether the submitted email is registered', () => {
  const message = mapAuthError({ code: 'user_already_exists', message: 'User already exists' });
  assert.match(message, /could not create your account/i);
  assert.doesNotMatch(message, /already exists|registered/i);
});

test('mapAuthError gives a localized reauthentication prompt without exposing raw details', () => {
  assert.match(mapAuthError({ code: 'reauthentication_needed' }, 'en'), /verify your identity/i);
  assert.match(mapAuthError({ code: 'reauthentication_not_valid' }, 'hi'), /सत्यापन कोड अमान्य/);
});

test('resolvePostAuthDestination routes to the canonical portals without granting roles', () => {
  const studentProfile = { role: ROLES.STUDENT, is_active: true };
  assert.equal(
    resolvePostAuthDestination({ profile: studentProfile, staffAssignments: [], intendedRole: 'shopkeeper' }),
    '/shopkeeper'
  );
  assert.equal(
    resolvePostAuthDestination({ profile: studentProfile, staffAssignments: [], intendedRole: 'student' }),
    '/'
  );

  const unauthShopkeeper = { role: ROLES.SHOPKEEPER, is_active: true };
  assert.equal(
    resolvePostAuthDestination({
      profile: unauthShopkeeper,
      staffAssignments: [{ shop_id: 's1', staff_role: ROLES.SHOPKEEPER, is_authorized: false }],
      intendedRole: 'shopkeeper'
    }),
    '/shopkeeper'
  );

  const authShopkeeper = { role: ROLES.SHOPKEEPER, is_active: true };
  assert.equal(
    resolvePostAuthDestination({
      profile: authShopkeeper,
      staffAssignments: [{ shop_id: 's1', staff_role: ROLES.SHOPKEEPER, is_authorized: true }],
      intendedRole: 'shopkeeper'
    }),
    '/shopkeeper'
  );

  const admin = { role: ROLES.SUPER_ADMIN, is_active: true };
  assert.equal(
    resolvePostAuthDestination({ profile: admin, staffAssignments: [], intendedRole: 'shopkeeper' }),
    '/admin'
  );
  assert.equal(
    resolvePostAuthDestination({ profile: { role: ROLES.STUDENT, is_active: true }, intendedRole: 'admin' }),
    '/'
  );
  assert.equal(
    resolvePostAuthDestination({ profile: admin, intendedRole: 'admin' }),
    '/admin'
  );
});
