import React, { useEffect, useState } from 'react';
import { createBrowserRouter, Navigate, Outlet, RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import type { UserType } from './types';
import { useModuleSettings } from './api/hooks';
import { AppShell } from './components/layout/AppShell';
import { EmptyState, ErrorBanner } from './components/ui/States';
import { Download } from 'lucide-react';
import { isIosDevice, isStandalonePwa } from './utils/push';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

declare global {
  interface Window {
    __theresaInstallPrompt?: BeforeInstallPromptEvent | null;
  }
}

function InstallPrompt() {
  const [prompt, setPrompt] = useState<BeforeInstallPromptEvent | null>(() =>
    window.__theresaInstallPrompt ?? null
  );
  const iosInstallHelp = isIosDevice() && !isStandalonePwa();

  useEffect(() => {
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      const installEvent = event as BeforeInstallPromptEvent;
      window.__theresaInstallPrompt = installEvent;
      setPrompt(installEvent);
    };
    const onInstalled = () => {
      window.__theresaInstallPrompt = null;
      setPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const install = async () => {
    if (!prompt) return;
    await prompt.prompt();
    await prompt.userChoice;
    window.__theresaInstallPrompt = null;
    setPrompt(null);
  };

  if (isStandalonePwa()) return null;
  if (prompt) {
    return (
      <button type="button" onClick={() => void install()}
        className="mx-auto inline-flex min-h-10 items-center gap-2 rounded-xl border border-teal-200 bg-white px-3 text-sm font-semibold text-teal-800 shadow-xs hover:bg-teal-50">
        <Download aria-hidden="true" className="h-4 w-4" />
        Install app
      </button>
    );
  }
  if (iosInstallHelp) {
    return <p className="mx-auto text-center text-xs text-slate-600">Install Theresa using Share <span aria-hidden="true">↑</span> then <span className="font-semibold">Add to Home Screen</span>.</p>;
  }
  return <p className="mx-auto text-center text-xs text-slate-600">To install, open your browser menu and choose <span className="font-semibold">Install app</span> or <span className="font-semibold">Add to Home screen</span>.</p>;
}

import { LoginPage } from './pages/auth/LoginPage';
import { AdminAttendancePage } from './pages/admin/AdminAttendancePage';
import { AdminBackupsPage } from './pages/admin/AdminBackupsPage';
import { AdminDashboardPage } from './pages/admin/AdminDashboardPage';
import { AdminFeesPage } from './pages/admin/AdminFeesPage';
import { AdminLeavesPage } from './pages/admin/AdminLeavesPage';
import { AdminSettingsPage } from './pages/admin/AdminSettingsPage';
import { TeachersPage } from './pages/admin/TeachersPage';
import { TeacherDetailPage } from './pages/admin/TeacherDetailPage';
import { LockedAccountsPage } from './pages/admin/LockedAccountsPage';
import { LogsPage } from './pages/admin/LogsPage';
import { TeacherAttendancePage } from './pages/teacher/TeacherAttendancePage';
import { TeacherDashboardPage } from './pages/teacher/TeacherDashboardPage';
import { TeacherLeavePage } from './pages/teacher/TeacherLeavePage';
import { StudentsPage } from './pages/shared/StudentsPage';
import { StudentDetailPage } from './pages/shared/StudentDetailPage';
import { MarksPage } from './pages/shared/MarksPage';
import { NoticeDetailPage } from './pages/shared/NoticeDetailPage';
import { NoticesPage } from './pages/shared/NoticesPage';
import { ProfilePage } from './pages/shared/ProfilePage';
import { StudentFeePage } from './pages/student/StudentFeePage';
import { StudentDashboardPage } from './pages/student/StudentDashboardPage';
import { StudentMarksPage } from './pages/student/StudentMarksPage';
import { StudentPendingModulePage } from './pages/student/StudentPendingModulePage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30 * 1000,
      refetchOnWindowFocus: false,
    },
  },
});

function roleHome(userType: UserType): string {
  if (userType === 'ADMIN') return '/admin';
  if (userType === 'TEACHER') return '/teacher';
  return '/student';
}

function RootRedirect() {
  const { session, isLoading } = useAuth();
  if (isLoading) return <FullScreenLoader />;
  if (!session) return <Navigate to="/login" replace />;
  return <Navigate to={roleHome(session.userType)} replace />;
}

function PublicOnlyRoute({ children }: { children: React.ReactNode }) {
  const { session, isLoading } = useAuth();
  if (isLoading) return <FullScreenLoader />;
  if (session) return <Navigate to={roleHome(session.userType)} replace />;
  return <>{children}<div className="fixed inset-x-0 bottom-3 z-40 px-4"><InstallPrompt /></div></>;
}

