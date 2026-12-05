import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { saveIntendedRole } from '../../i18n/index.js';
import LanguageSwitcher from '../../components/common/LanguageSwitcher.jsx';

export default function RoleSelectPage() {
  const { t } = useTranslation(['onboarding', 'common']);
  const navigate = useNavigate();

  function handleSelectRole(intendedRole) {
    saveIntendedRole(intendedRole);
    navigate('/login');
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-8">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-700">
              {t('common:appName')}
            </p>
            <h1 className="mt-1 text-2xl font-bold text-slate-900">
              {t('onboarding:roleScreen.title')}
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              {t('onboarding:roleScreen.subtitle')}
            </p>
          </div>
          <LanguageSwitcher />
        </div>

        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => handleSelectRole('student')}
            className="flex min-h-44 flex-col justify-between rounded-xl border-2 border-slate-200 bg-white p-5 text-left transition-colors hover:border-emerald-700 hover:bg-emerald-50/30"
          >
            <div>
              <h2 className="text-xl font-bold text-slate-900">
                {t('onboarding:roleScreen.studentTitle')}
              </h2>
              <p className="mt-2 text-sm text-slate-600">
                {t('onboarding:roleScreen.studentDesc')}
              </p>
            </div>
            <span className="mt-4 inline-block text-sm font-semibold text-emerald-700">
              {t('onboarding:roleScreen.studentCta')} →
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleSelectRole('shopkeeper')}
            className="flex min-h-44 flex-col justify-between rounded-xl border-2 border-slate-200 bg-white p-5 text-left transition-colors hover:border-blue-700 hover:bg-blue-50/30"
          >
            <div>
              <h2 className="text-xl font-bold text-slate-900">
                {t('onboarding:roleScreen.shopkeeperTitle')}
              </h2>
              <p className="mt-2 text-sm text-slate-600">
                {t('onboarding:roleScreen.shopkeeperDesc')}
              </p>
            </div>
            <span className="mt-4 inline-block text-sm font-semibold text-blue-700">
              {t('onboarding:roleScreen.shopkeeperCta')} →
            </span>
          </button>
        </div>

        <p className="mt-5 rounded-lg bg-slate-50 px-4 py-3 text-xs text-slate-600">
          {t('onboarding:roleScreen.shopkeeperSecurityNote')}
        </p>

        <div className="mt-4 flex justify-between text-xs text-slate-500">
          <Link to="/onboarding/language" className="hover:underline">
            ← {t('common:changeLanguage')}
          </Link>
          <Link to="/setup" className="hover:underline">
            {t('common:setupStatus')}
          </Link>
        </div>
      </div>
    </div>
  );
}
