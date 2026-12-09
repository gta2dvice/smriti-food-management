import { Component, lazy, Suspense, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext.jsx';
import { CartProvider } from './contexts/CartContext.jsx';
import { ThemeProvider } from './contexts/ThemeContext.jsx';
import { evaluatePortalAccess, ROLES } from './lib/roles.js';
import { clearAuthReturnPath, getSavedAuthReturnPath, resolveAuthReturnPath } from './lib/authNavigation.js';
import ProtectedRoute from './routes/ProtectedRoute.jsx';
import ConfigurationUnavailable from './components/common/ConfigurationUnavailable.jsx';
import LoadingState from './components/common/LoadingState.jsx';

const LoginPage = lazy(() => import('./pages/LoginPage.jsx'));
const PasswordUpdatePage = lazy(() => import('./pages/PasswordUpdatePage.jsx'));
const RegisterPage = lazy(() => import('./pages/RegisterPage.jsx'));
const AccountHomePage = lazy(() => import('./pages/AccountHomePage.jsx'));
const AdminStaffPage = lazy(() => import('./pages/AdminStaffPage.jsx'));
const AdminDashboardPage = lazy(() => import('./pages/AdminDashboardPage.jsx'));
const AdminRatingsPage = lazy(() => import('./pages/AdminRatingsPage.jsx'));
const AdminFoodPollsPage = lazy(() => import('./pages/AdminFoodPollsPage.jsx'));
const ShopkeeperLayout = lazy(() => import('./pages/shopkeeper/ShopkeeperLayout.jsx'));
const ShopkeeperMenuPage = lazy(() => import('./pages/shopkeeper/ShopkeeperMenuPage.jsx'));
const ShopkeeperQrScanPage = lazy(() => import('./pages/shopkeeper/ShopkeeperQrScanPage.jsx'));
const ShopkeeperProfilePage = lazy(() => import('./pages/shopkeeper/ShopkeeperProfilePage.jsx'));
const StudentLayout = lazy(() => import('./pages/student/StudentLayout.jsx'));
const PublicHomePage = lazy(() => import('./pages/PublicHomePage.jsx'));
const ShopkeeperDashboardHome = lazy(() => import('./pages/shopkeeper/ShopkeeperPages.jsx').then((module) => ({ default: module.ShopkeeperDashboardHome })));
const ShopkeeperOrdersTab = lazy(() => import('./pages/shopkeeper/ShopkeeperPages.jsx').then((module) => ({ default: module.ShopkeeperOrdersTab })));
const ShopkeeperSummaryPage = lazy(() => import('./pages/shopkeeper/ShopkeeperPages.jsx').then((module) => ({ default: module.ShopkeeperSummaryPage })));
const StudentCartPage = lazy(() => import('./pages/student/StudentPages.jsx').then((module) => ({ default: module.StudentCartPage })));
const StudentOrdersPage = lazy(() => import('./pages/student/StudentPages.jsx').then((module) => ({ default: module.StudentOrdersPage })));
const StudentProfilePage = lazy(() => import('./pages/student/StudentPages.jsx').then((module) => ({ default: module.StudentProfilePage })));

class LazyRouteErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error('[app] Lazy route failed to load', { name: error?.name || 'UnknownError' });
  }

  render() {
    if (this.state.failed) {
      return (
        <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center gap-4 px-5 text-center">
          <p role="alert" className="text-base font-semibold text-stone-800">{this.props.t('routeLoadFailed')}</p>
          <button type="button" onClick={() => window.location.reload()} className="min-h-11 rounded-lg bg-emerald-800 px-4 text-sm font-bold text-white hover:bg-emerald-900">
            {this.props.t('reloadPage')}
          </button>
        </main>
      );
    }
    return this.props.children;
  }
}

function RouteLoadErrorBoundary({ children }) {
  const { t } = useTranslation('common');
  return <LazyRouteErrorBoundary t={t}>{children}</LazyRouteErrorBoundary>;
}

function LoadingPage() {
  const { t } = useTranslation('common');
  return (
    <div className="min-h-screen bg-stone-50 p-6 text-sm text-stone-600">
      <LoadingState label={t('loading')} />
    </div>
  );
}

function RootEntry() {
  const { isConfigured, loading, profile, staffAssignments } = useAuth();
  const requestedPath = getSavedAuthReturnPath();
  const restoredPath = resolveAuthReturnPath({ profile, staffAssignments, path: requestedPath });

  useEffect(() => {
    if (profile && requestedPath) clearAuthReturnPath();
  }, [profile, requestedPath]);

  if (!isConfigured) return <ConfigurationUnavailable />;
  if (restoredPath) return <Navigate to={restoredPath} replace />;
  // The public menu does not need the student profile request to finish first.
  if (loading) return <PublicHomePage />;
  return <PublicHomePage />;
}

