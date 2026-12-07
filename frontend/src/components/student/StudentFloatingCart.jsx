import { useEffect, useId, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useCart } from '../../contexts/CartContext.jsx';
import { formatCurrencyPaise, formatNumber } from '../../i18n/formatters.js';
import { getLocalizedText } from '../../i18n/localizedContent.js';

export default function StudentFloatingCart() {
  const { t, i18n } = useTranslation(['orders', 'student']);
  const { items, totals } = useCart();
  const navigate = useNavigate();
  const location = useLocation();
  const panelId = useId();
  const rootRef = useRef(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    const closeOnOutsidePointer = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', closeOnOutsidePointer);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  if (totals.itemCount === 0) return null;

  const buttonPosition = 'bottom-[calc(4.5rem+env(safe-area-inset-bottom))] lg:bottom-4';
  const panelPosition = 'bottom-[calc(9rem+env(safe-area-inset-bottom))] lg:bottom-20';

  return (
    <div ref={rootRef} className="contents">
      {location.pathname !== '/cart' && <button
        type="button"
        onClick={() => navigate('/cart')}
        aria-label={`${t('orders:cart.viewCart')}, ${formatNumber(totals.itemCount, i18n.language)} ${t('student:public.items')}, ${formatCurrencyPaise(totals.totalPaise, i18n.language)}`}
        className="fixed left-3 right-[5rem] z-40 flex min-h-14 items-center justify-between gap-3 rounded-xl bg-emerald-800 px-4 text-left text-white shadow-lg lg:hidden"
        style={{ bottom: 'calc(4.5rem + env(safe-area-inset-bottom))' }}
      >
        <span className="min-w-0 truncate text-sm font-bold">{t('orders:cart.viewCart')} · {formatNumber(totals.itemCount, i18n.language)}</span>
        <span className="shrink-0 text-sm font-bold">{formatCurrencyPaise(totals.totalPaise, i18n.language)}</span>
      </button>}
      {open && (
        <section
          id={panelId}
          aria-label={t('orders:cart.currentEstimate')}
          className={`fixed right-3 z-40 flex max-h-[70vh] w-[min(24rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-xl ${panelPosition}`}
        >
          <header className="flex items-start justify-between gap-3 border-b border-stone-200 px-4 py-3">
            <div className="min-w-0">
              <h2 className="text-base font-bold text-stone-950">{t('orders:cart.currentEstimate')}</h2>
              <p className="mt-0.5 text-sm font-medium text-stone-600">
                {t('orders:cart.itemsInCart', { count: formatNumber(totals.itemCount, i18n.language) })}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label={t('orders:cart.closeSummary')}
              className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg text-xl font-semibold text-stone-700 hover:bg-stone-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
            >
              ×
            </button>
          </header>

          <ul className="min-h-0 flex-1 divide-y divide-stone-100 overflow-y-auto px-4">
            {items.map((item) => (
              <li key={item.id} className="flex min-w-0 items-start justify-between gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm font-semibold leading-5 text-stone-900">
                    {getLocalizedText(item, 'name_en', 'name_hi', i18n.language)}
                  </p>
                  <p className="mt-1 text-xs leading-5 text-stone-600">
                    {formatNumber(item.quantity, i18n.language)} × {formatCurrencyPaise(item.price_paise, i18n.language)}
                  </p>
                </div>
                <p className="shrink-0 pt-0.5 text-sm font-bold text-stone-900">
                  {formatCurrencyPaise(item.price_paise * item.quantity, i18n.language)}
                </p>
              </li>
            ))}
          </ul>

          <div className="space-y-3 border-t border-stone-200 bg-stone-50 px-4 py-3">
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="text-stone-700">{t('orders:cart.selectedItems')}</span>
              <span className="font-bold text-stone-950">{formatNumber(totals.itemCount, i18n.language)}</span>
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-stone-200 pt-3 text-base font-bold">
              <span className="text-stone-900">{t('orders:cart.estimatedTotal')}</span>
              <span className="text-stone-950">{formatCurrencyPaise(totals.totalPaise, i18n.language)}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                navigate('/cart', { state: { startCheckout: true } });
              }}
              className="min-h-12 w-full rounded-xl bg-emerald-800 px-4 py-3 text-sm font-bold text-white hover:bg-emerald-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 focus-visible:ring-offset-2"
            >
              {t('orders:cart.proceedToCheckout')}
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                navigate('/cart');
              }}
              className="min-h-11 w-full rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm font-semibold text-stone-800 hover:bg-stone-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
            >
              {t('orders:cart.viewCart')}
            </button>
          </div>
        </section>
      )}

      <button
        type="button"
        aria-label={t('orders:cart.openSummary', {
          count: formatNumber(totals.itemCount, i18n.language),
          total: formatCurrencyPaise(totals.totalPaise, i18n.language)
        })}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className={`fixed right-4 z-40 inline-flex min-h-14 min-w-14 items-center justify-center rounded-full bg-emerald-800 text-white shadow-lg ring-1 ring-emerald-950/10 hover:bg-emerald-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 focus-visible:ring-offset-2 ${buttonPosition}`}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-6 w-6" stroke="currentColor" strokeWidth="1.8">
          <path d="M5 8h14l1 12H4L5 8Z" strokeLinejoin="round" />
          <path d="M9 9V6a3 3 0 0 1 6 0v3" strokeLinecap="round" />
        </svg>
        <span className="absolute -right-1 -top-1 inline-flex min-h-6 min-w-6 items-center justify-center rounded-full bg-white px-1 text-xs font-bold text-emerald-900 ring-2 ring-emerald-800">
          {formatNumber(totals.itemCount, i18n.language)}
        </span>
      </button>
    </div>
  );
}
