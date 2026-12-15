import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../contexts/ThemeContext.jsx';

export default function ThemeSwitcher({ largeTouchTarget = false, toggleOnly = false }) {
  const { t } = useTranslation('common');
  const { preference, resolvedTheme, setThemePreference } = useTheme();
  const id = useId();

  const nextTheme = resolvedTheme === 'dark' ? 'light' : 'dark';
  const icon = (toggleOnly ? nextTheme : resolvedTheme) === 'dark' ? (
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M20.2 15.1A8.5 8.5 0 0 1 8.9 3.8a8.7 8.7 0 1 0 11.3 11.3Z" />
      </svg>
    ) : (
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" />
      </svg>
    );

  if (toggleOnly) {
    const label = `${t('appearance.label')}: ${t(`appearance.${nextTheme}`)}`;
    return (
      <button type="button" aria-label={label} title={label}
        onClick={() => setThemePreference(nextTheme)}
        className={`inline-flex shrink-0 items-center justify-center rounded-lg border border-stone-300 bg-white text-stone-700 hover:bg-stone-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 ${largeTouchTarget ? 'h-12 w-12' : 'h-11 w-11'}`}>
        {icon}
      </button>
    );
  }

  return (
    <div
      className={`relative inline-flex shrink-0 items-center justify-center rounded-lg text-stone-700 hover:bg-stone-100 focus-within:ring-2 focus-within:ring-emerald-700 ${largeTouchTarget ? 'h-12 w-12' : 'h-11 w-11'}`}
      title={`${t('appearance.label')}: ${t(`appearance.${preference}`)}`}
    >
      <label htmlFor={id} className="sr-only">{t('appearance.label')}</label>
      {icon}
      <select
        id={id}
        aria-label={t('appearance.label')}
        value={preference}
        onChange={(event) => setThemePreference(event.target.value)}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0 focus-visible:outline-none"
      >
        <option value="system">{t('appearance.system')}</option>
        <option value="light">{t('appearance.light')}</option>
        <option value="dark">{t('appearance.dark')}</option>
      </select>
    </div>
  );
}
