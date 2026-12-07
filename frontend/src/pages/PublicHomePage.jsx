import { useTranslation } from 'react-i18next';
import { StudentMenuPage } from './student/StudentPages.jsx';
import StudentFloatingCart from '../components/student/StudentFloatingCart.jsx';
import StudentSiteHeader from '../components/student/StudentSiteHeader.jsx';
import StudentMobileNavigation from '../components/student/StudentMobileNavigation.jsx';

export default function PublicHomePage() {
  const { t } = useTranslation(['student']);

  return (
    <div className="min-h-screen bg-stone-50 text-stone-950">
      <StudentSiteHeader />

      <main className="mx-auto max-w-7xl space-y-6 px-4 pt-6 pb-32 sm:px-6 sm:pt-8 lg:pb-8">
        <section className="max-w-3xl">
          <p className="text-sm font-semibold text-emerald-800">{t('student:public.eyebrow')}</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-stone-950 sm:text-3xl">{t('student:public.heading')}</h1>
          <p className="mt-2 text-sm leading-6 text-stone-600 sm:text-base">{t('student:public.subtitle')}</p>
          <p className="mt-2 text-sm leading-6 text-stone-600">{t('student:public.estimateNote')}</p>
        </section>
        <StudentMenuPage publicMode />
      </main>
      <StudentFloatingCart />
      <StudentMobileNavigation />
    </div>
  );
}
