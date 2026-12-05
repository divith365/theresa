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

export function HostelAllocationsEditor({ value, onChange, month, rates, disabled }: {
  value: HostelDraft;
  onChange: (value: HostelDraft) => void;
  month: string;
  rates?: Record<HostelComponent, number | null>;
  disabled?: boolean;
}) {
  const update = (component: HostelComponent, patch: Partial<Draft>) => onChange(
    value.map((item) => item.component === component ? { ...item, ...patch } : item)
  );
  const allocatedPaise = value.reduce((sum, item) => sum + Math.round((parseFeeAmount(item.amount) || 0) * 100), 0);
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
                    onChange={(from) => update(component, { from, to: entry.to < from ? from : entry.to })} />
                </div>
                <div>
                  <p className="mb-1 text-sm font-medium text-slate-700">Through · {formatMonthYYYYMM(entry.to)}</p>
                  <HostelMonthSelect label={`${HOSTEL_LABELS[component]} through`} value={entry.to} currentYear={month.slice(0, 4)}
                    onChange={(to) => update(component, { to })} />
                </div>
                <Input label={`${HOSTEL_LABELS[component]} amount (₹)`} type="number" min="0.01" step="0.01" required value={entry.amount}
                  onChange={(event) => update(component, { amount: event.target.value })} />
                {rate != null && rate > 0 && count > 0 && (
                  <Button type="button" size="sm" variant="outline" className="self-end justify-self-start"
                    onClick={() => update(component, { amount: String(Math.round(rate * count * 100) / 100) })}>
                    Use monthly rate × {count}
                  </Button>
                )}
              </div>
            )}
          </div>
        );
      })}
      {value.length > 0 && <p className="text-sm font-medium text-slate-700">Allocated total: {formatINR(allocatedPaise / 100)}</p>}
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
