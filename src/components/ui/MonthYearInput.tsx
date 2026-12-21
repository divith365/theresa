import { BILLING_MONTHS } from '../../../shared/studentHostelStatus';
import { Input, Select } from './Input';

export function MonthYearInput({ label, value, onChange, required, disabled }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  disabled?: boolean;
}) {
  const [year = '', month = ''] = value.split('-');
  return (
    <fieldset className="min-w-0" disabled={disabled}>
      <legend className="mb-1.5 text-sm font-medium text-slate-700">{label}</legend>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5">
        <Select aria-label="Month" required={required} value={month}
          className="px-2"
          onChange={(event) => onChange(`${year}-${event.target.value}`)}>
          <option value="">Month</option>
          {BILLING_MONTHS.map((name, index) => (
            <option key={name} value={String(index + 1).padStart(2, '0')}>{name}</option>
          ))}
        </Select>
        <span aria-hidden="true">-</span>
        <Input aria-label="Year" type="text" inputMode="numeric" pattern="[0-9]{4}" maxLength={4}
          className="px-2"
          required={required} value={year} placeholder="Year"
          onChange={(event) => onChange(`${event.target.value.replace(/\D/g, '').slice(0, 4)}-${month}`)} />
      </div>
    </fieldset>
  );
}
