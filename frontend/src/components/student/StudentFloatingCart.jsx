import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useCart } from '../../contexts/CartContext.jsx';
import { formatCurrencyPaise, formatNumber } from '../../i18n/formatters.js';

export default function StudentFloatingCart() {
  const { t, i18n } = useTranslation(['orders', 'student']);
  const { totals } = useCart();
  const navigate = useNavigate();
  const location = useLocation();

  if (totals.itemCount === 0 || location.pathname === '/cart') return null;

  return <button
    type="button"
    onClick={() => navigate('/cart')}
    aria-label={`${t('orders:cart.viewCart')}, ${formatNumber(totals.itemCount, i18n.language)} ${t('student:public.items')}, ${formatCurrencyPaise(totals.totalPaise, i18n.language)}`}
    className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] left-3 right-3 z-40 inline-flex min-h-12 items-center justify-between gap-3 rounded-xl bg-emerald-800 px-4 text-left text-white shadow-md hover:bg-emerald-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 focus-visible:ring-offset-2 lg:bottom-4 lg:left-auto lg:right-4 lg:min-w-64"
  >
    <span className="min-w-0 truncate text-sm font-bold">{t('orders:cart.viewCart')} · {formatNumber(totals.itemCount, i18n.language)}</span>
    <span className="shrink-0 text-sm font-bold tabular-nums">{formatCurrencyPaise(totals.totalPaise, i18n.language)}</span>
  </button>;
}
