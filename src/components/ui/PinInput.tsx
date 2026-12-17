import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { NEW_PIN_LENGTH } from '../../../shared/pin';
import { Input } from './Input';

interface PinInputProps {
  label?: string;
  value: string;
  onChange: (pin: string) => void;
  error?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  idPrefix?: string;
}

export function PinInput({
  label = 'PIN',
  value,
  onChange,
  error,
  autoFocus,
  disabled,
  idPrefix = 'pin',
}: PinInputProps) {
  const [showPin, setShowPin] = useState(false);
  return (
    <div className="relative">
      <Input
        id={idPrefix}
        label={label}
        type={showPin ? 'text' : 'password'}
        inputMode="numeric"
        autoFocus={autoFocus}
        disabled={disabled}
        value={value}
        onChange={(event) => onChange(event.target.value.replace(/[^0-9]/g, '').slice(0, NEW_PIN_LENGTH))}
        error={error}
        className="pr-20 text-center text-xl font-bold tracking-widest tabular-nums"
      />
      <button
        type="button"
        onClick={() => setShowPin((shown) => !shown)}
        aria-label={showPin ? 'Hide PIN' : 'Show PIN'}
        className="absolute right-3 top-9 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-slate-500 hover:bg-slate-100"
      >
        {showPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        {showPin ? 'Hide' : 'Show'}
      </button>
    </div>
  );
}
