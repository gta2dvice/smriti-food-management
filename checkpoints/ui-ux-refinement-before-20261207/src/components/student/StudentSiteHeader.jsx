import { Link, NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { useCart } from '../../contexts/CartContext.jsx';
import { formatCurrencyPaise } from '../../i18n/formatters.js';
import { ROLES } from '../../lib/roles.js';
import { clearAuthReturnPath } from '../../lib/authNavigation.js';
import LanguageSwitcher from '../common/LanguageSwitcher.jsx';

export default function StudentSiteHeader() {
  const { t, i18n } = useTranslation(['student', 'common', 'orders']);
  const { profile } = useAuth();
  const { totals } = useCart();
  const isStudent = profile?.role === ROLES.STUDENT;

  return (
    <header className="sticky top-0 z-30 border-b border-stone-200 bg-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <Link to="/" className="inline-flex min-h-11 items-center rounded-md text-lg font-bold tracking-tight text-stone-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700">
          {t('common:appName')}
        </Link>

        <nav aria-label={t('student:public.navigation')} className="flex flex-wrap items-center justify-end gap-2">
          {isStudent && (
            <NavLink
              to="/student/orders"
              className={({ isActive }) => `inline-flex min-h-11 items-center justify-center rounded-lg px-3.5 text-sm font-semibold ${isActive ? 'bg-emerald-50 text-emerald-900' : 'text-stone-700 hover:bg-stone-100'}`}
            >
              {t('student:nav.orders')}
            </NavLink>
          )}
          {isStudent ? (
            <NavLink
              to="/student/profile"
              className={({ isActive }) => `inline-flex min-h-11 items-center justify-center rounded-lg border px-3.5 text-sm font-semibold ${isActive ? 'border-emerald-800 bg-emerald-50 text-emerald-900' : 'border-stone-300 bg-white text-stone-800 hover:bg-stone-100'}`}
            >
              {t('student:public.account')}
            </NavLink>
          ) : !profile ? (
            <Link
              to="/student/sign-in"
              onClick={clearAuthReturnPath}
              className="inline-flex min-h-11 items-center justify-center rounded-lg border border-stone-300 bg-white px-3.5 text-sm font-semibold text-stone-800 hover:bg-stone-100"
            >
              {t('student:public.studentSignIn')}
            </Link>
          ) : null}
          <LanguageSwitcher />
          <Link
            to="/cart"
            aria-label={`${t('orders:cart.viewCart')}, ${totals.itemCount} ${t('student:public.items')}, ${formatCurrencyPaise(totals.totalPaise, i18n.language)}`}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-emerald-800 px-3.5 text-sm font-semibold text-white hover:bg-emerald-900"
          >
            <span>{t('orders:cart.viewCart')}</span>
            {totals.itemCount > 0 && <span className="rounded-md bg-white/15 px-2 py-0.5">{totals.itemCount} · {formatCurrencyPaise(totals.totalPaise, i18n.language)}</span>}
          </Link>
        </nav>
      </div>
    </header>
  );
}
