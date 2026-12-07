import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../contexts/AuthContext.jsx';
import { mapAuthError, resolvePostAuthDestination } from '../lib/roles.js';
import { clearAuthReturnPath, getSavedAuthReturnPath, resolveAuthReturnPath } from '../lib/authNavigation.js';
import LanguageSwitcher from '../components/common/LanguageSwitcher.jsx';
import BackButton from '../components/common/BackButton.jsx';
import ConfigurationUnavailable from '../components/common/ConfigurationUnavailable.jsx';

export default function PasswordUpdatePage() {
  const { t, i18n } = useTranslation(['auth', 'common', 'errors']);
  const { isConfigured, loading, session, profile, staffAssignments, updatePassword } = useAuth();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [updated, setUpdated] = useState(false);
  const [saving, setSaving] = useState(false);
  const navigate = useNavigate();

  if (!isConfigured) return <ConfigurationUnavailable />;

  async function handleSubmit(event) {
    event.preventDefault();
    setErrorMsg('');
    if (password.length < 8) {
      setErrorMsg(t('errors:AUTH_WEAK_PASSWORD'));
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg(t('auth:passwordsDoNotMatch'));
      return;
    }

    setSaving(true);
    try {
      const { error } = await updatePassword(password);
      if (error) {
        setErrorMsg(mapAuthError(error, i18n.language));
        return;
      }
      setUpdated(true);
      setPassword('');
      setConfirmPassword('');
    } catch {
      setErrorMsg(mapAuthError({ message: 'network error' }, i18n.language));
    } finally {
      setSaving(false);
    }
  }

  function handleContinue() {
    const returnPath = getSavedAuthReturnPath();
    const destination = resolveAuthReturnPath({ profile, staffAssignments, path: returnPath }) ||
      resolvePostAuthDestination({ profile, staffAssignments });
    clearAuthReturnPath();
    navigate(destination, { replace: true });
  }

  const hasRecoverySession = Boolean(session?.access_token);

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-8">
      <main className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xs sm:p-7">
        <div className="mb-5 flex items-center justify-between gap-3">
          <BackButton to="/" />
          <LanguageSwitcher />
        </div>
        <p className="text-sm font-bold text-emerald-800">{t('common:appName')}</p>
        <h1 className="mt-2 text-2xl font-bold text-slate-900">{t('auth:updatePasswordTitle')}</h1>

        {loading ? (
          <p className="mt-5 text-sm text-slate-600">{t('common:loading')}</p>
        ) : !hasRecoverySession ? (
          <p role="alert" className="mt-5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950">
            {t('auth:recoveryLinkInvalid')}
          </p>
        ) : updated ? (
          <div className="mt-5 space-y-4">
            <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
              {t('auth:passwordUpdated')}
            </p>
            <button type="button" onClick={handleContinue} className="min-h-11 w-full rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900">
              {t('auth:continueToPortal')}
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {errorMsg && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">{errorMsg}</p>}
            <label className="block text-sm font-medium text-slate-700">
              {t('auth:newPasswordLabel')}
              <input
                type="password"
                autoComplete="new-password"
                minLength={8}
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-emerald-700 focus:outline-none"
              />
            </label>
            <label className="block text-sm font-medium text-slate-700">
              {t('auth:confirmPasswordLabel')}
              <input
                type="password"
                autoComplete="new-password"
                minLength={8}
                required
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-emerald-700 focus:outline-none"
              />
            </label>
            <button type="submit" disabled={saving} className="min-h-12 w-full rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900 disabled:bg-slate-300">
              {saving ? t('auth:updatingPassword') : t('auth:updatePasswordBtn')}
            </button>
          </form>
        )}
      </main>
    </div>
  );
}
