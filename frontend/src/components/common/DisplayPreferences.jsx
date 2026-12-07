import LanguageSwitcher from './LanguageSwitcher.jsx';
import ThemeSwitcher from './ThemeSwitcher.jsx';

export default function DisplayPreferences({ className = '' }) {
  return (
    <div className={`flex flex-nowrap items-center gap-1.5 ${className}`}>
      <LanguageSwitcher />
      <ThemeSwitcher />
    </div>
  );
}
