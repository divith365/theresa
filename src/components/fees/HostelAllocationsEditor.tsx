import { HOSTEL_COMPONENTS, HOSTEL_LABELS, monthsInRange, type HostelAllocation, type HostelComponent } from '../../../shared/hostelFees';
import { parseFeeAmount } from '../../../shared/feeAmounts';
import { formatINR, formatMonthYYYYMM } from '../../utils/date';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { HostelMonthSelect } from './HostelMonthSelect';

type Draft = Omit<HostelAllocation, 'amount'> & { amount: string };
export type HostelDraft = Draft[];

export function toHostelDraft(allocations: HostelAllocation[] = []): HostelDraft {
  return allocations.map((item) => ({ ...item, amount: String(item.amount) }));
}

export function HostelAllocationsEditor({ value, onChange, month, rates, previouslyPaid = {}, paymentAmount = '', disabled }: {
  value: HostelDraft;
  onChange: (value: HostelDraft) => void;
  month: string;
  rates?: Record<HostelComponent, number | null>;
  previouslyPaid?: Partial<Record<HostelComponent, number>>;
  paymentAmount?: string;
  disabled?: boolean;
}) {
  const update = (component: HostelComponent, patch: Partial<Draft>) => onChange(
    value.map((item) => item.component === component ? { ...item, ...patch } : item)
  );
  const allocatedPaise = value.reduce((sum, item) => sum + Math.round((parseFeeAmount(item.amount) || 0) * 100), 0);
  const payment = parseFeeAmount(paymentAmount);
  const paymentPaise = Number.isFinite(payment) ? Math.round(payment * 100) : 0;
  const updateRange = (component: HostelComponent, from: string, to: string) => {
    const entry = value.find((item) => item.component === component);
    if (!entry) return;
    const rate = rates?.[component];
    const currentCount = monthsInRange(entry.from, entry.to).length;
    const nextCount = monthsInRange(from, to).length;
    const currentAmountPaise = Math.round((parseFeeAmount(entry.amount) || 0) * 100);
    const followsMonthlyRate = rate != null && (
      (currentCount > 0 && currentAmountPaise === Math.round(rate * currentCount * 100)) ||
      (currentCount === 0 && currentAmountPaise === 0)
    );
    update(component, {
      from,
      to,
      ...(followsMonthlyRate ? { amount: String(Math.round(rate! * nextCount * 100) / 100) } : {}),
    });
  };
  return (
    <fieldset disabled={disabled} className="space-y-2">
      <legend className="mb-2 text-sm font-medium text-slate-800">Hostel fees covered by this receipt</legend>
      {HOSTEL_COMPONENTS.map((component) => {
        const entry = value.find((item) => item.component === component);
        const rate = rates?.[component];
        const count = entry ? monthsInRange(entry.from, entry.to).length : 0;
        return (
          <div key={component} className="space-y-2 rounded-xl border border-slate-200 p-3">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={Boolean(entry)} onChange={(event) => onChange(event.target.checked
                ? [...value, { component, from: month, to: month, amount: rate && rate > 0 ? String(rate) : '' }]
                : value.filter((item) => item.component !== component))} />
              {HOSTEL_LABELS[component]}{rate != null ? ` · ${formatINR(rate)}/month` : ''}
            </label>
            {entry && (
              <div className="grid gap-2 sm:grid-cols-2">
                <div>
                  <p className="mb-1 text-sm font-medium text-slate-700">From · {formatMonthYYYYMM(entry.from)}</p>
                  <HostelMonthSelect label={`${HOSTEL_LABELS[component]} from`} value={entry.from} currentYear={month.slice(0, 4)}
                    onChange={(from) => updateRange(component, from, entry.to < from ? from : entry.to)} />
                </div>
                <div>
                  <p className="mb-1 text-sm font-medium text-slate-700">Through · {formatMonthYYYYMM(entry.to)}</p>
                  <HostelMonthSelect label={`${HOSTEL_LABELS[component]} through`} value={entry.to} currentYear={month.slice(0, 4)}
                    onChange={(to) => updateRange(component, entry.from, to)} />
                </div>
                {rate != null && rate > 0 && count > 0 && (
                  <p className="text-xs text-slate-600 sm:col-span-2">
                    Expected for {count} month{count === 1 ? '' : 's'} at {formatINR(rate)}/month: <strong>{formatINR(rate * count)}</strong>
                    {' · '}Allocated: <strong>{formatINR(parseFeeAmount(entry.amount) || 0)}</strong>
                    {' · '}Due after prior payments: <strong>{formatINR(Math.max(0, rate * count - (previouslyPaid[component] ?? 0) - (parseFeeAmount(entry.amount) || 0)))}</strong>
                  </p>
                )}
                <Input label={`${HOSTEL_LABELS[component]} amount (₹)`} type="number" min="0.01" step="0.01" required value={entry.amount}
                  onChange={(event) => update(component, { amount: event.target.value })} />
                {rate != null && rate > 0 && count > 0 && (
                  <Button type="button" size="sm" variant="outline" className="self-end justify-self-start"
                    onClick={() => update(component, { amount: String(Math.round(rate * count * 100) / 100) })}>
                    Set expected amount: {formatINR(rate * count)}
                  </Button>
                )}
              </div>
            )}
          </div>
        );
      })}
      {value.length > 0 && (
        <div className="space-y-1 text-sm">
          <p className="font-medium text-slate-700">
            Allocated total: {formatINR(allocatedPaise / 100)}
            {payment > 0 && ` · Amount paid: ${formatINR(payment)}`}
          </p>
          {payment > 0 && allocatedPaise !== paymentPaise && (
            <p role="alert" className="text-rose-700">
              {allocatedPaise < paymentPaise
                ? `${formatINR((paymentPaise - allocatedPaise) / 100)} of the payment is not allocated.`
                : `Allocations exceed the payment by ${formatINR((allocatedPaise - paymentPaise) / 100)}.`}
              {' '}Make the allocated total match Amount Paid before submitting.
            </p>
          )}
        </div>
      )}
    </fieldset>
  );
}

export function HostelAllocationLines({ allocations }: { allocations?: HostelAllocation[] }) {
  if (!allocations?.length) return null;
  return (
    <ul className="space-y-1 text-xs text-slate-700">
      {allocations.map((item) => (
        <li key={item.component}>
          <strong>{HOSTEL_LABELS[item.component]}</strong> · {formatMonthYYYYMM(item.from)}
          {item.from !== item.to && ` – ${formatMonthYYYYMM(item.to)}`} · {formatINR(item.amount)}
        </li>
      ))}
    </ul>
  );
}
