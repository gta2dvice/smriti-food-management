import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../contexts/AuthContext.jsx';
import { getAuthErrorKind, mapAuthError, ROLES } from '../lib/roles.js';
import { isValidEmailAddress } from '../lib/accountManagement.js';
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
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [nameError, setNameError] = useState('');
  const [emailError, setEmailError] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const submitInFlight = useRef(false);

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
    if (submitInFlight.current) return;
    setErrorMsg('');
    setSuccessMsg('');
    setNameError('');
    setEmailError('');
    setPasswordError('');

    if (fullName.trim().length < 2) {
      setNameError(t('auth:fullNameRequired'));
      return;
    }
    if (!isValidEmailAddress(email)) {
      setEmailError(mapAuthError({ code: 'email_address_invalid' }, i18n.language));
      return;
    }
    if (!password) {
      setPasswordError(mapAuthError({ code: 'missing_password' }, i18n.language));
      return;
    }

    if (password.length < 8) {
      setPasswordError(mapAuthError({ message: 'weak password' }, i18n.language));
      return;
    }

    submitInFlight.current = true;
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
    } catch (requestError) {
      const kind = getAuthErrorKind(requestError);
      const message = mapAuthError(requestError, i18n.language);
      if (kind === 'invalid_email') setEmailError(message);
      else if (kind === 'missing_password' || kind === 'weak_password') setPasswordError(message);
      else setErrorMsg(message);
      submitInFlight.current = false;
      setSubmitting(false);
      return;
    }

    if (error) {
      const kind = getAuthErrorKind(error);
      const message = mapAuthError(error, i18n.language);
      if (kind === 'invalid_email') setEmailError(message);
      else if (kind === 'missing_password' || kind === 'weak_password') setPasswordError(message);
      else setErrorMsg(message);
      submitInFlight.current = false;
      setSubmitting(false);
      return;
    }

    setPassword('');
    setSuccessMsg(
      t(data?.session ? 'auth:registerSignedIn' : 'auth:registerSuccess')
    );
    submitInFlight.current = false;
    setSubmitting(false);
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

        <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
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
              aria-invalid={Boolean(nameError)}
              aria-describedby={nameError ? 'reg-name-error' : undefined}
              onChange={(e) => {
                setFullName(e.target.value);
                setNameError('');
                setErrorMsg('');
                setSuccessMsg('');
              }}
              className={`mt-1 min-h-11 w-full rounded-lg border px-3.5 py-2.5 text-sm focus:border-emerald-700 focus:outline-none ${nameError ? 'border-red-500' : 'border-slate-300'}`}
            />
            {nameError && <p id="reg-name-error" className="mt-1 text-sm font-medium text-red-700">{nameError}</p>}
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
              aria-invalid={Boolean(emailError)}
              aria-describedby={emailError ? 'reg-email-error' : undefined}
              onChange={(e) => {
                setEmail(e.target.value);
                setEmailError('');
                setErrorMsg('');
                setSuccessMsg('');
              }}
              className={`mt-1 min-h-11 w-full rounded-lg border px-3.5 py-2.5 text-sm focus:border-emerald-700 focus:outline-none ${emailError ? 'border-red-500' : 'border-slate-300'}`}
            />
            {emailError && <p id="reg-email-error" className="mt-1 text-sm font-medium text-red-700">{emailError}</p>}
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
              className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-emerald-700 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="reg-password" className="block text-sm font-medium text-slate-700">
              {t('auth:passwordMinLabel')}
            </label>
            <div className="mt-1 flex gap-2">
              <input
                id="reg-password"
                type={passwordVisible ? 'text' : 'password'}
                required
                minLength={8}
                autoComplete="new-password"
                value={password}
                aria-invalid={Boolean(passwordError)}
                aria-describedby={passwordError ? 'reg-password-error' : undefined}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setPasswordError('');
                  setErrorMsg('');
                  setSuccessMsg('');
                }}
                className={`min-h-11 min-w-0 flex-1 rounded-lg border px-3.5 py-2.5 text-sm focus:border-emerald-700 focus:outline-none ${passwordError ? 'border-red-500' : 'border-slate-300'}`}
              />
              <button
                type="button"
                aria-pressed={passwordVisible}
                onClick={() => setPasswordVisible((visible) => !visible)}
                disabled={submitting}
                className="min-h-11 shrink-0 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              >
                {passwordVisible ? t('auth:hidePassword') : t('auth:showPassword')}
              </button>
            </div>
            {passwordError && <p id="reg-password-error" className="mt-1 text-sm font-medium text-red-700">{passwordError}</p>}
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
