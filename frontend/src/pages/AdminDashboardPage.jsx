import { Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext.jsx';
import DisplayPreferences from '../components/common/DisplayPreferences.jsx';
import BackButton from '../components/common/BackButton.jsx';
import AdminOperations from '../components/admin/AdminOperations.jsx';
import { useTranslation } from 'react-i18next';

export default function AdminDashboardPage() {
  const { t } = useTranslation(['feedback', 'admin']);
  const { profile } = useAuth();

  return (
    <main className="min-h-screen bg-stone-50 px-4 py-6 sm:px-6 sm:py-8">
      <div className="mx-auto max-w-5xl space-y-6">
        <header className="flex flex-wrap items-start justify-between gap-5 rounded-2xl border border-stone-200 bg-white p-5 sm:p-7">
          <div className="min-w-0">
            <div className="mb-4"><BackButton to="/admin/account" /></div>
            <nav aria-label={t('admin:dashboard.navigationLabel')} className="mb-4 flex flex-wrap items-center gap-3 text-sm text-stone-600">
              <Link to="/admin/account" className="hover:text-emerald-800">{t('admin:dashboard.account')}</Link>
              <span aria-hidden="true">/</span>
              <span className="font-semibold text-stone-900">{t('admin:dashboard.dashboard')}</span>
            </nav>
            <p className="text-sm font-semibold text-emerald-800">{t('admin:dashboard.eyebrow')}</p>
            <h1 className="mt-1 break-words text-2xl font-bold tracking-tight text-stone-950 sm:text-3xl">
              {t('admin:dashboard.welcome', { name: profile?.full_name || t('admin:dashboard.administrator') })}
            </h1>
            <p className="mt-2 text-sm leading-6 text-stone-600">{t('admin:dashboard.description')}</p>
          </div>
          <DisplayPreferences />
        </header>

        <section className="grid items-stretch gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Link to="/admin/staff" className="group flex min-h-64 flex-col rounded-2xl border border-stone-200 bg-white p-5 transition-colors hover:border-emerald-300 hover:bg-emerald-50/40 sm:p-6">
            <p className="text-sm font-semibold text-emerald-800">{t('admin:dashboard.staffEyebrow')}</p>
            <h2 className="mt-2 text-xl font-bold text-stone-950">{t('admin:dashboard.staffTitle')}</h2>
            <p className="mt-2 text-sm leading-6 text-stone-600">{t('admin:dashboard.staffDescription')}</p>
            <span className="mt-auto inline-flex min-h-11 items-center self-start rounded-lg bg-emerald-800 px-4 text-sm font-semibold text-white group-hover:bg-emerald-900">
              {t('admin:dashboard.staffAction')}
            </span>
          </Link>

          <Link to="/admin/account" className="flex min-h-64 flex-col rounded-2xl border border-stone-200 bg-white p-5 transition-colors hover:border-stone-300 sm:p-6">
            <p className="text-sm font-semibold text-stone-500">{t('admin:dashboard.accountEyebrow')}</p>
            <h2 className="mt-2 text-xl font-bold text-stone-950">{t('admin:dashboard.accountTitle')}</h2>
            <p className="mt-2 text-sm leading-6 text-stone-600">{t('admin:dashboard.accountDescription')}</p>
            <span className="mt-auto inline-flex min-h-11 items-center self-start rounded-lg border border-stone-300 px-4 text-sm font-semibold text-stone-800">
              {t('admin:dashboard.accountAction')}
            </span>
          </Link>

          <Link to="/admin/ratings" className="group flex min-h-64 flex-col rounded-2xl border border-stone-200 bg-white p-5 transition-colors hover:border-emerald-300 hover:bg-emerald-50/40 sm:p-6">
            <p className="text-sm font-semibold text-emerald-800">{t('feedback:title')}</p>
            <h2 className="mt-2 text-xl font-bold text-stone-950">{t('feedback:average')}</h2>
            <p className="mt-2 text-sm leading-6 text-stone-600">{t('feedback:subtitle')}</p>
            <span className="mt-auto inline-flex min-h-11 items-center self-start rounded-lg bg-emerald-800 px-4 text-sm font-semibold text-white group-hover:bg-emerald-900">
              {t('feedback:title')}
            </span>
          </Link>

          <Link to="/admin/polls" className="group flex min-h-64 flex-col rounded-2xl border border-stone-200 bg-white p-5 transition-colors hover:border-emerald-300 hover:bg-emerald-50/40 sm:p-6">
            <p className="text-sm font-semibold text-emerald-800">{t('admin:dashboard.pollsEyebrow')}</p>
            <h2 className="mt-2 text-xl font-bold text-stone-950">{t('admin:dashboard.pollsTitle')}</h2>
            <p className="mt-2 text-sm leading-6 text-stone-600">{t('admin:dashboard.pollsDescription')}</p>
            <span className="mt-auto inline-flex min-h-11 items-center self-start rounded-lg bg-emerald-800 px-4 text-sm font-semibold text-white group-hover:bg-emerald-900">{t('admin:dashboard.pollsAction')}</span>
          </Link>
        </section>
        <AdminOperations />
      </div>
    </main>
  );
}
