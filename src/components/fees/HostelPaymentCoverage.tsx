import { HOSTEL_COMPONENTS, HOSTEL_LABELS, monthlyAllocations, type HostelComponent } from '../../../shared/hostelFees';
import type { StudentFeeReceipt } from '../../types';
import { formatINR, formatMonthYYYYMM } from '../../utils/date';

export function HostelPaymentCoverage({ receipts, rates, currentMonth }: {
  receipts: StudentFeeReceipt[];
  rates: Record<HostelComponent, number | null>;
  currentMonth: string;
}) {
  return (
    <section aria-label="Hostel fee coverage" className="grid gap-3 sm:grid-cols-2">
      {HOSTEL_COMPONENTS.map((component) => {
        const months = new Map<string, Array<{ amount: number; receipt: StudentFeeReceipt }>>([[currentMonth, []]]);
        for (const receipt of receipts) {
          if (receipt.status !== 'RECEIVED') continue;
          for (const allocation of receipt.hostelAllocations ?? []) {
            if (allocation.component !== component) continue;
            for (const line of monthlyAllocations(allocation)) {
              const payments = months.get(line.month) ?? [];
              payments.push({ amount: line.amount, receipt });
              months.set(line.month, payments);
            }
          }
        }
        const rate = rates[component];
        const currentPaid = months.get(currentMonth)!.reduce((sum, line) => sum + Math.round(line.amount * 100), 0);
        const due = rate === null ? null : Math.max(0, Math.round(rate * 100) - currentPaid) / 100;
        return (
          <details key={component} className="rounded-2xl border border-slate-200 bg-white p-4">
            <summary className="cursor-pointer text-sm font-semibold text-slate-900">
              {HOSTEL_LABELS[component]} · {formatMonthYYYYMM(currentMonth)}
              {due !== null && ` · ${due > 0 ? `${formatINR(due)} balance due` : 'Paid'}`}
            </summary>
            <p className="mt-2 text-xs text-slate-600">
              {rate === null ? 'Monthly rate is not set.' : `Monthly rate: ${formatINR(rate)}`}
            </p>
            <ul className="mt-2 divide-y divide-slate-100 text-sm">
              {[...months].sort(([a], [b]) => a.localeCompare(b)).map(([month, lines]) => {
                const paise = lines.reduce((sum, line) => sum + Math.round(line.amount * 100), 0);
                const state = rate !== null && paise >= Math.round(rate * 100)
                  ? (rate === 0 && paise === 0 ? 'Waived' : 'Paid')
                  : paise > 0 ? (rate === null ? 'Received' : 'Part paid') : 'Unpaid';
                return (
                  <li key={month} className="py-2">
                    <div className="flex flex-wrap justify-between gap-1">
                      <span>{formatMonthYYYYMM(month)}</span>
                      <span className="font-medium">{state} · {formatINR(paise / 100)}</span>
                    </div>
                    {lines.map(({ receipt, amount }) => (
                      <p key={receipt.id} className="text-xs text-slate-500">
                        {receipt.officialReceiptNumber ? `Receipt #${receipt.officialReceiptNumber}` : 'Verified payment'}
                        {receipt.receivedDate && ` · ${receipt.receivedDate}`} · {formatINR(amount)}
                      </p>
                    ))}
                  </li>
                );
              })}
            </ul>
          </details>
        );
      })}
    </section>
  );
}
