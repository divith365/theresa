import { useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client';
import { FEE_ACCOUNTS, FEE_ACCOUNT_COLOURS, FEE_ACCOUNT_LABELS, type PassbookReportScope } from '../../../shared/feePassbook';
import { summarizePassbooks } from '../../../shared/passbookReport';
import { useToast } from '../../context/ToastContext';
import { formatINR } from '../../utils/date';
import { Button } from '../ui/Button';
import { Select } from '../ui/Input';
import { ErrorBanner, LoadingSkeleton } from '../ui/States';
import { passbookBalanceLabel } from './FeePassbook';

export function PassbookReports({ onOpenStudent }: { onOpenStudent: (studentId: string) => void }) {
  const [scope, setScope] = useState<PassbookReportScope>('ALL');
  const [downloading, setDownloading] = useState<'pdf' | 'excel' | null>(null);
  const { showToast } = useToast();
  const query = useQuery({ queryKey: ['fees', 'passbook-report', scope], queryFn: () => api.getPassbookReport(scope) });
  const report = useMemo(() => query.data ? summarizePassbooks(query.data) : null, [query.data]);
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
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not download the report.', 'error');
    } finally {
      setDownloading(null);
    }
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Select label="Semester" value={scope} onChange={(event) => setScope(event.target.value === 'ALL' ? 'ALL' : Number(event.target.value))}>
          <option value="ALL">All semesters</option>
          {Array.from({ length: 8 }, (_, index) => index + 1).map((semester) =>
            <option key={semester} value={semester}>Semester {semester}</option>)}
        </Select>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={!report?.students.length || !!downloading}
            loading={downloading === 'excel'} onClick={() => void download('excel')}>Export Excel</Button>
          <Button size="sm" variant="outline" disabled={!report?.students.length || !!downloading}
            loading={downloading === 'pdf'} onClick={() => void download('pdf')}>Export PDF</Button>
        </div>
      </div>
      {query.isPending && <LoadingSkeleton />}
      {query.isError && <ErrorBanner message="Could not load the fee report." onRetry={() => void query.refetch()} />}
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
        {report.semesters.map(([semester, group]) => (
          <details key={semester} open={scope !== 'ALL'} className="rounded-xl border border-slate-200 bg-white">
            <summary className="cursor-pointer px-4 py-3 text-sm font-semibold">Semester {semester} · {group.count} students</summary>
            <div className="border-t border-slate-200 px-4 py-2">
              {FEE_ACCOUNTS.map((account) => <p key={account} className="py-1 text-sm">
                <strong style={{ color: FEE_ACCOUNT_COLOURS[account].accent }}>{FEE_ACCOUNT_LABELS[account]}</strong>
                {' · '}{money(group.totals[account].due)} due · {money(group.totals[account].advance)} advance
              </p>)}
            </div>
            <ul className="divide-y divide-slate-200 border-t border-slate-200">
              {report.students.filter(({ student }) => student.semester === semester).map(({ student, accounts }) =>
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
          </details>
        ))}
      </>}
    </section>
  );
}
