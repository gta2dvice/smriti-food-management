export function getStudentOrderListState({ loading, error, orders = [], pendingOrderId = '' }) {
  const rows = Array.isArray(orders) ? orders : [];

  if (loading && rows.length === 0) return 'loading';
  if (rows.length > 0) return 'orders';
  if (pendingOrderId) return 'recovering';
  if (error) return 'error';
  return 'empty';
}
