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
      className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg px-2.5 py-2 text-sm font-semibold text-stone-800 hover:bg-stone-100 ${className}`}
    >
      {t('switchLanguageLabel')}
    </button>
  );
}
