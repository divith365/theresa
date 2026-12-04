import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CalendarOff, ClipboardCheck, GraduationCap, MapPin, Plus, Upload } from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys, useModuleSettings } from '../../api/hooks';
import { CollegeBanner } from '../../components/common/CollegeBanner';
import { GlobalSearchBar } from '../../components/common/GlobalSearchBar';
import { UploadWizardModal } from '../../components/common/UploadWizardModal';
import { AppShell } from '../../components/layout/AppShell';
import { LatestNoticesWidget, NoticeBellButton } from '../../components/notices/LatestNoticesWidget';
import { StudentFormModal } from '../../components/students/StudentFormModal';
import { Button } from '../../components/ui/Button';
import { ErrorBanner, LoadingSkeleton } from '../../components/ui/States';
import { useAuth } from '../../context/AuthContext';
import { formatISTShort } from '../../utils/date';

export function TeacherDashboardPage() {
  const { session } = useAuth();
  const navigate = useNavigate();

  const [addStudentOpen, setAddStudentOpen] = useState(false);
  const [uploadStudentsOpen, setUploadStudentsOpen] = useState(false);
  const [uploadMarksOpen, setUploadMarksOpen] = useState(false);
  const [noticesOpen, setNoticesOpen] = useState(false);

  const modulesQuery = useModuleSettings();
  const attendanceEnabled = modulesQuery.data?.attendanceEnabled ?? true;
  const leaveEnabled = modulesQuery.data?.leaveEnabled ?? true;
  const notificationsEnabled = modulesQuery.data?.teacherNotificationsEnabled ?? true;
  const marksEnabled = modulesQuery.data?.marksEnabled ?? true;

  const studentsQuery = useQuery({
    queryKey: queryKeys.students({ year: 1, page: 1 }),
    queryFn: () => api.getStudents({ year: 1, page: 1, pageSize: 25 }),
  });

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

  return (
    <AppShell
      title={`Welcome, ${session?.name ?? 'Faculty'}`}
      subtitle={
        teacherProfileQuery.data?.roleLabelName
          ? `${teacherProfileQuery.data.roleLabelName} · BSc Nursing`
          : 'Faculty · BSc Nursing'
      }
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

        <GlobalSearchBar />

        {/* Year Student Count Card */}
        {studentsQuery.isLoading ? (
          <LoadingSkeleton rows={1} />
        ) : studentsQuery.isError ? (
          <ErrorBanner
            message={
              studentsQuery.error instanceof ApiError
                ? studentsQuery.error.message
                : 'Failed to load student count.'
            }
            onRetry={() => void studentsQuery.refetch()}
          />
        ) : (
          <button
            type="button"
            onClick={() => navigate('/students')}
            className="flex w-full items-center justify-between rounded-2xl border border-teal-200 bg-teal-50/70 p-5 text-left transition-colors hover:bg-teal-50"
          >
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-teal-800">
                BSc Nursing · Semester 1
              </p>
              <p className="mt-1 text-3xl font-bold text-slate-900 tabular-nums">
                {studentsQuery.data?.total ?? 0}
              </p>
              <p className="mt-0.5 text-xs text-slate-600">Enrolled students · Tap to view list</p>
            </div>
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-700 text-white">
              <GraduationCap className="h-6 w-6" />
            </div>
          </button>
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
                {!todayAtt
                  ? 'Not punched in yet'
                  : !todayAtt.punchOutAt
                    ? `Punched in (${todayAtt.mode === 'WFH' ? 'WFH' : todayAtt.punchInLocationName || 'Campus'})`
                    : `Completed (${todayAtt.mode === 'WFH' ? 'WFH' : 'Campus'})`}
              </p>
              <p className="truncate text-xs text-slate-500">
                {!todayAtt
                  ? 'Tap to punch in via Campus Geo-Fence or WFH'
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
                {myLeavesQuery.data?.balance.availableDays ?? '—'} days available
                {myLeavesQuery.data?.balance
                  ? ` · ${myLeavesQuery.data.balance.approvedUsedDays}/${myLeavesQuery.data.balance.allocatedDays} used`
                  : ''}
              </p>
              <p className="truncate text-xs text-slate-500">
                {otherOnLeaveToday.length > 0
                  ? `On leave today: ${otherOnLeaveToday.map((t) => t.teacherName).join(', ')}`
                  : 'No other teachers on leave today · Tap to apply'}
              </p>
            </div>
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
              <CalendarOff className="h-5 w-5" />
            </div>
          </button>
        )}

        {/* Quick Actions */}
        <section className="space-y-2.5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Quick Actions
          </h2>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {marksEnabled && <Button
              variant="primary"
              fullWidth
              leftIcon={<ClipboardCheck className="h-4 w-4" />}
              onClick={() => navigate('/marks')}
            >
              Open Marks Grid
            </Button>}
            {attendanceEnabled && (
              <Button
                variant="outline"
                fullWidth
                leftIcon={<MapPin className="h-4 w-4" />}
                onClick={() => navigate('/teacher/attendance')}
              >
                Punch Attendance
              </Button>
            )}
            {leaveEnabled && (
              <Button
                variant="outline"
                fullWidth
                leftIcon={<CalendarOff className="h-4 w-4" />}
                onClick={() => navigate('/teacher/leave')}
              >
                Apply / View Leave
              </Button>
            )}
            <Button
              variant="outline"
              fullWidth
              leftIcon={<Upload className="h-4 w-4" />}
              onClick={() => setUploadMarksOpen(true)}
            >
              Upload Marks (.xlsx)
            </Button>
            <Button
              variant="outline"
              fullWidth
              leftIcon={<Plus className="h-4 w-4" />}
              onClick={() => setAddStudentOpen(true)}
            >
              Add Student
            </Button>
            <Button
              variant="outline"
              fullWidth
              leftIcon={<Upload className="h-4 w-4" />}
              onClick={() => setUploadStudentsOpen(true)}
            >
              Upload Students (.xlsx)
            </Button>
          </div>
        </section>
      </div>

      <StudentFormModal open={addStudentOpen} onClose={() => setAddStudentOpen(false)} />
      <UploadWizardModal
        open={uploadStudentsOpen}
        onClose={() => setUploadStudentsOpen(false)}
        type="STUDENTS"
      />
      <UploadWizardModal
        open={uploadMarksOpen}
        onClose={() => setUploadMarksOpen(false)}
        type="MARKS"
      />
    </AppShell>
  );
}
