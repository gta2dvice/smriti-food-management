import LanguageSwitcher from './LanguageSwitcher.jsx';
import ThemeSwitcher from './ThemeSwitcher.jsx';

export default function DisplayPreferences({ className = '', iconOnly = false }) {
  return (
    <div className={`flex flex-nowrap items-center gap-1.5 ${className}`}>
      <LanguageSwitcher iconOnly={iconOnly} />
      <ThemeSwitcher />
    </div>
  );
}
