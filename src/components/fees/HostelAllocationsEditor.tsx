import { HOSTEL_COMPONENTS, HOSTEL_LABELS, monthlyAllocations, monthsInRange, type HostelAllocation, type HostelComponent } from '../../../shared/hostelFees';
import { parseFeeAmount } from '../../../shared/feeAmounts';
import { formatINR, formatMonthYYYYMM } from '../../utils/date';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { HostelMonthSelect } from './HostelMonthSelect';

type Draft = Omit<HostelAllocation, 'amount'> & { amount: string; followsRate?: boolean };
export type HostelDraft = Draft[];

export function withHostelPaymentAmount(allocations: HostelDraft, paymentAmount?: string): HostelDraft {
  if (paymentAmount === undefined || allocations.length !== 1) return allocations;
  return [{ ...allocations[0], amount: paymentAmount }];
}

export function toHostelDraft(allocations: HostelAllocation[] = []): HostelDraft {
  return allocations.map((item) => ({ ...item, amount: String(item.amount) }));
}

export function HostelAllocationsEditor({ value, onChange, month, rates, verifiedPaiseByMonth, paymentAmount, disabled }: {
  value: HostelDraft;
  onChange: (value: HostelDraft) => void;
  month: string;
  rates?: Record<HostelComponent, number | null>;
  verifiedPaiseByMonth?: Record<HostelComponent, ReadonlyMap<string, number>>;
  paymentAmount?: string;
  disabled?: boolean;
}) {
  const update = (component: HostelComponent, patch: Partial<Draft>) => onChange(
    value.map((item) => item.component === component ? { ...item, ...patch } : item)
  );
  const singleFeeUsesPaymentAmount = paymentAmount !== undefined && value.length === 1;
  const allocations = withHostelPaymentAmount(value, paymentAmount);
  const allocatedPaise = allocations.reduce((sum, item) => sum + Math.round((parseFeeAmount(item.amount) || 0) * 100), 0);
  const payment = parseFeeAmount(paymentAmount);
  const paymentPaise = Number.isFinite(payment) ? Math.round(payment * 100) : 0;
  const updateRange = (component: HostelComponent, from: string, to: string) => {
    const entry = value.find((item) => item.component === component);
    const rate = rates?.[component];
    const nextCount = monthsInRange(from, to).length;
    const updateSuggestedAmount = entry?.followsRate && rate != null && nextCount > 0;
    update(component, {
      from,
      to,
      ...(updateSuggestedAmount ? { amount: String(Math.round(rate * 100) * nextCount / 100) } : {}),
    });
  };
  return (
    <fieldset disabled={disabled} className="space-y-2">
      <legend className="mb-2 text-sm font-medium text-slate-800">Hostel fees covered by this receipt</legend>
      {HOSTEL_COMPONENTS.map((component) => {
        const entry = allocations.find((item) => item.component === component);
        const rate = rates?.[component];
        const count = entry ? monthsInRange(entry.from, entry.to).length : 0;
        const amount = parseFeeAmount(entry?.amount) || 0;
        const ratePaise = rate == null ? null : Math.round(rate * 100);
        const duePaise = entry && ratePaise !== null
          ? monthlyAllocations({ ...entry, amount }).reduce((total, line) => {
            const verified = verifiedPaiseByMonth?.[component].get(line.month) ?? 0;
            const allocated = Math.round(line.amount * 100);
            return total + Math.max(0, ratePaise - verified - allocated);
          }, 0)
          : null;
        return (
          <div key={component} className="space-y-2 rounded-xl border border-slate-200 p-3">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={Boolean(entry)} onChange={(event) => onChange(event.target.checked
                ? [...value, { component, from: month, to: month, amount: rate && rate > 0 ? String(rate) : '', followsRate: rate != null && rate > 0 }]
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
                {duePaise !== null && rate != null && count > 0 && (
                  <p className="text-xs text-slate-600 sm:col-span-2">
                    Expected for {count} month{count === 1 ? '' : 's'} at {formatINR(rate)}/month: <strong>{formatINR(rate * count)}</strong>
                    {' · '}Allocated: <strong>{formatINR(amount)}</strong>
                    {' · '}Estimated due after this receipt: <strong>{formatINR(duePaise / 100)}</strong>
                  </p>
                )}
                {!count && <p className="text-xs text-rose-700 sm:col-span-2">Choose a range of 1 to 12 months.</p>}
                {!singleFeeUsesPaymentAmount && (
                  <Input label={`${HOSTEL_LABELS[component]} amount (₹)`} type="number" min="0.01" step="0.01" required value={entry.amount}
                    onChange={(event) => update(component, { amount: event.target.value, followsRate: false })} />
                )}
                {!singleFeeUsesPaymentAmount && rate != null && rate > 0 && count > 0 && (
                  <Button type="button" size="sm" variant="outline" className="self-end justify-self-start"
                    onClick={() => update(component, { amount: String(Math.round(rate * 100) * count / 100), followsRate: true })}>
                    Set expected amount: {formatINR(rate * count)}
                  </Button>
                )}
              </div>
            )}
          </div>
        );
      })}
      {value.length > 0 && !singleFeeUsesPaymentAmount && (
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
