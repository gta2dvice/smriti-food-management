import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

export default function BackButton({ to, label, state }) {
  const { t } = useTranslation('common');
  return (
    <Link
      to={to}
      state={state}
      aria-label={label || t('back')}
      className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-stone-300 bg-white px-3.5 text-sm font-semibold text-stone-800 hover:bg-stone-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 focus-visible:ring-offset-2"
    >
      <span aria-hidden="true" className="text-base">←</span>
      <span>{label || t('back')}</span>
    </Link>
  );
}
