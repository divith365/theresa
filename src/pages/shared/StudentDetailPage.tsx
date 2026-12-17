import { ProfilePhotoUpload } from '../../components/common/ProfilePhotoUpload';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Edit3, IndianRupee, KeyRound, LockKeyhole, LockOpen, UserMinus } from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys, useModuleSettings } from '../../api/hooks';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { AppShell } from '../../components/layout/AppShell';
import { StudentFormModal } from '../../components/students/StudentFormModal';
import { StudentMarksMatrix } from '../../components/students/StudentMarksMatrix';
import { Badge, StatusBadge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/Modal';
import { ErrorBanner, LoadingSkeleton } from '../../components/ui/States';
import { formatINR } from '../../utils/date';
import { exportStudentAllExamsToExcel } from '../../utils/excel';
import { downloadStudentMarksPdf } from '../../utils/marksPdf';
import { formatPhoneDisplay } from '../../utils/phone';

export function StudentDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { session } = useAuth();
  const { showToast } = useToast();

  const isAdmin = session?.userType === 'ADMIN';
  const { data: moduleSettings } = useModuleSettings();
  const [editOpen, setEditOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'RESET_PIN' | 'UNLOCK' | 'LOCK' | 'DEACTIVATE' | 'MOVE_SEMESTER' | 'DELETE_PAST_RESULTS' | null>(null);
  const [moveSemesterDestination, setMoveSemesterDestination] = useState<number | null>(null);
  const [deleteSemester, setDeleteSemester] = useState<number | null>(null);
  const [selectedResultSemester, setSelectedResultSemester] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);

  const query = useQuery({
    queryKey: queryKeys.student(id),
    queryFn: () => api.getStudentById(id),
    enabled: Boolean(id),
  });

  const data = query.data;
  const student = data?.student;
  const currentSemester = student?.semester ?? 1;
  const resultSemesters = [...new Set([
    currentSemester,
    ...(data?.subjects.map((subject) => subject.semester ?? 1) ?? []),
  ])].sort((a, b) => a - b);
  const resultSemester = selectedResultSemester !== null && resultSemesters.includes(selectedResultSemester)
    ? selectedResultSemester
    : currentSemester;
  const resultSubjects = data?.subjects.filter((subject) => (subject.semester ?? 1) === resultSemester) ?? [];
  const resultSubjectIds = new Set(resultSubjects.map((subject) => subject.id));
  const resultMarks = data?.marks.filter((mark) => resultSubjectIds.has(mark.subjectId)) ?? [];

  const handleConfirm = async () => {
    if (!student || !confirmAction) return;
    setBusy(true);
    try {
      if (confirmAction === 'RESET_PIN') {
        await api.resetUserPin(student.userId);
        showToast('PIN cleared. Student will set a new 6-digit PIN on next login.');
      } else if (confirmAction === 'UNLOCK') {
        await api.unlockUser(student.userId);
        showToast('Student account unlocked.');
      } else if (confirmAction === 'LOCK') {
        await api.lockUser(student.userId);
        showToast('Student and parent account locked.');
      } else if (confirmAction === 'DEACTIVATE') {
        await api.deactivateStudent(student.id);
        showToast('Student moved to Inactive.');
        void queryClient.invalidateQueries({ queryKey: ['students'] });
        void queryClient.invalidateQueries({ queryKey: ['roster-accounts'] });
        void queryClient.invalidateQueries({ queryKey: ['fees'] });
        void queryClient.invalidateQueries({ queryKey: ['search'] });
        void queryClient.invalidateQueries({ queryKey: queryKeys.adminStats });
        navigate('/students', { replace: true });
        return;
      } else if (confirmAction === 'MOVE_SEMESTER' && moveSemesterDestination && isAdmin) {
        await api.updateStudent(student.id, { semester: moveSemesterDestination });
        showToast(`Student moved to Semester ${moveSemesterDestination}. Previous results were kept.`);
        setMoveSemesterDestination(null);
      } else if (confirmAction === 'DELETE_PAST_RESULTS' && deleteSemester && isAdmin) {
        const result = await api.deletePastSemesterResults(student.id, deleteSemester);
        showToast(`Deleted ${result.deletedCount} marks entries from Semester ${deleteSemester}. Audit history was retained.`);
        setDeleteSemester(null);
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.student(id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.myStudentMarks });
      void queryClient.invalidateQueries({ queryKey: ['me', 'marks'] });
      void queryClient.invalidateQueries({ queryKey: ['students'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.lockedUsers });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminStats });
      setConfirmAction(null);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Action failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell
      title={student?.name ?? 'Student Details'}
      subtitle={student ? `${student.rollNumber} · ${student.program} (Semester ${student.semester ?? 1})` : undefined}
      showBack
      backTo="/students"
      headerRight={
        student ? (
          <Button
            size="sm"
            variant="outline"
            leftIcon={<Edit3 className="h-4 w-4" />}
            onClick={() => setEditOpen(true)}
          >
            Edit
          </Button>
        ) : undefined
      }
    >
      {query.isLoading ? (
        <LoadingSkeleton rows={3} />
      ) : query.isError ? (
        <ErrorBanner
          message={query.error instanceof ApiError ? query.error.message : 'Student not found.'}
          onRetry={() => void query.refetch()}
        />
      ) : data && student ? (
        <div className="space-y-5">
          {/* Student Profile Card */}
          <div className="rounded-2xl border border-slate-200 bg-white p-3 sm:p-5">
            <div className="flex items-start gap-2.5 sm:gap-4">
              {isAdmin && (
                <ProfilePhotoUpload kind="student" id={student.id} name={student.name} photoUrl={student.photoUrl}
                  compact onSaved={() => void queryClient.invalidateQueries({ queryKey: queryKeys.student(id) })} />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  <h2 className="break-words text-base font-bold text-slate-900 sm:text-lg">{student.name}</h2>
                  <StatusBadge status={student.status} />
                  <Badge tone="teal">{student.program} · Semester {student.semester ?? 1}</Badge>
                </div>
                <p className="mt-0.5 text-xs font-semibold text-teal-700 tabular-nums sm:text-sm">
                  Roll No: {student.rollNumber}
                </p>
                <dl className="mt-2 grid grid-cols-2 gap-x-2 gap-y-2 border-t border-slate-100 pt-2 text-xs sm:grid-cols-3 sm:gap-x-4 sm:text-sm">
                  <div className="min-w-0">
                    <dt className="text-[11px] font-medium leading-tight text-slate-500 sm:text-xs">Student Phone</dt>
                    <dd className="mt-0.5 break-words font-semibold text-slate-900 tabular-nums">
                      {formatPhoneDisplay(student.phone)}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] font-medium leading-tight text-slate-500 sm:text-xs">Parent Phone</dt>
                    <dd className="mt-0.5 break-words font-medium text-slate-800 tabular-nums">
                      {student.parentPhone ? formatPhoneDisplay(student.parentPhone) : 'Not provided'}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] font-medium leading-tight text-slate-500 sm:text-xs">Reg No.</dt>
                    <dd className="mt-0.5 break-words font-medium text-slate-800 tabular-nums">
                      {student.registrationNumber || 'Not provided'}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] font-medium leading-tight text-slate-500 sm:text-xs">Email ID</dt>
                    <dd className="mt-0.5 break-words font-medium text-slate-800">
                      {student.email || 'Not provided'}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] font-medium leading-tight text-slate-500 sm:text-xs">Emergency Contact</dt>
                    <dd className="mt-0.5 break-words font-medium text-slate-800 tabular-nums">
                      {student.emergencyContact ? formatPhoneDisplay(student.emergencyContact) : 'Not provided'}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] font-medium leading-tight text-slate-500 sm:text-xs">Address</dt>
                    <dd className="mt-0.5 break-words font-medium text-slate-800">
                      {student.address || 'Not provided'}
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          </div>

          {isAdmin && (
            <section className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-[1fr_auto] sm:items-end">
              <label className="text-sm font-medium text-slate-700">
                Move student to semester
                <select className="mt-1 block min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3"
                  value={moveSemesterDestination ?? ''}
                  onChange={(event) => setMoveSemesterDestination(Number(event.target.value))}>
                  <option value="" disabled>Choose enabled semester</option>
                  {(moduleSettings?.activeSemesters ?? [1, 2, 3, 4, 5, 6, 7, 8]).filter((sem) => sem !== student.semester).map((sem) => (
                    <option key={sem} value={sem}>Semester {sem}</option>
                  ))}
                </select>
              </label>
              <Button disabled={!moveSemesterDestination || moveSemesterDestination === student.semester}
                onClick={() => setConfirmAction('MOVE_SEMESTER')}>Change Semester</Button>
            </section>
          )}

          {/* Fee Summary (Admin) */}
          {isAdmin && moduleSettings?.feeManagementEnabled && student.feeSummary && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <IndianRupee className="h-4 w-4 text-teal-700" />
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Fee Summary
                  </h3>
                  {student.feeSummary.pendingReceiptCount > 0 && (
                    <Badge tone="amber">
                      {student.feeSummary.pendingReceiptCount} pending receipt
                      {student.feeSummary.pendingReceiptCount === 1 ? '' : 's'}
                    </Badge>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    navigate(`/admin/fees?studentId=${encodeURIComponent(student.id)}`)
                  }
                  className="text-xs font-semibold text-teal-700 hover:underline"
                >
                  Open Fee Passbook &rarr;
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-teal-100 bg-teal-50/50 p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-teal-900">College Fee</p>
                    {student.feeSummary.collegeTotalFee !== null && (
                      <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                        Total: {formatINR(student.feeSummary.collegeTotalFee)}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-0.5 tabular-nums">
                    <div>
                      <p className="text-[11px] text-slate-500">Received</p>
                      <p className="text-base font-bold text-emerald-700">
                        {formatINR(student.feeSummary.collegeReceived)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-500">Pending Due</p>
                      <p
                        className={`text-base font-bold ${
                          student.feeSummary.collegePending && student.feeSummary.collegePending > 0
                            ? 'text-amber-700'
                            : 'text-slate-800'
                        }`}
                      >
                        {student.feeSummary.collegePending !== null
                          ? formatINR(student.feeSummary.collegePending)
                          : 'Not set'}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-slate-800">Hostel Fee</p>
                  </div>
                  <div className="pt-0.5 tabular-nums">
                    <p className="text-[11px] text-slate-500">Total Received</p>
                    <p className="text-base font-bold text-emerald-700">
                      {formatINR(student.feeSummary.hostelReceived)}
                    </p>
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* Marks Summary */}
          {moduleSettings?.marksEnabled !== false && (
          <section className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Marks Summary
              </h3>
              {resultSemesters.length > 1 && (
                <select aria-label="Results semester" value={resultSemester}
                  onChange={(event) => setSelectedResultSemester(Number(event.target.value))}
                  className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm">
                  {resultSemesters.map((semester) => (
                    <option key={semester} value={semester}>Semester {semester}</option>
                  ))}
                </select>
              )}
              <div className="flex flex-wrap items-center gap-2.5">
                <Button
                  size="sm"
                  variant="outline"
                  loading={pdfBusy}
                  leftIcon={<Download className="h-3.5 w-3.5" />}
                  onClick={() => {
                    if (!data || pdfBusy) return;
                    setPdfBusy(true);
                    void downloadStudentMarksPdf({
                      student: { ...student, semester: resultSemester, photoUrl: isAdmin ? student.photoUrl : null },
                      subjects: resultSubjects,
                      exams: data.exams,
                      marks: resultMarks,
                      downloadedBy: {
                        name: session?.name || 'Staff',
                        id: session?.phone || session?.userId || '',
                        role: session?.userType === 'ADMIN' ? 'Admin' : 'Teacher',
                      },
                    })
                      .then(() => showToast('Marks sheet PDF downloaded.', 'success'))
                      .catch(() => showToast('Failed to generate marks PDF.', 'error'))
                      .finally(() => setPdfBusy(false));
                  }}
                >
                  Download PDF
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  leftIcon={<Download className="h-3.5 w-3.5" />}
                  onClick={() =>
                    void exportStudentAllExamsToExcel({
                      student: { ...student, semester: resultSemester },
                      subjects: resultSubjects,
                      exams: data.exams,
                      marks: resultMarks,
                    })
                  }
                >
                  Export .xlsx
                </Button>
                <button
                  type="button"
                  onClick={() => navigate('/marks')}
                  className="text-xs font-semibold text-teal-700 hover:underline"
                >
                  Edit in Marks Grid
                </button>
              </div>
            </div>
            <StudentMarksMatrix subjects={resultSubjects} exams={data.exams} marks={resultMarks} />
          </section>
          )}

          {isAdmin && moduleSettings?.marksEnabled !== false && (() => {
            const pastSemesters = [...new Set(data.subjects
              .filter((subject) => (subject.semester ?? 1) < (student.semester ?? 1) && data.marks.some((mark) => mark.subjectId === subject.id))
              .map((subject) => subject.semester ?? 1))].sort((a, b) => a - b);
            if (!pastSemesters.length) return null;
            return <section className="grid gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 sm:grid-cols-[1fr_auto] sm:items-end">
              <label className="text-sm font-medium text-slate-800">
                Delete past semester results
                <select className="mt-1 block min-h-10 w-full rounded-xl border border-amber-300 bg-white px-3"
                  value={deleteSemester ?? ''} onChange={(event) => setDeleteSemester(Number(event.target.value))}>
                  <option value="" disabled>Choose a past semester</option>
                  {pastSemesters.map((sem) => <option key={sem} value={sem}>Semester {sem}</option>)}
                </select>
              </label>
              <Button variant="danger" disabled={!deleteSemester} onClick={() => setConfirmAction('DELETE_PAST_RESULTS')}>
                Delete Results
              </Button>
            </section>;
          })()}

          {/* Admin-Only Account Controls */}
          {isAdmin && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5">
              <h3 className="text-sm font-bold text-slate-900">Admin Account Controls</h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Reset PIN, unlock after 3 failed attempts, or deactivate student record.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                {student.status === 'LOCKED' && (
                  <Button
                    variant="primary"
                    leftIcon={<LockOpen className="h-4 w-4" />}
                    onClick={() => setConfirmAction('UNLOCK')}
                  >
                    Unlock Account
                  </Button>
                )}
                {moduleSettings?.accountLockControlsEnabled && student.status !== 'LOCKED' && (
                  <Button
                    size="sm"
                    variant="outline"
                    leftIcon={<LockKeyhole className="h-4 w-4" />}
                    aria-label="Lock student and parent access"
                    title="Lock student and parent access"
                    className="!h-10 !w-10 !min-h-10 !px-0"
                    onClick={() => setConfirmAction('LOCK')}
                  >
                    <span className="sr-only">Lock student and parent access</span>
                  </Button>
                )}
                <Button
                  variant="outline"
                  leftIcon={<KeyRound className="h-4 w-4" />}
                  aria-label="Reset PIN" title="Reset PIN" className="max-sm:gap-0 max-sm:px-3"
                  onClick={() => setConfirmAction('RESET_PIN')}
                >
                  <span className="hidden sm:inline">Reset PIN</span>
                </Button>
                <Button
                  variant="outline"
                  onClick={() => navigate(`/admin/logs?tab=studentActivity&studentId=${encodeURIComponent(student.id)}`)}
                >
                  Activity Logs
                </Button>
                <Button
                  variant="danger"
                  leftIcon={<UserMinus className="h-4 w-4" />}
                  aria-label="Deactivate Student" title="Deactivate Student" className="max-sm:gap-0 max-sm:px-3"
                  onClick={() => setConfirmAction('DEACTIVATE')}
                >
                  <span className="hidden sm:inline">Deactivate Student</span>
                </Button>
              </div>
            </section>
          )}
        </div>
      ) : null}

      <StudentFormModal open={editOpen} onClose={() => setEditOpen(false)} student={student} />

      <ConfirmDialog
        open={confirmAction !== null}
        onClose={() => setConfirmAction(null)}
        onConfirm={() => void handleConfirm()}
        loading={busy}
        variant={confirmAction === 'DEACTIVATE' || confirmAction === 'DELETE_PAST_RESULTS' ? 'danger' : 'primary'}
        title={
          confirmAction === 'RESET_PIN'
            ? 'Reset Student PIN?'
            : confirmAction === 'UNLOCK'
              ? 'Unlock Student Account?'
              : confirmAction === 'LOCK'
                ? 'Lock Student & Parent Access?'
                : confirmAction === 'MOVE_SEMESTER'
                  ? 'Change Student Semester?'
                  : confirmAction === 'DELETE_PAST_RESULTS'
                    ? 'Delete Past Semester Results?'
              : 'Deactivate Student?'
        }
        description={
          confirmAction === 'RESET_PIN'
            ? `Clear ${student?.name}'s existing PIN? They will set a new 6-digit PIN on next login.`
            : confirmAction === 'UNLOCK'
              ? `Unlock ${student?.name}'s account and reset failed attempts? Their existing PIN remains unchanged.`
              : confirmAction === 'LOCK'
                ? `Lock ${student?.name}'s account? Student and parent access will be blocked until an admin unlocks it.`
                : confirmAction === 'MOVE_SEMESTER'
                  ? `Move ${student?.name} to Semester ${moveSemesterDestination}? Existing marks stay recorded under their original semesters and remain available in the student Marks tab.`
                  : confirmAction === 'DELETE_PAST_RESULTS'
                    ? `Permanently delete Semester ${deleteSemester} marks for ${student?.name}? This cannot be undone. The audit history will be retained.`
              : `Move ${student?.name} to Inactive and disable their login? Their records are kept. To remove the records permanently, use Manage Accounts → Inactive.`
        }
        confirmLabel={
          confirmAction === 'RESET_PIN'
            ? 'Reset PIN'
            : confirmAction === 'UNLOCK'
              ? 'Unlock'
              : confirmAction === 'LOCK'
                ? 'Lock Account'
                : confirmAction === 'MOVE_SEMESTER'
                  ? 'Move Student'
                  : confirmAction === 'DELETE_PAST_RESULTS'
                    ? 'Delete Results'
              : 'Deactivate Student'
        }
      />
    </AppShell>
  );
}