function RequireRole({ allowed }: { allowed: UserType[] }) {
  const { session, isLoading } = useAuth();
  if (isLoading) return <FullScreenLoader />;
  if (!session) return <Navigate to="/login" replace />;
  if (!allowed.includes(session.userType)) {
    return <Navigate to={roleHome(session.userType)} replace />;
  }
  return <Outlet />;
}

function FullScreenLoader() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50">
      <div className="h-8 w-8 animate-spin rounded-full border-4 border-teal-700 border-t-transparent" />
    </div>
  );
}

function RequireFeeAccess({ role, children }: { role: 'ADMIN' | 'STUDENT'; children: React.ReactNode }) {
  const settings = useModuleSettings();
  if (settings.isLoading) return <FullScreenLoader />;
  if (role === 'STUDENT' && (!settings.data?.feeManagementEnabled || !settings.data.studentFeeEnabled)) {
    return (
      <AppShell title="Fee Passbook" showBack backTo="/">
        {settings.isError
          ? <ErrorBanner message="Could not check passbook access." onRetry={() => void settings.refetch()} />
          : <EmptyState title="Passbook access is off" description="Contact the college office to check your fee passbook access." />}
      </AppShell>
    );
  }
  if (!settings.data?.feeManagementEnabled) {
    return <Navigate to={roleHome(role)} replace />;
  }
  return <>{children}</>;
}

function RequireMarksAccess({ children }: { children: React.ReactNode }) {
  const { session } = useAuth();
  const settings = useModuleSettings();
  if (settings.isLoading) return <FullScreenLoader />;
  if (!settings.data?.marksEnabled) return <Navigate to={session?.userType === 'STUDENT' ? '/profile' : roleHome(session?.userType ?? 'STUDENT')} replace />;
  return <>{children}</>;
}

const router = createBrowserRouter([
  { path: '/', element: <RootRedirect /> },
  {
    path: '/login',
    element: (
      <PublicOnlyRoute>
        <LoginPage />
      </PublicOnlyRoute>
    ),
  },
  // Admin-only routes
  {
    element: <RequireRole allowed={['ADMIN']} />,
    children: [
      { path: '/admin', element: <AdminDashboardPage /> },
      { path: '/admin/teachers', element: <TeachersPage /> },
      { path: '/admin/teachers/:id', element: <TeacherDetailPage /> },
      { path: '/admin/roles', element: <Navigate to="/admin/settings" replace /> },
      { path: '/admin/locked', element: <LockedAccountsPage /> },
      { path: '/admin/logs', element: <LogsPage /> },
      { path: '/admin/leaves', element: <AdminLeavesPage /> },
      { path: '/admin/attendance', element: <AdminAttendancePage /> },
      { path: '/admin/fees', element: <RequireFeeAccess role="ADMIN"><AdminFeesPage /></RequireFeeAccess> },
      { path: '/admin/settings', element: <AdminSettingsPage /> },
      { path: '/admin/backups', element: <AdminBackupsPage /> },
    ],
  },
  // Teacher-only routes
  {
    element: <RequireRole allowed={['TEACHER']} />,
    children: [
      { path: '/teacher', element: <TeacherDashboardPage /> },
      { path: '/teacher/leave', element: <TeacherLeavePage /> },
      { path: '/teacher/attendance', element: <TeacherAttendancePage /> },
    ],
  },
  // Shared Admin + Teacher routes
  {
    element: <RequireRole allowed={['ADMIN', 'TEACHER']} />,
    children: [
      { path: '/students', element: <StudentsPage /> },
      { path: '/students/:id', element: <StudentDetailPage /> },
      { path: '/marks', element: <RequireMarksAccess><MarksPage /></RequireMarksAccess> },
    ],
  },
  // Student-only routes
  {
    element: <RequireRole allowed={['STUDENT']} />,
    children: [
      { path: '/student/marks', element: <RequireMarksAccess><StudentMarksPage /></RequireMarksAccess> },
      { path: '/student', element: <StudentDashboardPage /> },
      { path: '/student/attendance', element: <StudentPendingModulePage module="attendance" /> },
      { path: '/student/fee', element: <RequireFeeAccess role="STUDENT"><StudentFeePage /></RequireFeeAccess> },
    ],
  },
  // Any authenticated user
  {
    element: <RequireRole allowed={['ADMIN', 'TEACHER', 'STUDENT']} />,
    children: [
      { path: '/notices', element: <NoticesPage /> },
      { path: '/notices/:id', element: <NoticeDetailPage /> },
      { path: '/profile', element: <ProfilePage /> },
    ],
  },
  { path: '*', element: <RootRedirect /> },
]);

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}

export default App;