function ShopkeeperEntry() {
  const { isConfigured, loading, profile, staffAssignments } = useAuth();
  if (!isConfigured) return <ConfigurationUnavailable />;
  if (loading) return <LoadingPage />;
  if (!profile) return <LoginPage flow="shopkeeper" />;
  if (!evaluatePortalAccess({ profile, staffAssignments }, 'shopkeeper').allowed) {
    return <LoginPage flow="shopkeeper" />;
  }

  return (
    <ProtectedRoute
      allowedRoles={[ROLES.SHOPKEEPER, ROLES.KITCHEN_STAFF]}
      requireAuthorizedStaff
    >
      <ShopkeeperLayout />
    </ProtectedRoute>
  );
}

function AdminEntry() {
  const { isConfigured, loading, profile, staffAssignments } = useAuth();
  if (!isConfigured) return <ConfigurationUnavailable />;
  if (loading) return <LoadingPage />;
  if (!profile) return <LoginPage flow="admin" />;
  if (!evaluatePortalAccess({ profile, staffAssignments }, 'admin').allowed) {
    return <LoginPage flow="admin" />;
  }

  return (
    <ProtectedRoute allowedRoles={[ROLES.SUPER_ADMIN]}>
      <Outlet />
    </ProtectedRoute>
  );
}

function StudentRoute({ children }) {
  return (
    <ProtectedRoute allowedRoles={[ROLES.STUDENT]}>
      <StudentLayout>{children}</StudentLayout>
    </ProtectedRoute>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <CartProvider>
          <BrowserRouter>
            <RouteLoadErrorBoundary>
              <Suspense fallback={<LoadingPage />}>
                <Routes>
              <Route path="/" element={<RootEntry />} />
              <Route path="/cart" element={<StudentLayout><StudentCartPage /></StudentLayout>} />
              <Route path="/student/sign-in" element={<LoginPage flow="student" />} />
              <Route path="/auth/update-password" element={<PasswordUpdatePage />} />
              <Route path="/student/register" element={<RegisterPage />} />
              <Route path="/student/orders" element={<StudentRoute><StudentOrdersPage /></StudentRoute>} />
              <Route path="/student/profile" element={<StudentRoute><StudentProfilePage /></StudentRoute>} />
              <Route path="/student/account" element={<Navigate to="/student/profile" replace />} />

              <Route path="/shopkeeper" element={<ShopkeeperEntry />}>
                <Route index element={<ShopkeeperDashboardHome />} />
                <Route path="orders/new" element={<Navigate to="/shopkeeper?status=NEW" replace />} />
                <Route path="orders/preparing" element={<Navigate to="/shopkeeper?status=PREPARING" replace />} />
                <Route path="orders/ready" element={<Navigate to="/shopkeeper?status=READY" replace />} />
                <Route path="orders/completed" element={<ShopkeeperOrdersTab statusKey="completed" />} />
                <Route path="scan" element={
                  <ProtectedRoute allowedRoles={[ROLES.SHOPKEEPER]} requireAuthorizedStaff>
                    <ShopkeeperQrScanPage />
                  </ProtectedRoute>
                } />
                <Route path="menu" element={<ShopkeeperMenuPage />} />
                <Route path="summary" element={<ShopkeeperSummaryPage />} />
                <Route path="account" element={<ShopkeeperProfilePage />} />
              </Route>

              <Route path="/admin" element={<AdminEntry />}>
                <Route index element={<AdminDashboardPage />} />
                <Route path="staff" element={<AdminStaffPage />} />
                <Route path="ratings" element={<AdminRatingsPage />} />
                <Route path="polls" element={<AdminFoodPollsPage />} />
                <Route path="account" element={<AccountHomePage />} />
              </Route>

              {/* Temporary route aliases keep old bookmarks working without parallel experiences. */}
              <Route path="/login" element={<Navigate to="/student/sign-in" replace />} />
              <Route path="/register" element={<Navigate to="/student/register" replace />} />
              <Route path="/app" element={<Navigate to="/" replace />} />
              <Route path="/student" element={<Navigate to="/" replace />} />
              <Route path="/student/menu" element={<Navigate to="/" replace />} />
              <Route path="/student/cart" element={<Navigate to="/cart" replace />} />
              <Route path="/shop" element={<Navigate to="/shopkeeper" replace />} />
              <Route path="/shop/*" element={<LegacyShopRedirect />} />
              <Route path="/onboarding/*" element={<Navigate to="/" replace />} />
              <Route path="/shop-access-denied" element={<Navigate to="/shopkeeper" replace />} />
              <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </Suspense>
            </RouteLoadErrorBoundary>
          </BrowserRouter>
        </CartProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}

function LegacyShopRedirect() {
  const { pathname } = useLocation();
  const path = pathname.replace(/^\/shop/, '/shopkeeper');
  const routes = {
    '/shopkeeper/new': '/shopkeeper/orders/new',
    '/shopkeeper/preparing': '/shopkeeper/orders/preparing',
    '/shopkeeper/ready': '/shopkeeper/orders/ready',
    '/shopkeeper/completed': '/shopkeeper/orders/completed'
  };
  return <Navigate to={routes[path] || path} replace />;
}
