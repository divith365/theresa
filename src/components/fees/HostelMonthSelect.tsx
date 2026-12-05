import { useState } from 'react';

const MONTHS = Array.from({ length: 12 }, (_, index) => ({
  value: String(index + 1).padStart(2, '0'),
  label: new Intl.DateTimeFormat('en-IN', { month: 'short', timeZone: 'UTC' })
    .format(new Date(Date.UTC(2000, index, 1))),
}));

export function HostelMonthSelect({ value, onChange, currentYear, label = 'Hostel fee', allowAll = false, disabled = false }: {
  value: string;
  onChange: (value: string) => void;
  currentYear: string;
  label?: string;
  allowAll?: boolean;
  disabled?: boolean;
}) {
  const [yearInput, setYearInput] = useState<string | null>(null);
  const [savedYear, month] = value.split('-');
  const year = savedYear || currentYear;
  const field = 'min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-2.5 text-sm text-slate-900 disabled:bg-slate-100';

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_5.2rem] gap-2">
      <select aria-label={`${label} month`} className={field} value={month ?? ''} disabled={disabled} required={!allowAll}
        onChange={(event) => onChange(event.target.value ? `${year}-${event.target.value}` : '')}>
        <option value="" disabled={!allowAll}>{allowAll ? 'All months' : 'Select month'}</option>
        {MONTHS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
      </select>
      <input aria-label={`${label} year`} type="text" inputMode="numeric" pattern="[1-9][0-9]{3}" maxLength={4}
        className={field} value={yearInput ?? year} disabled={disabled || !month} required={Boolean(month)}
        onBlur={() => setYearInput(null)} onChange={(event) => {
          const next = event.target.value;
          setYearInput(next);
          if (/^[1-9]\d{3}$/.test(next) && month) onChange(`${next}-${month}`);
        }} />
    </div>
  );
}
