const TIMEZONE = 'Asia/Kolkata';

/**
 * Formats integer paise into Indian Rupee currency string (e.g. 4500 -> "₹45.00" or "₹45").
 */
export function formatCurrencyPaise(paise, lang = 'en') {
  const safePaise = Number.isFinite(paise) ? paise : 0;
  const rupees = safePaise / 100;
  const locale = lang === 'hi' ? 'hi-IN' : 'en-IN';

  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: safePaise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2
  }).format(rupees);
}

/**
 * Formats a number according to Indian numbering conventions.
 */
export function formatNumber(value, lang = 'en') {
  const locale = lang === 'hi' ? 'hi-IN' : 'en-IN';
  return new Intl.NumberFormat(locale).format(Number(value) || 0);
}

/**
 * Formats an ISO/UTC timestamp in Asia/Kolkata (IST) for the active language.
 */
export function formatDateTimeIST(isoString, lang = 'en') {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '—';

  const locale = lang === 'hi' ? 'hi-IN' : 'en-IN';
  return new Intl.DateTimeFormat(locale, {
    timeZone: TIMEZONE,
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(date);
}
