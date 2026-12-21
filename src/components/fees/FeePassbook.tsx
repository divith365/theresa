import { useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Download } from 'lucide-react';
import { api } from '../../api/client';
import {
  FEE_ACCOUNTS, FEE_ACCOUNT_COLOURS, FEE_ACCOUNT_LABELS, FEE_ENTRY_COLOURS,
  passbookEntryLabel, formatPassbookPeriod, passbookBalance, passbookRows, type FeeAccount, type PassbookEntry, type PassbookStudent,
} from '../../../shared/feePassbook';
import { useToast } from '../../context/ToastContext';
import { formatDateDMY, formatINR, getISTDateKey } from '../../utils/date';
import { downloadFeePassbookPdf, type PassbookPdfOptions } from '../../utils/feePassbookPdf';
import { downloadOfficialFeeReceipt, downloadOfficialReceiptWithProof } from '../../utils/officialFeeReceipt';
import { Button } from '../ui/Button';
import { Input, Select } from '../ui/Input';
import { Modal } from '../ui/Modal';
import { PaymentRecordDownload } from './PaymentRecordDownload';

export function passbookBalanceLabel(paise: number) {
  if (!paise) return 'Settled';
  return `${formatINR(Math.abs(paise) / 100)} ${paise > 0 ? 'due' : 'advance'}`;
}

