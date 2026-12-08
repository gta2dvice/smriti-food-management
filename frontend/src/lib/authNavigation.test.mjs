import test from 'node:test';
import assert from 'node:assert/strict';
import { isStudentPaymentReturnPath, resolveAuthReturnPath } from './authNavigation.js';
import { getSmritiOrderIdFromReturn } from './paymentReturn.js';

test('student sign-in restores payment return parameters and uses the Smriti UUID', () => {
  const orderId = '11111111-1111-4111-8111-111111111111';
  const providerId = `cf_${orderId.replace(/-/g, '')}`;
  const path = `/student/orders?smriti_order_id=${orderId}&cf_order_id=${providerId}&order_id=${providerId}`;
  const legacyPath = `/student/orders?order_id=${orderId}&cf_order_id=${providerId}`;
  const student = { role: 'STUDENT', is_active: true };
  assert.equal(resolveAuthReturnPath({ profile: student, path }), path);
  assert.equal(resolveAuthReturnPath({ profile: student, path: legacyPath }), legacyPath);
  assert.equal(resolveAuthReturnPath({ profile: { role: 'SUPER_ADMIN' }, path }), null);
  assert.equal(resolveAuthReturnPath({ profile: null, path }), null);
  assert.equal(getSmritiOrderIdFromReturn(new URLSearchParams(path.split('?')[1])), orderId);
  assert.equal(getSmritiOrderIdFromReturn(new URLSearchParams(`order_id=${providerId}`)), '');
  assert.equal(isStudentPaymentReturnPath(path + '&next=%2Fadmin'), false);
  assert.equal(isStudentPaymentReturnPath(path.replace('/student/orders', '//external.example/student/orders')), false);
});

test('auth return destinations are restored only for the matching verified role', () => {
  const student = { role: 'STUDENT', is_active: true };
  const admin = { role: 'SUPER_ADMIN', is_active: true };
  const shopkeeper = { role: 'SHOPKEEPER', is_active: true };
  const authorizedAssignment = [{ staff_role: 'SHOPKEEPER', is_authorized: true }];

  assert.equal(resolveAuthReturnPath({ profile: student, path: '/cart' }), '/cart');
  assert.equal(resolveAuthReturnPath({ profile: student, path: '/student/orders' }), '/student/orders');
  assert.equal(resolveAuthReturnPath({ profile: student, path: '/student/account' }), '/student/account');
  assert.equal(resolveAuthReturnPath({ profile: student, path: '/admin' }), null);
  assert.equal(resolveAuthReturnPath({ profile: admin, path: '/admin/staff' }), '/admin/staff');
  assert.equal(resolveAuthReturnPath({ profile: admin, path: '/shopkeeper' }), null);
  assert.equal(resolveAuthReturnPath({ profile: shopkeeper, staffAssignments: authorizedAssignment, path: '/shopkeeper/scan' }), '/shopkeeper/scan');
  assert.equal(resolveAuthReturnPath({ profile: shopkeeper, path: '/shopkeeper/scan' }), null);
  assert.equal(resolveAuthReturnPath({ profile: admin, path: '/admin/ratings' }), '/admin/ratings');
});

test('auth return destinations reject inactive users and paths outside protected app routes', () => {
  assert.equal(resolveAuthReturnPath({ profile: { role: 'STUDENT', is_active: false }, path: '/cart' }), null);
  assert.equal(resolveAuthReturnPath({ profile: { role: 'STUDENT' }, path: '//example.com' }), null);
  assert.equal(resolveAuthReturnPath({ profile: { role: 'STUDENT' }, path: '/admin?next=student' }), null);
});
