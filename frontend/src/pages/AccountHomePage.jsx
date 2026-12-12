import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../contexts/AuthContext.jsx';
import { ROLES, STAFF_ROLES } from '../lib/roles.js';
import { getLocalizedText } from '../i18n/localizedContent.js';
import DisplayPreferences from '../components/common/DisplayPreferences.jsx';
import BackButton from '../components/common/BackButton.jsx';

export default function AccountHomePage() {
  const { t, i18n } = useTranslation(['auth', 'common', 'shopkeeper']);
  const { profile, staffAssignments, refreshSession, signOut } = useAuth();
  const [statusMsg, setStatusMsg] = useState('');

  const hasAuthorizedShop = staffAssignments.some(
    (s) => s.is_authorized && s.staff_role === profile?.role
  );
  const portalPath = profile?.role === ROLES.SUPER_ADMIN
    ? '/admin'
    : STAFF_ROLES.has(profile?.role)
      ? '/shopkeeper'
      : '/';

  async function handleRefresh() {
    setStatusMsg('');
    const res = await refreshSession();
    if (!res.error) {
      setStatusMsg(t('common:saved'));
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-8">
      <div className="mx-auto max-w-2xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex flex-wrap items-start gap-3">
            <BackButton to={portalPath} />
            <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-blue-700">
              {t('common:appName')}
            </p>
            <h1 className="text-xl font-bold text-slate-900">{t('common:accountOverview')}</h1>
            </div>
          </div>
          <DisplayPreferences />
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div className="rounded-lg bg-slate-50 p-3">
              <dt className="text-sm text-slate-600">{t('auth:fullNameLabel')}</dt>
              <dd className="mt-1 font-semibold text-slate-900">{profile?.full_name || '—'}</dd>
            </div>
            <div className="rounded-lg bg-slate-50 p-3">
              <dt className="text-sm text-slate-600">{t('auth:emailLabel')}</dt>
              <dd className="mt-1 font-semibold text-slate-900">{profile?.email || '—'}</dd>
            </div>
            <div className="rounded-lg bg-slate-50 p-3">
              <dt className="text-sm text-slate-600">{t('common:appTagline')}</dt>
              <dd className="mt-1 font-semibold text-blue-800">
                {t(`common:roles.${profile?.role}`, { defaultValue: profile?.role || '—' })}
              </dd>
            </div>
            <div className="rounded-lg bg-slate-50 p-3">
              <dt className="text-sm text-slate-600">{t('common:languageName')}</dt>
              <dd className="mt-1 font-semibold text-slate-900">{t('common:languageName')}</dd>
            </div>
          </dl>

          {STAFF_ROLES.has(profile?.role) && staffAssignments.length > 0 && (
            <ul className="mt-4 space-y-2 border-t border-slate-200 pt-4">
              {staffAssignments.map((row) => (
                <li
                  key={row.id}
                  className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-sm"
                >
                  <span>{getLocalizedText(row.shops, 'name_en', 'name_hi', i18n.language)}</span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                      row.is_authorized
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {row.is_authorized ? 'Authorised' : 'Pending'}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {statusMsg && (
            <p className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
              {statusMsg}
            </p>
          )}

          <div className="mt-5 flex flex-wrap gap-3">
            {STAFF_ROLES.has(profile?.role) && hasAuthorizedShop && (
              <Link
                to="/shopkeeper"
                className="min-h-11 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800"
              >
                {t('shopkeeper:title')}
              </Link>
            )}
            {profile?.role === ROLES.SUPER_ADMIN && (
              <Link to="/admin" className="min-h-11 rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900">Admin dashboard</Link>
            )}
            <button
              type="button"
              onClick={handleRefresh}
              className="min-h-11 rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-100"
            >
              {t('common:refresh')}
            </button>
            <button
              type="button"
              onClick={() => signOut()}
              className="min-h-11 rounded-lg border border-red-300 px-4 py-2.5 text-sm font-semibold text-red-700 hover:bg-red-50"
            >
              {t('common:signOut')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
