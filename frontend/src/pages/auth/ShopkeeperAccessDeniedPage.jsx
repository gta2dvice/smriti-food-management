import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { ROLES } from '../../lib/roles.js';
import { saveIntendedRole } from '../../i18n/index.js';
import LanguageSwitcher from '../../components/common/LanguageSwitcher.jsx';

export default function ShopkeeperAccessDeniedPage() {
  const { t } = useTranslation(['auth', 'common']);
  const { profile, signOut } = useAuth();

  const isStudent = profile?.role === ROLES.STUDENT;

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-8">
      <div className="w-full max-w-md rounded-xl border border-red-200 bg-white p-6 shadow-xs">
        <div className="flex items-start justify-between gap-3">
          <h1 className="text-xl font-bold text-red-700">
            {t('auth:shopkeeperDeniedTitle')}
          </h1>
          <LanguageSwitcher />
        </div>

        <p className="mt-3 text-sm text-slate-700">
          {isStudent
            ? t('auth:shopkeeperDeniedStudentMsg')
            : t('auth:shopkeeperPendingMsg')}
        </p>

        <div className="mt-6 flex flex-wrap gap-3">
          {isStudent && (
            <Link
              to="/student"
              onClick={() => saveIntendedRole('student')}
              className="min-h-11 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800"
            >
              {t('auth:goToStudentPortal')}
            </Link>
          )}
          <button
            type="button"
            onClick={signOut}
            className="min-h-11 rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-100"
          >
            {t('common:signOut')}
          </button>
        </div>
      </div>
    </div>
  );
}
