export function getStudentOrderListState({ loading, error, orders = [], pendingOrderId = '' }) {
  const rows = Array.isArray(orders) ? orders : [];

  if (loading && rows.length === 0) return 'loading';
  if (pendingOrderId && !rows.some((order) => order.id === pendingOrderId)) return 'recovering';
  if (error && rows.length === 0) return 'error';
  if (rows.length > 0) return 'orders';
  return 'empty';
}
