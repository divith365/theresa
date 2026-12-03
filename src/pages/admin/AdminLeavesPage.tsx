import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck2, Check, Download, Edit3, ShieldAlert, Users, X } from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys, useModuleSettings } from '../../api/hooks';
import { AppShell } from '../../components/layout/AppShell';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/ui/States';
import { useToast } from '../../context/ToastContext';
import type { AdminLeaveRecord, LeaveStatus, TeacherLeaveAllocation } from '../../types';
import { formatISTShort } from '../../utils/date';
import { exportAdminLeavesToExcel } from '../../utils/excel';

type PageTab = 'requests' | 'allocations';

function LeaveStatusBadge({ status }: { status: LeaveStatus }) {
  if (status === 'APPROVED') return <Badge tone="emerald">Approved</Badge>;
  if (status === 'PENDING') return <Badge tone="amber">Pending</Badge>;
  if (status === 'DECLINED') return <Badge tone="rose">Declined</Badge>;
  return <Badge tone="slate">Cancelled</Badge>;
}

export function AdminLeavesPage() {
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<PageTab>('requests');
  const [statusFilter, setStatusFilter] = useState<string>('PENDING');

  // Review modal state
  const [reviewTarget, setReviewTarget] = useState<{
    leave: AdminLeaveRecord;
    action: 'approve' | 'decline' | 'cancel';
  } | null>(null);
  const [reviewReason, setReviewReason] = useState('');
  const [reviewing, setReviewing] = useState(false);

  // Allocation modal state
  const [allocTarget, setAllocTarget] = useState<TeacherLeaveAllocation | null>(null);
  const [allocDays, setAllocDays] = useState('');
  const [savingAlloc, setSavingAlloc] = useState(false);

  const modulesQuery = useModuleSettings();
  const leaveEnabled = modulesQuery.data?.leaveEnabled ?? true;
  const [enablingModule, setEnablingModule] = useState(false);
  const [exporting, setExporting] = useState(false);

  const todayQuery = useQuery({
    queryKey: queryKeys.todayLeaves,
    queryFn: () => api.getTodayLeaves(),
  });

  const requestsQuery = useQuery({
    queryKey: queryKeys.adminLeaves(statusFilter),
    queryFn: () => api.getAdminLeaves(statusFilter),
  });

  const allocationsQuery = useQuery({
    queryKey: queryKeys.adminLeaveAllocations,
    queryFn: () => api.getAdminLeaveAllocations(),
  });

  const handleExportLeaves = async () => {
    setExporting(true);
    try {
      const [allRequests, allAllocs] = await Promise.all([
        api.getAdminLeaves('ALL'),
        api.getAdminLeaveAllocations(),
      ]);
      await exportAdminLeavesToExcel(allRequests, allAllocs);
      showToast('Exported leave requests and balances to .xlsx.');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Export failed.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const handleEnableLeaveModule = async () => {
    setEnablingModule(true);
    try {
      await api.updateModuleSettings({ leaveEnabled: true });
      void queryClient.invalidateQueries({ queryKey: queryKeys.moduleSettings });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      showToast('Teacher leave module enabled.');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to enable module.', 'error');
    } finally {
      setEnablingModule(false);
    }
  };

  const openReview = (leave: AdminLeaveRecord, action: 'approve' | 'decline' | 'cancel') => {
    setReviewTarget({ leave, action });
    setReviewReason('');
  };

  const handleReviewConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewTarget) return;
    setReviewing(true);
    try {
      if (reviewTarget.action === 'approve') {
        await api.approveLeave(reviewTarget.leave.id, reviewReason.trim() || undefined);
        showToast(`Approved leave for ${reviewTarget.leave.teacherName}.`);
      } else if (reviewTarget.action === 'decline') {
        await api.declineLeave(reviewTarget.leave.id, reviewReason.trim() || undefined);
        showToast(`Declined leave for ${reviewTarget.leave.teacherName}.`, 'info');
      } else {
        await api.adminCancelLeave(reviewTarget.leave.id, reviewReason.trim() || undefined);
        showToast(
          `Cancelled leave for ${reviewTarget.leave.teacherName} and restored leave balance.`,
          'info'
        );
      }
      void queryClient.invalidateQueries({ queryKey: ['leaves'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      setReviewTarget(null);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Action failed.', 'error');
    } finally {
      setReviewing(false);
    }
  };

  const openAllocEdit = (row: TeacherLeaveAllocation) => {
    setAllocTarget(row);
    setAllocDays(String(row.allocatedDays));
  };

  const handleAllocSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!allocTarget) return;
    const days = Number(allocDays);
    if (!Number.isInteger(days) || days < 0 || days > 365) {
      showToast('Enter a whole number between 0 and 365.', 'error');
      return;
    }
    setSavingAlloc(true);
    try {
      await api.updateTeacherLeaveAllocation(allocTarget.teacherId, days);
      void queryClient.invalidateQueries({ queryKey: ['leaves'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      showToast(`Updated leave allocation for ${allocTarget.name}.`);
      setAllocTarget(null);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to update allocation.', 'error');
    } finally {
      setSavingAlloc(false);
    }
  };

  const todayItems = todayQuery.data?.items ?? [];

  return (
    <AppShell
      title="Teacher Leave Management"
      subtitle="Approve/decline requests & allocate leave days"
      showBack
      backTo="/admin"
      headerRight={
        <Button
          size="sm"
          variant="outline"
          loading={exporting}
          leftIcon={<Download className="h-4 w-4" />}
          onClick={() => void handleExportLeaves()}
        >
          Export .xlsx
        </Button>
      }
    >
      <div className="space-y-5">
        {!modulesQuery.isLoading && !leaveEnabled && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
            <div className="flex items-center gap-2.5 text-amber-900">
              <ShieldAlert className="h-5 w-5 shrink-0" />
              <div className="text-xs">
                <p className="font-bold">Teacher Leave Module is Disabled</p>
                <p>Teachers cannot view or apply for leave until you enable it.</p>
              </div>
            </div>
            <Button
              size="sm"
              variant="primary"
              loading={enablingModule}
              onClick={() => void handleEnableLeaveModule()}
            >
              Enable Module
            </Button>
          </div>
        )}

        {/* Teachers on Leave Today */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-teal-700" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Teachers on Leave Today ({todayQuery.data?.today ?? 'Today'})
            </h2>
          </div>

          {todayQuery.isLoading ? (
            <LoadingSkeleton rows={1} />
          ) : todayItems.length === 0 ? (
            <p className="text-xs text-slate-500">No teachers are on approved leave today.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {todayItems.map((t) => (
                <div
                  key={t.leaveId}
                  className="inline-flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs"
                >
                  <span className="font-semibold text-slate-900">{t.teacherName}</span>
                  <span className="text-amber-800">
                    ({t.startDate}
                    {t.endDate !== t.startDate ? ` → ${t.endDate}` : ''})
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Tab Bar */}
        <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-slate-200 bg-white p-1.5">
          <button
            type="button"
            onClick={() => setTab('requests')}
            className={`min-h-[40px] rounded-xl text-xs font-semibold transition-colors ${
              tab === 'requests' ? 'bg-teal-700 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Leave Requests
          </button>
          <button
            type="button"
            onClick={() => setTab('allocations')}
            className={`min-h-[40px] rounded-xl text-xs font-semibold transition-colors ${
              tab === 'allocations' ? 'bg-teal-700 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Allocate Leave per Teacher
          </button>
        </div>

        {/* REQUESTS TAB */}
        {tab === 'requests' && (
          <div className="space-y-3">
            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {[
                { key: 'PENDING', label: 'Pending' },
                { key: 'ALL', label: 'All' },
                { key: 'APPROVED', label: 'Approved' },
                { key: 'DECLINED', label: 'Declined' },
                { key: 'CANCELLED', label: 'Cancelled' },
              ].map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setStatusFilter(f.key)}
                  className={`min-h-[36px] shrink-0 rounded-xl border px-3.5 text-xs font-semibold transition-colors ${
                    statusFilter === f.key
                      ? 'border-teal-700 bg-teal-50 text-teal-800'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {requestsQuery.isLoading ? (
              <LoadingSkeleton rows={3} />
            ) : requestsQuery.isError ? (
              <ErrorBanner
                message={
                  requestsQuery.error instanceof ApiError
                    ? requestsQuery.error.message
                    : 'Failed to load leave requests.'
                }
                onRetry={() => void requestsQuery.refetch()}
              />
            ) : !requestsQuery.data?.length ? (
              <EmptyState
                icon={<CalendarCheck2 className="h-6 w-6" />}
                title="No leave requests"
                description={
                  statusFilter === 'PENDING'
                    ? 'There are no pending teacher leave requests right now.'
                    : 'No leave requests match this filter.'
                }
              />
            ) : (
              <div className="space-y-3">
                {requestsQuery.data.map((leave) => (
                  <div
                    key={leave.id}
                    className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-bold text-slate-900">{leave.teacherName}</p>
                        <p className="text-xs text-slate-500">
                          {leave.roleLabelName || 'Faculty'} · Balance: {leave.availableDays}/
                          {leave.allocatedDays} days available
                        </p>
                      </div>
                      <LeaveStatusBadge status={leave.status} />
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-semibold text-slate-800 tabular-nums">
                        {leave.startDate}
                        {leave.endDate !== leave.startDate ? ` → ${leave.endDate}` : ''}
                      </span>
                      <span className="font-semibold text-teal-800">
                        {leave.daysCount} {leave.daysCount === 1 ? 'day' : 'days'}
                      </span>
                      <span className="text-slate-400">· Applied {formatISTShort(leave.createdAt)}</span>
                    </div>

                    {leave.reason && (
                      <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-700">
                        <span className="font-semibold text-slate-600">Teacher reason: </span>
                        {leave.reason}
                      </p>
                    )}

                    {leave.adminReason && (
                      <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                        <span className="font-semibold text-slate-700">Admin note: </span>
                        {leave.adminReason}
                      </p>
                    )}

                    {leave.status === 'PENDING' && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        <Button
                          size="sm"
                          variant="primary"
                          leftIcon={<Check className="h-4 w-4" />}
                          onClick={() => openReview(leave, 'approve')}
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          leftIcon={<X className="h-4 w-4" />}
                          onClick={() => openReview(leave, 'decline')}
                        >
                          Decline
                        </Button>
                      </div>
                    )}

                    {leave.status === 'APPROVED' && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        <Button
                          size="sm"
                          variant="outline"
                          leftIcon={<X className="h-4 w-4 text-rose-600" />}
                          onClick={() => openReview(leave, 'cancel')}
                        >
                          Cancel Approved Leave
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ALLOCATIONS TAB */}
        {tab === 'allocations' && (
          <div className="space-y-3">
            {allocationsQuery.isLoading ? (
              <LoadingSkeleton rows={3} />
            ) : allocationsQuery.isError ? (
              <ErrorBanner
                message={
                  allocationsQuery.error instanceof ApiError
                    ? allocationsQuery.error.message
                    : 'Failed to load allocations.'
                }
                onRetry={() => void allocationsQuery.refetch()}
              />
            ) : !allocationsQuery.data?.length ? (
              <EmptyState title="No teachers found" description="Add teachers first to allocate leaves." />
            ) : (
              <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
                {allocationsQuery.data.map((row) => (
                  <div
                    key={row.teacherId}
                    className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="truncate text-sm font-bold text-slate-900">{row.name}</p>
                      <p className="text-xs text-slate-500">
                        {row.roleLabelName || 'Faculty'} · {row.phone}
                      </p>
                      <div className="flex flex-wrap gap-3 text-xs tabular-nums">
                        <span className="font-semibold text-slate-700">
                          Allocated: {row.allocatedDays}
                        </span>
                        <span className="font-semibold text-emerald-700">
                          Used: {row.approvedUsedDays}
                        </span>
                        <span className="font-semibold text-amber-700">
                          Pending: {row.pendingDays}
                        </span>
                        <span className="font-bold text-teal-800">
                          Available: {row.availableDays}
                        </span>
                      </div>
                    </div>

                    <Button
                      size="sm"
                      variant="outline"
                      leftIcon={<Edit3 className="h-4 w-4" />}
                      onClick={() => openAllocEdit(row)}
                    >
                      Set Leave Count
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Approve / Decline / Cancel Modal (reason optional) */}
      <Modal
        open={reviewTarget !== null}
        onClose={() => setReviewTarget(null)}
        title={
          reviewTarget?.action === 'approve'
            ? 'Approve Leave Request'
            : reviewTarget?.action === 'decline'
              ? 'Decline Leave Request'
              : 'Cancel Approved Leave'
        }
        subtitle={
          reviewTarget
            ? `${reviewTarget.leave.teacherName} · ${reviewTarget.leave.daysCount} day(s) (${reviewTarget.leave.startDate} to ${reviewTarget.leave.endDate})`
            : undefined
        }
        maxWidthClass="max-w-md"
      >
        {reviewTarget && (
          <form onSubmit={(e) => void handleReviewConfirm(e)} className="space-y-4">
            {reviewTarget.action === 'cancel' && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                Cancelling this leave will restore{' '}
                <strong>{reviewTarget.leave.daysCount} day(s)</strong> back to{' '}
                {reviewTarget.leave.teacherName}&apos;s available leave balance.
              </div>
            )}
            <div>
              <label htmlFor="admin-leave-reason" className="mb-1 block text-sm font-medium text-slate-700">
                Reason / Note (Optional)
              </label>
              <textarea
                id="admin-leave-reason"
                rows={3}
                maxLength={400}
                value={reviewReason}
                onChange={(e) => setReviewReason(e.target.value)}
                placeholder="Optional note for the teacher..."
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
              />
            </div>

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="outline"
                onClick={() => setReviewTarget(null)}
                disabled={reviewing}
              >
                Close
              </Button>
              <Button
                type="submit"
                variant={reviewTarget.action === 'approve' ? 'primary' : 'danger'}
                loading={reviewing}
              >
                {reviewTarget.action === 'approve'
                  ? 'Confirm Approve'
                  : reviewTarget.action === 'decline'
                    ? 'Confirm Decline'
                    : 'Confirm Cancel Leave'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Allocate Leave Modal */}
      <Modal
        open={allocTarget !== null}
        onClose={() => setAllocTarget(null)}
        title="Allocate Leave Days"
        subtitle={allocTarget ? `${allocTarget.name} (Used: ${allocTarget.approvedUsedDays} days)` : undefined}
        maxWidthClass="max-w-sm"
      >
        {allocTarget && (
          <form onSubmit={(e) => void handleAllocSave(e)} className="space-y-4">
            <Input
              label="Total Allocated Leave Days"
              type="number"
              min={0}
              max={365}
              required
              value={allocDays}
              onChange={(e) => setAllocDays(e.target.value)}
            />

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="outline"
                onClick={() => setAllocTarget(null)}
                disabled={savingAlloc}
              >
                Cancel
              </Button>
              <Button type="submit" loading={savingAlloc}>
                Save Allocation
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </AppShell>
  );
}
