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
import { Badge } from '../../components/ui/Badge';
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
  const notificationsEnabled = modulesQuery.data?.studentNotificationsEnabled ?? true;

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
      showToast('Marks sheet PDF downloaded.', 'success');
    } catch {
      showToast('Failed to generate marks PDF.', 'error');
    } finally {
      setPdfBusy(false);
    }
  };

  return (
    <AppShell
      title="My Marks"
      subtitle={data ? `${data.student.rollNumber} · ${data.student.program} (Semester ${data.resultSemester} results · Current semester ${data.student.semester ?? 1})` : 'BSc Nursing'}
      headerRight={
        notificationsEnabled ? (
          <NoticeBellButton open={noticesOpen} onToggle={() => setNoticesOpen((v) => !v)} />
        ) : undefined
      }
    >
      <div className="space-y-4">
        {notificationsEnabled && noticesOpen && (
          <LatestNoticesWidget onClose={() => setNoticesOpen(false)} />
        )}
        <CollegeBanner compact />
        {modulesQuery.data?.feeManagementEnabled && modulesQuery.data.studentFeeEnabled && (
          <Link to="/student/fee" className="inline-flex min-h-[44px] items-center rounded-xl border border-teal-200 bg-teal-50 px-4 text-sm font-semibold text-teal-800 hover:bg-teal-100">
            Open Fee Passbook
          </Link>
        )}
      {query.isLoading ? (
        <LoadingSkeleton rows={3} />
      ) : query.isError ? (
        <ErrorBanner
          message={query.error instanceof ApiError ? query.error.message : 'Failed to load your marks.'}
          onRetry={() => void query.refetch()}
        />
      ) : data ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4">
            <div>
              <p className="text-sm font-bold text-slate-900">{data.student.name}</p>
              <p className="text-xs text-slate-500 tabular-nums">
                Roll No: {data.student.rollNumber}
                {data.student.registrationNumber ? ` · Reg: ${data.student.registrationNumber}` : ''}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {data.availableSemesters.length > 1 && (
                <label className="text-xs font-medium text-slate-600">
                  Results for
                  <select className="ml-2 min-h-9 rounded-lg border border-slate-300 bg-white px-2 text-sm text-slate-900"
                    value={data.resultSemester} onChange={(event) => setSelectedSemester(Number(event.target.value))}>
                    {data.availableSemesters.map((semester) => <option key={semester} value={semester}>Semester {semester}</option>)}
                  </select>
                </label>
              )}
              <Badge tone="teal">Read Only</Badge>
              <Button
                size="sm"
                variant="outline"
                loading={pdfBusy}
                leftIcon={<Download className="h-3.5 w-3.5" />}
                onClick={() => void handleDownloadPdf()}
              >
                Download PDF
              </Button>
            </div>
          </div>

          <StudentMarksMatrix subjects={data.subjects} exams={data.exams} marks={data.marks} />

          <p className="text-xs text-slate-500">
            <span className="font-semibold">AB</span> indicates Absent. <span className="font-semibold">–</span> indicates marks not yet entered.
          </p>
        </div>
      ) : null}
      </div>
    </AppShell>
  );
}
