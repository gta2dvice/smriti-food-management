import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { StudentMenuPage } from './student/StudentPages.jsx';
import StudentFloatingCart from '../components/student/StudentFloatingCart.jsx';
import StudentSiteHeader from '../components/student/StudentSiteHeader.jsx';
import StudentMobileNavigation from '../components/student/StudentMobileNavigation.jsx';
import StudentHomeSection from '../components/student/StudentHomeSection.jsx';

export default function PublicHomePage() {
  const { t } = useTranslation(['student']);
  const location = useLocation();
  const [activeSection, setActiveSection] = useState('home');
  useEffect(() => {
    if (!location.hash) return;
    const id = location.hash.slice(1);
    const frame = window.requestAnimationFrame(() => {
      const target = document.getElementById(id);
      target?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [location.hash]);

  useEffect(() => {
    let frame = 0;
    const updateActiveSection = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        const menu = document.getElementById('student-menu');
        const next = menu && menu.getBoundingClientRect().top <= 120 ? 'menu' : 'home';
        setActiveSection((current) => current === next ? current : next);
      });
    };
    updateActiveSection();
    window.addEventListener('scroll', updateActiveSection, { passive: true });
    window.addEventListener('resize', updateActiveSection);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', updateActiveSection);
      window.removeEventListener('resize', updateActiveSection);
    };
  }, []);

  return (
    <div className="min-h-screen bg-stone-50 text-stone-950">
      <StudentSiteHeader activeSection={activeSection} />

      <main className="mx-auto max-w-7xl space-y-4 px-4 pt-4 pb-32 sm:px-6 sm:pt-6 lg:pb-24">
        <StudentHomeSection />
        <StudentMenuPage publicMode />
      </main>
      <footer className="mx-auto max-w-7xl px-4 pb-24 text-center text-xs text-stone-500 sm:px-6 lg:pb-6">
        {t('student:public.copyright')}
      </footer>
      <StudentFloatingCart />
      <StudentMobileNavigation activeSection={activeSection} />
    </div>
  );
}
