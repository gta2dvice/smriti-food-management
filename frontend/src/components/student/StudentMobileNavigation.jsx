import { NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

const items = [
  {
    to: '/',
    end: true,
    key: 'menu',
    icon: <><path d="M4 5h16M4 10h16M4 15h10M4 20h16" /></>
  },
  {
    to: '/cart',
    key: 'cart',
    icon: <><path d="M3 4h2l2.2 11.1a2 2 0 0 0 2 1.6h7.6a2 2 0 0 0 1.9-1.4L20 9H6" /><circle cx="9" cy="20" r="1" /><circle cx="17" cy="20" r="1" /></>
  },
  {
    to: '/student/orders',
    key: 'orders',
    icon: <><path d="M7 3h10a2 2 0 0 1 2 2v16l-7-3-7 3V5a2 2 0 0 1 2-2Z" /><path d="M9 8h6M9 12h6" /></>
  },
  {
    to: '/student/profile',
    key: 'profile',
    icon: <><circle cx="12" cy="8" r="3.5" /><path d="M5 21a7 7 0 0 1 14 0" /></>
  }
];

export default function StudentMobileNavigation() {
  const { t } = useTranslation('student');

  const labels = {
    menu: t('student:nav.menu'),
    cart: t('student:nav.cart'),
    orders: t('student:nav.orders'),
    profile: t('student:nav.profile')
  };

  return (
    <nav aria-label={t('student:public.navigation')} className="student-mobile-nav fixed inset-x-0 bottom-0 z-30 grid min-h-14 grid-cols-4 border-t border-stone-200 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden">
      {items.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end}
          aria-label={labels[item.key]}
          className={({ isActive }) => `flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 text-center ${isActive ? 'text-emerald-800' : 'text-stone-600'}`}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5 shrink-0" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            {item.icon}
          </svg>
          <span className="text-xs font-semibold leading-4">{labels[item.key]}</span>
        </NavLink>
      ))}
    </nav>
  );
}
