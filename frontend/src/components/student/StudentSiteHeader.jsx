import { Link, NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { useCart } from '../../contexts/CartContext.jsx';
import { formatCurrencyPaise } from '../../i18n/formatters.js';
import { ROLES } from '../../lib/roles.js';
import { clearAuthReturnPath } from '../../lib/authNavigation.js';
import DisplayPreferences from '../common/DisplayPreferences.jsx';

function HeaderIcon({ name, className = 'h-4 w-4' }) {
  const paths = {
    menu: <><path d="M4 5h16M4 10h16M4 15h16M4 20h16" /></>,
    orders: <><path d="M7 3h10a2 2 0 0 1 2 2v16l-7-3-7 3V5a2 2 0 0 1 2-2Z" /><path d="M9 8h6M9 12h6" /></>,
    profile: <><circle cx="12" cy="8" r="3.5" /><path d="M5 21a7 7 0 0 1 14 0" /></>,
    cart: <><path d="M3 4h2l2.2 11.1a2 2 0 0 0 2 1.6h7.6a2 2 0 0 0 1.9-1.4L20 9H6" /><circle cx="9" cy="20" r="1" /><circle cx="17" cy="20" r="1" /></>,
    signIn: <><circle cx="12" cy="8" r="3.5" /><path d="M5 21a7 7 0 0 1 14 0M19 8h4m-2-2 2 2-2 2" /></>
  };

  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className={`${className} shrink-0`} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  );
}

function navClass(isActive) {
  return `relative inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border-b-2 px-3 text-sm font-semibold transition-colors ${
    isActive
      ? 'border-emerald-700 bg-emerald-50 text-emerald-900'
      : 'border-transparent text-stone-700 hover:bg-stone-100'
  }`;
}

export default function StudentSiteHeader() {
  const { t, i18n } = useTranslation(['student', 'common', 'orders']);
  const { profile } = useAuth();
  const { totals } = useCart();
  const isStudent = profile?.role === ROLES.STUDENT;

  return (
    <header className="sticky top-0 z-30 border-b border-stone-200 bg-white">
      <div className="mx-auto flex min-h-14 max-w-7xl items-center justify-between gap-2 px-3 sm:px-6 lg:min-h-16 lg:gap-5">
        <Link
          to="/"
          className="inline-flex min-h-11 shrink-0 items-center rounded-md text-xl font-extrabold tracking-tight text-stone-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 sm:text-2xl"
        >
          {t('common:appName')}
        </Link>

        <div className="flex shrink-0 items-center gap-1 lg:hidden">
          {!profile && (
            <Link
              to="/student/sign-in"
              aria-label={t('student:public.studentSignIn')}
              title={t('student:public.studentSignIn')}
              onClick={clearAuthReturnPath}
              className="inline-flex h-11 w-11 items-center justify-center rounded-lg bg-emerald-800 text-white hover:bg-emerald-900"
            >
              <HeaderIcon name="signIn" className="h-5 w-5" />
            </Link>
          )}
          <DisplayPreferences iconOnly />
        </div>

        <nav aria-label={t('student:public.navigation')} className="hidden items-center justify-end gap-1 lg:flex">
          <NavLink to="/" end className={({ isActive }) => navClass(isActive)}>
            <HeaderIcon name="menu" />
            <span>{t('student:nav.menu')}</span>
          </NavLink>
          {isStudent && (
            <NavLink to="/student/orders" className={({ isActive }) => navClass(isActive)}>
              <HeaderIcon name="orders" />
              <span>{t('student:nav.orders')}</span>
            </NavLink>
          )}
          {isStudent ? (
            <NavLink to="/student/profile" className={({ isActive }) => navClass(isActive)}>
              <HeaderIcon name="profile" />
              <span>{t('student:nav.profile')}</span>
            </NavLink>
          ) : !profile ? (
            <Link
              to="/student/sign-in"
              onClick={clearAuthReturnPath}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold text-stone-700 hover:bg-stone-100"
            >
              <HeaderIcon name="profile" />
              <span>{t('student:public.studentSignIn')}</span>
            </Link>
          ) : null}
          <DisplayPreferences iconOnly className="ml-1" />
          <NavLink
            to="/cart"
            aria-label={`${t('orders:cart.viewCart')}, ${totals.itemCount} ${t('student:public.items')}, ${formatCurrencyPaise(totals.totalPaise, i18n.language)}`}
            className={({ isActive }) => `ml-1 inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-3.5 text-sm font-bold text-white ${isActive ? 'bg-emerald-900' : 'bg-emerald-800 hover:bg-emerald-900'}`}
          >
            <HeaderIcon name="cart" />
            <span>{t('orders:cart.viewCart')}</span>
            {totals.itemCount > 0 && <span className="rounded-md bg-white/15 px-2 py-0.5">{totals.itemCount} · {formatCurrencyPaise(totals.totalPaise, i18n.language)}</span>}
          </NavLink>
        </nav>
      </div>
    </header>
  );
}
