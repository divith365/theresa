import { useEffect, useState } from 'react';
import type { StudentSort, StudentSortField } from '../../../shared/rosterSort';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, GraduationCap, Plus, Search, UserCog } from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys, useModuleSettings } from '../../api/hooks';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { ExcelHeaderActions } from '../../components/common/ExcelHeaderActions';
import { RosterAccountManager } from '../../components/common/RosterAccountManager';
import { RosterSortButton, rosterSortDirection } from '../../components/common/RosterSortButton';
import { UploadWizardModal } from '../../components/common/UploadWizardModal';
import { AppShell } from '../../components/layout/AppShell';
import { StudentFormModal } from '../../components/students/StudentFormModal';
import { RosterBulkUpdateModal } from '../../components/common/RosterBulkUpdateModal';
import { StatusBadge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState, ErrorBanner, LoadingSkeleton, Pagination } from '../../components/ui/States';
import { formatINR } from '../../utils/date';
import { exportStudentsToExcel } from '../../utils/excel';
import { formatPhoneDisplay } from '../../utils/phone';
import type { StudentFeeSummaryBrief } from '../../types';

function HostelFeeLines({ accounts }: { accounts: StudentFeeSummaryBrief['hostelAccounts'] }) {
  if (!accounts) return <span className="text-slate-500">—</span>;

  return (
    <div className="space-y-0.5 text-[11px] font-semibold tabular-nums">
      {(['ACCOMMODATION', 'FOOD'] as const).map((account) => (
        <p key={account}>
          <span className="text-slate-600">{account === 'ACCOMMODATION' ? 'Hostel Acc.' : 'Food'} </span>
          <span className="inline-block whitespace-nowrap">
            <span className="sr-only">Received </span>
            <span className="text-emerald-700">{formatINR(accounts[account].received)}</span>
            <span aria-hidden="true" className="text-slate-400"> / </span>
            <span className="sr-only">, Pending </span>
            <span className={accounts[account].pending > 0 ? 'text-amber-700' : 'text-slate-500'}>
              {formatINR(accounts[account].pending)}
            </span>
          </span>
        </p>
      ))}
    </div>
  );
}

