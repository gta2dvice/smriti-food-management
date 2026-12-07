import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveAuthReturnPath } from './authNavigation.js';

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
