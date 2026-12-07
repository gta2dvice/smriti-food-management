export function formatOrderToken(order) {
  const value = order?.customer_token_number;
  if (value === null || value === undefined) return null;
  const token = String(value).trim().replace(/^0+(?=\d)/, '');
  if (!/^\d+$/.test(token) || /^0+$/.test(token)) return null;
  return `#${token.padStart(3, '0')}`;
}

export function isPreviousTokenBusinessDate(order, today = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
}).format(new Date())) {
  const businessDate = order?.token_business_date;
  return typeof businessDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(businessDate) && businessDate < today;
}
