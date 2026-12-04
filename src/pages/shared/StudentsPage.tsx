import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Download, GraduationCap, Plus, Search, Upload } from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys, useExamsAndSubjects, useModuleSettings } from '../../api/hooks';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { GlobalSearchBar } from '../../components/common/GlobalSearchBar';
import { UploadWizardModal } from '../../components/common/UploadWizardModal';
import { AppShell } from '../../components/layout/AppShell';
import { StudentFormModal } from '../../components/students/StudentFormModal';
import { StatusBadge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState, ErrorBanner, LoadingSkeleton, Pagination } from '../../components/ui/States';
import { formatINR } from '../../utils/date';
import { exportStudentsToExcel } from '../../utils/excel';
import { formatPhoneDisplay } from '../../utils/phone';

type StudentSort = 'roll_asc' | 'roll_desc' | 'name_asc' | 'name_desc';

export function StudentsPage() {
  const navigate = useNavigate();
  const { session } = useAuth();
  const { data: moduleSettings } = useModuleSettings();
  const showFeeSummaries = session?.userType === 'ADMIN' && moduleSettings?.feeManagementEnabled === true;
  const { showToast } = useToast();
  const [year, setYear] = useState(1);
  const [examId, setExamId] = useState('');
  const [search, setSearch] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [sort, setSort] = useState<StudentSort>('roll_asc');
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedQ(search.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(t);
  }, [search]);

  const query = useQuery({
    queryKey: queryKeys.students({ year, q: debouncedQ, sort, page }),
    queryFn: () => api.getStudents({ year, q: debouncedQ, sort, page, pageSize: 25 }),
  });

  const data = query.data;
  const meta = useExamsAndSubjects(year);
  const selectedExam = meta.data?.exams.find((exam) => exam.id === examId) ?? meta.data?.exams[0];
  const marks = useQuery({
    queryKey: queryKeys.marksGrid(year, selectedExam?.id ?? ''),
    queryFn: () => api.getMarksGrid(year, selectedExam?.id ?? ''),
    enabled: Boolean(selectedExam),
  });
  const marksByStudent = new Map(marks.data?.rows.map((row) => [row.studentId, row.cells]));
  const renderSubjectMarks = (studentId: string) => {
    const grid = marks.data;
    if (!grid) return null;
    return grid.subjects.map((subject) => {
      const cell = marksByStudent.get(studentId)?.[subject.id];
      const maximum = subject.maxMarks ?? grid.exam.maxMarks;
      const score = cell?.isAbsent ? 'AB' : cell?.marksObtained ?? '–';
      return <span key={subject.id} className="whitespace-nowrap"><strong>{subject.name}</strong> {score}/{maximum}</span>;
    });
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const first = await api.getStudents({ year, q: debouncedQ, sort, page: 1, pageSize: 100 });
      const all = [...first.items];
      for (let p = 2; p <= first.totalPages; p++) {
        const next = await api.getStudents({ year, q: debouncedQ, sort, page: p, pageSize: 100 });
        all.push(...next.items);
      }
      await exportStudentsToExcel(all, year);
      showToast(`Exported ${all.length} student record${all.length === 1 ? '' : 's'}.`);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Export failed.', 'error');
    } finally {
      setExporting(false);
    }
  };

  return (
    <AppShell
      title="Students"
      subtitle="BSc Nursing"
      headerRight={
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            loading={exporting}
            leftIcon={<Download className="h-4 w-4" />}
            onClick={() => void handleExport()}
          >
            <span className="hidden sm:inline">Export</span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            leftIcon={<Upload className="h-4 w-4" />}
            onClick={() => setUploadOpen(true)}
          >
            <span className="hidden sm:inline">Upload</span>
          </Button>
          <Button size="sm" leftIcon={<Plus className="h-4 w-4" />} onClick={() => setAddOpen(true)}>
            Add
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Global search across semesters */}
        <GlobalSearchBar placeholder="Global search across semesters (name, roll/reg ID, student or parent phone)..." />

        {/* Year Filter, Local Filter & Sort */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <select
            value={year}
            onChange={(e) => {
              setYear(Number(e.target.value));
              setPage(1);
            }}
            aria-label="Select semester"
            className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900"
          >
            {Array.from({ length: 8 }, (_, index) => index + 1).map((semester) => (
                <option key={semester} value={semester}>BSc Nursing – Semester {semester}</option>
              ))}
          </select>

          <select value={selectedExam?.id ?? ''} onChange={(event) => setExamId(event.target.value)}
            aria-label="Select assessment" className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm">
            {(meta.data?.exams ?? []).map((exam) => <option key={exam.id} value={exam.id}>{exam.name}</option>)}
          </select>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter semester list..."
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm"
            />
          </div>

          <select
            value={sort}
            onChange={(e) => {
              setSort(e.target.value as StudentSort);
              setPage(1);
            }}
            aria-label="Sort students"
            className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900"
          >
            <option value="roll_asc">Sort: Roll Number (Asc)</option>
            <option value="roll_desc">Sort: Roll Number (Desc)</option>
            <option value="name_asc">Sort: Name (A–Z)</option>
            <option value="name_desc">Sort: Name (Z–A)</option>
          </select>
        </div>

        {(marks.isError || meta.isError) && <ErrorBanner message="Could not load subject marks." onRetry={() => void (meta.isError ? meta.refetch() : marks.refetch())} />}
        {query.isLoading ? (
          <LoadingSkeleton rows={4} />
        ) : query.isError ? (
          <ErrorBanner
            message={query.error instanceof ApiError ? query.error.message : 'Failed to load students.'}
            onRetry={() => void query.refetch()}
          />
        ) : !data || data.items.length === 0 ? (
          <EmptyState
            icon={<GraduationCap className="h-6 w-6" />}
            title={debouncedQ ? 'No matching students' : 'No students yet'}
            description={
              debouncedQ
                ? `No students in Semester ${year} match "${debouncedQ}".`
                : 'Add a student manually or bulk upload from Excel.'
            }
            action={
              !debouncedQ ? (
                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => setUploadOpen(true)}>
                    Bulk Upload
                  </Button>
                  <Button onClick={() => setAddOpen(true)}>Add Student</Button>
                </div>
              ) : undefined
            }
          />
        ) : (
          <>
            {/* Mobile Card List */}
            <div className="space-y-2.5 md:hidden">
              {data.items.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => navigate(`/students/${s.id}`)}
                  className="flex w-full items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-left active:bg-slate-50"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-700 tabular-nums">
                        {s.rollNumber}
                      </span>
                      <StatusBadge status={s.status} />
                    </div>
                    <p className="truncate text-sm font-bold text-slate-900">{s.name}</p>
                    <p className="text-xs text-slate-600">Registration No. {s.registrationNumber ?? '–'}</p>
                    <div className="flex flex-wrap gap-x-3 text-xs text-slate-600">{renderSubjectMarks(s.id)}</div>
                    <p className="text-xs text-slate-500 tabular-nums">
                      Student: {formatPhoneDisplay(s.phone)}
                      {s.parentPhone ? ` · Parent: ${formatPhoneDisplay(s.parentPhone)}` : ''}
                    </p>
                    {showFeeSummaries && s.feeSummary && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 pt-0.5 text-[11px] font-semibold tabular-nums">
                        <span className="text-emerald-700">
                          Fee Recvd: {formatINR(s.feeSummary.collegeReceived)}
                        </span>
                        <span
                          className={
                            s.feeSummary.collegePending && s.feeSummary.collegePending > 0
                              ? 'text-amber-700'
                              : 'text-slate-500'
                          }
                        >
                          Pending:{' '}
                          {s.feeSummary.collegePending !== null
                            ? formatINR(s.feeSummary.collegePending)
                            : 'Not set'}
                        </span>
                      </div>
                    )}
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                </button>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white md:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Roll No</th>
                    <th className="px-4 py-3">Name</th>
                    <th className="px-4 py-3">Registration No.</th>
                    <th className="px-4 py-3">Subject Marks</th>
                    <th className="px-4 py-3">Student Phone</th>
                    <th className="px-4 py-3">Parent Phone</th>
                    {showFeeSummaries && <th className="px-4 py-3">College Fee</th>}
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.items.map((s) => (
                    <tr
                      key={s.id}
                      onClick={() => navigate(`/students/${s.id}`)}
                      className="cursor-pointer hover:bg-slate-50"
                    >
                      <td className="px-4 py-3 font-bold text-slate-900 tabular-nums">
                        {s.rollNumber}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-900">{s.name}</p>
                      </td>
                      <td className="px-4 py-3 tabular-nums">{s.registrationNumber ?? '–'}</td>
                      <td className="px-4 py-3 text-xs"><div className="flex flex-wrap gap-x-3 gap-y-1">{renderSubjectMarks(s.id)}</div></td>
                      <td className="px-4 py-3 tabular-nums text-slate-700">
                        {formatPhoneDisplay(s.phone)}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-slate-600">
                        {s.parentPhone ? formatPhoneDisplay(s.parentPhone) : '—'}
                      </td>
                      {showFeeSummaries && (
                        <td className="px-4 py-3 text-xs tabular-nums">
                          {s.feeSummary ? (
                            <div className="space-y-0.5 font-semibold">
                              <p className="text-emerald-700">
                                Recvd: {formatINR(s.feeSummary.collegeReceived)}
                              </p>
                              <p
                                className={
                                  s.feeSummary.collegePending && s.feeSummary.collegePending > 0
                                    ? 'text-amber-700'
                                    : 'text-slate-500'
                                }
                              >
                                Pending:{' '}
                                {s.feeSummary.collegePending !== null
                                  ? formatINR(s.feeSummary.collegePending)
                                  : 'Not set'}
                              </p>
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>
                      )}
                      <td className="px-4 py-3">
                        <StatusBadge status={s.status} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <ChevronRight className="ml-auto h-4 w-4 text-slate-400" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <Pagination
              page={data.page}
              totalPages={data.totalPages}
              total={data.total}
              onPageChange={setPage}
            />
          </>
        )}
      </div>

      <StudentFormModal open={addOpen} onClose={() => setAddOpen(false)} defaultYear={year} />
      <UploadWizardModal open={uploadOpen} onClose={() => setUploadOpen(false)} type="STUDENTS" defaultSemester={year} />
    </AppShell>
  );
}
