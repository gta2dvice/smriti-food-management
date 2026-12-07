import { useTranslation } from 'react-i18next';
import { useAuth } from '../../contexts/AuthContext.jsx';

export default function LanguageSwitcher({ className = '' }) {
  const { i18n, t } = useTranslation('common');
  const { changeAppLanguage } = useAuth();
  const nextLang = i18n.language === 'hi' ? 'en' : 'hi';

  async function handleToggle() {
    await changeAppLanguage(nextLang);
  }

  return (
    <button
      type="button"
      onClick={handleToggle}
      aria-label={t('changeLanguage')}
      className={`min-h-11 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100 ${className}`}
    >
      {t('switchLanguageLabel')}
    </button>
  );
}
