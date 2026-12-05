import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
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
  Lock,
  LockOpen,
  MapPin,
  Save,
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
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/Modal';
import { ErrorBanner, LoadingSkeleton } from '../../components/ui/States';
import { useToast } from '../../context/ToastContext';
import type { ModuleSettings } from '../../types';
import type { ModuleFeatureKey } from '../../types';
import { useAuth } from '../../context/AuthContext';

type ToggleKey = ModuleFeatureKey;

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

const ACADEMIC_MODULES: ModuleCardConfig[] = [{
  key: 'marksEnabled',
  title: 'Marks & Results',
  description: 'Marks entry for admins and teachers, and marks results for students.',
  icon: BookOpen,
  iconBgClass: 'bg-indigo-50 text-indigo-700',
}];

const FEATURE_LABELS: Array<{ key: ModuleFeatureKey; label: string }> = [
  { key: 'attendanceEnabled', label: 'Teacher Attendance' },
  { key: 'leaveEnabled', label: 'Teacher Leave & Holidays' },
  { key: 'allowWfh', label: 'Work From Home' },
  { key: 'teacherNotificationsEnabled', label: 'Teacher Notices' },
  { key: 'studentAttendanceEnabled', label: 'Student Attendance' },
  { key: 'feeManagementEnabled', label: 'Fee Management' },
  { key: 'studentFeeEnabled', label: 'Student Fee & Payments' },
  { key: 'studentNotificationsEnabled', label: 'Student Notices' },
  { key: 'accountLockControlsEnabled', label: 'Manual Account Lock Controls' },
  { key: 'marksEnabled', label: 'Marks & Results' },
];

function SettingsSection({ title, icon: Icon, children, headerControl }: {
  title: string;
  icon: typeof Users;
  children: ReactNode;
  headerControl?: ReactNode;
}) {
  return (
    <details className="group rounded-2xl border border-slate-200 bg-white">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2.5 rounded-2xl px-4 py-3 text-sm font-semibold text-slate-900 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 [&::-webkit-details-marker]:hidden">
        <Icon aria-hidden="true" className="h-4 w-4 shrink-0 text-teal-700" />
        <span className="flex-1">{title}</span>
        {headerControl}
        <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-500 transition-transform group-open:rotate-180" />
      </summary>
      <div className="border-t border-slate-100 p-3 sm:p-4">{children}</div>
    </details>
  );
}

