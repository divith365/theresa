import { useEffect, useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client';
import { useModuleSettings } from '../../api/hooks';
import { FEE_ACCOUNTS, FEE_ACCOUNT_COLOURS, FEE_ACCOUNT_LABELS, type FeeAccount, type PassbookOutstandingRow, type PassbookReportScope } from '../../../shared/feePassbook';
import { summarizePassbooks } from '../../../shared/passbookReport';
import { useToast } from '../../context/ToastContext';
import { formatINR } from '../../utils/date';
import { Button } from '../ui/Button';
import { Select } from '../ui/Input';
import { ErrorBanner, LoadingSkeleton } from '../ui/States';
import { passbookBalanceLabel } from './FeePassbook';

export function PassbookReports({ onOpenStudent }: { onOpenStudent: (studentId: string) => void }) {
  const [scope, setScope] = useState<PassbookReportScope>('ALL');
  const [outstandingScope, setOutstandingScope] = useState<PassbookReportScope>('ALL');
  const [outstandingAccount, setOutstandingAccount] = useState<FeeAccount | 'ALL'>('ALL');
  const [noDueScope, setNoDueScope] = useState<PassbookReportScope>('ALL');
  const [noDueAccount, setNoDueAccount] = useState<FeeAccount | 'ALL'>('ALL');
  const [expandedSemester, setExpandedSemester] = useState<number | null>(null);
  const [downloading, setDownloading] = useState<'pdf' | 'excel' | null>(null);
  const { showToast } = useToast();
  const moduleSettings = useModuleSettings();
  const enabledSemesters = moduleSettings.data?.activeSemesters ?? [];
  useEffect(() => {
    if (!moduleSettings.isSuccess) return;
    if (scope !== 'ALL' && !enabledSemesters.includes(scope)) setScope('ALL');
    if (outstandingScope !== 'ALL' && !enabledSemesters.includes(outstandingScope)) setOutstandingScope('ALL');
    if (noDueScope !== 'ALL' && !enabledSemesters.includes(noDueScope)) setNoDueScope('ALL');
  }, [moduleSettings.isSuccess, enabledSemesters, scope, outstandingScope, noDueScope]);
  useEffect(() => setExpandedSemester(null), [scope]);
  const query = useQuery({
    queryKey: ['fees', 'passbook-report', scope, enabledSemesters],
    queryFn: () => api.getPassbookReport(scope),
    enabled: moduleSettings.isSuccess,
  });
  const report = useMemo(() => query.data ? summarizePassbooks(query.data) : null, [query.data]);
  const outstandingQuery = useQuery({
    queryKey: ['fees', 'passbook-outstanding', outstandingScope, enabledSemesters],
    queryFn: () => api.getPassbookReport(outstandingScope),
    enabled: moduleSettings.isSuccess,
  });
  const outstandingReport = useMemo(() => outstandingQuery.data ? summarizePassbooks(outstandingQuery.data) : null, [outstandingQuery.data]);
  const noDueQuery = useQuery({
    queryKey: ['fees', 'passbook-no-dues', noDueScope, enabledSemesters],
    queryFn: () => api.getPassbookReport(noDueScope),
    enabled: moduleSettings.isSuccess,
  });
  const noDueReport = useMemo(() => noDueQuery.data ? summarizePassbooks(noDueQuery.data) : null, [noDueQuery.data]);
  const outstandingRows = useMemo<PassbookOutstandingRow[]>(() => outstandingReport?.students.flatMap(({ student, accounts }) =>
    FEE_ACCOUNTS.filter((account) => (outstandingAccount === 'ALL' || outstandingAccount === account) && accounts[account].due > 0)
      .map((account) => ({ student, account, duePaise: accounts[account].due }))) ?? [], [outstandingReport, outstandingAccount]);
  const noDueStudents = useMemo(() => noDueReport?.students.filter(({ accounts }) =>
    FEE_ACCOUNTS.filter((account) => noDueAccount === 'ALL' || noDueAccount === account)
      .every((account) => accounts[account].due === 0)) ?? [], [noDueReport, noDueAccount]);
  const noDueStudentIds = useMemo(() => new Set(noDueStudents.map(({ student }) => student.id)), [noDueStudents]);
  const noDuePassbooks = useMemo(() => noDueQuery.data?.filter(({ student }) => noDueStudentIds.has(student.id)) ?? [],
    [noDueQuery.data, noDueStudentIds]);
  const money = (amount: number) => formatINR(amount / 100);

  async function download(format: 'excel' | 'pdf') {
    if (!query.data?.length || downloading) return;
    setDownloading(format);
    try {
      if (format === 'excel') {
        const { downloadPassbookReportExcel } = await import('../../utils/feePassbookExcel');
        await downloadPassbookReportExcel(query.data, scope);
      } else {
        const { downloadPassbookReportPdf } = await import('../../utils/feePassbookReportPdf');
        await downloadPassbookReportPdf(query.data, scope);
        await api.logPdfDownload({ document: 'PASSBOOK_REPORT', semester: scope, count: query.data.length }).catch(() => undefined);
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not download the report.', 'error');
    } finally {
      setDownloading(null);
    }
  }

  async function downloadOutstanding(format: 'excel' | 'pdf') {
    if (!outstandingRows.length || downloading) return;
    setDownloading(format);
    try {
      if (format === 'excel') {
        const { downloadPassbookOutstandingExcel } = await import('../../utils/feePassbookExcel');
        await downloadPassbookOutstandingExcel(outstandingRows, outstandingScope, outstandingAccount);
      } else {
        const { downloadPassbookOutstandingPdf } = await import('../../utils/feeOutstandingPdf');
        await downloadPassbookOutstandingPdf(outstandingRows, outstandingScope, outstandingAccount);
        await api.logPdfDownload({ document: 'OUTSTANDING_DUES', semester: outstandingScope, account: outstandingAccount, count: outstandingRows.length }).catch(() => undefined);
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not download the outstanding dues report.', 'error');
    } finally {
      setDownloading(null);
    }
  }

  async function downloadNoDues(format: 'excel' | 'pdf') {
    if (!noDuePassbooks.length || downloading) return;
    setDownloading(format);
    try {
      if (format === 'excel') {
        const { downloadPassbookNoDuesExcel } = await import('../../utils/feePassbookExcel');
        await downloadPassbookNoDuesExcel(noDuePassbooks, noDueScope, noDueAccount);
      } else {
        const { downloadPassbookNoDuesPdf } = await import('../../utils/feeNoDuesPdf');
        await downloadPassbookNoDuesPdf(noDuePassbooks, noDueScope, noDueAccount);
        await api.logPdfDownload({ document: 'NO_DUES_REPORT', semester: noDueScope, account: noDueAccount, count: noDuePassbooks.length }).catch(() => undefined);
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not download the no-dues report.', 'error');
    } finally {
      setDownloading(null);
    }
  }

  return (
    <section className="space-y-4">
      {moduleSettings.isError && <ErrorBanner message="Could not load enabled semesters." onRetry={() => void moduleSettings.refetch()} />}
      {query.isPending && <LoadingSkeleton />}
      {query.isError && <ErrorBanner message="Could not load the fee report." onRetry={() => void query.refetch()} />}
      <details className="group rounded-2xl border border-amber-200 bg-amber-50/40 p-3 sm:p-4" aria-label="Outstanding fee dues">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
          <div>
          <div className="flex flex-wrap items-baseline gap-x-2">
            <h2 className="font-semibold text-slate-900">Outstanding Dues</h2>
            {outstandingReport && <span className="text-xs font-semibold text-amber-900">({outstandingRows.length} balances)</span>}
          </div>
          <p className="mt-1 text-xs text-slate-600">Only students with a positive balance are included. Cleared accounts and advances are excluded.</p>
          </div>
          <span className="shrink-0 text-xs font-semibold text-teal-700 group-open:hidden">Expand</span>
          <span className="hidden shrink-0 text-xs font-semibold text-teal-700 group-open:inline">Collapse</span>
        </summary>
        <div className="mt-3 space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="Semester" value={outstandingScope} onChange={(event) => setOutstandingScope(event.target.value === 'ALL' ? 'ALL' : Number(event.target.value))}>
            <option value="ALL">All enabled semesters</option>
            {enabledSemesters.map((semester) =>
              <option key={semester} value={semester}>Semester {semester}</option>)}
          </Select>
          <Select label="Fee account" value={outstandingAccount} onChange={(event) => setOutstandingAccount(event.target.value as FeeAccount | 'ALL')}>
            <option value="ALL">All three accounts</option>
            {FEE_ACCOUNTS.map((account) => <option key={account} value={account}>{FEE_ACCOUNT_LABELS[account]}</option>)}
          </Select>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          {outstandingQuery.isPending ? <span className="text-sm text-slate-600">Loading balances…</span> : outstandingReport && (
            <p className="text-sm font-medium text-slate-700">
              {new Set(outstandingRows.map(({ student }) => student.id)).size} students · {outstandingRows.length} outstanding account balances · {money(outstandingRows.reduce((sum, row) => sum + row.duePaise, 0))} total due
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={!outstandingRows.length || !!downloading}
              loading={downloading === 'excel'} onClick={() => void downloadOutstanding('excel')}>Export Dues Excel</Button>
            <Button size="sm" variant="outline" disabled={!outstandingRows.length || !!downloading}
              loading={downloading === 'pdf'} onClick={() => void downloadOutstanding('pdf')}>Export Dues PDF</Button>
          </div>
        </div>
        {outstandingQuery.isError && <ErrorBanner message="Could not load outstanding balances." onRetry={() => void outstandingQuery.refetch()} />}
        {outstandingReport && !outstandingQuery.isError && (outstandingRows.length ? (
          <div className="overflow-x-auto rounded-xl border border-amber-200 bg-white">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-amber-50 text-xs text-slate-600">
                <tr><th className="px-3 py-2">Semester</th><th className="px-3 py-2">Reg No.</th><th className="px-3 py-2">Roll No.</th><th className="px-3 py-2">Student</th><th className="px-3 py-2">Fee Account</th><th className="px-3 py-2 text-right">Due</th><th className="px-3 py-2" /></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {outstandingRows.map(({ student, account, duePaise }) => <tr key={`${student.id}:${account}`}>
                  <td className="px-3 py-2">Sem {student.semester}</td><td className="px-3 py-2">{student.registrationNumber || '—'}</td>
                  <td className="px-3 py-2">{student.rollNumber}</td><td className="px-3 py-2 font-medium">{student.name}</td>
                  <td className="px-3 py-2" style={{ color: FEE_ACCOUNT_COLOURS[account].accent }}>{FEE_ACCOUNT_LABELS[account]}</td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums text-rose-800">{money(duePaise)}</td>
                  <td className="px-3 py-2 text-right"><Button size="sm" variant="outline" onClick={() => onOpenStudent(student.id)}>Passbook</Button></td>
                </tr>)}
              </tbody>
            </table>
          </div>
        ) : <p className="rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-600">No outstanding balances for these filters.</p>)}
        </div>
      </details>
      <details className="group rounded-2xl border border-emerald-200 bg-emerald-50/40 p-3 sm:p-4" aria-label="Students with no outstanding dues">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-baseline gap-x-2">
              <h2 className="font-semibold text-slate-900">Students With No Dues</h2>
              {outstandingReport && <span className="text-xs font-semibold text-emerald-900">({noDueStudents.length} {noDueStudents.length === 1 ? 'student' : 'students'})</span>}
            </div>
            <p className="mt-1 text-xs text-slate-600">Students with no balance due in the selected account(s).</p>
          </div>
          <span className="shrink-0 text-xs font-semibold text-teal-700 group-open:hidden">Expand</span>
          <span className="hidden shrink-0 text-xs font-semibold text-teal-700 group-open:inline">Collapse</span>
        </summary>
        <div className="mt-3 space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Select label="Semester" value={noDueScope} onChange={(event) => setNoDueScope(event.target.value === 'ALL' ? 'ALL' : Number(event.target.value))}>
              <option value="ALL">All enabled semesters</option>
              {enabledSemesters.map((semester) => <option key={semester} value={semester}>Semester {semester}</option>)}
            </Select>
            <Select label="Fee account" value={noDueAccount} onChange={(event) => setNoDueAccount(event.target.value as FeeAccount | 'ALL')}>
              <option value="ALL">All three accounts</option>
              {FEE_ACCOUNTS.map((account) => <option key={account} value={account}>{FEE_ACCOUNT_LABELS[account]}</option>)}
            </Select>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            {noDueQuery.isPending ? <span className="text-sm text-slate-600">Loading balances...</span> : noDueReport && (
              <p className="text-sm font-medium text-slate-700">{noDueStudents.length} students with no balance due · {noDueAccount === 'ALL' ? 'All three accounts' : FEE_ACCOUNT_LABELS[noDueAccount]}</p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={!noDuePassbooks.length || !!downloading}
                loading={downloading === 'excel'} onClick={() => void downloadNoDues('excel')}>Export No-Dues Excel</Button>
              <Button size="sm" variant="outline" disabled={!noDuePassbooks.length || !!downloading}
                loading={downloading === 'pdf'} onClick={() => void downloadNoDues('pdf')}>Export No-Dues PDF</Button>
            </div>
          </div>
          {noDueQuery.isPending && <LoadingSkeleton rows={2} />}
          {noDueQuery.isError && <ErrorBanner message="Could not load students with no dues." onRetry={() => void noDueQuery.refetch()} />}
          {noDueReport && !noDueQuery.isError && (noDueStudents.length ? (
            <div className="overflow-x-auto rounded-xl border border-emerald-200 bg-white">
              <table className="w-full min-w-[600px] text-left text-sm">
                <thead className="bg-emerald-50 text-xs text-slate-600">
                  <tr><th className="px-3 py-2">Semester</th><th className="px-3 py-2">Reg No.</th><th className="px-3 py-2">Roll No.</th><th className="px-3 py-2">Student</th><th className="px-3 py-2" /></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {noDueStudents.map(({ student }) => <tr key={student.id}>
                    <td className="px-3 py-2">Sem {student.semester}</td>
                    <td className="px-3 py-2">{student.registrationNumber || '—'}</td>
                    <td className="px-3 py-2">{student.rollNumber}</td>
                    <td className="px-3 py-2 font-medium">{student.name}</td>
                    <td className="px-3 py-2 text-right"><Button size="sm" variant="outline" onClick={() => onOpenStudent(student.id)}>Passbook</Button></td>
                  </tr>)}
                </tbody>
              </table>
            </div>
          ) : <p className="rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-600">No students with cleared balances for these filters.</p>)}
        </div>
      </details>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Select label="Semester" value={scope} onChange={(event) => setScope(event.target.value === 'ALL' ? 'ALL' : Number(event.target.value))}>
          <option value="ALL">All enabled semesters</option>
          {enabledSemesters.map((semester) => <option key={semester} value={semester}>Semester {semester}</option>)}
        </Select>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={!report?.students.length || !!downloading}
            loading={downloading === 'excel'} onClick={() => void download('excel')}>Export Excel</Button>
          <Button size="sm" variant="outline" disabled={!report?.students.length || !!downloading}
            loading={downloading === 'pdf'} onClick={() => void download('pdf')}>Export PDF</Button>
        </div>
      </div>
      {report && <>
        <p className="text-sm text-slate-600">{report.students.length} active {report.students.length === 1 ? 'student' : 'students'} · Current semester</p>
        <div className="grid gap-2 md:grid-cols-3">
          {FEE_ACCOUNTS.map((account) => {
            const totals = report.totals[account];
            const colour = FEE_ACCOUNT_COLOURS[account];
            return <div key={account} className="rounded-xl border p-3 text-sm" style={{ borderColor: colour.border, backgroundColor: colour.tint }}>
              <h3 className="font-semibold" style={{ color: colour.accent }}>{FEE_ACCOUNT_LABELS[account]}</h3>
              <dl className="mt-2 grid grid-cols-2 gap-y-1">
                <dt className="flex items-center gap-1"><ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5 text-rose-700" />Debits</dt><dd className="text-right">{money(totals.debits)}</dd>
                <dt className="flex items-center gap-1"><ArrowDownLeft aria-hidden="true" className="h-3.5 w-3.5 text-green-700" />Credits</dt><dd className="text-right">{money(totals.credits)}</dd>
                <dt>Due</dt><dd className="text-right font-semibold text-rose-800">{money(totals.due)}</dd>
                <dt>Advance</dt><dd className="text-right font-semibold text-green-800">{money(totals.advance)}</dd>
                <dt>Net balance</dt><dd className="text-right">{money(totals.net)}</dd>
              </dl>
            </div>;
          })}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {report.semesters.map(([semester, group]) => (
            <button key={semester} type="button" aria-expanded={expandedSemester === semester}
              onClick={() => setExpandedSemester((current) => current === semester ? null : semester)}
              className={`min-h-11 rounded-xl border px-3 py-2 text-left text-sm font-semibold transition-colors ${expandedSemester === semester
                ? 'border-teal-700 bg-teal-700 text-white' : 'border-slate-200 bg-white text-slate-800 hover:border-teal-600 hover:bg-teal-50'}`}>
              Semester {semester} · {group.count} {group.count === 1 ? 'student' : 'students'}
            </button>
          ))}
        </div>
        {expandedSemester !== null && (() => {
          const group = report.semesters.find(([semester]) => semester === expandedSemester)?.[1];
          if (!group) return null;
          return <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <h3 className="text-sm font-semibold">Semester {expandedSemester} · {group.count} {group.count === 1 ? 'student' : 'students'}</h3>
              <Button size="sm" variant="outline" onClick={() => setExpandedSemester(null)}>Collapse</Button>
            </div>
            <div className="border-y border-slate-200 px-4 py-2">
              {FEE_ACCOUNTS.map((account) => <p key={account} className="py-1 text-sm">
                <strong style={{ color: FEE_ACCOUNT_COLOURS[account].accent }}>{FEE_ACCOUNT_LABELS[account]}</strong>
                {' · '}{money(group.totals[account].due)} due · {money(group.totals[account].advance)} advance
              </p>)}
            </div>
            <ul className="divide-y divide-slate-200">
              {report.students.filter(({ student }) => student.semester === expandedSemester).map(({ student, accounts }) =>
                <li key={student.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                  <div>
                    <p className="font-medium">{student.rollNumber} · {student.name}</p>
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                      {FEE_ACCOUNTS.map((account) => <span key={account} style={{ color: FEE_ACCOUNT_COLOURS[account].accent }}>
                        {FEE_ACCOUNT_LABELS[account]} · {passbookBalanceLabel(accounts[account].net)}
                      </span>)}
                    </div>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => onOpenStudent(student.id)}>Open Passbook</Button>
                </li>)}
            </ul>
          </div>;
        })()}
      </>}
    </section>
  );
}
