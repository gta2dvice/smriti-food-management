import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../contexts/AuthContext.jsx';
import { mapAuthError, ROLES } from '../lib/roles.js';
import { clearAuthReturnPath, getSavedAuthReturnPath, resolveAuthReturnPath } from '../lib/authNavigation.js';
import DisplayPreferences from '../components/common/DisplayPreferences.jsx';
import ConfigurationUnavailable from '../components/common/ConfigurationUnavailable.jsx';
import BackButton from '../components/common/BackButton.jsx';

export default function RegisterPage() {
  const { t, i18n } = useTranslation(['auth', 'common']);
  const { isConfigured, profile, signUpStudent } = useAuth();
  const location = useLocation();
  const savedReturnPath = location.state?.from || getSavedAuthReturnPath();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  useEffect(() => {
    if (profile) clearAuthReturnPath();
  }, [profile]);

  if (!isConfigured) {
    return <ConfigurationUnavailable />;
  }

  if (profile) {
    if (profile.role !== ROLES.STUDENT) return <Navigate to="/" replace />;
    const destination = resolveAuthReturnPath({ profile, path: savedReturnPath }) || '/';
    return <Navigate to={destination} replace />;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    if (password.length < 8) {
      setErrorMsg(mapAuthError({ message: 'weak password' }, i18n.language));
      return;
    }

    setSubmitting(true);
    let data;
    let error;
    try {
      ({ data, error } = await signUpStudent({
        fullName,
        email,
        phone,
        password,
        language: i18n.language
      }));
    } finally {
      setPassword('');
      setSubmitting(false);
    }

    if (error) {
      setErrorMsg(mapAuthError(error, i18n.language));
      return;
    }

    setSuccessMsg(
      t(data?.session ? 'auth:registerSignedIn' : 'auth:registerSuccess')
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-8">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="mb-3"><BackButton to="/student/sign-in" state={location.state} /></div>
            <h1 className="text-2xl font-bold text-slate-900">{t('auth:registerTitle')}</h1>
            <p className="mt-1 text-xs text-slate-600">{t('auth:registerSubtitle')}</p>
          </div>
          <DisplayPreferences />
        </div>

        {errorMsg && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
            {errorMsg}
          </div>
        )}

        {successMsg && (
          <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            {successMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="reg-name" className="block text-sm font-medium text-slate-700">
              {t('auth:fullNameLabel')}
            </label>
            <input
              id="reg-name"
              type="text"
              required
              minLength={2}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="reg-email" className="block text-sm font-medium text-slate-700">
              {t('auth:emailLabel')}
            </label>
            <input
              id="reg-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="reg-phone" className="block text-sm font-medium text-slate-700">
              {t('auth:phoneLabel')}
            </label>
            <input
              id="reg-phone"
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="reg-password" className="block text-sm font-medium text-slate-700">
              {t('auth:passwordMinLabel')}
            </label>
            <input
              id="reg-password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="min-h-12 w-full rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:bg-slate-300"
          >
            {submitting ? t('auth:registering') : t('auth:registerBtn')}
          </button>
        </form>

        <div className="mt-5 border-t border-slate-200 pt-4 text-center text-sm">
          {t('auth:alreadyRegistered')}{' '}
          <Link to="/student/sign-in" state={location.state} className="font-semibold text-blue-700 hover:underline">
            {t('auth:signInBtn')}
          </Link>
        </div>
      </div>
    </div>
  );
}