function SuperAdminAccountPanel() {
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [selected, setSelected] = useState<{ userId: string; phone: string; action: 'LOCK' | 'UNLOCK' } | null>(null);
  const [busy, setBusy] = useState(false);
  const query = useQuery({
    queryKey: ['superadmin', 'adminAccounts'],
    queryFn: () => api.getSuperAdminAccounts(),
  });

  const savePhone = async (userId: string, currentPhone: string) => {
    const phone = (drafts[userId] ?? currentPhone).replace(/\D/g, '');
    setSavingId(userId);
    try {
      await api.updateCollegeAdminPhone(userId, phone);
      setDrafts((current) => ({ ...current, [userId]: phone }));
      void queryClient.invalidateQueries({ queryKey: ['superadmin', 'adminAccounts'] });
      showToast('College Admin phone number updated.');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Could not update phone number.', 'error');
    } finally { setSavingId(null); }
  };

  const confirmAccountAction = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      if (selected.action === 'LOCK') await api.lockUser(selected.userId);
      else await api.unlockUser(selected.userId);
      void queryClient.invalidateQueries({ queryKey: ['superadmin', 'adminAccounts'] });
      showToast(`College Admin account ${selected.action === 'LOCK' ? 'locked' : 'unlocked'}.`);
      setSelected(null);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Account action failed.', 'error');
    } finally { setBusy(false); }
  };

  return <div className="mt-4 border-t border-slate-200 pt-4">
    <h3 className="text-sm font-bold text-slate-900">College Admin accounts</h3>
    <p className="mt-1 text-xs text-slate-500">Set the College Admin login phone, review failed attempts, and lock or unlock the account.</p>
    {query.isLoading ? <LoadingSkeleton rows={1} /> : query.isError ? <ErrorBanner message="Could not load College Admin accounts." onRetry={() => void query.refetch()} /> : !query.data?.length ? <p className="mt-3 rounded-xl bg-slate-50 p-3 text-sm text-slate-600">No separate College Admin account exists yet.</p> :
      <div className="mt-3 space-y-3">{query.data.map((account) => (
        <div key={account.userId} className="rounded-xl border border-slate-200 p-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <Badge tone={account.status === 'LOCKED' ? 'rose' : 'slate'}>{account.status.replace('_', ' ')}</Badge>
            <span className="text-xs text-slate-600">Failed PIN attempts: {account.failedAttempts}</span>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              aria-label="College Admin phone number"
              inputMode="numeric"
              maxLength={10}
              value={drafts[account.userId] ?? account.phone}
              onChange={(event) => setDrafts((current) => ({ ...current, [account.userId]: event.target.value.replace(/\D/g, '') }))}
              className="min-h-10 min-w-0 flex-1 rounded-lg border border-slate-300 px-3 text-sm tabular-nums"
            />
            <Button size="sm" variant="outline" loading={savingId === account.userId} leftIcon={<Save className="h-4 w-4" />} onClick={() => void savePhone(account.userId, account.phone)}>Save phone</Button>
            {account.status === 'LOCKED' ?
              <Button size="sm" leftIcon={<LockOpen className="h-4 w-4" />} onClick={() => setSelected({ userId: account.userId, phone: account.phone, action: 'UNLOCK' })}>Unlock</Button> :
              <Button size="sm" variant="outline" leftIcon={<Lock className="h-4 w-4" />} onClick={() => setSelected({ userId: account.userId, phone: account.phone, action: 'LOCK' })}>Lock</Button>}
          </div>
        </div>
      ))}</div>}
    <ConfirmDialog
      open={selected !== null}
      onClose={() => setSelected(null)}
      onConfirm={() => void confirmAccountAction()}
      loading={busy}
      variant={selected?.action === 'LOCK' ? 'danger' : 'primary'}
      title={`${selected?.action === 'LOCK' ? 'Lock' : 'Unlock'} College Admin account?`}
      description={selected?.action === 'LOCK' ? 'The College Admin will be unable to log in until Super Admin unlocks the account.' : 'This clears failed PIN attempts and restores the College Admin login.'}
      confirmLabel={selected?.action === 'LOCK' ? 'Lock account' : 'Unlock account'}
    />
  </div>;
}

