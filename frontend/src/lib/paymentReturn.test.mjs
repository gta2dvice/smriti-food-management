import test from 'node:test';
import assert from 'node:assert/strict';
import { getSmritiOrderIdFromReturn, isSafePaymentReturnPath } from './paymentReturn.js';

const orderId = '550e8400-e29b-41d4-a716-446655440000';

test('payment callback reads the Smriti order ID separately from Cashfree order_id', () => {
  const params = new URLSearchParams(`smriti_order_id=${orderId}&order_id=cf_550e8400e29b41d4a716446655440000`);
  assert.equal(getSmritiOrderIdFromReturn(params), orderId);
});

test('payment callback retains compatibility with old UUID order_id links', () => {
  assert.equal(getSmritiOrderIdFromReturn(`?order_id=${orderId}`), orderId);
});

test('payment callback rejects ambiguous or malformed order identifiers', () => {
  assert.equal(getSmritiOrderIdFromReturn(`smriti_order_id=${orderId}&smriti_order_id=${orderId}`), '');
  assert.equal(getSmritiOrderIdFromReturn('smriti_order_id=not-a-uuid'), '');
  // Legacy callbacks may contain both Smriti's UUID and Cashfree's appended ID.
  assert.equal(getSmritiOrderIdFromReturn(`order_id=${orderId}&order_id=cf_other`), orderId);
});

test('auth return path allows only same-site order callbacks with valid references', () => {
  assert.equal(isSafePaymentReturnPath(`/student/orders?smriti_order_id=${orderId}&order_id={order_id}`), true);
  assert.equal(isSafePaymentReturnPath(`/student/orders?order_id=${orderId}`), true);
  assert.equal(isSafePaymentReturnPath('/student/orders?smriti_order_id=not-a-uuid'), false);
  assert.equal(isSafePaymentReturnPath(`/student/orders?smriti_order_id=${orderId}&next=https://attacker.example`), false);
  assert.equal(isSafePaymentReturnPath(`//attacker.example/student/orders?smriti_order_id=${orderId}`), false);
  assert.equal(isSafePaymentReturnPath(`/admin?smriti_order_id=${orderId}`), false);
});
