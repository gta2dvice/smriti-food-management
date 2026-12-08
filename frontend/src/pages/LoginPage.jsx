import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../contexts/AuthContext.jsx';
import { evaluatePortalAccess, getAuthErrorKind, mapAuthError, resolvePostAuthDestination } from '../lib/roles.js';
import { isValidEmailAddress } from '../lib/accountManagement.js';
import DisplayPreferences from '../components/common/DisplayPreferences.jsx';
import ConfigurationUnavailable from '../components/common/ConfigurationUnavailable.jsx';
import BackButton from '../components/common/BackButton.jsx';
import { clearAuthReturnPath, getSavedAuthReturnPath, isStudentPaymentReturnPath, resolveAuthReturnPath, saveAuthReturnPath } from '../lib/authNavigation.js';

export default function LoginPage({ flow = null }) {
  const { t, i18n } = useTranslation(['auth', 'common']);
  const {
    isConfigured,
    profile,
    staffAssignments,
    authNotice,
    signIn,
    signOut,
    isCurrentSession,
    requestPasswordReset
  } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [switchingAccount, setSwitchingAccount] = useState(false);
  const [requestingReset, setRequestingReset] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [emailError, setEmailError] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [resetNotice, setResetNotice] = useState('');
  const submitInFlight = useRef(false);
  const navigate = useNavigate();
  const location = useLocation();
  const requestedPath = location.state?.from ||
    (flow === 'admin' || flow === 'shopkeeper' ? location.pathname : getSavedAuthReturnPath());
  const isPaymentReturn = flow === 'student' && isStudentPaymentReturnPath(requestedPath);
  const restoredPath = resolveAuthReturnPath({ profile, staffAssignments, path: requestedPath });

  useEffect(() => {
    if (location.state?.from) saveAuthReturnPath(location.state.from);
    else if (flow === 'admin' || flow === 'shopkeeper') saveAuthReturnPath(location.pathname);
    if (profile && flow !== 'admin' && flow !== 'shopkeeper' && (!isPaymentReturn || restoredPath)) {
      clearAuthReturnPath();
    }
  }, [flow, location.pathname, location.state?.from, profile, isPaymentReturn, restoredPath]);

  if (!isConfigured) return <ConfigurationUnavailable />;

  const intendedRole = flow || (
    requestedPath?.startsWith('/shopkeeper') ? 'shopkeeper' :
      requestedPath?.startsWith('/admin') ? 'admin' : 'student'
  );
  const adminEntry = flow === 'admin' || (!flow && requestedPath?.startsWith('/admin'));
  const isPortalFlow = flow === 'admin' || flow === 'shopkeeper';
  const portalDecision = flow === 'admin'
    ? evaluatePortalAccess({ profile, staffAssignments }, 'admin')
    : flow === 'shopkeeper'
      ? evaluatePortalAccess({ profile, staffAssignments }, 'shopkeeper')
      : null;
  const requiresAccountSwitch = Boolean(profile && (
    (isPortalFlow && !portalDecision?.allowed) || (isPaymentReturn && !restoredPath)
  ));
  const switchNotice = flow === 'shopkeeper' && portalDecision?.reason === 'STAFF_NOT_AUTHORIZED'
    ? t('auth:shopkeeperAccessDenied')
    : t('auth:anotherAccountSignedIn');

  if (profile && !requiresAccountSwitch) {
    const defaultDest = resolvePostAuthDestination({ profile, staffAssignments, intendedRole });
    const dest = restoredPath || defaultDest;
    return <Navigate to={dest} replace />;
  }

  async function handleSwitchAccount() {
    setErrorMsg('');
    setResetNotice('');
    setSwitchingAccount(true);
    try {
      const { error } = await signOut();
      if (error) setErrorMsg(t('auth:accountSwitchFailed'));
    } catch {
      setErrorMsg(t('auth:accountSwitchFailed'));
    } finally {
      setSwitchingAccount(false);
    }
  }

  function clearFormErrors() {
    setErrorMsg('');
    setEmailError('');
    setPasswordError('');
  }

  function showAuthError(error) {
    const kind = getAuthErrorKind(error);
    const message = mapAuthError(error, i18n.language);
    if (kind === 'invalid_email') setEmailError(message);
    else if (kind === 'missing_password') setPasswordError(message);
    else setErrorMsg(message);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (submitInFlight.current) return;
    clearFormErrors();
    setResetNotice('');

    if (!isValidEmailAddress(email)) {
      setEmailError(mapAuthError({ code: 'email_address_invalid' }, i18n.language));
      return;
    }
    if (!password) {
      setPasswordError(mapAuthError({ code: 'missing_password' }, i18n.language));
      return;
    }

    submitInFlight.current = true;
    setSubmitting(true);
    try {
      const result = await signIn(email, password);
      if (result.error) {
        if (result.data?.session && !result.stale) await signOut(result.data.session);
        showAuthError(result.error);
        return;
      }

      if (flow === 'admin' || flow === 'shopkeeper') {
        if (!(await isCurrentSession(result.data?.session))) {
          setErrorMsg(t('auth:accountChangedInAnotherTab'));
          return;
        }
        const decision = evaluatePortalAccess(
          { profile: result.profile, staffAssignments: result.staffAssignments },
          flow
        );
        if (!decision.allowed) {
          const { error, stale } = await signOut(result.data?.session);
          if (stale) {
            setErrorMsg(t('auth:accountChangedInAnotherTab'));
            return;
          }
          setErrorMsg(error
            ? t('auth:accountSwitchFailed')
            : t(decision.reason === 'STAFF_NOT_AUTHORIZED'
              ? 'auth:shopkeeperAccessDenied'
              : 'auth:portalAccessDenied'));
          return;
        }
      }

      if (isPaymentReturn) {
        const paymentPath = resolveAuthReturnPath({
          profile: result.profile,
          staffAssignments: result.staffAssignments,
          path: requestedPath
        });
        if (paymentPath) navigate(paymentPath, { replace: true });
        return;
      }

      navigate(
        safeReturnPath || (flow === 'admin' || intendedRole === 'admin'
          ? '/admin'
          : flow === 'shopkeeper' || intendedRole === 'shopkeeper'
            ? '/shopkeeper'
            : '/'),
        { replace: true }
      );
    } catch (error) {
      showAuthError(error);
    } finally {
      submitInFlight.current = false;
      setSubmitting(false);
    }
  }

  async function handlePasswordReset() {
    clearFormErrors();
    setResetNotice('');
    if (!isValidEmailAddress(email)) {
      setEmailError(mapAuthError({ code: 'email_address_invalid' }, i18n.language));
      return;
    }

    setRequestingReset(true);
    try {
      const { error } = await requestPasswordReset(email);
      if (error) showAuthError(error);
      else setResetNotice(t('auth:resetSent'));
    } catch (error) {
      showAuthError(error);
    } finally {
      setRequestingReset(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-8">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xs sm:p-7">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <BackButton to="/" />
          <DisplayPreferences />
        </div>

        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-sm font-bold text-emerald-800">{t('common:appName')}</p>
            <span
              className={`mt-2 inline-block rounded-full px-3 py-1 text-xs font-semibold ${
                adminEntry
                  ? 'bg-stone-100 text-stone-700'
                  : intendedRole === 'shopkeeper'
                    ? 'bg-amber-50 text-amber-800'
                    : 'bg-emerald-50 text-emerald-800'
              }`}
            >
              {adminEntry
                ? t('auth:adminLoginBadge')
                : intendedRole === 'shopkeeper'
                  ? t('auth:shopkeeperLoginBadge')
                  : t('auth:studentLoginBadge')}
            </span>
            <h1 className="mt-2 text-2xl font-bold text-slate-900">{t('auth:loginTitle')}</h1>
          </div>
        </div>

        {requiresAccountSwitch && (
          <div className="mt-4 space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-4">
            <p role="status" className="text-sm leading-6 text-amber-950">{switchNotice}</p>
            <button
              type="button"
              onClick={handleSwitchAccount}
              disabled={switchingAccount}
              className="min-h-11 w-full rounded-lg bg-stone-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-stone-800 disabled:cursor-wait disabled:opacity-60"
            >
              {switchingAccount ? t('auth:switchingAccount') : t('auth:switchAccount')}
            </button>
          </div>
        )}

        {(authNotice === 'SESSION_EXPIRED' || authNotice === 'ACCOUNT_INACTIVE') && !errorMsg && (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            {t('auth:sessionExpired')}
          </div>
        )}

        {errorMsg && (
          <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
            {errorMsg}
          </div>
        )}

        {resetNotice && (
          <div role="status" className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            {resetNotice}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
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
              disabled={requiresAccountSwitch || submitting}
              aria-invalid={Boolean(emailError)}
              aria-describedby={emailError ? 'login-email-error' : undefined}
              onChange={(e) => {
                setEmail(e.target.value);
                setEmailError('');
                setErrorMsg('');
                setResetNotice('');
              }}
              className={`mt-1 min-h-11 w-full rounded-lg border px-3.5 py-2.5 text-sm focus:border-emerald-700 focus:outline-none disabled:bg-slate-100 ${emailError ? 'border-red-500' : 'border-slate-300'}`}
            />
            {emailError && <p id="login-email-error" className="mt-1 text-sm font-medium text-red-700">{emailError}</p>}
          </div>

          <div>
            <label htmlFor="login-password" className="block text-sm font-medium text-slate-700">
              {t('auth:passwordLabel')}
            </label>
            <div className="mt-1 flex gap-2">
              <input
                id="login-password"
                type={passwordVisible ? 'text' : 'password'}
                required
                autoComplete="current-password"
                value={password}
                disabled={requiresAccountSwitch || submitting}
                aria-invalid={Boolean(passwordError)}
                aria-describedby={passwordError ? 'login-password-error' : undefined}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setPasswordError('');
                  setErrorMsg('');
                  setResetNotice('');
                }}
                className={`min-h-11 min-w-0 flex-1 rounded-lg border px-3.5 py-2.5 text-sm focus:border-emerald-700 focus:outline-none disabled:bg-slate-100 ${passwordError ? 'border-red-500' : 'border-slate-300'}`}
              />
              <button
                type="button"
                aria-pressed={passwordVisible}
                onClick={() => setPasswordVisible((visible) => !visible)}
                disabled={requiresAccountSwitch || submitting}
                className="min-h-11 shrink-0 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              >
                {passwordVisible ? t('auth:hidePassword') : t('auth:showPassword')}
              </button>
            </div>
            {passwordError && <p id="login-password-error" className="mt-1 text-sm font-medium text-red-700">{passwordError}</p>}
          </div>

          <button
            type="submit"
            disabled={submitting || requiresAccountSwitch}
            className="min-h-12 w-full rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900 disabled:cursor-not-allowed disabled:bg-slate-300"
          >
            {submitting ? t('auth:signingIn') : t('auth:signInBtn')}
          </button>
        </form>

        <div className="mt-3">
          <button
            type="button"
            onClick={handlePasswordReset}
            disabled={requiresAccountSwitch || requestingReset || submitting}
            className="min-h-11 rounded-lg px-2 text-sm font-semibold text-emerald-800 underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:text-slate-400"
          >
            {requestingReset ? t('auth:resetSending') : t('auth:forgotPassword')}
          </button>
        </div>

        {intendedRole === 'shopkeeper' && !adminEntry && (
          <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2.5 text-sm leading-6 text-slate-700">
            {t('auth:shopkeeperAuthNotice')}
          </p>
        )}

        {adminEntry && (
          <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2.5 text-sm leading-6 text-slate-700">
            {t('auth:adminAuthNotice')}
          </p>
        )}

        {intendedRole !== 'shopkeeper' && !adminEntry && (
          <div className="mt-4 border-t border-slate-200 pt-4 text-sm">
            <span>
              {t('auth:newStudentPrompt')}{' '}
              <Link to="/student/register" state={location.state} className="font-semibold text-emerald-800 hover:underline">
                {t('auth:createStudentAccount')}
              </Link>
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
