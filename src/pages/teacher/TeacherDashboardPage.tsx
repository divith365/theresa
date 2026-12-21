import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CalendarOff, ChevronRight, ClipboardCheck, GraduationCap, MapPin, Upload } from 'lucide-react';
import { api } from '../../api/client';
import { queryKeys, useModuleSettings } from '../../api/hooks';
import { CollegeBanner } from '../../components/common/CollegeBanner';
import { GlobalSearchBar } from '../../components/common/GlobalSearchBar';
import { UploadWizardModal } from '../../components/common/UploadWizardModal';
import { AppShell } from '../../components/layout/AppShell';
import { LatestNoticesWidget, NoticeBellButton } from '../../components/notices/LatestNoticesWidget';
import { Button } from '../../components/ui/Button';
import { ErrorBanner } from '../../components/ui/States';
import { useAuth } from '../../context/AuthContext';
import { formatISTShort } from '../../utils/date';

export function TeacherDashboardPage() {
  const { session } = useAuth();
  const navigate = useNavigate();

  const [uploadMarksOpen, setUploadMarksOpen] = useState(false);
  const [noticesOpen, setNoticesOpen] = useState(false);

  const modulesQuery = useModuleSettings();
  const attendanceEnabled = modulesQuery.data?.attendanceEnabled === true;
  const leaveEnabled = modulesQuery.data?.leaveEnabled === true;
  const notificationsEnabled = modulesQuery.data?.teacherNotificationsEnabled === true;
  const marksEnabled = modulesQuery.data?.marksEnabled === true;

  const teacherProfileQuery = useQuery({
    queryKey: queryKeys.myTeacherProfile,
    queryFn: () => api.getMyTeacherProfile(),
  });

  const myAttendanceQuery = useQuery({
    queryKey: queryKeys.myAttendance,
    queryFn: () => api.getMyAttendance(),
    enabled: attendanceEnabled,
  });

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

  const otherOnLeaveToday = (todayLeavesQuery.data?.items ?? []).filter(
    (item) => item.userId !== session?.userId
  );
  const todayAtt = myAttendanceQuery.data?.todayRecord;
  const teacher = teacherProfileQuery.data;

  return (
    <AppShell
      title="Teacher Dashboard"
      headerRight={
        notificationsEnabled ? (
          <NoticeBellButton open={noticesOpen} onToggle={() => setNoticesOpen((v) => !v)} />
        ) : undefined
      }
    >
      <div className="space-y-5">
        {notificationsEnabled && noticesOpen && (
          <LatestNoticesWidget onClose={() => setNoticesOpen(false)} />
        )}

        <CollegeBanner compact />

        <section className="flex items-center justify-between gap-3 rounded-2xl bg-gradient-to-r from-teal-800 to-teal-600 p-5 text-white shadow-sm">
          <div className="min-w-0 break-words">
            <p className="text-sm text-teal-100">Welcome back</p>
            <h2 className="mt-1 text-xl font-bold">{teacher?.name ?? session?.name ?? 'Faculty'}</h2>
            <p className="mt-1 text-sm text-teal-100">{teacher?.roleLabelName || 'Faculty'} · BSc Nursing</p>
          </div>
          {teacher?.photoUrl && (
            <img src={teacher.photoUrl} alt="" className="size-14 shrink-0 rounded-xl object-cover ring-2 ring-white/40 sm:size-16" />
          )}
        </section>

        <GlobalSearchBar />

        <button
          type="button"
          onClick={() => navigate('/students')}
          className="flex w-full items-center gap-3 rounded-xl border border-teal-200 bg-teal-50/70 px-4 py-3 text-left font-semibold text-teal-900 transition-colors hover:bg-teal-50"
        >
          <GraduationCap aria-hidden="true" className="h-5 w-5" />
          <span className="flex-1">Students</span>
          <ChevronRight aria-hidden="true" className="h-4 w-4" />
        </button>

        {modulesQuery.isError && !modulesQuery.data && (
          <ErrorBanner message="Could not load portal settings." onRetry={() => void modulesQuery.refetch()} />
        )}

        {/* Today's Geo-Fence / WFH Attendance Card */}
        {attendanceEnabled && (
          <button
            type="button"
            onClick={() => navigate('/teacher/attendance')}
            className="flex w-full items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-left transition-colors hover:bg-slate-50"
          >
            <div className="min-w-0 space-y-0.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Today&apos;s Attendance
              </p>
              <p className="text-lg font-bold text-slate-900">
                {myAttendanceQuery.isPending ? 'Loading attendance…' : !myAttendanceQuery.data
                  ? 'Attendance unavailable'
                  : !todayAtt
                  ? 'Not punched in yet'
                  : !todayAtt.punchOutAt
                    ? `Punched in (${todayAtt.mode === 'WFH' ? 'WFH' : todayAtt.punchInLocationName || 'Campus'})`
                    : `Completed (${todayAtt.mode === 'WFH' ? 'WFH' : 'Campus'})`}
              </p>
              <p className="truncate text-xs text-slate-500">
                {!myAttendanceQuery.data ? 'Open Attendance' : !todayAtt
                  ? 'Tap to open Attendance'
                  : `In: ${formatISTShort(todayAtt.punchInAt)}${
                      todayAtt.punchOutAt
                        ? ` · Out: ${formatISTShort(todayAtt.punchOutAt)}`
                        : ' · Tap to punch out'
                    }`}
              </p>
            </div>
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
              <MapPin className="h-5 w-5" />
            </div>
          </button>
        )}

        {/* Leave Balance & Colleagues on Leave Today */}
        {leaveEnabled && (
          <button
            type="button"
            onClick={() => navigate('/teacher/leave')}
            className="flex w-full items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-left transition-colors hover:bg-slate-50"
          >
            <div className="min-w-0 space-y-0.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                My Leave Balance
              </p>
              <p className="text-lg font-bold text-slate-900 tabular-nums">
                {myLeavesQuery.data?.balance
                  ? `${myLeavesQuery.data.balance.availableDays} days available · ${myLeavesQuery.data.balance.approvedUsedDays}/${myLeavesQuery.data.balance.allocatedDays} used`
                  : myLeavesQuery.isPending ? 'Loading leave balance…' : 'Leave balance unavailable'}
              </p>
              <p className="truncate text-xs text-slate-500">
                {otherOnLeaveToday.length > 0
                  ? `On leave today: ${otherOnLeaveToday.map((t) => t.teacherName).join(', ')}`
                  : todayLeavesQuery.data ? 'No other teachers on leave today' : 'Open Leave'}
              </p>
            </div>
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
              <CalendarOff className="h-5 w-5" />
            </div>
          </button>
        )}

        {marksEnabled && (
          <section className="space-y-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Quick Actions</h2>
            <div className="grid grid-cols-2 gap-2.5">
              <Button
                variant="primary"
                fullWidth
                leftIcon={<ClipboardCheck className="h-4 w-4" />}
                onClick={() => navigate('/marks')}
              >
                Marks Grid
              </Button>
              <Button
                variant="outline"
                fullWidth
                leftIcon={<Upload className="h-4 w-4" />}
                onClick={() => setUploadMarksOpen(true)}
              >
                Bulk Marks
              </Button>
            </div>
          </section>
        )}
      </div>

      <UploadWizardModal
        open={marksEnabled && uploadMarksOpen}
        onClose={() => setUploadMarksOpen(false)}
        type="MARKS"
      />
    </AppShell>
  );
}
