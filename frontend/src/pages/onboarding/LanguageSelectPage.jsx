import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../contexts/AuthContext.jsx';

export default function LanguageSelectPage() {
  const { t } = useTranslation(['onboarding', 'common']);
  const { changeAppLanguage } = useAuth();
  const navigate = useNavigate();

  async function handleSelect(lang) {
    await changeAppLanguage(lang);
    navigate('/onboarding/role');
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-8">
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
        <div className="text-center">
          <p className="text-xs font-semibold uppercase tracking-wider text-blue-700">
            {t('common:appName')} • {t('common:appTagline')}
          </p>
          <h1 className="mt-2 text-2xl font-bold text-slate-900">
            {t('onboarding:languageScreen.title')}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {t('onboarding:languageScreen.subtitle')}
          </p>
        </div>

        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => handleSelect('en')}
            className="flex min-h-32 flex-col items-center justify-center rounded-xl border-2 border-slate-200 bg-white p-6 text-center transition-colors hover:border-blue-700 hover:bg-blue-50/40"
          >
            <span className="text-xl font-bold tracking-wide text-slate-900">
              {t('onboarding:languageScreen.englishTitle')}
            </span>
            <span className="mt-2 text-sm font-medium text-blue-700">
              {t('onboarding:languageScreen.englishCta')}
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleSelect('hi')}
            className="flex min-h-32 flex-col items-center justify-center rounded-xl border-2 border-slate-200 bg-white p-6 text-center transition-colors hover:border-blue-700 hover:bg-blue-50/40"
          >
            <span className="text-2xl font-bold text-slate-900">
              {t('onboarding:languageScreen.hindiTitle')}
            </span>
            <span className="mt-2 text-sm font-medium text-blue-700">
              {t('onboarding:languageScreen.hindiCta')}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
