import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  BookOpen,
  CalendarCheck,
  CalendarOff,
  ChevronDown,
  ChevronRight,
  GraduationCap,
  Home,
  IndianRupee,
  MapPin,
  Tags,
  Users,
  ShieldCheck,
} from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys, useModuleSettings } from '../../api/hooks';
import { AppShell } from '../../components/layout/AppShell';
import { CurriculumSettingsCard } from '../../components/settings/CurriculumSettingsCard';
import { FeeSettingsCard } from '../../components/settings/FeeSettingsCard';
import { TeacherRolesCard } from '../../components/settings/TeacherRolesCard';
import { Badge } from '../../components/ui/Badge';
import { ErrorBanner, LoadingSkeleton } from '../../components/ui/States';
import { useToast } from '../../context/ToastContext';
import type { ModuleSettings } from '../../types';

type ToggleKey = keyof ModuleSettings;

interface ModuleCardConfig {
  key: ToggleKey;
  title: string;
  enabledText?: string;
  disabledText?: string;
  description: string;
  icon: typeof MapPin;
  iconBgClass: string;
  managePath?: string;
  manageLabel?: string;
}

const TEACHER_MODULES: ModuleCardConfig[] = [
  {
    key: 'attendanceEnabled',
    title: 'Teacher Attendance',
    description:
      'Geo-fence campus punch-in/out, work-from-home attendance, daily logs, and Excel exports.',
    icon: MapPin,
    iconBgClass: 'bg-emerald-50 text-emerald-700',
    managePath: '/admin/attendance',
    manageLabel: 'Manage Locations & Logs',
  },
  {
    key: 'leaveEnabled',
    title: 'Teacher Leave & Holidays',
    description:
      'Leave applications, admin approvals, annual allocations, weekly off days, and yearly holiday list.',
    icon: CalendarOff,
    iconBgClass: 'bg-teal-50 text-teal-700',
    managePath: '/admin/leaves',
    manageLabel: 'Manage Leaves & Holidays',
  },
  {
    key: 'teacherNotificationsEnabled',
    title: 'Teacher Notifications & Notices',
    description:
      'Notice board tab, header bell, unread badges, and device push notifications for faculty.',
    icon: Bell,
    iconBgClass: 'bg-amber-50 text-amber-700',
    managePath: '/notices',
    manageLabel: 'Open Notice Board',
  },
  {
    key: 'allowWfh',
    title: 'Work From Home (WFH) Global Switch',
    enabledText: 'Allowed',
    disabledText: 'Blocked',
    description:
      'Allow approved teachers to punch attendance from home. Per-teacher WFH rules can be set in Teacher Attendance.',
    icon: Home,
    iconBgClass: 'bg-slate-100 text-slate-700',
  },
];

const STUDENT_MODULES: ModuleCardConfig[] = [
  {
    key: 'studentAttendanceEnabled',
    title: 'Student Attendance',
    description:
      'Show or hide the Attendance tab and screen in the Student portal.',
    icon: CalendarCheck,
    iconBgClass: 'bg-emerald-50 text-emerald-700',
  },
  {
    key: 'studentFeeEnabled',
    title: 'Student Fee & Payments',
    description:
      'Show or hide the Fee & Payments tab and screen in the Student portal.',
    icon: IndianRupee,
    iconBgClass: 'bg-sky-50 text-sky-700',
    managePath: '/admin/fees',
    manageLabel: 'Manage Fee Receipts & Balances',
  },
  {
    key: 'studentNotificationsEnabled',
    title: 'Student Notifications & Notices',
    description:
      'Notice board tab, header bell, unread badges, and device push notifications for students.',
    icon: Bell,
    iconBgClass: 'bg-amber-50 text-amber-700',
    managePath: '/notices',
    manageLabel: 'Open Notice Board',
  },
];

const FEE_MODULES: ModuleCardConfig[] = [
  {
    key: 'feeManagementEnabled',
    title: 'Fee Management',
    description: 'Enable fee settings and receipt management. Use Student Fee & Payments under Student Portal Modules to control student access.',
    icon: IndianRupee,
    iconBgClass: 'bg-sky-50 text-sky-700',
  },
];

const ACCOUNT_MODULES: ModuleCardConfig[] = [
  {
    key: 'accountLockControlsEnabled',
    title: 'Manual Account Lock Controls',
    description: 'Allow admins to manually lock individual student or teacher accounts and lock or unlock everyone in a group. Automatic locks after repeated incorrect PINs continue to work when this is off.',
    icon: ShieldCheck,
    iconBgClass: 'bg-rose-50 text-rose-700',
  },
];

