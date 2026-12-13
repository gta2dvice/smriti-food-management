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
const PREPARATION_STATUSES = new Set(['NEW', 'ACCEPTED', 'PREPARING']);
const INDIA_DATE_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit'
});

export function getIndiaBusinessDate(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? INDIA_DATE_FORMAT.format(date) : null;
}

export function getOrderBusinessDate(order) {
  const tokenDate = order?.token_business_date;
  if (typeof tokenDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(tokenDate)) return tokenDate;
  return getIndiaBusinessDate(getQueueEnteredAt(order));
}

export function formatOrderBusinessDate(order, language = 'en') {
  const businessDate = getOrderBusinessDate(order);
  if (!businessDate) return '';
  const date = new Date(`${businessDate}T12:00:00+05:30`);
  return new Intl.DateTimeFormat(language === 'hi' ? 'hi-IN' : 'en-IN', {
    timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short'
  }).format(date);
}

export function splitOrdersByBusinessDate(orders = [], today = getIndiaBusinessDate()) {
  const current = [];
  const older = [];
  for (const order of orders) {
    if (getOrderBusinessDate(order) === today) current.push(order);
    else older.push(order);
  }
  return { today: current, older };
}

export function sortOperationalOrders(orders = []) {
  const statusRank = (order) => order.status === 'NEW' ? 0 : (order.status === 'READY_FOR_PICKUP' ? 2 : 1);
  return [...orders].sort((a, b) => {
    const rankDifference = statusRank(a) - statusRank(b);
    if (rankDifference) return rankDifference;
    const aTime = Date.parse(getQueueEnteredAt(a) || '');
    const bTime = Date.parse(getQueueEnteredAt(b) || '');
    const difference = (Number.isFinite(aTime) ? aTime : 0) - (Number.isFinite(bTime) ? bTime : 0);
    if (a.status === 'NEW') return -difference || String(a.id).localeCompare(String(b.id));
    return difference || String(a.id).localeCompare(String(b.id));
  });
}

export function retainFocusedOrderPosition(sortedOrders = [], previousIds = [], focusedId = null) {
  const currentIds = new Set(sortedOrders.map((order) => order.id));
  if (!focusedId || !currentIds.has(focusedId)) return [...sortedOrders];
  const preservedIds = previousIds.filter((id) => currentIds.has(id));
  const preserved = new Set(preservedIds);
  const appendedIds = sortedOrders.map((order) => order.id).filter((id) => !preserved.has(id));
  const byId = new Map(sortedOrders.map((order) => [order.id, order]));
  return [...preservedIds, ...appendedIds].map((id) => byId.get(id));
}

export function getHumanWaitTime(order, now = Date.now()) {
  const enteredAt = Date.parse(getQueueEnteredAt(order) || '');
  if (!Number.isFinite(enteredAt)) return { unit: 'unknown', count: 0 };
  const elapsed = Math.max(0, now - enteredAt);
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes < 1) return { unit: 'justNow', count: 0 };
  if (minutes < 60) return { unit: 'minutes', count: minutes };
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return { unit: 'hours', count: hours };
  const days = Math.floor(hours / 24);
  return days === 1 ? { unit: 'yesterday', count: 1 } : { unit: 'days', count: days };
}

export function getKitchenPrepSummary(orders = [], language = 'en') {
  const grouped = new Map();
  for (const order of orders) {
    if (order?.payment_status !== 'PAID' || !PREPARATION_STATUSES.has(order?.status)) continue;
    for (const item of order.order_items || []) {
      const englishName = String(item?.name_snapshot_en || '').trim();
      const hindiName = String(item?.name_snapshot_hi || '').trim();
      const name = language === 'hi' ? (hindiName || englishName) : (englishName || hindiName);
      const quantity = Number(item?.quantity);
      if (!name || !Number.isFinite(quantity) || quantity <= 0) continue;
      const key = item.food_item_id || item.menu_item_id || name.toLocaleLowerCase();
      const existing = grouped.get(key);
      grouped.set(key, { key, name, quantity: (existing?.quantity || 0) + quantity });
    }
  }
  return [...grouped.values()].sort((a, b) => a.name.localeCompare(b.name));
}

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

export const DASHBOARD_ORDER_WINDOW_MS = 24 * 60 * 60 * 1000;

export function getDashboardOrderExpiry(order) {
  return Date.parse(order.placed_at) + DASHBOARD_ORDER_WINDOW_MS;
}

export const MANUAL_READINESS_DELAY_MS = 10_000;

export function getManualReadinessAt(order) {
  if (order.payment_status !== 'PAID' || !['ACCEPTED', 'PREPARING'].includes(order.status)) return NaN;
  return Date.parse(getStatusEnteredAt(order, 'ACCEPTED')) + MANUAL_READINESS_DELAY_MS;
}

export function isReadinessTooEarly(error) {
  return error?.code === 'P0001' && error.message?.startsWith('READINESS_TOO_EARLY:');
}

export async function retryEarlyReadiness(markReady, wait = (ms) => new Promise((resolve) => globalThis.setTimeout(resolve, ms))) {
  let result = await markReady();
  for (const delay of [350, 1000]) {
    if (!isReadinessTooEarly(result?.error)) break;
    await wait(delay);
    result = await markReady();
  }
  return result;
}
