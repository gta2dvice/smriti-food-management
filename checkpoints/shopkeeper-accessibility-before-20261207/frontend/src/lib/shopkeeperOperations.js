const ACTIVE_PAID_STATUSES = new Set(['NEW', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP']);
const ORDER_STATUS_RANK = new Map([
  ['NEW', 0],
  ['ACCEPTED', 1],
  ['PREPARING', 2],
  ['READY_FOR_PICKUP', 3],
  ['COMPLETED', 4],
  ['REJECTED', 4],
  ['CANCELLED', 4]
]);

export function createOrderActionGuard() {
  const inFlightOrderIds = new Set();

  return async function runOrderActionOnce(orderId, action) {
    if (inFlightOrderIds.has(orderId)) return { skipped: true };
    inFlightOrderIds.add(orderId);
    try {
      return await action();
    } finally {
      inFlightOrderIds.delete(orderId);
    }
  };
}

export async function acceptThenStartPreparing(orderId, { accept, start }) {
  let acceptance;
  try {
    acceptance = await accept(orderId);
  } catch (error) {
    return { error, accepted: false, preparationFailed: false };
  }

  if (acceptance?.error) {
    return { ...acceptance, accepted: false, preparationFailed: false };
  }

  const acceptedOrder = Array.isArray(acceptance?.data) ? acceptance.data[0] : acceptance?.data;
  let preparation;
  try {
    preparation = await start(orderId);
  } catch (error) {
    preparation = { error };
  }

  return {
    ...(preparation || {}),
    accepted: true,
    acceptedOrder,
    preparationFailed: Boolean(preparation?.error)
  };
}

export function mergeOrdersWithRecovery(orders = [], recoveryOrders = {}) {
  const merged = new Map((orders || []).map((order) => [order.id, order]));

  for (const recoveryOrder of Object.values(recoveryOrders || {})) {
    if (!recoveryOrder?.id) continue;
    const current = merged.get(recoveryOrder.id);
    if (!current) {
      merged.set(recoveryOrder.id, recoveryOrder);
    } else if ((ORDER_STATUS_RANK.get(recoveryOrder.status) ?? -1) > (ORDER_STATUS_RANK.get(current.status) ?? -1)) {
      // A successful transition RPC is authoritative even if the next list read is stale.
      merged.set(recoveryOrder.id, {
        ...recoveryOrder,
        ...current,
        status: recoveryOrder.status,
        payment_status: recoveryOrder.payment_status || current.payment_status
      });
    }
  }

  return [...merged.values()];
}

export function reconcileRecoveryOrders(recoveryOrders = {}, authoritativeOrders = []) {
  const latestById = new Map((authoritativeOrders || []).map((order) => [order.id, order]));
  return Object.fromEntries(Object.entries(recoveryOrders).filter(([id]) => {
    const latest = latestById.get(id);
    // Keep a confirmed local transition if a read is stale or the item is not in this page.
    return !latest || latest.status === 'NEW';
  }));
}

export function getQueueEnteredAt(order) {
  const paidEvent = (order?.order_events || [])
    .filter((event) => event.to_status === 'NEW' && event.created_at)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))[0];
  return paidEvent?.created_at || order?.placed_at || null;
}

export function getActivePaidOrders(orders = [], filter = 'ALL') {
  return orders
    .filter((order) => order.payment_status === 'PAID' && ACTIVE_PAID_STATUSES.has(order.status))
    .filter((order) => {
      if (filter === 'NEW') return order.status === 'NEW';
      if (filter === 'PREPARING') return order.status === 'ACCEPTED' || order.status === 'PREPARING';
      if (filter === 'READY') return order.status === 'READY_FOR_PICKUP';
      return true;
    })
    .sort((a, b) => {
      const timeDifference = Date.parse(getQueueEnteredAt(a) || '') - Date.parse(getQueueEnteredAt(b) || '');
      return (Number.isNaN(timeDifference) ? 0 : timeDifference) || String(a.id).localeCompare(String(b.id));
    });
}

export function getElapsedQueueMinutes(order, now = Date.now()) {
  const enteredAt = Date.parse(getQueueEnteredAt(order) || '');
  if (!Number.isFinite(enteredAt)) return 0;
  return Math.max(0, Math.floor((now - enteredAt) / 60_000));
}

export function getStatusEnteredAt(order, status) {
  return (order?.order_events || [])
    .filter((event) => event.to_status === status && event.created_at)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0]?.created_at || null;
}

export function isPreparationOverdue(order, now = Date.now(), estimateMinutes = 10) {
  const preparingAt = Date.parse(getStatusEnteredAt(order, 'PREPARING') || '');
  if (order?.status !== 'PREPARING' || !Number.isFinite(preparingAt)) return false;
  return Math.max(0, Math.floor((now - preparingAt) / 60_000)) >= estimateMinutes;
}
