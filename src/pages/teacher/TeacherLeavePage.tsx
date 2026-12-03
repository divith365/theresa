import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, CalendarOff, Plus, ShieldOff, Users, XCircle } from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys, useModuleSettings } from '../../api/hooks';
import { AppShell } from '../../components/layout/AppShell';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog, Modal } from '../../components/ui/Modal';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/ui/States';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import type { LeaveStatus, TeacherLeaveRecord } from '../../types';
import { formatISTShort, getISTDateKey } from '../../utils/date';

function LeaveStatusBadge({ status }: { status: LeaveStatus }) {
  if (status === 'APPROVED') return <Badge tone="emerald">Approved</Badge>;
  if (status === 'PENDING') return <Badge tone="amber">Pending</Badge>;
  if (status === 'DECLINED') return <Badge tone="rose">Declined</Badge>;
  return <Badge tone="slate">Cancelled</Badge>;
}

function calcDaysBetween(start: string, end: string): number {
  if (!start || !end) return 0;
  const s = Date.parse(`${start}T00:00:00Z`);
  const e = Date.parse(`${end}T00:00:00Z`);
  if (Number.isNaN(s) || Number.isNaN(e) || e < s) return 0;
  return Math.floor((e - s) / 86_400_000) + 1;
}

export function TeacherLeavePage() {
  const { session } = useAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const todayIST = getISTDateKey(new Date().toISOString());

  const [applyOpen, setApplyOpen] = useState(false);
  const [startDate, setStartDate] = useState(todayIST);
  const [endDate, setEndDate] = useState(todayIST);
  const [reason, setReason] = useState('');
  const [applyError, setApplyError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [cancelTarget, setCancelTarget] = useState<TeacherLeaveRecord | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const modulesQuery = useModuleSettings();
  const leaveEnabled = modulesQuery.data?.leaveEnabled ?? true;

  const myLeavesQuery = useQuery({
    queryKey: queryKeys.myLeaves,
    queryFn: () => api.getMyLeaves(),
    enabled: leaveEnabled,
  });

  const todayLeavesQuery = useQuery({
    queryKey: queryKeys.todayLeaves,
    queryFn: () => api.getTodayLeaves(),
    enabled: leaveEnabled,
  });

  const balance = myLeavesQuery.data?.balance;
  const items = myLeavesQuery.data?.items ?? [];
  const otherTeachersOnLeaveToday = (todayLeavesQuery.data?.items ?? []).filter(
    (item) => item.userId !== session?.userId
  );

  const requestedDays = calcDaysBetween(startDate, endDate);

  const openApplyModal = () => {
    setStartDate(todayIST);
    setEndDate(todayIST);
    setReason('');
    setApplyError('');
    setApplyOpen(true);
  };

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    setApplyError('');
    if (!startDate || !endDate) {
      setApplyError('Please choose both start and end dates.');
      return;
    }
    if (requestedDays <= 0) {
      setApplyError('End date cannot be earlier than start date.');
      return;
    }
    if (balance && requestedDays > balance.availableDays) {
      setApplyError(
        `You only have ${balance.availableDays} available leave day(s), but requested ${requestedDays}.`
      );
      return;
    }

    setSubmitting(true);
    try {
      await api.applyLeave({
        startDate,
        endDate,
        reason: reason.trim() || undefined,
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.myLeaves });
      void queryClient.invalidateQueries({ queryKey: ['leaves'] });
      showToast('Leave request submitted.');
      setApplyOpen(false);
    } catch (err) {
      setApplyError(err instanceof ApiError ? err.message : 'Failed to apply for leave.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async () => {
    if (!cancelTarget) return;
    setCancelling(true);
    try {
      await api.cancelLeave(cancelTarget.id);
      void queryClient.invalidateQueries({ queryKey: queryKeys.myLeaves });
      void queryClient.invalidateQueries({ queryKey: ['leaves'] });
      showToast('Leave request cancelled.');
      setCancelTarget(null);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to cancel leave.', 'error');
    } finally {
      setCancelling(false);
    }
  };

  return (
    <AppShell
      title="My Leave"
      subtitle="Leave balance, apply & colleagues on leave"
      headerRight={
        leaveEnabled ? (
          <Button size="sm" leftIcon={<Plus className="h-4 w-4" />} onClick={openApplyModal}>
            Apply
          </Button>
        ) : undefined
      }
    >
      {modulesQuery.isLoading ? (
        <LoadingSkeleton rows={3} />
      ) : !leaveEnabled ? (
        <EmptyState
          icon={<ShieldOff className="h-6 w-6" />}
          title="Leave Module Disabled"
          description="Teacher leave management has been turned off by the administrator."
        />
      ) : (
      <div className="space-y-5">
        {/* Leave Balance Cards */}
        {myLeavesQuery.isLoading ? (
          <LoadingSkeleton rows={2} />
        ) : myLeavesQuery.isError ? (
          <ErrorBanner
            message={
              myLeavesQuery.error instanceof ApiError
                ? myLeavesQuery.error.message
                : 'Failed to load leave balance.'
            }
            onRetry={() => void myLeavesQuery.refetch()}
          />
        ) : balance ? (
          <section className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-2xl border border-teal-200 bg-teal-50/70 p-4">
                <p className="text-xs font-semibold text-teal-800">Available Leave</p>
                <p className="mt-1 text-2xl font-bold text-teal-900 tabular-nums">
                  {balance.availableDays}
                </p>
                <p className="text-[11px] text-teal-700">days remaining</p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <p className="text-xs font-medium text-slate-500">Allocated</p>
                <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
                  {balance.allocatedDays}
                </p>
                <p className="text-[11px] text-slate-400">total by admin</p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <p className="text-xs font-medium text-slate-500">Approved Used</p>
                <p className="mt-1 text-2xl font-bold text-emerald-700 tabular-nums">
                  {balance.approvedUsedDays}
                </p>
                <p className="text-[11px] text-slate-400">days taken</p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <p className="text-xs font-medium text-slate-500">Pending</p>
                <p className="mt-1 text-2xl font-bold text-amber-700 tabular-nums">
                  {balance.pendingDays}
                </p>
                <p className="text-[11px] text-slate-400">awaiting approval</p>
              </div>
            </div>

            <Button
              variant="primary"
              fullWidth
              leftIcon={<Plus className="h-4 w-4" />}
              onClick={openApplyModal}
              disabled={balance.availableDays <= 0}
            >
              {balance.availableDays > 0
                ? 'Apply for Leave'
                : 'No Leave Balance Available'}
            </Button>
          </section>
        ) : null}

        {/* Other Teachers on Leave Today */}
        <section className="space-y-2">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-teal-700" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Other Teachers on Leave Today ({todayLeavesQuery.data?.today ?? todayIST})
            </h2>
          </div>

          {todayLeavesQuery.isLoading ? (
            <LoadingSkeleton rows={1} />
          ) : otherTeachersOnLeaveToday.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white px-4 py-4 text-xs text-slate-500">
              No other teachers are on approved leave today.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
              {otherTeachersOnLeaveToday.map((t) => (
                <div
                  key={t.leaveId}
                  className="flex items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900">
                      {t.teacherName}
                    </p>
                    <p className="text-xs text-slate-500">
                      {t.roleLabelName || 'Faculty'} · {t.startDate}
                      {t.endDate !== t.startDate ? ` to ${t.endDate}` : ''}
                    </p>
                  </div>
                  <Badge tone="amber">
                    {t.daysCount} {t.daysCount === 1 ? 'day' : 'days'}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* My Leave Requests */}
        <section className="space-y-2.5">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-teal-700" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              My Leave Requests
            </h2>
          </div>

          {!myLeavesQuery.isLoading && items.length === 0 ? (
            <EmptyState
              icon={<CalendarOff className="h-6 w-6" />}
              title="No leave requests yet"
              description="Tap Apply for Leave to submit a leave request."
            />
          ) : (
            <div className="space-y-2.5">
              {items.map((leave) => (
                <div
                  key={leave.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-bold text-slate-900 tabular-nums">
                        {leave.startDate}
                        {leave.endDate !== leave.startDate ? ` → ${leave.endDate}` : ''}
                      </p>
                      <p className="text-xs text-slate-500">
                        {leave.daysCount} {leave.daysCount === 1 ? 'day' : 'days'} · Applied{' '}
                        {formatISTShort(leave.createdAt)}
                      </p>
                    </div>
                    <LeaveStatusBadge status={leave.status} />
                  </div>

                  {leave.reason && (
                    <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-700">
                      <span className="font-semibold text-slate-600">Reason: </span>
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
                    <div className="flex justify-end pt-1">
                      <Button
                        size="sm"
                        variant="outline"
                        leftIcon={<XCircle className="h-4 w-4 text-rose-600" />}
                        onClick={() => setCancelTarget(leave)}
                      >
                        Cancel Request
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
      )}

      {/* Apply Leave Modal */}
      <Modal
        open={applyOpen}
        onClose={() => setApplyOpen(false)}
        title="Apply for Leave"
        subtitle={
          balance ? `Available balance: ${balance.availableDays} day(s)` : undefined
        }
      >
        <form onSubmit={(e) => void handleApply(e)} className="space-y-4">
          {applyError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
              {applyError}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="leave-start" className="mb-1 block text-sm font-medium text-slate-700">
                Start Date <span className="text-rose-600">*</span>
              </label>
              <input
                id="leave-start"
                type="date"
                required
                value={startDate}
                onChange={(e) => {
                  const val = e.target.value;
                  setStartDate(val);
                  if (endDate < val) setEndDate(val);
                }}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
              />
            </div>

            <div>
              <label htmlFor="leave-end" className="mb-1 block text-sm font-medium text-slate-700">
                End Date <span className="text-rose-600">*</span>
              </label>
              <input
                id="leave-end"
                type="date"
                required
                min={startDate}
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
              />
            </div>
          </div>

          <div className="rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2.5 text-xs font-medium text-teal-900">
            Duration:{' '}
            <span className="font-bold">
              {requestedDays} {requestedDays === 1 ? 'day' : 'days'}
            </span>
            {balance && requestedDays > 0 && (
              <span className="ml-2 text-teal-700">
                (Balance after approval: {Math.max(0, balance.availableDays - requestedDays)} days)
              </span>
            )}
          </div>

          <div>
            <label htmlFor="leave-reason" className="mb-1 block text-sm font-medium text-slate-700">
              Reason (Optional)
            </label>
            <textarea
              id="leave-reason"
              rows={3}
              maxLength={400}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Optional reason for leave..."
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
            />
          </div>

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={() => setApplyOpen(false)} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" loading={submitting}>
              Submit Leave Request
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={cancelTarget !== null}
        onClose={() => setCancelTarget(null)}
        onConfirm={() => void handleCancel()}
        title="Cancel Leave Request"
        description={
          cancelTarget
            ? `Cancel your pending leave request (${cancelTarget.startDate}${
                cancelTarget.endDate !== cancelTarget.startDate ? ` to ${cancelTarget.endDate}` : ''
              })?`
            : ''
        }
        confirmLabel="Yes, Cancel Request"
        loading={cancelling}
      />
    </AppShell>
  );
}
