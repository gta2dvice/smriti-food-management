import { Navigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../contexts/AuthContext.jsx';
import { isStudentPaymentReturnPath } from '../lib/authNavigation.js';
import { evaluateRouteAccess, ROLES } from '../lib/roles.js';
import DisplayPreferences from '../components/common/DisplayPreferences.jsx';
import ConfigurationUnavailable from '../components/common/ConfigurationUnavailable.jsx';
import BackButton from '../components/common/BackButton.jsx';

export default function ProtectedRoute({
  children,
  allowedRoles = null,
  requireAuthorizedStaff = false
}) {
  const { t } = useTranslation(['errors', 'common']);
  const { isConfigured, loading, profile, staffAssignments, signOut } = useAuth();
  const location = useLocation();

  if (!isConfigured) {
    return <ConfigurationUnavailable />;
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <p className="text-sm font-medium text-slate-600">{t('common:loading')}</p>
      </div>
    );
  }

  const decision = evaluateRouteAccess(
    { profile, staffAssignments },
    { allowedRoles, requireAuthorizedStaff }
  );

  if (!decision.allowed) {
    const returnPath = location.pathname + location.search;
    if (isStudentPaymentReturnPath(returnPath)) {
      return <Navigate to="/student/sign-in" state={{ from: returnPath }} replace />;
    }
    if (decision.reason === 'UNAUTHENTICATED' || decision.reason === 'ACCOUNT_INACTIVE') {
      const signInPath = location.pathname.startsWith('/admin')
        ? '/admin'
        : location.pathname.startsWith('/shopkeeper')
          ? '/shopkeeper'
          : '/student/sign-in';
      const paymentReturnPath = location.pathname === '/student/orders'
        ? `${location.pathname}${location.search}`
        : location.pathname;
      return <Navigate to={signInPath} state={{ from: paymentReturnPath }} replace />;
    }

    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="mb-3"><BackButton to="/" /></div>
              <h1 className="text-lg font-bold text-red-700">
                {decision.reason === 'STAFF_NOT_AUTHORIZED'
                  ? t('errors:STAFF_NOT_AUTHORIZED')
                  : t('errors:ACCESS_RESTRICTED')}
              </h1>
            </div>
            <DisplayPreferences />
          </div>
          <div className="mt-5 flex flex-wrap gap-3">
            {profile?.role !== ROLES.STUDENT && <button
              type="button"
              onClick={() => signOut()}
              className="min-h-11 rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-100"
            >
              {t('common:signOut')}
            </button>}
          </div>
        </div>
      </div>
    );
  }

  return children;
}
