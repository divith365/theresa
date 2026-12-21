import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys, useModuleSettings } from '../../api/hooks';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { CollegeBanner } from '../../components/common/CollegeBanner';
import { AppShell } from '../../components/layout/AppShell';
import { LatestNoticesWidget, NoticeBellButton } from '../../components/notices/LatestNoticesWidget';
import { StudentMarksMatrix } from '../../components/students/StudentMarksMatrix';
import { Button } from '../../components/ui/Button';
import { ErrorBanner, LoadingSkeleton } from '../../components/ui/States';
import { downloadStudentMarksPdf } from '../../utils/marksPdf';

export function StudentMarksPage() {
  const [selectedSemester, setSelectedSemester] = useState<number | undefined>(undefined);
  const [noticesOpen, setNoticesOpen] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const { session } = useAuth();
  const { showToast } = useToast();

  const modulesQuery = useModuleSettings();
  const notificationsEnabled = modulesQuery.data?.studentNotificationsEnabled === true;
  const showFeePassbook = modulesQuery.data?.feeManagementEnabled && modulesQuery.data.studentFeeEnabled;

  const query = useQuery({
    queryKey: [...queryKeys.myStudentMarks, selectedSemester],
    queryFn: () => api.getMyStudentMarks(selectedSemester),
  });

  const data = query.data;

  const handleDownloadPdf = async () => {
    if (!data || pdfBusy) return;
    setPdfBusy(true);
    try {
      await downloadStudentMarksPdf({
        student: { ...data.student, semester: data.resultSemester },
        subjects: data.subjects,
        exams: data.exams,
        marks: data.marks,
        downloadedBy: {
          name: session?.name || data.student.name,
          id: data.student.rollNumber,
          role: 'Student',
        },
      });
      void api.logMarksPdfDownload().catch(() => {});
      showToast('Marks card downloaded.', 'success');
    } catch {
      showToast('Failed to generate marks PDF.', 'error');
    } finally {
      setPdfBusy(false);
    }
  };

  return (
    <AppShell
      title="My Marks"
      subtitle={data ? `${data.student.program} · Sem ${data.resultSemester}` : 'BSc Nursing'}
      compactContent
      headerRight={
        notificationsEnabled ? (
          <NoticeBellButton open={noticesOpen} onToggle={() => setNoticesOpen((v) => !v)} />
        ) : undefined
      }
    >
      <div className="space-y-2.5 sm:space-y-4">
        {notificationsEnabled && noticesOpen && (
          <LatestNoticesWidget onClose={() => setNoticesOpen(false)} />
        )}
        <CollegeBanner compact />
        {query.isLoading ? (
          <LoadingSkeleton rows={3} />
        ) : query.isError ? (
          <ErrorBanner
            message={query.error instanceof ApiError ? query.error.message : 'Failed to load your marks.'}
            onRetry={() => void query.refetch()}
          />
        ) : data ? (
          <>
            <div className="rounded-2xl border border-slate-200 bg-white px-3 py-2.5 sm:p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="break-words text-sm font-bold text-slate-900">{data.student.name}</p>
                  <p className="break-words text-xs text-slate-500 tabular-nums">
                    Roll No. {data.student.rollNumber}
                    {data.student.registrationNumber && ` · Reg No. ${data.student.registrationNumber}`}
                  </p>
                </div>
                <Button size="sm" variant="outline" loading={pdfBusy}
                  className="min-h-10 shrink-0 whitespace-nowrap"
                  aria-label="Download Marks Card"
                  leftIcon={<Download className="size-3.5" aria-hidden="true" />}
                  onClick={() => void handleDownloadPdf()}>
                  Marks Card
                </Button>
              </div>
              {(data.availableSemesters.length > 1 || showFeePassbook) && (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-slate-100 pt-1.5">
                  {data.availableSemesters.length > 1 && (
                    <select aria-label="Results semester"
                      className="min-h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs font-medium text-slate-800"
                      value={data.resultSemester} onChange={(event) => setSelectedSemester(Number(event.target.value))}>
                      {data.availableSemesters.map((semester) => <option key={semester} value={semester}>Semester {semester}</option>)}
                    </select>
                  )}
                  {showFeePassbook && <Link to="/student/fee" className="ml-auto inline-flex min-h-9 items-center text-xs font-semibold text-teal-700 hover:underline">
                    Fee Passbook
                  </Link>}
                </div>
              )}
            </div>
            <StudentMarksMatrix subjects={data.subjects} exams={data.exams} marks={data.marks} compact />
          </>
        ) : null}
      </div>
    </AppShell>
  );
}
