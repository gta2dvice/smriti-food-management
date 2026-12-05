import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext.jsx';
import { CartProvider } from './contexts/CartContext.jsx';
import { ROLES, resolvePostAuthDestination } from './lib/roles.js';
import { getIntendedRole, getSavedLanguage } from './i18n/index.js';
import ProtectedRoute from './routes/ProtectedRoute.jsx';

const SetupStatusPage = lazy(() => import('./pages/SetupStatusPage.jsx'));
const LanguageSelectPage = lazy(() => import('./pages/onboarding/LanguageSelectPage.jsx'));
const RoleSelectPage = lazy(() => import('./pages/onboarding/RoleSelectPage.jsx'));
const LoginPage = lazy(() => import('./pages/LoginPage.jsx'));
const RegisterPage = lazy(() => import('./pages/RegisterPage.jsx'));
const ShopkeeperAccessDeniedPage = lazy(() => import('./pages/auth/ShopkeeperAccessDeniedPage.jsx'));
const AccountHomePage = lazy(() => import('./pages/AccountHomePage.jsx'));
const AdminStaffPage = lazy(() => import('./pages/AdminStaffPage.jsx'));
const ShopkeeperLayout = lazy(() => import('./pages/shopkeeper/ShopkeeperLayout.jsx'));
const ShopkeeperMenuPage = lazy(() => import('./pages/shopkeeper/ShopkeeperMenuPage.jsx'));
const ShopkeeperQrScanPage = lazy(() => import('./pages/shopkeeper/ShopkeeperQrScanPage.jsx'));
const StudentLayout = lazy(() => import('./pages/student/StudentLayout.jsx'));

import {
  ShopkeeperDashboardHome,
  ShopkeeperOrdersTab,
  ShopkeeperSummaryPage
} from './pages/shopkeeper/ShopkeeperPages.jsx';
import {
  StudentCartPage,
  StudentMenuPage,
  StudentOrdersPage,
  StudentProfilePage
} from './pages/student/StudentPages.jsx';

function RootEntry() {
  const { isConfigured, profile, staffAssignments, loading } = useAuth();

  if (!isConfigured) {
    return <SetupStatusPage />;
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6 text-sm text-slate-600">
        Loading...
      </div>
    );
  }

  const savedLang = getSavedLanguage();
  const intendedRole = getIntendedRole();

  if (profile) {
    return (
      <Navigate
        to={resolvePostAuthDestination({ profile, staffAssignments, intendedRole })}
        replace
      />
    );
  }

  if (!savedLang) {
    return <Navigate to="/onboarding/language" replace />;
  }
  if (!intendedRole) {
    return <Navigate to="/onboarding/role" replace />;
  }
  return <Navigate to="/login" replace />;
}

export default function App() {
  return (
    <AuthProvider>
      <CartProvider>
        <BrowserRouter>
        <Suspense
          fallback={
            <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6 text-sm text-slate-600">
              Loading...
            </div>
          }
        >
          <Routes>
            <Route path="/" element={<RootEntry />} />
            <Route path="/setup" element={<SetupStatusPage />} />
            <Route path="/onboarding/language" element={<LanguageSelectPage />} />
            <Route path="/onboarding/role" element={<RoleSelectPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />

            <Route
              path="/shop-access-denied"
              element={
                <ProtectedRoute>
                  <ShopkeeperAccessDeniedPage />
                </ProtectedRoute>
              }
            />

            <Route
              path="/app"
              element={
                <ProtectedRoute>
                  <AccountHomePage />
                </ProtectedRoute>
              }
            />

            <Route
              path="/admin/staff"
              element={
                <ProtectedRoute allowedRoles={[ROLES.SUPER_ADMIN]}>
                  <AdminStaffPage />
                </ProtectedRoute>
              }
            />

            {/* Shopkeeper Simple Mode Interface */}
            <Route
              path="/shop"
              element={
                <ProtectedRoute
                  allowedRoles={[ROLES.SHOPKEEPER, ROLES.KITCHEN_STAFF]}
                  requireAuthorizedStaff
                >
                  <ShopkeeperLayout />
                </ProtectedRoute>
              }
            >
              <Route index element={<ShopkeeperDashboardHome />} />
              <Route path="new" element={<ShopkeeperOrdersTab statusKey="new" />} />
              <Route path="preparing" element={<ShopkeeperOrdersTab statusKey="preparing" />} />
              <Route path="ready" element={<ShopkeeperOrdersTab statusKey="ready" />} />
              <Route path="completed" element={<ShopkeeperOrdersTab statusKey="completed" />} />
              <Route
                path="scan"
                element={
                  <ProtectedRoute
                    allowedRoles={[ROLES.SHOPKEEPER, ROLES.SUPER_ADMIN]}
                    requireAuthorizedStaff
                  >
                    <ShopkeeperQrScanPage />
                  </ProtectedRoute>
                }
              />
              <Route path="menu" element={<ShopkeeperMenuPage />} />
              <Route path="summary" element={<ShopkeeperSummaryPage />} />
            </Route>

            {/* Student Interface */}
            <Route
              path="/student"
              element={
                <ProtectedRoute allowedRoles={[ROLES.STUDENT]}>
                  <StudentLayout />
                </ProtectedRoute>
              }
            >
              <Route index element={<Navigate to="/student/menu" replace />} />
              <Route path="menu" element={<StudentMenuPage />} />
              <Route path="cart" element={<StudentCartPage />} />
              <Route path="orders" element={<StudentOrdersPage />} />
              <Route path="profile" element={<StudentProfilePage />} />
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
      </CartProvider>
    </AuthProvider>
  );
}
