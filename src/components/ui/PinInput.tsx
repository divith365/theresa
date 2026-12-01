import React, { useRef, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

interface PinInputProps {
  label?: string;
  value: string;
  onChange: (pin: string) => void;
  error?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  idPrefix?: string;
}

/**
 * 4-digit masked PIN box input with numeric keypad, auto-advance, backspace, and paste support.
 */
export function PinInput({
  label,
  value,
  onChange,
  error,
  autoFocus = false,
  disabled = false,
  idPrefix = 'pin',
}: PinInputProps) {
  const [showPin, setShowPin] = useState(false);
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const digits = [0, 1, 2, 3].map((idx) => value[idx] ?? '');

  const updateDigit = (idx: number, raw: string) => {
    const clean = raw.replace(/\D/g, '');
    if (clean.length > 1) {
      const pasted = clean.slice(0, 4);
      onChange(pasted);
      const nextIndex = Math.min(3, pasted.length);
      refs.current[nextIndex]?.focus();
      return;
    }

    const next = [...digits];
    next[idx] = clean;
    onChange(next.join(''));
    if (clean && idx < 3) {
      refs.current[idx + 1]?.focus();
    }
  };

  const handleKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (digits[idx]) {
        const next = [...digits];
        next[idx] = '';
        onChange(next.join(''));
      } else if (idx > 0) {
        refs.current[idx - 1]?.focus();
      }
    } else if (e.key === 'ArrowLeft' && idx > 0) {
      refs.current[idx - 1]?.focus();
    } else if (e.key === 'ArrowRight' && idx < 3) {
      refs.current[idx + 1]?.focus();
    }
  };

  return (
    <div className="space-y-2">
      {label && (
        <div className="flex items-center justify-between">
          <label htmlFor={`${idPrefix}-0`} className="text-sm font-medium text-slate-700">
            {label}
          </label>
          <button
            type="button"
            onClick={() => setShowPin((s) => !s)}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-700"
          >
            {showPin ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            {showPin ? 'Hide' : 'Show'}
          </button>
        </div>
      )}

      <div className="grid grid-cols-4 gap-3">
        {[0, 1, 2, 3].map((idx) => (
          <input
            key={idx}
            id={`${idPrefix}-${idx}`}
            ref={(el) => {
              refs.current[idx] = el;
            }}
            type={showPin ? 'text' : 'password'}
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={4}
            autoComplete="one-time-code"
            autoFocus={autoFocus && idx === 0}
            disabled={disabled}
            value={digits[idx]}
            onChange={(e) => updateDigit(idx, e.target.value)}
            onKeyDown={(e) => handleKeyDown(idx, e)}
            onFocus={(e) => e.target.select()}
            aria-label={`${label ?? 'PIN'} digit ${idx + 1}`}
            className={`h-13 w-full rounded-xl border bg-white text-center text-xl font-bold tracking-widest tabular-nums focus:outline-none focus:ring-2 ${
              error
                ? 'border-rose-400 text-rose-700 focus:border-rose-500 focus:ring-rose-200'
                : 'border-slate-300 text-slate-900 focus:border-teal-600 focus:ring-teal-100'
            } disabled:bg-slate-100`}
          />
        ))}
      </div>
      {error && <p className="text-xs font-medium text-rose-600">{error}</p>}
    </div>
  );
}
