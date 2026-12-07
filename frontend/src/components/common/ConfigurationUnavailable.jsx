import { useTranslation } from 'react-i18next';
import DisplayPreferences from './DisplayPreferences.jsx';

export default function ConfigurationUnavailable() {
  const { t } = useTranslation('common');
  return (
    <main className="flex min-h-screen items-center justify-center bg-stone-50 px-4 py-8">
      <section role="status" className="w-full max-w-lg rounded-2xl border border-stone-200 bg-white p-6 sm:p-8">
        <div className="mb-4 flex justify-end"><DisplayPreferences /></div>
        <p className="text-sm font-semibold text-emerald-800">{t('appName')}</p>
        <h1 className="mt-2 text-xl font-bold text-stone-950">{t('configurationUnavailableTitle')}</h1>
        <p className="mt-2 text-sm leading-6 text-stone-600">{t('configurationUnavailableMessage')}</p>
      </section>
    </main>
  );
}
