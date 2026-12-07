const HISTORY_STATUSES = new Set(['COMPLETED', 'REJECTED', 'CANCELLED']);

export function splitStudentOrdersByTab(orders) {
  const rows = Array.isArray(orders) ? orders : [];
  return rows.reduce((groups, order) => {
    const key = HISTORY_STATUSES.has(order?.status) ? 'history' : 'active';
    groups[key].push(order);
    return groups;
  }, { active: [], history: [] });
}
