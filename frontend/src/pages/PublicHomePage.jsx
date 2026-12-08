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

      <main className="mx-auto max-w-7xl space-y-6 px-4 pt-4 pb-32 sm:px-6 sm:pt-6 lg:pb-8">
        <StudentMenuPage publicMode />
      </main>
      <footer className="mx-auto max-w-7xl px-4 pb-24 text-center text-xs text-stone-500 sm:px-6 lg:pb-6">
        {t('student:public.copyright')}
      </footer>
      <StudentFloatingCart />
      <StudentMobileNavigation />
    </div>
  );
}
