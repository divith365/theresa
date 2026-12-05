import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarOff,
  Clock,
  Eye,
  EyeOff,
  GraduationCap,
  KeyRound,
  Lock,
  MapPin,
  Settings,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { isNotificationsEnabledForRole, queryKeys, useModuleSettings } from '../../api/hooks';
import { CollegeBanner } from '../../components/common/CollegeBanner';
import { GlobalSearchBar } from '../../components/common/GlobalSearchBar';
import { AppShell } from '../../components/layout/AppShell';
import { LatestNoticesWidget, NoticeBellButton } from '../../components/notices/LatestNoticesWidget';
import { Button } from '../../components/ui/Button';
import { ErrorBanner, LoadingSkeleton } from '../../components/ui/States';
import { formatINR, formatISTShort, formatMonthYYYYMM, getISTDateKey } from '../../utils/date';

export function AdminDashboardPage() {
  const navigate = useNavigate();
  const [noticesOpen, setNoticesOpen] = useState(false);

  const modulesQuery = useModuleSettings();
  const attendanceEnabled = modulesQuery.data?.attendanceEnabled ?? true;
  const leaveEnabled = modulesQuery.data?.leaveEnabled ?? true;
  const notificationsEnabled = isNotificationsEnabledForRole(modulesQuery.data, 'ADMIN');
  const feeManagementEnabled = modulesQuery.data?.feeManagementEnabled === true;
  const hostelMonth = getISTDateKey(new Date().toISOString()).slice(0, 7);
  const [hostelYear, hostelMonthNumber] = hostelMonth.split('-').map(Number);
  const hostelStart = `${hostelMonth}-01`;
  const hostelEnd = `${hostelMonth}-${new Date(Date.UTC(hostelYear, hostelMonthNumber, 0)).getUTCDate()}`;

  const statsQuery = useQuery({
    queryKey: queryKeys.adminStats,
    queryFn: () => api.getAdminStats(),
  });

  const pendingLeavesQuery = useQuery({
    queryKey: queryKeys.adminLeaves('PENDING'),
    queryFn: () => api.getAdminLeaves('PENDING'),
    enabled: leaveEnabled,
  });

  const collegeFees = useQuery({
    queryKey: queryKeys.adminFeeSummary('COLLEGE'),
    queryFn: () => api.getAdminFeeSummary({ feeType: 'COLLEGE' }),
    enabled: feeManagementEnabled,
  });
  const hostelFees = useQuery({
    queryKey: queryKeys.adminFeeSummary('HOSTEL', hostelMonth),
    queryFn: () => api.getAdminFeeSummary({ feeType: 'HOSTEL', startDate: hostelStart, endDate: hostelEnd }),
    enabled: feeManagementEnabled,
  });

  const stats = statsQuery.data;
  const pendingLeavesCount = leaveEnabled ? (pendingLeavesQuery.data?.length ?? 0) : 0;

  return (
    <AppShell
      title="Admin Dashboard"
      subtitle="BSc Nursing"
      headerRight={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/admin/settings')}
            aria-label="Portal Settings"
            title="Portal Settings"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50"
          >
            <Settings className="h-5 w-5" />
          </button>
          {notificationsEnabled && (
            <NoticeBellButton open={noticesOpen} onToggle={() => setNoticesOpen((v) => !v)} />
          )}
        </div>
      }
    >
      <div className="space-y-5">
        {notificationsEnabled && noticesOpen && (
          <LatestNoticesWidget onClose={() => setNoticesOpen(false)} />
        )}

        <CollegeBanner compact />

        {/* Global Search */}
        <GlobalSearchBar />

        {feeManagementEnabled && (
          <section className="space-y-2" aria-label="Fee overview">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Fee Overview</h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3">
              <FeeStatCard label="College Fee Collected"
                value={collegeFees.data ? formatINR(collegeFees.data.totalReceivedAmount) : null}
                compactOnMobile
                detailsTo="/admin/fees?feeType=COLLEGE&status=RECEIVED" />
              <FeeStatCard label="College Fee Pending"
                value={collegeFees.data ? formatINR(collegeFees.data.totalPendingBalance) : null}
                tone="amber"
                compactOnMobile
                detailsTo="/admin/fees?feeType=COLLEGE&view=balances" />
              <FeeStatCard label={`Hostel Fee Collected · ${formatMonthYYYYMM(hostelMonth)}`}
                value={hostelFees.data ? formatINR(hostelFees.data.totalReceivedAmount) : null}
                className="col-span-2 sm:col-span-1"
                detailsTo={`/admin/fees?feeType=HOSTEL&status=RECEIVED&startDate=${hostelStart}&endDate=${hostelEnd}`} />
            </div>
            {(collegeFees.isError || hostelFees.isError) && <ErrorBanner message="Could not load fee totals."
              onRetry={() => { void collegeFees.refetch(); void hostelFees.refetch(); }} />}
          </section>
        )}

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
        {(attendanceEnabled || leaveEnabled) && (
          <section className="space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Quick Actions
            </h2>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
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
        )}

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
      </div>
    </AppShell>
  );
}