export function AdminSettingsPage() {
  const navigate = useNavigate();
  const { session } = useAuth();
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
    marksEnabled: true,
    activeSemesters: [1, 2, 3, 4, 5, 6, 7, 8],
    featureEntitlements: {
      attendanceEnabled: true, leaveEnabled: true, allowWfh: true,
      teacherNotificationsEnabled: true, studentAttendanceEnabled: true,
      feeManagementEnabled: true, studentFeeEnabled: true, studentNotificationsEnabled: true,
      accountLockControlsEnabled: false, marksEnabled: true,
    },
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

  const handleGroupToggle = async (items: ModuleCardConfig[], nextVal: boolean, heading: string) => {
    const eligible = items.filter((item) => settings.featureEntitlements[item.key]);
    if (!session?.isSuperAdmin && eligible.length === 0) return;
    setUpdatingKey(items[0]?.key ?? null);
    try {
      let updated: ModuleSettings;
      if (session?.isSuperAdmin) {
        updated = await api.setFeatureEntitlements(items.map((item) => item.key), nextVal);
        showToast(`${heading} features ${nextVal ? 'made available to' : 'disabled for'} the College Admin.`);
      } else {
        const patch = Object.fromEntries(eligible.map((item) => [item.key, nextVal])) as Partial<ModuleSettings>;
        if (heading === 'Student Portal Modules' && !nextVal && settings.featureEntitlements.studentFeeEnabled) {
          patch.studentFeeEnabled = false;
        }
        updated = await api.updateModuleSettings(patch);
        showToast(`${heading} ${nextVal ? 'enabled' : 'disabled'}.`);
      }
      queryClient.setQueryData(queryKeys.moduleSettings, updated);
      void queryClient.invalidateQueries({ queryKey: queryKeys.moduleSettings });
      void queryClient.invalidateQueries({ queryKey: queryKeys.unreadNoticeCount });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : `Could not update ${heading}.`, 'error');
    } finally {
      setUpdatingKey(null);
    }
  };

  const renderSection = (heading: string, IconHeader: typeof Users, items: ModuleCardConfig[], content?: ReactNode) => {
    const licensedItems = items.filter((item) => settings.featureEntitlements[item.key]);
    const groupItems = session?.isSuperAdmin
      ? licensedItems
      : licensedItems.filter((item) => item.key !== 'studentFeeEnabled' || settings.feeManagementEnabled);
    const groupEnabled = session?.isSuperAdmin
      ? items.length > 0 && items.every((item) => settings.featureEntitlements[item.key])
      : groupItems.length > 0 && groupItems.every((item) => Boolean(settings[item.key]));
    const groupDisabled = updatingKey !== null || (!session?.isSuperAdmin && groupItems.length === 0);
    const headerControl = (
      <div className="flex shrink-0 items-center gap-1.5" onClick={(event) => event.stopPropagation()}>
      <span className="text-[10px] font-semibold text-slate-500 sm:text-xs">
        <span className="sm:hidden">All</span>
        <span className="hidden sm:inline">{session?.isSuperAdmin ? 'Allow all' : 'Enable all'}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={groupEnabled}
        aria-label={`${session?.isSuperAdmin ? 'Make' : 'Enable'} all ${heading} features ${groupEnabled ? 'off' : 'on'}`}
        title={session?.isSuperAdmin ? 'Grant or remove all features in this section' : 'Enable or disable all features available to this college'}
        disabled={groupDisabled}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void handleGroupToggle(items, !groupEnabled, heading);
        }}
        className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-teal-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${groupEnabled ? 'bg-teal-700' : 'bg-slate-300'}`}
      >
        <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${groupEnabled ? 'translate-x-6' : 'translate-x-1'}`} />
      </button>
      </div>
    );

    return (
    <SettingsSection title={heading} icon={IconHeader} headerControl={headerControl}>
      <div className="space-y-3">
        {items.map((item) => {
          const Icon = item.icon;
          const notEntitled = !settings.featureEntitlements[item.key];
          const unavailable = notEntitled || (item.key === 'studentFeeEnabled' && !settings.feeManagementEnabled);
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
                      {notEntitled ? 'Unavailable. Contact Super Admin to enable this feature.' : item.key === 'studentFeeEnabled' && !settings.feeManagementEnabled ? 'Turn on Fee Management to allow student fee access.' : item.description}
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
  };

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
            {renderSection('Academic Portal Modules', BookOpen, ACADEMIC_MODULES)}
            {session?.isSuperAdmin && <SettingsSection title="Super Admin · Feature Access" icon={ShieldCheck}>
              <div className="space-y-2">
                {FEATURE_LABELS.map(({ key, label }) => (
                  <label key={key} className="flex min-h-12 items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2">
                    <span className="text-sm font-medium text-slate-800">{label}</span>
                    <input
                      type="checkbox"
                      checked={settings.featureEntitlements[key]}
                      disabled={updatingKey !== null}
                      onChange={async (event) => {
                        setUpdatingKey(key);
                        try {
                          const updated = await api.setFeatureEntitlement(key, event.target.checked);
                          queryClient.setQueryData(queryKeys.moduleSettings, updated);
                          void queryClient.invalidateQueries({ queryKey: queryKeys.moduleSettings });
                          showToast(`${label} ${event.target.checked ? 'made available' : 'disabled for the college'}.`);
                        } catch (err) {
                          showToast(err instanceof ApiError ? err.message : 'Failed to update feature access.', 'error');
                        } finally { setUpdatingKey(null); }
                      }}
                      className="h-5 w-5 accent-teal-700"
                    />
                  </label>
                ))}
              </div>
              <SuperAdminAccountPanel />
            </SettingsSection>}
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