function SettingsSection({ title, icon: Icon, children }: {
  title: string;
  icon: typeof Users;
  children: ReactNode;
}) {
  return (
    <details className="group rounded-2xl border border-slate-200 bg-white">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2.5 rounded-2xl px-4 py-3 text-sm font-semibold text-slate-900 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 [&::-webkit-details-marker]:hidden">
        <Icon aria-hidden="true" className="h-4 w-4 shrink-0 text-teal-700" />
        <span className="flex-1">{title}</span>
        <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-500 transition-transform group-open:rotate-180" />
      </summary>
      <div className="border-t border-slate-100 p-3 sm:p-4">{children}</div>
    </details>
  );
}

export function AdminSettingsPage() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const modulesQuery = useModuleSettings();
  const [updatingKey, setUpdatingKey] = useState<ToggleKey | null>(null);

  const settings: ModuleSettings = modulesQuery.data ?? {
    attendanceEnabled: true,
    leaveEnabled: true,
    allowWfh: true,
    teacherNotificationsEnabled: true,
    studentAttendanceEnabled: true,
    feeManagementEnabled: true,
    studentFeeEnabled: true,
    studentNotificationsEnabled: true,
    accountLockControlsEnabled: false,
  };

  const handleToggle = async (key: ToggleKey, nextVal: boolean, label: string) => {
    setUpdatingKey(key);
    try {
      const updated = await api.updateModuleSettings({ [key]: nextVal });
      queryClient.setQueryData(queryKeys.moduleSettings, updated);
      if (key === 'feeManagementEnabled') {
        void queryClient.invalidateQueries({ queryKey: ['students'] });
        void queryClient.invalidateQueries({ queryKey: ['student'] });
        void queryClient.invalidateQueries({ queryKey: ['search'] });
        void queryClient.invalidateQueries({ queryKey: ['fees'] });
        void queryClient.invalidateQueries({ queryKey: queryKeys.myFees });
        void queryClient.invalidateQueries({ queryKey: ['logs', 'student-activity'] });
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.unreadNoticeCount });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      showToast(`${label} ${nextVal ? 'enabled' : 'disabled'}.`);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to update setting.', 'error');
    } finally {
      setUpdatingKey(null);
    }
  };

  const renderSection = (heading: string, IconHeader: typeof Users, items: ModuleCardConfig[], content?: ReactNode) => (
    <SettingsSection title={heading} icon={IconHeader}>
      <div className="space-y-3">
        {items.map((item) => {
          const Icon = item.icon;
          const unavailable = item.key === 'studentFeeEnabled' && !settings.feeManagementEnabled;
          const enabled = !unavailable && settings[item.key];
          return (
            <div
              key={item.key}
              className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <div
                    className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${item.iconBgClass}`}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-bold text-slate-900">{item.title}</p>
                      <Badge tone={enabled ? 'emerald' : 'slate'}>
                        {enabled ? (item.enabledText ?? 'Enabled') : (item.disabledText ?? 'Disabled')}
                      </Badge>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-500">
                      {unavailable ? 'Turn on Fee Management to allow student fee access.' : item.description}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  aria-label={`Toggle ${item.title}`}
                  disabled={updatingKey !== null || unavailable}
                  onClick={() => void handleToggle(item.key, !enabled, item.title)}
                  className={`relative mt-0.5 inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-teal-500 focus:ring-offset-2 disabled:opacity-50 ${
                    enabled ? 'bg-teal-700' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                      enabled ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {enabled && item.managePath && item.manageLabel && (
                <div className="border-t border-slate-100 pt-2.5">
                  <button
                    type="button"
                    onClick={() => navigate(item.managePath!)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline"
                  >
                    <span>{item.manageLabel}</span>
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          );
        })}
        {content}
      </div>
    </SettingsSection>
  );

  return (
    <AppShell
      title="Portal Settings"
      subtitle="Manage portal modules, semester subjects, fees, and teacher roles"
      showBack
      backTo="/admin"
    >
      <div className="space-y-3">
        {modulesQuery.isLoading ? (
          <LoadingSkeleton rows={4} />
        ) : modulesQuery.isError ? (
          <ErrorBanner
            message={
              modulesQuery.error instanceof ApiError
                ? modulesQuery.error.message
                : 'Failed to load portal settings.'
            }
            onRetry={() => void modulesQuery.refetch()}
          />
        ) : (
          <>
            {renderSection('Teacher / Faculty Modules', Users, TEACHER_MODULES)}
            {renderSection('Student Portal Modules', GraduationCap, STUDENT_MODULES)}
            {renderSection('Account Security Settings', ShieldCheck, ACCOUNT_MODULES)}
          </>
        )}

        {modulesQuery.data && renderSection('Fee Settings (College & Hostel)', IndianRupee, FEE_MODULES,
          settings.feeManagementEnabled && <FeeSettingsCard />)}

        <SettingsSection title="BSc Nursing Semester Subject Settings" icon={BookOpen}>
          <CurriculumSettingsCard />
        </SettingsSection>

        <SettingsSection title="Teacher Role Settings" icon={Tags}>
          <TeacherRolesCard />
        </SettingsSection>
      </div>
    </AppShell>
  );
}
