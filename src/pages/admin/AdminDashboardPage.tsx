import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarOff,
  Clock,
  ChevronDown,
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
import { formatINR, formatISTShort } from '../../utils/date';
import { FEE_ACCOUNTS, FEE_ACCOUNT_LABELS, type FeeAccount } from '../../../shared/feePassbook';

export function AdminDashboardPage() {
  const navigate = useNavigate();
  const [noticesOpen, setNoticesOpen] = useState(false);
  const [feeGraphsOpen, setFeeGraphsOpen] = useState(false);
  const [feeOverviewOpen, setFeeOverviewOpen] = useState(true);
  const [collegeOverviewOpen, setCollegeOverviewOpen] = useState(true);

  const modulesQuery = useModuleSettings();
  // Do not briefly show teacher actions before portal feature settings load.
  const attendanceEnabled = modulesQuery.data?.attendanceEnabled === true;
  const leaveEnabled = modulesQuery.data?.leaveEnabled === true;
  const notificationsEnabled = isNotificationsEnabledForRole(modulesQuery.data, 'ADMIN');
  const feeManagementEnabled = modulesQuery.data?.feeManagementEnabled === true;
  const statsQuery = useQuery({
    queryKey: queryKeys.adminStats,
    queryFn: () => api.getAdminStats(),
  });

  const pendingLeavesQuery = useQuery({
    queryKey: queryKeys.adminLeaves('PENDING'),
    queryFn: () => api.getAdminLeaves('PENDING'),
    enabled: leaveEnabled,
  });

  const feeOverview = useQuery({
    queryKey: ['fees', 'passbook-overview'],
    queryFn: () => api.getPassbookOverview(),
    enabled: feeManagementEnabled,
  });

  const stats = statsQuery.data;
  const pendingLeavesCount = leaveEnabled ? (pendingLeavesQuery.data?.length ?? 0) : 0;
  const enabledSemesters = modulesQuery.data?.activeSemesters ?? [];
  const feeSemesters = (feeOverview.data?.semesters ?? [])
    .filter(({ semester }) => enabledSemesters.includes(semester));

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
            <div className="flex items-center justify-between gap-2">
              <button type="button" aria-expanded={feeOverviewOpen} onClick={() => setFeeOverviewOpen((open) => !open)}
                className="flex min-h-9 min-w-0 items-center gap-2 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${feeOverviewOpen ? 'rotate-0' : '-rotate-90'}`} />
                <span>Fee Overview</span>
              </button>
              {feeOverviewOpen && <button type="button" aria-expanded={feeGraphsOpen} onClick={() => setFeeGraphsOpen((open) => !open)}
                className="min-h-8 shrink-0 rounded-lg border border-teal-200 bg-white px-2.5 text-xs font-semibold text-teal-800 hover:bg-teal-50 sm:min-h-10 sm:rounded-xl sm:px-3 sm:text-sm">
                {feeGraphsOpen ? 'Hide graph' : 'Show graph'}
              </button>}
            </div>
            {feeOverviewOpen && (<>
            {feeOverview.isPending || modulesQuery.isPending ? <LoadingSkeleton rows={2} /> : feeOverview.data && modulesQuery.data && (
              <div className="space-y-2">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {FEE_ACCOUNTS.map((account) => {
                    const total = feeSemesters.reduce((sum, semester) => ({
                      received: sum.received + semester.accounts[account].received,
                      due: sum.due + semester.accounts[account].due,
                    }), { received: 0, due: 0 });
                    return <FeeStatCard key={account} label={FEE_ACCOUNT_LABELS[account]}
                      value={formatINR(total.received)} secondary={`Pending ${formatINR(total.due)}`}
                      compactOnMobile detailsTo="/admin/fees?view=passbook" />;
                  })}
                </div>
                {feeGraphsOpen && <div className="grid grid-cols-1 gap-2 rounded-2xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-3 sm:p-4">
                  {FEE_ACCOUNTS.map((account) => {
                    const totals = feeSemesters.reduce((sum, semester) => ({
                      received: sum.received + semester.accounts[account].received,
                      due: sum.due + semester.accounts[account].due,
                    }), { received: 0, due: 0 });
                    return <FeeBarChart key={account} title={FEE_ACCOUNT_LABELS[account]} values={totals} />;
                  })}
                </div>}
                <div className="space-y-2">
                  {feeSemesters.map(({ semester, accounts }) => {
                    const hasData = FEE_ACCOUNTS.some((account) => accounts[account].received || accounts[account].due);
                    return <details key={semester} className="group rounded-2xl border border-slate-200 bg-white">
                      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-semibold text-slate-800">
                        <span>Semester {semester}{!hasData && <span className="ml-2 text-xs font-normal text-slate-400">No fee activity</span>}</span>
                        <span className="text-xs font-medium text-teal-700 group-open:hidden">View</span>
                        <span className="hidden text-xs font-medium text-teal-700 group-open:inline">Hide</span>
                      </summary>
                      <div className="divide-y divide-slate-100 border-t border-slate-100 px-4">
                        {FEE_ACCOUNTS.map((account) => <FeeAccountRow key={account} account={account} values={accounts[account]} />)}
                      </div>
                      {feeGraphsOpen && <div className="grid grid-cols-1 gap-2 border-t border-slate-100 bg-slate-50 p-3 sm:grid-cols-3 sm:p-4">
                        {FEE_ACCOUNTS.map((account) => <FeeBarChart key={account} title={FEE_ACCOUNT_LABELS[account]} values={accounts[account]} />)}
                      </div>}
                    </details>;
                  })}
                  {feeSemesters.length === 0 && <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">No semesters are currently enabled.</p>}
                </div>
              </div>
            )}
            {modulesQuery.isError && <ErrorBanner message="Could not load enabled semesters."
              onRetry={() => void modulesQuery.refetch()} />}
            {feeOverview.isError && <ErrorBanner message="Could not load fee totals."
              onRetry={() => void feeOverview.refetch()} />}
            </>)}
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
          <button type="button" aria-expanded={collegeOverviewOpen} onClick={() => setCollegeOverviewOpen((open) => !open)}
            className="flex min-h-9 items-center gap-2 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
            <ChevronDown className={`h-4 w-4 transition-transform ${collegeOverviewOpen ? 'rotate-0' : '-rotate-90'}`} />
            <span>College Overview</span>
          </button>

          {collegeOverviewOpen && (statsQuery.isLoading ? (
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
          ) : null)}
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
  secondary,
  className = '',
}: {
  label: string;
  value: string | null;
  detailsTo: string;
  tone?: 'default' | 'amber';
  compactOnMobile?: boolean;
  secondary?: string;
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
            <span className="min-w-0">
              <span className={`block font-bold text-slate-900 tabular-nums ${compactOnMobile ? 'text-sm max-sm:break-all sm:text-2xl' : 'text-2xl'}`}>{value}</span>
              {secondary && <span className="mt-1 block text-[11px] font-medium text-amber-700 sm:text-xs">{secondary}</span>}
            </span>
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

function FeeAccountRow({ account, values }: { account: FeeAccount; values: { due: number; received: number } }) {
  return <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5 text-xs sm:text-sm">
    <span className="min-w-0 font-medium text-slate-700">{FEE_ACCOUNT_LABELS[account]}</span>
    <span className="flex gap-3 tabular-nums">
      <span className="text-emerald-700">Collected {formatINR(values.received)}</span>
      <span className="text-amber-700">Pending {formatINR(values.due)}</span>
    </span>
  </div>;
}

function FeeBarChart({ title, values }: { title: string; values: { due: number; received: number } }) {
  const max = Math.max(values.received, values.due, 1);
  const bars = [
    { label: 'Collected', value: values.received, color: 'bg-emerald-500' },
    { label: 'Pending', value: values.due, color: 'bg-amber-500' },
  ];
  return <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-3">
    <h3 className="mb-3 text-xs font-semibold text-slate-800">{title}</h3>
    <div className="space-y-2.5">
      {bars.map((bar) => <div key={bar.label}>
        <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
          <span className="text-slate-600">{bar.label}</span>
          <span className="font-semibold tabular-nums text-slate-800">{formatINR(bar.value)}</span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-slate-100" role="img" aria-label={`${bar.label}: ${formatINR(bar.value)}`}>
          <div className={`h-full rounded-full ${bar.color}`} style={{ width: `${bar.value ? Math.max(2, (bar.value / max) * 100) : 0}%` }} />
        </div>
      </div>)}
    </div>
  </div>;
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