export function FeePassbook({ entries, student, admin = false }: {
  entries: PassbookEntry[];
  student: PassbookStudent;
  admin?: boolean;
}) {
  const [account, setAccount] = useState<FeeAccount | 'ALL'>('ALL');
  const [downloading, setDownloading] = useState<'pdf' | 'excel' | null>(null);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [downloadKind, setDownloadKind] = useState<PassbookPdfOptions['kind']>('summary');
  const [datePreset, setDatePreset] = useState('month');
  const today = getISTDateKey(new Date().toISOString());
  const [customFrom, setCustomFrom] = useState(`${today.slice(0, 7)}-01`);
  const [customTo, setCustomTo] = useState(today);
  const { showToast } = useToast();
  const accounts = account === 'ALL' ? FEE_ACCOUNTS : [account];
  const selectedRows = accounts.flatMap((value) => passbookRows(entries, value))
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  const [year, month] = today.split('-').map(Number);
  const rangeFrom = datePreset === 'custom' ? customFrom : datePreset === 'quarter'
    ? new Date(Date.UTC(year, month - 3, 1)).toISOString().slice(0, 10)
    : `${today.slice(0, 7)}-01`;
  const rangeTo = datePreset === 'custom' ? customTo : today;
  const invalidRange = !rangeFrom || !rangeTo || rangeFrom > rangeTo || rangeTo > today;

  async function exportPassbook(format: 'pdf' | 'excel', options?: PassbookPdfOptions) {
    setDownloading(format);
    try {
      if (format === 'pdf') {
        await downloadFeePassbookPdf({ entries, student }, options);
        setDownloadOpen(false);
        await api.logPdfDownload({ document: 'STUDENT_PASSBOOK', studentId: student.id, semester: student.semester }).catch(() => undefined);
      }
      else if (admin) {
        const { downloadPassbookExcel } = await import('../../utils/feePassbookExcel');
        await downloadPassbookExcel({ student, entries });
      }
    } catch {
      showToast('Could not download the passbook.', 'error');
    } finally {
      setDownloading(null);
    }
  }
  return (
    <section className="space-y-3" aria-label="Fee passbook">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold text-slate-900">{student.name}</h2>
          <p className="text-xs text-slate-600">
            {student.registrationNumber && `Reg No. ${student.registrationNumber} · `}
            Roll No. {student.rollNumber} · Semester {student.semester}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" loading={downloading === 'pdf'} disabled={downloading !== null}
            leftIcon={<Download className="h-4 w-4" />} onClick={() => { setDownloadKind('summary'); setDownloadOpen(true); }}>
            <span className="sm:hidden">Passbook</span><span className="hidden sm:inline">Download Passbook PDF</span>
          </Button>
          {admin && <>
            <Button size="sm" variant="outline" loading={downloading === 'excel'} disabled={downloading !== null}
              aria-label="Download Passbook Excel" onClick={() => void exportPassbook('excel')}>
              <span className="sm:hidden">Excel</span><span className="hidden sm:inline">Download Passbook Excel</span>
            </Button>
            <PaymentRecordDownload studentId={student.id} disabled={downloading !== null} />
          </>}
        </div>
      </div>
      <Modal open={downloadOpen} onClose={() => { if (!downloading) setDownloadOpen(false); }} title="Download Passbook" maxWidthClass="max-w-sm">
        <form className="space-y-3" onSubmit={(event) => {
          event.preventDefault();
          if (downloading || (downloadKind === 'range' && invalidRange)) return;
          const options: PassbookPdfOptions = downloadKind === 'range'
            ? { kind: 'range', from: rangeFrom, to: rangeTo }
            : { kind: downloadKind };
          void exportPassbook('pdf', options);
        }}>
          <Select label="PDF type" value={downloadKind} disabled={Boolean(downloading)}
            onChange={(event) => setDownloadKind(event.target.value as PassbookPdfOptions['kind'])}>
            <option value="summary">Balance Summary</option>
            <option value="range">Transactions by Date</option>
            <option value="full">Full History</option>
          </Select>
          {downloadKind === 'range' && <>
            <Select label="Date range" value={datePreset} disabled={Boolean(downloading)} onChange={(event) => setDatePreset(event.target.value)}>
              <option value="month">This Month</option>
              <option value="quarter">Last 3 Months</option>
              <option value="custom">Custom Range</option>
            </Select>
            {datePreset === 'custom' ? (
              <div className="grid gap-2 sm:grid-cols-2">
                <Input label="From" type="date" value={customFrom} max={customTo || today}
                  onChange={(event) => setCustomFrom(event.target.value)} required />
                <Input label="To" type="date" value={customTo} min={customFrom || undefined} max={today}
                  onChange={(event) => setCustomTo(event.target.value)} required />
              </div>
            ) : <p className="text-xs text-slate-600">{formatDateDMY(rangeFrom)} to {formatDateDMY(rangeTo)}</p>}
          </>}
          <Button type="submit" fullWidth loading={downloading === 'pdf'}
            disabled={downloadKind === 'range' && invalidRange}>Download PDF</Button>
        </form>
      </Modal>
      <div className="grid gap-2 sm:grid-cols-3">
        {FEE_ACCOUNTS.map((value) => {
          const balance = passbookBalance(entries, value);
          const colour = FEE_ACCOUNT_COLOURS[value];
          const active = account === value;
          return <button key={value} type="button" aria-pressed={active} onClick={() => setAccount(value)}
            className="rounded-xl border p-3 text-left text-sm"
            style={{ borderColor: active ? colour.accent : colour.border, backgroundColor: colour.tint }}>
            <span className="block font-semibold" style={{ color: colour.accent }}>{FEE_ACCOUNT_LABELS[value]}</span>
            <span className={balance > 0 ? 'text-amber-800' : 'text-teal-800'}>
              {passbookBalanceLabel(balance)}
            </span>
          </button>;
        })}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-900">{account === 'ALL' ? 'All transactions' : FEE_ACCOUNT_LABELS[account]}</h3>
        <Button size="sm" variant="outline" aria-pressed={account === 'ALL'} onClick={() => setAccount('ALL')}>All accounts</Button>
      </div>
      {!selectedRows.length ? <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">
        {account === 'ALL' ? 'No fee transactions have been posted to this passbook yet.' : 'No entries in this account.'}
      </p>
        : <ul className="divide-y divide-slate-200 rounded-xl border bg-white"
          style={{ borderColor: account === 'ALL' ? '#e2e8f0' : FEE_ACCOUNT_COLOURS[account].border }}>
          {selectedRows.map((row) => (
            <li key={row.id} className="flex flex-wrap justify-between gap-2 px-4 py-3 text-sm">
              <div className="min-w-0">
                {account === 'ALL' && <p className="text-xs font-semibold" style={{ color: FEE_ACCOUNT_COLOURS[row.account].accent }}>
                  {FEE_ACCOUNT_LABELS[row.account]}
                </p>}
                <p className="font-medium text-slate-900 break-words">{row.reason}</p>
                <p className="text-xs text-slate-600">{formatDateDMY(getISTDateKey(row.date))} · {passbookEntryLabel(row)}{row.period && ` · ${formatPassbookPeriod(row.account, row.period)}`}</p>
                {row.studentNote && <p className="mt-1 break-words text-xs text-slate-700">Student note: {row.studentNote}</p>}
                {row.adminNote && row.adminNote !== row.reason && <p className="mt-1 break-words text-xs text-slate-700">Admin note: {row.adminNote}</p>}
                {row.receiptId && row.receiptNumber && <button type="button" className="mt-1 text-xs font-medium text-teal-700 underline"
                  onClick={() => void (admin ? downloadOfficialFeeReceipt(row.receiptId!) : downloadOfficialReceiptWithProof(row.receiptId!))
                    .catch((error) => showToast(error instanceof Error ? error.message : 'Could not download receipt.', 'error'))}>
                  Receipt #{row.receiptNumber}
                </button>}
              </div>
              <div className="text-right">
                <p className="inline-flex items-center justify-end gap-1 font-semibold" style={{ color: row.amountPaise > 0 ? FEE_ENTRY_COLOURS.debit : FEE_ENTRY_COLOURS.credit }}>
                  {row.amountPaise > 0
                    ? <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" />
                    : <ArrowDownLeft aria-hidden="true" className="h-3.5 w-3.5" />}
                  {formatINR(Math.abs(row.amountPaise) / 100)} {row.amountPaise > 0 ? 'debit' : 'credit'}
                </p>
                <p className="text-xs text-slate-600">{row.balance === null ? 'Historical payment' : `Account balance: ${passbookBalanceLabel(row.balance)}`}</p>
              </div>
            </li>
          ))}
        </ul>}
    </section>
  );
}
