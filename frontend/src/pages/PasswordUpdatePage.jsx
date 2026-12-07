import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../contexts/AuthContext.jsx';
import { mapAuthError, resolvePostAuthDestination } from '../lib/roles.js';
import { clearAuthReturnPath, getSavedAuthReturnPath, resolveAuthReturnPath } from '../lib/authNavigation.js';
import DisplayPreferences from '../components/common/DisplayPreferences.jsx';
import BackButton from '../components/common/BackButton.jsx';
import ConfigurationUnavailable from '../components/common/ConfigurationUnavailable.jsx';

export default function PasswordUpdatePage() {
  const { t, i18n } = useTranslation(['auth', 'common', 'errors']);
  const { isConfigured, loading, session, profile, staffAssignments, updatePassword, sendReauthenticationCode } = useAuth();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [confirmPasswordVisible, setConfirmPasswordVisible] = useState(false);
  const [reauthCode, setReauthCode] = useState('');
  const [reauthCodeSent, setReauthCodeSent] = useState(false);
  const [sendingReauthCode, setSendingReauthCode] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [reauthNotice, setReauthNotice] = useState('');
  const [updated, setUpdated] = useState(false);
  const [saving, setSaving] = useState(false);
  const navigate = useNavigate();

  if (!isConfigured) return <ConfigurationUnavailable />;

  async function handleSubmit(event) {
    event.preventDefault();
    setErrorMsg('');
    setReauthNotice('');
    if (password.length < 8) {
      setErrorMsg(t('errors:AUTH_WEAK_PASSWORD'));
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg(t('auth:passwordsDoNotMatch'));
      return;
    }
    if (reauthCodeSent && !reauthCode.trim()) {
      setErrorMsg(t('auth:reauthCodeRequired'));
      return;
    }

    setSaving(true);
    try {
      const { error } = await updatePassword(password, reauthCodeSent ? reauthCode.trim() : null);
      if (error) {
        const code = String(error?.code || '').toLowerCase();
        if (code === 'reauthentication_needed') {
          setReauthCodeSent(false);
          setErrorMsg(t('auth:reauthRequired'));
        } else if (code === 'reauthentication_not_valid') {
          setReauthCodeSent(true);
          setErrorMsg(t('auth:reauthCodeInvalid'));
        } else {
          setErrorMsg(mapAuthError(error, i18n.language));
        }
        return;
      }
      setUpdated(true);
      setPassword('');
      setConfirmPassword('');
      setReauthCode('');
    } catch {
      setErrorMsg(mapAuthError({ message: 'network error' }, i18n.language));
    } finally {
      setSaving(false);
    }
  }

  async function handleSendReauthenticationCode() {
    setSendingReauthCode(true);
    setErrorMsg('');
    try {
      const { error } = await sendReauthenticationCode();
      if (error) {
        setErrorMsg(mapAuthError(error, i18n.language));
        return;
      }
      setReauthCodeSent(true);
      setReauthNotice(t('auth:reauthCodeSent'));
    } catch {
      setErrorMsg(mapAuthError({ message: 'network error' }, i18n.language));
    } finally {
      setSendingReauthCode(false);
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
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
          <BackButton to="/" />
          <DisplayPreferences />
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
              <div className="mt-1 flex gap-2">
                <input type={passwordVisible ? 'text' : 'password'} autoComplete="new-password" minLength={8} required value={password} onChange={(event) => setPassword(event.target.value)} className="min-h-11 min-w-0 flex-1 rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-emerald-700 focus:outline-none" />
                <button type="button" aria-label={passwordVisible ? t('auth:hidePassword') : t('auth:showPassword')} aria-pressed={passwordVisible} onClick={() => setPasswordVisible((visible) => !visible)} className="min-h-11 min-w-11 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 sm:text-sm">{passwordVisible ? t('auth:hidePassword') : t('auth:showPassword')}</button>
              </div>
            </label>
            <label className="block text-sm font-medium text-slate-700">
              {t('auth:confirmPasswordLabel')}
              <div className="mt-1 flex gap-2">
                <input type={confirmPasswordVisible ? 'text' : 'password'} autoComplete="new-password" minLength={8} required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className="min-h-11 min-w-0 flex-1 rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-emerald-700 focus:outline-none" />
                <button type="button" aria-label={confirmPasswordVisible ? t('auth:hidePassword') : t('auth:showPassword')} aria-pressed={confirmPasswordVisible} onClick={() => setConfirmPasswordVisible((visible) => !visible)} className="min-h-11 min-w-11 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 sm:text-sm">{confirmPasswordVisible ? t('auth:hidePassword') : t('auth:showPassword')}</button>
              </div>
            </label>
            {reauthNotice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">{reauthNotice}</p>}
            {!reauthCodeSent && errorMsg === t('auth:reauthRequired') && (
              <button type="button" disabled={sendingReauthCode} onClick={handleSendReauthenticationCode} className="min-h-11 rounded-lg border border-amber-300 px-4 py-2 text-sm font-semibold text-amber-950 hover:bg-amber-50 disabled:opacity-60">
                {sendingReauthCode ? t('auth:sendingReauthCode') : t('auth:sendReauthCode')}
              </button>
            )}
            {reauthCodeSent && (
              <div className="space-y-2">
                <label className="block text-sm font-semibold text-slate-700">
                  {t('auth:reauthCodeLabel')}
                  <input type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={12} required value={reauthCode} onChange={(event) => setReauthCode(event.target.value.trim())} className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm" />
                </label>
                <button type="button" disabled={sendingReauthCode} onClick={handleSendReauthenticationCode} className="min-h-11 px-2 text-sm font-semibold text-emerald-900 underline-offset-2 hover:underline disabled:opacity-60">
                  {sendingReauthCode ? t('auth:sendingReauthCode') : t('auth:resendReauthCode')}
                </button>
              </div>
            )}
            <button type="submit" disabled={saving} className="min-h-12 w-full rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900 disabled:bg-slate-300">
              {saving ? t('auth:updatingPassword') : t('auth:updatePasswordBtn')}
            </button>
          </form>
        )}
      </main>
    </div>
  );
}
