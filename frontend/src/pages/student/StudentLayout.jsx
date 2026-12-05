import { NavLink, Outlet } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { useCart } from '../../contexts/CartContext.jsx';
import LanguageSwitcher from '../../components/common/LanguageSwitcher.jsx';

export default function StudentLayout() {
  const { t } = useTranslation(['student', 'common']);
  const { profile, signOut } = useAuth();
  const { totals } = useCart();

  const navItems = [
    { to: '/student/menu', label: t('student:nav.menu') },
    {
      to: '/student/cart',
      label: totals.itemCount > 0 ? `${t('student:nav.cart')} (${totals.itemCount})` : t('student:nav.cart')
    },
    { to: '/student/orders', label: t('student:nav.orders') },
    { to: '/student/profile', label: t('student:nav.profile') }
  ];

  return (
    <div className="min-h-screen bg-slate-50 pb-20 text-slate-900 sm:pb-6">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
              {t('common:appName')} • {t('common:roles.STUDENT')}
            </p>
            <h1 className="text-lg font-bold text-slate-900">
              {t('student:title')}
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <span className="hidden text-xs font-medium text-slate-600 sm:inline">
              {profile?.full_name || profile?.email}
            </span>
            <LanguageSwitcher />
            <button
              type="button"
              onClick={signOut}
              className="min-h-11 rounded-lg border border-red-300 bg-white px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50"
            >
              {t('common:signOut')}
            </button>
          </div>
        </div>

        <nav className="mx-auto hidden max-w-5xl gap-2 px-4 pb-2 sm:flex">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                `rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
                  isActive
                    ? 'bg-emerald-700 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6">
        <Outlet />
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-4 border-t border-slate-200 bg-white sm:hidden">
        {navItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            className={({ isActive }) =>
              `flex min-h-14 items-center justify-center px-1 text-center text-xs font-semibold ${
                isActive ? 'bg-emerald-50 text-emerald-700' : 'text-slate-600'
              }`
            }
          >
            {item.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
