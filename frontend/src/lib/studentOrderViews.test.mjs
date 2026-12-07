import test from 'node:test';
import assert from 'node:assert/strict';
import { splitStudentOrdersByTab } from './studentOrderViews.js';

test('keeps unpaid and paid in-progress orders in Active Orders', () => {
  const groups = splitStudentOrdersByTab([
    { id: 'pending', status: 'PENDING_PAYMENT', payment_status: 'PENDING' },
    { id: 'new', status: 'NEW', payment_status: 'PAID' },
    { id: 'preparing', status: 'PREPARING', payment_status: 'PAID' },
    { id: 'ready', status: 'READY_FOR_PICKUP', payment_status: 'PAID' }
  ]);

  assert.deepEqual(groups.active.map((order) => order.id), ['pending', 'new', 'preparing', 'ready']);
  assert.deepEqual(groups.history, []);
});

test('puts only terminal order statuses in Order History', () => {
  const groups = splitStudentOrdersByTab([
    { id: 'collected', status: 'COMPLETED' },
    { id: 'rejected', status: 'REJECTED' },
    { id: 'cancelled', status: 'CANCELLED' },
    { id: 'accepted', status: 'ACCEPTED' }
  ]);

  assert.deepEqual(groups.active.map((order) => order.id), ['accepted']);
  assert.deepEqual(groups.history.map((order) => order.id), ['collected', 'rejected', 'cancelled']);
});
