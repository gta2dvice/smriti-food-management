import test from 'node:test';
import assert from 'node:assert/strict';
import {
  acceptThenStartPreparing,
  createOrderActionGuard,
  getActivePaidOrders,
  getDashboardOrderExpiry,
  getElapsedQueueMinutes,
  getManualReadinessAt,
  getHumanWaitTime,
  getIndiaBusinessDate,
  getKitchenPrepSummary,
  getOrderBusinessDate,
  getQueueEnteredAt,
  getStatusEnteredAt,
  isPreparationOverdue,
  mergeOrdersWithRecovery,
  reconcileRecoveryOrders,
  retryEarlyReadiness,
  sortOperationalOrders,
  splitOrdersByBusinessDate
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

test('active queue includes only paid, active orders and sorts by daily pickup token', () => {
  const old = order({ id: 'old', customer_token_number: 1, order_events: [{ to_status: 'NEW', created_at: '2026-12-07T09:59:00Z' }] });
  const recent = order({ id: 'recent', customer_token_number: 3, order_events: [{ to_status: 'NEW', created_at: '2026-12-07T09:50:00Z' }] });
  const result = getActivePaidOrders([
    recent,
    order({ customer_token_number: 2 }),
    order({ id: 'unpaid', payment_status: 'UNPAID' }),
    order({ id: 'refunded', payment_status: 'REFUNDED' }),
    order({ id: 'completed', status: 'COMPLETED' }),
    old
  ]);
  assert.deepEqual(result.map((item) => item.id), ['old', 'a', 'recent']);
  assert.equal(getQueueEnteredAt(old), '2026-12-07T09:59:00Z');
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

test('today and older work split by Asia/Kolkata business date without changing token identity', () => {
  const now = Date.parse('2026-12-07T00:10:00Z');
  assert.equal(getIndiaBusinessDate(now), '2026-12-07');
  const todayOrder = order({ id: 'today', token_business_date: '2026-12-07' });
  const previousOrder = order({ id: 'previous', token_business_date: '2026-12-06' });
  assert.equal(getOrderBusinessDate(previousOrder), '2026-12-06');
  const separated = splitOrdersByBusinessDate([previousOrder, todayOrder], '2026-12-07');
  assert.deepEqual(separated.today.map((item) => item.id), ['today']);
  assert.deepEqual(separated.older.map((item) => item.id), ['previous']);
});

test('status changes and later realtime arrivals do not change token queue position', () => {
  const orders = [
    order({ id: 'new-old', customer_token_number: 3, order_events: [{ to_status: 'NEW', created_at: '2026-12-07T09:50:00Z' }] }),
    order({ id: 'prep-late', customer_token_number: 2, status: 'PREPARING', order_events: [{ to_status: 'NEW', created_at: '2026-12-07T09:58:00Z' }] }),
    order({ id: 'new-latest', customer_token_number: 4, order_events: [{ to_status: 'NEW', created_at: '2026-12-07T09:59:00Z' }] }),
    order({ id: 'prep-first', customer_token_number: 1, status: 'ACCEPTED', order_events: [{ to_status: 'NEW', created_at: '2026-12-07T09:55:00Z' }] })
  ];
  assert.deepEqual(sortOperationalOrders(orders).map((item) => item.id), ['prep-first', 'prep-late', 'new-old', 'new-latest']);
});

test('collecting the first three of six orders leaves tokens four through six at the front', () => {
  const orders = [6, 2, 5, 1, 4, 3].map((token) => order({
    id: `order-${token}`,
    customer_token_number: token,
    token_business_date: '2026-12-07',
    shop_id: 'shop-a',
    status: token === 1 ? 'PREPARING' : token === 2 ? 'ACCEPTED' : token === 3 ? 'READY_FOR_PICKUP' : 'NEW'
  }));
  assert.deepEqual(getActivePaidOrders(orders).map((item) => item.customer_token_number), [1, 2, 3, 4, 5, 6]);
  const collected = orders.map((item) => item.customer_token_number <= 3 ? { ...item, status: 'COMPLETED' } : item);
  assert.deepEqual(getActivePaidOrders(collected).map((item) => item.customer_token_number), [4, 5, 6]);
  const cancelled = collected.map((item) => item.customer_token_number === 4 ? { ...item, status: 'CANCELLED' } : item);
  assert.deepEqual(getActivePaidOrders(cancelled).map((item) => item.customer_token_number), [5, 6]);
  const refunded = cancelled.map((item) => item.customer_token_number === 5 ? { ...item, payment_status: 'REFUNDED' } : item);
  assert.deepEqual(getActivePaidOrders(refunded).map((item) => item.customer_token_number), [6]);
});

test('previous-day unfinished orders precede reset tokens and shop sequences remain distinct', () => {
  const orders = [
    order({ id: 'today-b', shop_id: 'shop-b', token_business_date: '2026-12-07', customer_token_number: 1 }),
    order({ id: 'today-a', shop_id: 'shop-a', token_business_date: '2026-12-07', customer_token_number: 1 }),
    order({ id: 'older', shop_id: 'shop-a', token_business_date: '2026-12-06', customer_token_number: 8 }),
    order({ id: 'today-a-two', shop_id: 'shop-a', token_business_date: '2026-12-07', customer_token_number: 2 })
  ];
  assert.deepEqual(getActivePaidOrders(orders).map((item) => item.id), ['older', 'today-a', 'today-a-two', 'today-b']);
});

test('wait labels use readable time units and prep summary excludes paid orders not needing preparation', () => {
  const paid = order({
    order_items: [
      { menu_item_id: 'dish1', quantity: 2, name_snapshot_en: 'Samosa', name_snapshot_hi: 'समोसा' },
      { menu_item_id: 'dish1', quantity: 3, name_snapshot_en: 'Samosa', name_snapshot_hi: 'समोसा' }
    ]
  });
  const notPreparing = order({ id: 'ready', status: 'READY_FOR_PICKUP', order_items: [{ quantity: 9, name_snapshot_en: 'Samosa' }] });
  assert.deepEqual(getHumanWaitTime(order({ order_events: [{ to_status: 'NEW', created_at: new Date(baseTime - 35 * 60_000).toISOString() }] }), baseTime), { unit: 'minutes', count: 35 });
  assert.deepEqual(getKitchenPrepSummary([paid, notPreparing], 'hi'), [{ key: 'dish1', name: 'समोसा', quantity: 5 }]);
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

test('dashboard expiry is 24 elapsed hours from placement for every order status', () => {
  const placed_at = '2026-12-12T23:59:59.999+05:30';
  const expected = Date.parse('2026-12-13T23:59:59.999+05:30');
  for (const status of ['NEW', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'COMPLETED', 'CANCELLED']) {
    const order = { placed_at, status, updated_at: '2026-12-13T10:00:00Z' };
    const expiry = getDashboardOrderExpiry(order);
    assert.equal(expiry, expected);
    assert.equal(expiry > expected - 1, true);
    assert.equal(expiry > expected, false);
  }
});

test('manual readiness unlocks exactly ten seconds after acceptance for paid accepted and preparing orders', () => {
  const orderEvents = [
    { to_status: 'NEW', created_at: '2026-12-07T09:40:00Z' },
    { to_status: 'ACCEPTED', created_at: '2026-12-07T10:00:00Z' }
  ];
  for (const status of ['ACCEPTED', 'PREPARING']) {
    const unlock = getManualReadinessAt({ payment_status: 'PAID', status, order_events: orderEvents });
    assert.equal(unlock, baseTime + 10_000);
  }
  assert.ok(Number.isNaN(getManualReadinessAt({ status: 'PREPARING', payment_status: 'PAID' })));
  assert.ok(Number.isNaN(getManualReadinessAt({ status: 'PREPARING', payment_status: 'REFUNDED', order_events: orderEvents })));
  assert.ok(Number.isNaN(getManualReadinessAt({ status: 'COMPLETED', payment_status: 'PAID', order_events: orderEvents })));
});

test('manual readiness retries only a server timing rejection', async () => {
  const early = { error: { code: 'P0001', message: 'READINESS_TOO_EARLY: wait at least 10 seconds' } };
  const success = { data: { status: 'READY_FOR_PICKUP' } };
  const waits = [];
  const responses = [early, success];
  assert.equal(await retryEarlyReadiness(async () => responses.shift(), async (ms) => waits.push(ms)), success);
  assert.deepEqual(waits, [350]);

  const forbidden = { error: { code: 'P0001', message: 'Forbidden: not authorised' } };
  assert.equal(await retryEarlyReadiness(async () => forbidden, async () => assert.fail('Do not retry authorization errors')), forbidden);

  let attempts = 0;
  assert.equal(await retryEarlyReadiness(async () => { attempts++; return early; }, async () => {}), early);
  assert.equal(attempts, 3);
});
