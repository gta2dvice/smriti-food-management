import { Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext.jsx';
import LanguageSwitcher from '../components/common/LanguageSwitcher.jsx';
import BackButton from '../components/common/BackButton.jsx';
import { useTranslation } from 'react-i18next';

export default function AdminDashboardPage() {
  const { t } = useTranslation(['feedback']);
  const { profile } = useAuth();
  return <main className="min-h-screen bg-stone-50 px-4 py-6 sm:px-6 sm:py-8">
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-stone-200 bg-white p-5 sm:p-7">
        <div className="min-w-0"><div className="mb-4"><BackButton to="/admin/account" /></div><nav aria-label="Admin navigation" className="mb-4 flex items-center gap-3 text-sm text-stone-600"><Link to="/admin/account" className="hover:text-emerald-800">Account</Link><span aria-hidden="true">/</span><span className="font-semibold text-stone-900">Admin dashboard</span></nav><p className="text-sm font-semibold text-emerald-800">Canteen administration</p><h1 className="mt-1 text-2xl font-bold tracking-tight text-stone-950 sm:text-3xl">Welcome, {profile?.full_name || 'Administrator'}</h1><p className="mt-2 text-sm text-stone-600">Manage staff access and shop assignments.</p></div><LanguageSwitcher />
      </header>
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Link to="/admin/staff" className="group rounded-2xl border border-stone-200 bg-white p-6 transition-colors hover:border-emerald-300 hover:bg-emerald-50/40"><p className="text-sm font-semibold text-emerald-800">Staff & access</p><h2 className="mt-2 text-xl font-bold text-stone-950">Staff management</h2><p className="mt-2 text-sm leading-6 text-stone-600">Add shopkeepers and kitchen staff, review shop assignments, and manage access.</p><span className="mt-5 inline-flex min-h-10 items-center rounded-lg bg-emerald-800 px-4 text-sm font-semibold text-white group-hover:bg-emerald-900">Open staff management</span></Link>
        <Link to="/admin/account" className="rounded-2xl border border-stone-200 bg-white p-6 hover:border-stone-300"><p className="text-sm font-semibold text-stone-500">Your account</p><h2 className="mt-2 text-xl font-bold text-stone-950">Account overview</h2><p className="mt-2 text-sm leading-6 text-stone-600">Review your profile and account settings.</p><span className="mt-5 inline-flex min-h-10 items-center rounded-lg border border-stone-300 px-4 text-sm font-semibold text-stone-800">View account</span></Link>
        <Link to="/admin/ratings" className="group rounded-2xl border border-stone-200 bg-white p-6 hover:border-emerald-300 hover:bg-emerald-50/40"><p className="text-sm font-semibold text-emerald-800">{t('feedback:title')}</p><h2 className="mt-2 text-xl font-bold text-stone-950">{t('feedback:average')}</h2><p className="mt-2 text-sm leading-6 text-stone-600">{t('feedback:subtitle')}</p><span className="mt-5 inline-flex min-h-10 items-center rounded-lg bg-emerald-800 px-4 text-sm font-semibold text-white">{t('feedback:title')}</span></Link>
      </section>
    </div>
  </main>;
}
