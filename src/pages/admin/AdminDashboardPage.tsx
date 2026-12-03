import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CalendarOff,
  Clock,
  FileSpreadsheet,
  GraduationCap,
  KeyRound,
  Lock,
  MapPin,
  Plus,
  ShieldAlert,
  Upload,
  Users,
} from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys, useModuleSettings } from '../../api/hooks';
import { CollegeBanner } from '../../components/common/CollegeBanner';
import { GlobalSearchBar } from '../../components/common/GlobalSearchBar';
import { UploadWizardModal } from '../../components/common/UploadWizardModal';
import { AppShell } from '../../components/layout/AppShell';
import { LatestNoticesWidget, NoticeBellButton } from '../../components/notices/LatestNoticesWidget';
import { StudentFormModal } from '../../components/students/StudentFormModal';
import { TeacherFormModal } from '../../components/teachers/TeacherFormModal';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { ErrorBanner, LoadingSkeleton } from '../../components/ui/States';
import { useToast } from '../../context/ToastContext';
import { formatISTShort } from '../../utils/date';

export function AdminDashboardPage() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const [addStudentOpen, setAddStudentOpen] = useState(false);
  const [addTeacherOpen, setAddTeacherOpen] = useState(false);
  const [uploadMarksOpen, setUploadMarksOpen] = useState(false);
  const [noticesOpen, setNoticesOpen] = useState(false);
  const [togglingModule, setTogglingModule] = useState<string | null>(null);

  const modulesQuery = useModuleSettings();
  const attendanceEnabled = modulesQuery.data?.attendanceEnabled ?? true;
  const leaveEnabled = modulesQuery.data?.leaveEnabled ?? true;

  const statsQuery = useQuery({
    queryKey: queryKeys.adminStats,
    queryFn: () => api.getAdminStats(),
  });

  const recentUploadsQuery = useQuery({
    queryKey: queryKeys.uploadLogs({ recent: true }),
    queryFn: () => api.getUploadLogs(),
  });

  const pendingLeavesQuery = useQuery({
    queryKey: queryKeys.adminLeaves('PENDING'),
    queryFn: () => api.getAdminLeaves('PENDING'),
    enabled: leaveEnabled,
  });

  const handleToggleModule = async (
    key: 'attendanceEnabled' | 'leaveEnabled',
    nextVal: boolean
  ) => {
    setTogglingModule(key);
    try {
      await api.updateModuleSettings({ [key]: nextVal });
      void queryClient.invalidateQueries({ queryKey: queryKeys.moduleSettings });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      showToast(
        `${key === 'attendanceEnabled' ? 'Teacher Attendance' : 'Teacher Leave'} module ${
          nextVal ? 'enabled' : 'disabled'
        }.`
      );
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to update module.', 'error');
    } finally {
      setTogglingModule(null);
    }
  };

  const stats = statsQuery.data;
  const recentUploads = (recentUploadsQuery.data ?? []).slice(0, 5);
  const pendingLeavesCount = leaveEnabled ? (pendingLeavesQuery.data?.length ?? 0) : 0;

  return (
    <AppShell
      title="Admin Dashboard"
      subtitle="BSc Nursing · 1st Year POC"
      headerRight={
        <NoticeBellButton open={noticesOpen} onToggle={() => setNoticesOpen((v) => !v)} />
      }
    >
      <div className="space-y-5">
        {noticesOpen && <LatestNoticesWidget onClose={() => setNoticesOpen(false)} />}

        <CollegeBanner compact />

        {/* Global Search */}
        <GlobalSearchBar />

        {/* Pending Teacher Leaves Alert Chip */}
        {leaveEnabled && pendingLeavesCount > 0 && (
          <button
            type="button"
            onClick={() => navigate('/admin/leaves')}
            className="flex min-h-[48px] w-full items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-left transition-colors hover:bg-amber-100"
          >
            <div className="flex items-center gap-2.5 text-amber-900">
              <CalendarOff className="h-5 w-5 shrink-0" />
              <span className="text-sm font-semibold">
                {pendingLeavesCount} pending teacher leave request
                {pendingLeavesCount === 1 ? '' : 's'} awaiting approval
              </span>
            </div>
            <span className="shrink-0 text-xs font-bold text-amber-800 underline">Review</span>
          </button>
        )}

        {/* Locked Accounts Alert Chip */}
        {stats && stats.lockedCount > 0 && (
          <button
            type="button"
            onClick={() => navigate('/admin/locked')}
            className="flex min-h-[48px] w-full items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-left transition-colors hover:bg-rose-100"
          >
            <div className="flex items-center gap-2.5 text-rose-800">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <span className="text-sm font-semibold">
                {stats.lockedCount} locked account{stats.lockedCount === 1 ? '' : 's'} require admin unlock
              </span>
            </div>
            <span className="shrink-0 text-xs font-bold text-rose-700 underline">Review</span>
          </button>
        )}

        {/* Quick Actions */}
        <section className="space-y-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Quick Actions
          </h2>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            <Button
              variant="primary"
              fullWidth
              leftIcon={<Plus className="h-4 w-4" />}
              onClick={() => setAddStudentOpen(true)}
            >
              Add Student
            </Button>
            <Button
              variant="outline"
              fullWidth
              leftIcon={<Plus className="h-4 w-4" />}
              onClick={() => setAddTeacherOpen(true)}
            >
              Add Teacher
            </Button>
            <Button
              variant="outline"
              fullWidth
              leftIcon={<Upload className="h-4 w-4" />}
              onClick={() => setUploadMarksOpen(true)}
            >
              Upload Marks
            </Button>
            {attendanceEnabled && (
              <Button
                variant="outline"
                fullWidth
                leftIcon={<MapPin className="h-4 w-4" />}
                onClick={() => navigate('/admin/attendance')}
              >
                Teacher Attendance
              </Button>
            )}
            {leaveEnabled && (
              <Button
                variant="outline"
                fullWidth
                leftIcon={<CalendarOff className="h-4 w-4" />}
                onClick={() => navigate('/admin/leaves')}
              >
                Teacher Leaves
              </Button>
            )}
          </div>
        </section>

        {/* Faculty Module Controls (Enable / Disable Attendance & Leave) */}
        <section className="space-y-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Faculty Module Controls
          </h2>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                  <MapPin className="h-4.5 w-4.5" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-slate-900">Teacher Attendance</p>
                  <p className="truncate text-[11px] text-slate-500">
                    {attendanceEnabled ? 'Enabled (Geo-fence & WFH)' : 'Disabled for teachers'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={attendanceEnabled}
                aria-label="Toggle Teacher Attendance module"
                disabled={togglingModule === 'attendanceEnabled'}
                onClick={() => void handleToggleModule('attendanceEnabled', !attendanceEnabled)}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                  attendanceEnabled ? 'bg-teal-700' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white transition-transform ${
                    attendanceEnabled ? 'translate-x-5.5' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                  <CalendarOff className="h-4.5 w-4.5" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-slate-900">Teacher Leave</p>
                  <p className="truncate text-[11px] text-slate-500">
                    {leaveEnabled ? 'Enabled (Apply & approve)' : 'Disabled for teachers'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={leaveEnabled}
                aria-label="Toggle Teacher Leave module"
                disabled={togglingModule === 'leaveEnabled'}
                onClick={() => void handleToggleModule('leaveEnabled', !leaveEnabled)}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                  leaveEnabled ? 'bg-teal-700' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white transition-transform ${
                    leaveEnabled ? 'translate-x-5.5' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>
        </section>

        {/* Stat Cards (Section 5.8) */}
        <section className="space-y-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            College Overview
          </h2>

          {statsQuery.isLoading ? (
            <LoadingSkeleton rows={2} />
          ) : statsQuery.isError ? (
            <ErrorBanner
              message={
                statsQuery.error instanceof ApiError
                  ? statsQuery.error.message
                  : 'Failed to load dashboard stats.'
              }
              onRetry={() => void statsQuery.refetch()}
            />
          ) : stats ? (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
              <StatCard
                label="Total Students"
                value={String(stats.totalStudents)}
                icon={<GraduationCap className="h-5 w-5 text-teal-700" />}
                onClick={() => navigate('/students')}
              />
              <StatCard
                label="Total Teachers"
                value={String(stats.totalTeachers)}
                icon={<Users className="h-5 w-5 text-teal-700" />}
                onClick={() => navigate('/admin/teachers')}
              />
              <StatCard
                label="Pending PIN Set"
                value={String(stats.pendingPinCount)}
                icon={<KeyRound className="h-5 w-5 text-amber-600" />}
                tone="amber"
              />
              <StatCard
                label="Locked Accounts"
                value={String(stats.lockedCount)}
                icon={<Lock className="h-5 w-5 text-rose-600" />}
                tone={stats.lockedCount > 0 ? 'rose' : 'default'}
                onClick={() => navigate('/admin/locked')}
              />
              <StatCard
                label="Failed Logins (24h)"
                value={String(stats.failedLogins24h)}
                icon={<ShieldAlert className="h-5 w-5 text-slate-600" />}
                onClick={() => navigate('/admin/logs?tab=logins')}
              />
              <StatCard
                label="Last Marks Upload"
                value={stats.lastMarksUploadAt ? formatISTShort(stats.lastMarksUploadAt) : 'None yet'}
                icon={<Clock className="h-5 w-5 text-teal-700" />}
                compactText
                onClick={() => navigate('/admin/logs?tab=uploads')}
              />
            </div>
          ) : null}
        </section>

        {/* Recent Uploads */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Recent Uploads
            </h2>
            <button
              type="button"
              onClick={() => navigate('/admin/logs?tab=uploads')}
              className="text-xs font-semibold text-teal-700 hover:underline"
            >
              View all logs
            </button>
          </div>

          {recentUploadsQuery.isLoading ? (
            <LoadingSkeleton rows={2} />
          ) : recentUploads.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 text-center text-sm text-slate-500">
              No bulk uploads recorded yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
              {recentUploads.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => navigate('/admin/logs?tab=uploads')}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-slate-50"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                      <FileSpreadsheet className="h-4.5 w-4.5" />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">{u.fileName}</p>
                      <p className="truncate text-xs text-slate-500">
                        {u.uploadedByName} · {formatISTShort(u.uploadedAt)}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <Badge tone="teal">{u.uploadType}</Badge>
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      +{u.rowsAdded} / ~{u.rowsUpdated} / !{u.rowsFailed}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      <StudentFormModal open={addStudentOpen} onClose={() => setAddStudentOpen(false)} />
      <TeacherFormModal open={addTeacherOpen} onClose={() => setAddTeacherOpen(false)} />
      <UploadWizardModal open={uploadMarksOpen} onClose={() => setUploadMarksOpen(false)} type="MARKS" />
    </AppShell>
  );
}

function StatCard({
  label,
  value,
  icon,
  tone = 'default',
  compactText = false,
  onClick,
}: {
  label: string;
  value: string;
  icon: React.ReactNode;
  tone?: 'default' | 'amber' | 'rose';
  compactText?: boolean;
  onClick?: () => void;
}) {
  const borderClass =
    tone === 'rose'
      ? 'border-rose-200 bg-rose-50/40'
      : tone === 'amber'
        ? 'border-amber-200 bg-amber-50/30'
        : 'border-slate-200 bg-white';

  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`flex flex-col justify-between rounded-2xl border p-4 text-left transition-shadow ${borderClass} ${
        onClick ? 'hover:shadow-sm active:bg-slate-50' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-500">{label}</span>
        {icon}
      </div>
      <p
        className={`mt-2 font-bold text-slate-900 tabular-nums ${
          compactText ? 'text-sm leading-snug' : 'text-2xl'
        }`}
      >
        {value}
      </p>
    </Tag>
  );
}
