import { Outlet } from 'react-router-dom';
import BackButton from '../../components/common/BackButton.jsx';
import StudentFloatingCart from '../../components/student/StudentFloatingCart.jsx';
import StudentSiteHeader from '../../components/student/StudentSiteHeader.jsx';
import StudentMobileNavigation from '../../components/student/StudentMobileNavigation.jsx';

export default function StudentLayout({ children }) {
  return (
    <div className="min-h-screen bg-stone-50 pb-6 text-stone-950">
      <StudentSiteHeader />
      <main className="mx-auto max-w-7xl px-4 pt-6 pb-32 sm:px-6 sm:pt-8 lg:pb-24">
        <div className="mb-5"><BackButton to="/" /></div>
        {children || <Outlet />}
      </main>
      <StudentFloatingCart />
      <StudentMobileNavigation />
    </div>
  );
}
