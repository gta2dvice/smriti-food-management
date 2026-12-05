import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../contexts/AuthContext.jsx';
import { mapAuthError, resolvePostAuthDestination } from '../lib/roles.js';
import { getIntendedRole } from '../i18n/index.js';
import LanguageSwitcher from '../components/common/LanguageSwitcher.jsx';

export default function LoginPage() {
  const { t, i18n } = useTranslation(['auth', 'common']);
  const { isConfigured, profile, staffAssignments, authNotice, signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const navigate = useNavigate();
  const location = useLocation();

  if (!isConfigured) {
    return <Navigate to="/setup" replace />;
  }

  const intendedRole = getIntendedRole();

  if (profile) {
    const defaultDest = resolvePostAuthDestination({ profile, staffAssignments, intendedRole });
    const dest =
      location.state?.from && defaultDest !== '/shop-access-denied'
        ? location.state.from
        : defaultDest;
    return <Navigate to={dest} replace />;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setErrorMsg('');
    setSubmitting(true);
    const { error } = await signIn(email, password);
    setSubmitting(false);
    if (error) {
      setErrorMsg(mapAuthError(error, i18n.language));
      return;
    }
    navigate('/', { replace: true });
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-8">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex items-start justify-between gap-3">
          <div>
            <span
              className={`inline-block rounded-full px-3 py-1 text-xs font-semibold ${
                intendedRole === 'shopkeeper'
                  ? 'bg-blue-50 text-blue-700'
                  : 'bg-emerald-50 text-emerald-700'
              }`}
            >
              {intendedRole === 'shopkeeper'
                ? t('auth:shopkeeperLoginBadge')
                : t('auth:studentLoginBadge')}
            </span>
            <h1 className="mt-2 text-2xl font-bold text-slate-900">{t('auth:loginTitle')}</h1>
          </div>
          <LanguageSwitcher />
        </div>

        {(authNotice === 'SESSION_EXPIRED' || authNotice === 'ACCOUNT_INACTIVE') && !errorMsg && (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            {t('auth:sessionExpired')}
          </div>
        )}

        {errorMsg && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-sm font-medium text-slate-700">
              {t('auth:emailLabel')}
            </label>
            <input
              id="login-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="login-password" className="block text-sm font-medium text-slate-700">
              {t('auth:passwordLabel')}
            </label>
            <input
              id="login-password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="min-h-12 w-full rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:bg-slate-300"
          >
            {submitting ? t('auth:signingIn') : t('auth:signInBtn')}
          </button>
        </form>

        <p className="mt-4 rounded-lg bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
          {t('auth:shopkeeperAuthNotice')}
        </p>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4 text-sm">
          {intendedRole !== 'shopkeeper' ? (
            <span>
              {t('auth:newStudentPrompt')}{' '}
              <Link to="/register" className="font-semibold text-emerald-700 hover:underline">
                {t('auth:createStudentAccount')}
              </Link>
            </span>
          ) : (
            <Link to="/onboarding/role" className="font-semibold text-blue-700 hover:underline">
              {t('auth:switchRoleLink')}
            </Link>
          )}
          <div className="flex gap-3 text-xs text-slate-500">
            <Link to="/onboarding/role" className="hover:underline">
              {t('auth:switchRoleLink')}
            </Link>
            <Link to="/setup" className="hover:underline">
              {t('common:setupStatus')}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
