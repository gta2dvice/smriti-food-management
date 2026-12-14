import test from 'node:test';
import assert from 'node:assert/strict';
import { getStudentOrderListState } from './studentOrderListState.js';

test('order loading failure is never shown as an empty history', () => {
  assert.equal(getStudentOrderListState({ loading: true, error: false }), 'loading');
  assert.equal(getStudentOrderListState({ loading: false, error: true }), 'error');
  assert.equal(getStudentOrderListState({ loading: false, error: false }), 'empty');
});

test('a verified return order stays in recovery until it is present in history', () => {
  assert.equal(getStudentOrderListState({
    loading: false,
    error: true,
    orders: [],
    pendingOrderId: 'paid-order'
  }), 'recovering');
  assert.equal(getStudentOrderListState({
    loading: false,
    error: false,
    orders: [{ id: 'paid-order', payment_status: 'PAID' }],
    pendingOrderId: 'paid-order'
  }), 'orders');
});

test('a failed refresh keeps previously loaded orders visible', () => {
  assert.equal(getStudentOrderListState({
    loading: false,
    error: true,
    orders: [{ id: 'existing-order' }]
  }), 'orders');
});

test('a stale checkout reference never hides the student\'s other orders', () => {
  assert.equal(getStudentOrderListState({
    loading: false,
    error: false,
    orders: [{ id: 'current-order' }],
    pendingOrderId: 'old-checkout'
  }), 'orders');
});
