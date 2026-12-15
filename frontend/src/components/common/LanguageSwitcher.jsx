import { useTranslation } from 'react-i18next';
import { useAuth } from '../../contexts/AuthContext.jsx';

export default function LanguageSwitcher({ className = '', compact = false, iconOnly = false }) {
  const { i18n, t } = useTranslation('common');
  const { changeAppLanguage } = useAuth();
  const nextLang = i18n.language === 'hi' ? 'en' : 'hi';
  const compactLabel = nextLang === 'en' ? 'हि' : 'EN';

  async function handleToggle() {
    await changeAppLanguage(nextLang);
  }

  return (
    <button
      type="button"
      onClick={handleToggle}
      aria-label={t('changeLanguage')}
      title={t('changeLanguage')}
      className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg px-2.5 py-2 text-sm font-semibold text-stone-800 hover:bg-stone-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 ${compact ? 'h-10 w-10 px-1 text-xs' : ''} ${iconOnly ? 'h-11 w-11 px-0' : ''} ${className}`}
    >
      {iconOnly ? (
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3.5 5.5h10M8.5 3v2.5m3.5 0c-.8 3.1-3 5.8-6.4 7.4m1.4-5.5c1 2 2.8 3.8 5.1 5.1M13 20l4.1-9 4.1 9m-6.7-3h5.2" />
        </svg>
      ) : compact ? compactLabel : t('switchLanguageLabel')}
    </button>
  );
}
