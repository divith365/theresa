import React, { useEffect, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Award,
  Bell,
  CalendarCheck,
  CalendarOff,
  ClipboardCheck,
  DatabaseBackup,
  Download,
  GraduationCap,
  History,
  Home,
  IndianRupee,
  Lock,
  LogOut,
  MapPin,
  Menu,
  Settings,
  User,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { isNotificationsEnabledForRole, useModuleSettings, useUnreadNoticeCount } from '../../api/hooks';
import { useAuth } from '../../context/AuthContext';
import { IosInstallBanner, PushNotificationPrompt } from '../notices/PushNotificationPrompt';
import { TrustworkSupport } from '../common/TrustworkSupport';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface AppShellProps {
  title: string;
  subtitle?: string;
  showBack?: boolean;
  backTo?: string;
  headerRight?: React.ReactNode;
  compactHeaderActions?: boolean;
  compactContent?: boolean;
  children: React.ReactNode;
}

export function AppShell({
  title,
  subtitle,
  showBack = false,
  backTo,
  headerRight,
  compactHeaderActions = false,
  compactContent = false,
  children,
}: AppShellProps) {
  const { session, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(() =>
    window.__theresaInstallPrompt ?? null
  );
  const [dismissInstall, setDismissInstall] = useState(false);
  const moduleSettingsQuery = useModuleSettings(Boolean(session));
  const attendanceEnabled = moduleSettingsQuery.data?.attendanceEnabled === true;
  const leaveEnabled = moduleSettingsQuery.data?.leaveEnabled === true;
  const marksEnabled = moduleSettingsQuery.data?.marksEnabled ?? true;
  const studentAttendanceEnabled = moduleSettingsQuery.data?.studentAttendanceEnabled ?? true;
  const feeManagementEnabled = moduleSettingsQuery.data?.feeManagementEnabled === true;
  const studentFeeEnabled = feeManagementEnabled && moduleSettingsQuery.data?.studentFeeEnabled === true;
  const notificationsEnabled = Boolean(moduleSettingsQuery.data) && isNotificationsEnabledForRole(
    moduleSettingsQuery.data,
    session?.userType
  );
  const showNotificationSetup = Boolean(session) && notificationsEnabled;
  const { unreadCount } = useUnreadNoticeCount(Boolean(session) && notificationsEnabled);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      const prompt = e as BeforeInstallPromptEvent;
      window.__theresaInstallPrompt = prompt;
      setInstallPrompt(prompt);
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
    };
  }, []);

  // Listen for notificationclick navigation messages from service worker
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'NAVIGATE' && typeof event.data.url === 'string') {
        navigate(event.data.url);
      }
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [navigate]);

  // Close More sheet on route change
  useEffect(() => {
    setMoreOpen(false);
  }, [location.pathname]);

  const handleInstall = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const res = await installPrompt.userChoice;
    window.__theresaInstallPrompt = null;
    setInstallPrompt(null);
    if (res.outcome === 'accepted') {
      setDismissInstall(true);
    }
  };

  const handleBack = () => {
    if (backTo) navigate(backTo);
    else navigate(-1);
  };

  const role = session?.userType;

  interface NavItem {
    to: string;
    label: string;
    icon: typeof Home;
    end?: boolean;
    badgeCount?: number;
  }

  const adminNav: NavItem[] = [
    { to: '/admin', label: 'Home', icon: Home, end: true },
    { to: '/students', label: 'Students', icon: GraduationCap },
    { to: '/admin/teachers', label: 'Teachers', icon: Users },
    ...(marksEnabled ? [{ to: '/marks', label: 'Marks', icon: ClipboardCheck }] : []),
    ...(feeManagementEnabled
      ? [{ to: '/admin/fees', label: 'Fees', icon: IndianRupee }]
      : []),
  ];

  const adminMoreNav: NavItem[] = [
    ...(notificationsEnabled
      ? [{ to: '/notices', label: 'Notices', icon: Bell, badgeCount: unreadCount }]
      : []),
    ...(attendanceEnabled
      ? [{ to: '/admin/attendance', label: 'Teacher Attendance', icon: MapPin }]
      : []),
    ...(leaveEnabled
      ? [{ to: '/admin/leaves', label: 'Teacher Leaves', icon: CalendarOff }]
      : []),
    { to: '/admin/settings', label: 'Portal Settings', icon: Settings },
    { to: '/admin/locked', label: 'Locked Accounts', icon: Lock },
    { to: '/admin/logs', label: 'Audit Logs', icon: History },
    { to: '/profile', label: 'My Profile & PIN', icon: User },
    ...(session?.isSuperAdmin ? [{ to: '/admin/backups', label: 'Backups', icon: DatabaseBackup }] : []),
  ];

  const teacherNav: NavItem[] = [
    { to: '/teacher', label: 'Home', icon: Home, end: true },
    ...(notificationsEnabled
      ? [{ to: '/notices', label: 'Notices', icon: Bell, badgeCount: unreadCount }]
      : []),
    ...(attendanceEnabled
      ? [{ to: '/teacher/attendance', label: 'Punch', icon: MapPin }]
      : []),
    ...(leaveEnabled
      ? [{ to: '/teacher/leave', label: 'Leave', icon: CalendarOff }]
      : []),
    { to: '/students', label: 'Students', icon: GraduationCap },
    ...(marksEnabled ? [{ to: '/marks', label: 'Marks', icon: ClipboardCheck }] : []),
    { to: '/profile', label: 'Profile', icon: User },
  ];

  const studentNav: NavItem[] = [
    { to: '/student', label: 'Home', icon: Home, end: true },
    ...(marksEnabled ? [{ to: '/student/marks', label: 'My Marks', icon: Award }] : []),
    ...(notificationsEnabled
      ? [{ to: '/notices', label: 'Notices', icon: Bell, badgeCount: unreadCount }]
      : []),
    ...(studentAttendanceEnabled
      ? [{ to: '/student/attendance', label: 'Attendance', icon: CalendarCheck }]
      : []),
    ...(studentFeeEnabled
      ? [{ to: '/student/fee', label: 'Passbook', icon: IndianRupee }]
      : []),
    { to: '/profile', label: 'Profile', icon: User },
  ];

  const primaryNav = role === 'ADMIN' ? adminNav : role === 'TEACHER' ? teacherNav : studentNav;

  return (
    <div className={`flex bg-slate-50 text-slate-900 ${compactContent ? 'min-h-dvh md:min-h-screen' : 'min-h-screen'}`}>
      {/* Desktop / Tablet Left Sidebar */}
      <aside className="hidden md:flex md:w-64 md:flex-col md:fixed md:inset-y-0 border-r border-slate-200 bg-white">
        <div className="flex items-center gap-3 border-b border-slate-200 px-5 py-4">
          <img
            src="/images/college-logo.jpg"
            alt="St. Theresa's College of Nursing crest"
            className="h-10 w-10 shrink-0 rounded-full border border-slate-200 bg-white object-cover"
          />
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-slate-900">St. Theresa&apos;s Nursing</p>
            <p className="truncate text-[11px] text-slate-500">Dr. Rajkumar Road, Bangalore-10</p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="Primary sidebar">
          {primaryNav.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-teal-50 text-teal-800 font-semibold'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`
                }
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className="h-4.5 w-4.5 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badgeCount !== undefined && item.badgeCount > 0 && (
                  <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
                    {item.badgeCount > 99 ? '99+' : item.badgeCount}
                  </span>
                )}
              </NavLink>
            );
          })}

          {role === 'ADMIN' && (
            <div className="pt-4">
              <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Administration & Audit
              </p>
              <div className="space-y-1">
                {adminMoreNav.map((item) => {
                  const Icon = item.icon;
                  const targetPath = item.to.split('?')[0];
                  const targetTab = item.to.split('tab=')[1];
                  const currentTab = new URLSearchParams(location.search).get('tab');
                  const isActive =
                    location.pathname === targetPath && (!targetTab || currentTab === targetTab);
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                        isActive
                          ? 'bg-teal-50 text-teal-800 font-semibold'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <Icon className="h-4.5 w-4.5 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.badgeCount !== undefined && item.badgeCount > 0 && (
                        <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
                          {item.badgeCount > 99 ? '99+' : item.badgeCount}
                        </span>
                      )}
                    </NavLink>
                  );
                })}
              </div>
            </div>
          )}
        </nav>

        <div className="border-t border-slate-200 p-3">
          <div className="mb-2 rounded-xl bg-slate-50 px-3 py-2">
            <p className="truncate text-xs font-semibold text-slate-900">{session?.name}</p>
            <p className="text-[11px] font-medium text-teal-700">{session?.userType}</p>
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            className="flex min-h-[40px] w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium text-slate-600 hover:bg-rose-50 hover:text-rose-700"
          >
            <LogOut className="h-4 w-4" />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col md:pl-64">
        {/* Sticky Top Header */}
        <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
          {!isOnline && (
            <div className="flex items-center justify-center gap-2 bg-amber-500 px-4 py-1.5 text-xs font-semibold text-white">
              <WifiOff className="h-3.5 w-3.5" />
              <span>You are offline. Changes require an internet connection.</span>
            </div>
          )}

          {installPrompt && !dismissInstall && (
            <div className="flex items-center justify-between gap-2 bg-teal-800 px-4 py-2 text-xs text-white">
              <div className="flex items-center gap-2">
                <Download className="h-4 w-4 shrink-0" />
                <span>Install Theresa Nursing app for faster mobile access</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleInstall()}
                  className="rounded-lg bg-white px-2.5 py-1 font-semibold text-teal-900"
                >
                  Install
                </button>
                <button
                  type="button"
                  onClick={() => setDismissInstall(true)}
                  aria-label="Dismiss install banner"
                  className="p-1 text-teal-100 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          {showNotificationSetup && <IosInstallBanner />}

          <div className={`mx-auto max-w-6xl items-center justify-between px-4 py-3 sm:px-6 ${compactHeaderActions
            ? 'grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 sm:flex md:max-lg:grid'
            : 'flex gap-3'}`}>
            <div className="flex min-w-0 items-center gap-2.5">
              {showBack && (
                <button
                  type="button"
                  onClick={handleBack}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  aria-label="Go back"
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>
              )}
              <div className="min-w-0">
                <h1 className="truncate text-base font-bold text-slate-900 sm:text-lg">{title}</h1>
                {subtitle && <p className="truncate text-xs text-slate-500">{subtitle}</p>}
              </div>
            </div>

            {compactHeaderActions ? (
              <>
                <div className="col-span-2 row-start-2 flex shrink-0 justify-self-end sm:ml-auto">{headerRight}</div>
                <div className="col-start-2 row-start-1 shrink-0 justify-self-end"><TrustworkSupport /></div>
              </>
            ) : <div className="flex shrink-0 items-center gap-2">{headerRight}<TrustworkSupport /></div>}
          </div>
        </header>

        <main className={`mx-auto w-full max-w-6xl flex-1 px-4 sm:px-6 md:pb-8 ${compactContent
          ? 'pt-3 pb-[calc(3.75rem+max(0.5rem,env(safe-area-inset-bottom)))] md:pt-4'
          : 'py-4 pb-24'}`}>
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Bottom navigation"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur-sm pb-safe md:hidden"
      >
        <div className="flex items-stretch justify-around px-1 pt-1">
          {primaryNav.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `relative flex min-h-[48px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[11px] font-medium transition-colors ${
                    isActive ? 'text-teal-700 font-semibold' : 'text-slate-500'
                  }`
                }
              >
                <span className="relative">
                  <Icon className="h-5 w-5" />
                  {item.badgeCount !== undefined && item.badgeCount > 0 && (
                    <span className="absolute -right-2.5 -top-1.5 inline-flex min-w-[16px] items-center justify-center rounded-full bg-rose-600 px-1 text-[9px] font-bold leading-4 text-white tabular-nums">
                      {item.badgeCount > 99 ? '99+' : item.badgeCount}
                    </span>
                  )}
                </span>
                <span className="truncate">{item.label}</span>
              </NavLink>
            );
          })}

          {role === 'ADMIN' && (
            <button
              type="button"
              onClick={() => setMoreOpen(true)}
              className={`relative flex min-h-[48px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[11px] font-medium ${
                moreOpen ? 'text-teal-700 font-semibold' : 'text-slate-500'
              }`}
            >
              <span className="relative">
                <Menu className="h-5 w-5" />
                {unreadCount > 0 && (
                  <span className="absolute -right-2.5 -top-1.5 inline-flex min-w-[16px] items-center justify-center rounded-full bg-rose-600 px-1 text-[9px] font-bold leading-4 text-white tabular-nums">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </span>
              <span>More</span>
            </button>
          )}
        </div>
      </nav>

      {/* Admin Mobile "More" Bottom Sheet */}
      {role === 'ADMIN' && moreOpen && (
        <div className="fixed inset-0 z-50 flex items-end bg-slate-900/50 md:hidden" role="dialog" aria-modal="true">
          <div className="fixed inset-0" onClick={() => setMoreOpen(false)} aria-hidden="true" />
          <div className="relative z-10 w-full rounded-t-2xl bg-white px-4 pb-6 pt-4 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <p className="text-sm font-bold text-slate-900">Admin Tools & Logs</p>
                <p className="text-xs text-slate-500">{session?.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                aria-label="Close menu"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {adminMoreNav.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.to}
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      navigate(item.to);
                    }}
                    className="flex min-h-[52px] items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-left text-xs font-semibold text-slate-800 active:bg-slate-100"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Icon className="h-4.5 w-4.5 shrink-0 text-teal-700" />
                      <span className="leading-tight truncate">{item.label}</span>
                    </span>
                    {item.badgeCount !== undefined && item.badgeCount > 0 && (
                      <span className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
                        {item.badgeCount > 99 ? '99+' : item.badgeCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => {
                setMoreOpen(false);
                void logout();
              }}
              className="mt-4 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 text-sm font-semibold text-rose-700"
            >
              <LogOut className="h-4 w-4" />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      )}

      {showNotificationSetup && <PushNotificationPrompt />}
    </div>
  );
}
