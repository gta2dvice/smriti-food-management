import test from 'node:test';
import assert from 'node:assert/strict';
import {
  acceptThenStartPreparing,
  createOrderActionGuard,
  getActivePaidOrders,
  getElapsedQueueMinutes,
  getQueueEnteredAt,
  getStatusEnteredAt,
  isPreparationOverdue,
  mergeOrdersWithRecovery,
  reconcileRecoveryOrders
} from './shopkeeperOperations.js';

const baseTime = Date.parse('2026-12-07T10:00:00Z');
const order = (overrides = {}) => ({
  id: 'a',
  status: 'NEW',
  payment_status: 'PAID',
  placed_at: '2026-12-07T09:00:00Z',
  order_events: [{ to_status: 'NEW', created_at: '2026-12-07T09:55:00Z' }],
  ...overrides
});

test('active queue includes only paid, active orders and sorts by payment-verified event', () => {
  const old = order({ id: 'old', order_events: [{ to_status: 'NEW', created_at: '2026-12-07T09:50:00Z' }] });
  const recent = order({ id: 'recent', order_events: [{ to_status: 'NEW', created_at: '2026-12-07T09:59:00Z' }] });
  const result = getActivePaidOrders([
    recent,
    order(),
    order({ id: 'unpaid', payment_status: 'UNPAID' }),
    order({ id: 'refunded', payment_status: 'REFUNDED' }),
    order({ id: 'completed', status: 'COMPLETED' }),
    old
  ]);
  assert.deepEqual(result.map((item) => item.id), ['old', 'a', 'recent']);
  assert.equal(getQueueEnteredAt(old), '2026-12-07T09:50:00Z');
});

test('queue filters cover new, preparing, and ready stages without including other states', () => {
  const orders = [
    order({ id: 'new' }),
    order({ id: 'accepted', status: 'ACCEPTED' }),
    order({ id: 'preparing', status: 'PREPARING' }),
    order({ id: 'ready', status: 'READY_FOR_PICKUP' })
  ];
  assert.deepEqual(getActivePaidOrders(orders, 'NEW').map((item) => item.id), ['new']);
  assert.deepEqual(getActivePaidOrders(orders, 'PREPARING').map((item) => item.id), ['accepted', 'preparing']);
  assert.deepEqual(getActivePaidOrders(orders, 'READY').map((item) => item.id), ['ready']);
});

test('elapsed queue time and preparation warning use payment verification time', () => {
  const preparing = order({
    status: 'PREPARING',
    order_events: [
      { to_status: 'NEW', created_at: '2026-12-07T09:55:00Z' },
      { to_status: 'PREPARING', created_at: '2026-12-07T09:57:00Z' }
    ]
  });
  assert.equal(getElapsedQueueMinutes(preparing, baseTime), 5);
  assert.equal(getStatusEnteredAt(preparing, 'PREPARING'), '2026-12-07T09:57:00Z');
  assert.equal(isPreparationOverdue(preparing, baseTime), false);
  assert.equal(isPreparationOverdue(preparing, baseTime + 7 * 60_000), true);
  assert.equal(isPreparationOverdue(order(), baseTime + 30 * 60_000), false);
});

test('acceptance remains recoverable when starting preparation fails and retry does not accept again', async () => {
  const calls = [];
  const acceptedOrder = order({ id: 'partial', status: 'ACCEPTED' });
  let preparationAttempts = 0;
  const accept = async (id) => {
    calls.push(`accept:${id}`);
    return { data: acceptedOrder, error: null };
  };
  const start = async (id) => {
    preparationAttempts += 1;
    calls.push(`start:${id}`);
    return preparationAttempts === 1
      ? { data: null, error: new Error('temporary preparation RPC failure') }
      : { data: order({ id, status: 'PREPARING' }), error: null };
  };

  const firstAttempt = await acceptThenStartPreparing('partial', { accept, start });
  assert.equal(firstAttempt.accepted, true);
  assert.equal(firstAttempt.preparationFailed, true);
  assert.equal(firstAttempt.acceptedOrder.status, 'ACCEPTED');
  assert.deepEqual(calls, ['accept:partial', 'start:partial']);

  const recovery = { partial: { ...firstAttempt.acceptedOrder, status: 'ACCEPTED' } };
  const recoveredList = mergeOrdersWithRecovery([], recovery);
  assert.deepEqual(getActivePaidOrders(recoveredList, 'PREPARING').map((item) => item.id), ['partial']);
  assert.deepEqual(getActivePaidOrders(recoveredList, 'NEW'), []);

  // The UI's ACCEPTED action calls only the start RPC on retry.
  const retry = await start('partial');
  assert.equal(retry.data.status, 'PREPARING');
  assert.equal(calls.filter((call) => call.startsWith('accept:')).length, 1);
  assert.equal(calls.filter((call) => call.startsWith('start:')).length, 2);
  assert.deepEqual(reconcileRecoveryOrders(recovery, [retry.data]), {});
});

test('an unsuccessful refresh can retain the accepted order recovery snapshot', () => {
  const recovery = { partial: order({ id: 'partial', status: 'ACCEPTED' }) };
  assert.equal(reconcileRecoveryOrders(recovery, []).partial.status, 'ACCEPTED');

  const staleNewOrder = order({ id: 'partial', status: 'NEW' });
  assert.equal(mergeOrdersWithRecovery([staleNewOrder], recovery)[0].status, 'ACCEPTED');
});

test('the same order action cannot run twice concurrently', async () => {
  const runOnce = createOrderActionGuard();
  let executions = 0;
  let releaseFirst;
  const first = runOnce('same-order', async () => {
    executions += 1;
    await new Promise((resolve) => { releaseFirst = resolve; });
  });

  const duplicate = await runOnce('same-order', async () => { executions += 1; });
  assert.deepEqual(duplicate, { skipped: true });
  assert.equal(executions, 1);
  releaseFirst();
  await first;
});
