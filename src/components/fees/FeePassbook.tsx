import { useState } from 'react';
import { Download } from 'lucide-react';
import { FEE_ACCOUNTS, FEE_ACCOUNT_LABELS, passbookBalance, type FeeAccount, type PassbookEntry } from '../../../shared/feePassbook';
import { useToast } from '../../context/ToastContext';
import { formatDateDMY, formatINR, getISTDateKey } from '../../utils/date';
import { downloadOfficialFeeReceipt } from '../../utils/officialFeeReceipt';
import { Button } from '../ui/Button';

export function passbookBalanceLabel(paise: number) {
  if (!paise) return 'Settled';
  return `${formatINR(Math.abs(paise) / 100)} ${paise > 0 ? 'due' : 'advance'}`;
}

const entryLabels: Record<PassbookEntry['kind'], string> = {
  BILL: 'Fee charge', CHARGE: 'Other charge', CREDIT: 'Credit adjustment', REFUND: 'Refund paid', PAYMENT: 'Payment',
};

function entryDate(entry: PassbookEntry) {
  return formatDateDMY(getISTDateKey(entry.date));
}

function accountRows(entries: PassbookEntry[], account: FeeAccount) {
  let balance = 0;
  return entries.filter((entry) => entry.account === account)
    .map((entry) => ({ ...entry, balance: entry.historical ? null : balance += entry.amountPaise }));
}

async function downloadPassbook(entries: PassbookEntry[], name: string, rollNumber: string) {
  const XLSX = await import('xlsx');
  const workbook = XLSX.utils.book_new();
  for (const account of FEE_ACCOUNTS) {
    const rows = accountRows(entries, account);
    const sheet = XLSX.utils.aoa_to_sheet([
      [name, rollNumber, FEE_ACCOUNT_LABELS[account]],
      ['Date', 'Type', 'Description', 'Billing period', 'Receipt no.', 'Debit (₹)', 'Credit (₹)', 'Balance (₹, + due / - advance)'],
      ...rows.map((row) => [entryDate(row), row.historical ? 'Historical payment' : entryLabels[row.kind], row.reason, row.period, row.receiptNumber,
        row.amountPaise > 0 ? row.amountPaise / 100 : null, row.amountPaise < 0 ? -row.amountPaise / 100 : null,
        row.balance === null ? null : row.balance / 100]),
    ]);
    sheet['!cols'] = [14, 20, 38, 16, 13, 15, 15, 30].map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(workbook, sheet, FEE_ACCOUNT_LABELS[account]);
  }
  XLSX.writeFile(workbook, `Fee-Passbook-${rollNumber.replace(/[^a-zA-Z0-9-]/g, '-')}.xlsx`);
}

export function FeePassbook({ entries, name, rollNumber }: { entries: PassbookEntry[]; name: string; rollNumber: string }) {
  const [account, setAccount] = useState<FeeAccount>('COLLEGE');
  const [downloading, setDownloading] = useState(false);
  const { showToast } = useToast();
  const selectedRows = accountRows(entries, account);
  async function exportPassbook() {
    setDownloading(true);
    try {
      await downloadPassbook(entries, name, rollNumber);
    } catch {
      showToast('Could not download the passbook.', 'error');
    } finally {
      setDownloading(false);
    }
  }
  return (
    <section className="space-y-3" aria-label="Fee passbook">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-slate-900">{name} · {rollNumber}</h2>
        <Button size="sm" variant="outline" loading={downloading} disabled={!entries.length}
          leftIcon={<Download className="h-4 w-4" />} onClick={() => void exportPassbook()}>Download Passbook</Button>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        {FEE_ACCOUNTS.map((value) => {
          const balance = passbookBalance(entries, value);
          return <button key={value} type="button" aria-pressed={account === value} onClick={() => setAccount(value)}
            className={`rounded-xl border p-3 text-left text-sm ${account === value ? 'border-teal-600 bg-teal-50' : 'border-slate-200 bg-white'}`}>
            <span className="block font-semibold text-slate-800">{FEE_ACCOUNT_LABELS[value]}</span>
            <span className={balance > 0 ? 'text-amber-800' : 'text-teal-800'}>
              {passbookBalanceLabel(balance)}
            </span>
          </button>;
        })}
      </div>
      {!selectedRows.length ? <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">No entries in this account.</p>
        : <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
          {selectedRows.slice().reverse().map((row) => (
            <li key={row.id} className="flex flex-wrap justify-between gap-2 px-4 py-3 text-sm">
              <div className="min-w-0">
                <p className="font-medium text-slate-900 break-words">{row.reason}</p>
                <p className="text-xs text-slate-600">{entryDate(row)} · {entryLabels[row.kind]}{row.period && ` · ${row.period}`}</p>
                {row.receiptId && row.receiptNumber && <button type="button" className="mt-1 text-xs font-medium text-teal-700 underline"
                  onClick={() => void downloadOfficialFeeReceipt(row.receiptId!).catch((error) => showToast(error.message, 'error'))}>
                  Receipt #{row.receiptNumber}
                </button>}
              </div>
              <div className="text-right">
                <p className="font-medium text-slate-900">{formatINR(Math.abs(row.amountPaise) / 100)} {row.amountPaise > 0 ? 'debit' : 'credit'}</p>
                <p className="text-xs text-slate-600">{row.balance === null ? 'Historical payment' : passbookBalanceLabel(row.balance)}</p>
              </div>
            </li>
          ))}
        </ul>}
    </section>
  );
}