function FeeStatCard({
  label,
  value,
  detailsTo,
  tone = 'default',
  compactOnMobile = false,
  className = '',
}: {
  label: string;
  value: string | null;
  detailsTo: string;
  tone?: 'default' | 'amber';
  compactOnMobile?: boolean;
  className?: string;
}) {
  const [revealed, setRevealed] = useState(false);
  const showValue = revealed && value !== null;

  useEffect(() => {
    if (!revealed) return;
    function hideWhenAway() {
      if (document.hidden) setRevealed(false);
    }
    document.addEventListener('visibilitychange', hideWhenAway);
    return () => document.removeEventListener('visibilitychange', hideWhenAway);
  }, [revealed]);

  return (
    <div className={`flex min-w-0 flex-col justify-between rounded-2xl border ${
      tone === 'amber' ? 'border-amber-200 bg-amber-50/30' : 'border-slate-200 bg-white'
    } ${compactOnMobile ? 'p-2.5 sm:p-4' : 'p-4'} ${className}`}>
      <div className="flex items-center justify-between gap-1.5">
        <span className={`font-medium text-slate-600 ${compactOnMobile ? 'text-[10px] sm:text-xs' : 'text-xs'}`}>{label}</span>
        <Link to={detailsTo} aria-label={`Open fee records for ${label}`} title="Open fee records"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-teal-700 hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-teal-700">
          <ArrowUpRight aria-hidden="true" className="h-4 w-4" />
        </Link>
      </div>
      <button type="button" disabled={value === null} onClick={() => setRevealed((previous) => !previous)}
        aria-label={showValue ? `Hide ${label}: ${value}` : `Show ${label} amount`}
        className="mt-1 inline-flex min-h-9 min-w-0 items-center gap-1.5 self-start rounded-lg text-left focus-visible:outline-2 focus-visible:outline-teal-700 disabled:opacity-50">
        {showValue ? (
          <>
            <span className={`min-w-0 font-bold text-slate-900 tabular-nums ${compactOnMobile ? 'text-sm max-sm:break-all sm:text-2xl' : 'text-2xl'}`}>{value}</span>
            <EyeOff aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-500" />
          </>
        ) : (
          <>
            <Eye aria-hidden="true" className="h-4 w-4 shrink-0 text-teal-700" />
            <span className="text-xs font-semibold text-teal-700">Show amount</span>
          </>
        )}
      </button>
    </div>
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
  const valueClass = compactText ? 'text-sm leading-snug' : 'text-2xl';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`flex min-w-0 flex-col justify-between rounded-2xl border p-4 text-left transition-shadow ${borderClass} ${
        onClick ? 'hover:shadow-sm active:bg-slate-50' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-500">{label}</span>
        {icon}
      </div>
      <p className={`mt-2 font-bold text-slate-900 tabular-nums ${valueClass}`}>
        {value}
      </p>
    </Tag>
  );
}
