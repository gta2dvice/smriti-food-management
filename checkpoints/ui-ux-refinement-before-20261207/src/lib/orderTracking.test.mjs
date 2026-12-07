import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getQueueWaitRange,
  getStudentOrderProgress,
  hasStudentRatedOrder,
  isActiveQueueOrder,
  isNewVerifiedPaidOrderEvent
} from './orderTracking.js';

test('queue estimate bands cover the specified order-ahead ranges', () => {
  assert.equal(getQueueWaitRange(0), '5to10');
  assert.equal(getQueueWaitRange(2), '5to10');
  assert.equal(getQueueWaitRange(3), '10to15');
  assert.equal(getQueueWaitRange(4), '10to15');
  assert.equal(getQueueWaitRange(5), '15to25');
  assert.equal(getQueueWaitRange(9), '15to25');
  assert.equal(getQueueWaitRange(10), '25plus');
});

test('only paid active orders enter the queue', () => {
  assert.equal(isActiveQueueOrder({ payment_status: 'PAID', status: 'NEW' }), true);
  assert.equal(isActiveQueueOrder({ payment_status: 'PAID', status: 'PREPARING' }), true);
  assert.equal(isActiveQueueOrder({ payment_status: 'UNPAID', status: 'NEW' }), false);
  assert.equal(isActiveQueueOrder({ payment_status: 'REFUNDED', status: 'PREPARING' }), false);
  assert.equal(isActiveQueueOrder({ payment_status: 'PAID', status: 'COMPLETED' }), false);
});

test('student-facing progress never presents preparation for an unpaid order', () => {
  assert.equal(getStudentOrderProgress({ payment_status: 'UNPAID', status: 'PREPARING' }), null);
  assert.equal(getStudentOrderProgress({ payment_status: 'PAID', status: 'NEW' }), 'queue');
  assert.equal(getStudentOrderProgress({ payment_status: 'PAID', status: 'ACCEPTED' }), 'queue');
  assert.equal(getStudentOrderProgress({ payment_status: 'PAID', status: 'PREPARING' }), 'preparing');
  assert.equal(getStudentOrderProgress({ payment_status: 'PAID', status: 'READY_FOR_PICKUP' }), 'ready');
  assert.equal(getStudentOrderProgress({ payment_status: 'PAID', status: 'COMPLETED' }), 'collected');
});

test('audio alerts are limited to verified paid new orders for the assigned shop', () => {
  const eligible = { id: 'order-1', shop_id: 'shop-a', payment_status: 'PAID', status: 'NEW' };
  assert.equal(isNewVerifiedPaidOrderEvent(eligible, 'shop-a'), true);
  assert.equal(isNewVerifiedPaidOrderEvent(eligible, 'shop-b'), false);
  assert.equal(isNewVerifiedPaidOrderEvent({ ...eligible, payment_status: 'UNPAID' }, 'shop-a'), false);
  assert.equal(isNewVerifiedPaidOrderEvent({ ...eligible, status: 'ACCEPTED' }, 'shop-a'), false);
});

test('rating relation detection supports PostgREST one-to-one and list shapes', () => {
  assert.equal(hasStudentRatedOrder({ order_ratings: { id: 'rating' } }), true);
  assert.equal(hasStudentRatedOrder({ order_ratings: [{ id: 'rating' }] }), true);
  assert.equal(hasStudentRatedOrder({ order_ratings: [] }), false);
  assert.equal(hasStudentRatedOrder({}), false);
});
