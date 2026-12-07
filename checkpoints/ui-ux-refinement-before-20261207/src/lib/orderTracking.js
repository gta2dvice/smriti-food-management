const ACTIVE_QUEUE_STATUSES = new Set(['NEW', 'ACCEPTED', 'PREPARING']);

export function isActiveQueueOrder(order) {
  return order?.payment_status === 'PAID' && ACTIVE_QUEUE_STATUSES.has(order?.status);
}

export function getQueueWaitRange(aheadCount) {
  const count = Math.max(0, Math.trunc(Number(aheadCount) || 0));
  if (count >= 10) return '25plus';
  if (count >= 5) return '15to25';
  if (count >= 3) return '10to15';
  return '5to10';
}

export function getStudentOrderProgress(order) {
  if (order?.payment_status !== 'PAID') return null;
  switch (order.status) {
    case 'NEW':
    case 'ACCEPTED':
      return 'queue';
    case 'PREPARING':
      return 'preparing';
    case 'READY_FOR_PICKUP':
      return 'ready';
    case 'COMPLETED':
      return 'collected';
    default:
      return null;
  }
}

export function isNewVerifiedPaidOrderEvent(order, assignedShopId) {
  return Boolean(
    order?.id &&
      order.shop_id === assignedShopId &&
      order.payment_status === 'PAID' &&
      order.status === 'NEW'
  );
}

export function hasStudentRatedOrder(order) {
  if (Array.isArray(order?.order_ratings)) return order.order_ratings.length > 0;
  return Boolean(order?.order_ratings?.id);
}