export function StudentsPage() {
  const navigate = useNavigate();
  const { session } = useAuth();
  const canManageStudents = session?.userType === 'ADMIN';
  const { data: moduleSettings } = useModuleSettings();
  const activeSemesters = moduleSettings?.activeSemesters ?? [1, 2, 3, 4, 5, 6, 7, 8];
  const showFeeSummaries = session?.userType === 'ADMIN' && moduleSettings?.feeManagementEnabled === true;
  const { showToast } = useToast();
  const [year, setYear] = useState<number | 'ALL'>('ALL');
  const defaultStudentSemester = year === 'ALL' ? (activeSemesters[0] ?? 1) : year;
  const [search, setSearch] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [sort, setSort] = useState<StudentSort>('roll_asc');
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [updateOpen, setUpdateOpen] = useState(false);

  useEffect(() => {
    if (year !== 'ALL' && activeSemesters.length && !activeSemesters.includes(year)) {
      setYear(activeSemesters[0]);
      setPage(1);
    }
  }, [moduleSettings?.activeSemesters, year]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedQ(search.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(t);
  }, [search]);

  const query = useQuery({
    queryKey: queryKeys.students({ semester: year, q: debouncedQ, sort, page }),
    queryFn: () => api.getStudents({ year, q: debouncedQ, sort, page, pageSize: 25 }),
  });

  const data = query.data;
  const countLabel = data && !query.isError && search.trim() === debouncedQ
    ? ` · ${data.total} ${debouncedQ ? (data.total === 1 ? 'match' : 'matches') : (data.total === 1 ? 'student' : 'students')}`
    : '';
  const toggleSort = (field: StudentSortField) => {
    setSort((current) => `${field}_${current === `${field}_asc` ? 'desc' : 'asc'}`);
    setPage(1);
  };
  const canExport = !query.isError && (data?.total ?? 0) > 0 && search.trim() === debouncedQ;

  const handleExport = async () => {
    if (!canExport || exporting) return;
    setExporting(true);
    try {
      const first = await api.getStudents({ year, q: debouncedQ, sort, page: 1, pageSize: 100 });
      const all = [...first.items];
      if (!all.length) {
        showToast('No student records match the current filters.', 'info');
        void query.refetch();
        return;
      }
      for (let p = 2; p <= first.totalPages; p++) {
        const next = await api.getStudents({ year, q: debouncedQ, sort, page: p, pageSize: 100 });
        all.push(...next.items);
      }
      await exportStudentsToExcel(all, year, session?.userType === 'ADMIN');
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
      compactHeaderActions
      headerRight={
        <div className="flex items-center gap-1.5">
          <ExcelHeaderActions
            download={{ onClick: () => void handleExport(), help: 'Export the current filtered list to Excel', disabled: !canExport, loading: exporting }}
            add={canManageStudents
              ? { onClick: () => setUploadOpen(true), help: 'Upload the template to create new student accounts in bulk' } : undefined}
            update={session?.userType === 'ADMIN'
              ? { onClick: () => setUpdateOpen(true), help: 'Edit a student export to update existing records' } : undefined}
          />
          {session?.userType === 'ADMIN' && (
            <Button type="button" size="sm" variant="outline"
              className="max-xl:w-10 max-xl:gap-0 max-xl:px-0"
              leftIcon={<UserCog aria-hidden="true" className="h-4 w-4" />}
              aria-label="Manage student accounts" title="Manage Accounts" onClick={() => setManageOpen(true)}>
              <span className="hidden whitespace-nowrap xl:inline">Manage Accounts</span>
            </Button>
          )}
          {canManageStudents && (
            <Button type="button" size="sm" className="!w-10 !px-0"
              aria-label="Add student" title="Add Student" onClick={() => setAddOpen(true)}>
              <Plus aria-hidden="true" className="h-5 w-5" />
            </Button>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        {/* Semester filter, search, and sort */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 md:grid-cols-2">
          <select
            value={year}
            onChange={(e) => {
              setYear(e.target.value === 'ALL' ? 'ALL' : Number(e.target.value));
              setPage(1);
            }}
            aria-label="Select semester"
            className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900"
          >
            <option value="ALL">All Semesters{year === 'ALL' && countLabel}</option>
            {activeSemesters.map((semester) => (
              <option key={semester} value={semester}>
                Semester {semester}{year === semester && countLabel}
              </option>
            ))}
          </select>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search students"
              placeholder="Search students"
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm"
            />
          </div>

          <div className="flex flex-wrap items-center justify-end gap-1 text-xs text-slate-600 md:hidden">
            <RosterSortButton field="roll" label="Roll No" sort={sort} onSort={toggleSort} compact />
            <RosterSortButton field="name" label="Name" sort={sort} onSort={toggleSort} compact />
            <RosterSortButton field="registration" label="Reg No." sort={sort} onSort={toggleSort} compact />
            <RosterSortButton field="status" label="Status" sort={sort} onSort={toggleSort} compact />
          </div>
        </div>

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
                ? `No students in ${year === 'ALL' ? 'any semester' : `Semester ${year}`} match "${debouncedQ}".`
                : canManageStudents ? 'Add a student manually or bulk upload from Excel.' : 'No students are listed for the selected semester.'
            }
            action={
              !debouncedQ && canManageStudents ? (
                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => setUploadOpen(true)}>
                    Add in Bulk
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
                      <StatusBadge status={s.status} compact />
                    </div>
                    <p className="truncate text-sm font-bold text-slate-900">{s.name}</p>
                    <p className="text-xs text-slate-600">Reg No. {s.registrationNumber ?? '–'}</p>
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
                    {showFeeSummaries && s.feeSummary?.hostelAccounts && (
                      <div className="pt-0.5">
                        <p aria-hidden="true" className="text-[11px] text-slate-500">Received / Pending</p>
                        <HostelFeeLines accounts={s.feeSummary.hostelAccounts} />
                      </div>
                    )}
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                </button>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden overflow-x-auto rounded-2xl border border-slate-200 bg-white md:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th scope="col" aria-sort={rosterSortDirection(sort, 'roll')} className="px-4 py-3">
                      <RosterSortButton field="roll" label="Roll No" sort={sort} onSort={toggleSort} />
                    </th>
                    <th scope="col" aria-sort={rosterSortDirection(sort, 'name')} className="px-4 py-3">
                      <RosterSortButton field="name" label="Name" sort={sort} onSort={toggleSort} />
                    </th>
                    <th scope="col" aria-sort={rosterSortDirection(sort, 'registration')} className="px-4 py-3">
                      <RosterSortButton field="registration" label="Reg No." sort={sort} onSort={toggleSort} />
                    </th>
                    <th className="px-4 py-3">Student Phone</th>
                    <th className="px-4 py-3">Parent Phone</th>
                    {showFeeSummaries && <th scope="col" className="whitespace-nowrap px-3 py-3">College Fee</th>}
                    {showFeeSummaries && (
                      <th scope="col" className="whitespace-nowrap px-3 py-3">
                        Hostel Fees
                        <span className="block text-[11px] font-normal normal-case tracking-normal">Received / Pending</span>
                      </th>
                    )}
                    <th scope="col" aria-sort={rosterSortDirection(sort, 'status')} className="w-px py-3 pl-2 pr-4 text-right">
                      <RosterSortButton field="status" label="Status" sort={sort} onSort={toggleSort} />
                    </th>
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
                        <Link to={`/students/${s.id}`} onClick={(event) => event.stopPropagation()}
                          className="font-semibold text-slate-900 hover:underline">
                          {s.name}
                        </Link>
                      </td>
                      <td className="px-4 py-3 tabular-nums">{s.registrationNumber ?? '–'}</td>
                      <td className="px-4 py-3 tabular-nums text-slate-700">
                        {formatPhoneDisplay(s.phone)}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-slate-600">
                        {s.parentPhone ? formatPhoneDisplay(s.parentPhone) : '—'}
                      </td>
                      {showFeeSummaries && (
                        <td className="whitespace-nowrap px-3 py-3 text-xs tabular-nums">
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
                      {showFeeSummaries && (
                        <td className="whitespace-nowrap px-3 py-3">
                          <HostelFeeLines accounts={s.feeSummary?.hostelAccounts} />
                        </td>
                      )}
                      <td className="py-3 pl-2 pr-4 text-right">
                        <StatusBadge status={s.status} compact />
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

      {canManageStudents && <StudentFormModal open={addOpen} onClose={() => setAddOpen(false)} defaultYear={defaultStudentSemester} />}
      {manageOpen && session?.userType === 'ADMIN' && <RosterAccountManager userType="STUDENT" onClose={() => setManageOpen(false)} />}
      {canManageStudents && <UploadWizardModal open={uploadOpen} onClose={() => setUploadOpen(false)} type="STUDENTS" defaultSemester={defaultStudentSemester} />}
      {updateOpen && session?.userType === 'ADMIN' && <RosterBulkUpdateModal kind="student"
        onClose={() => setUpdateOpen(false)} onExport={handleExport} exporting={exporting} canExport={canExport} />}
    </AppShell>
  );
}
