import { RefreshCw } from 'lucide-react';

export function FeeRefreshButton({ label, onRefresh, fetching, disabled, className = '' }: {
  label: string;
  onRefresh: () => void;
  fetching: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button type="button" title={label} aria-label={label} aria-busy={fetching}
      disabled={disabled || fetching} onClick={onRefresh}
      className={`size-10 shrink-0 place-items-center rounded-xl border border-slate-300 bg-white text-teal-700
        hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700
        disabled:opacity-60 ${className || 'grid'}`}>
      <RefreshCw aria-hidden="true" className={`size-4 ${fetching ? 'animate-spin' : ''}`} />
    </button>
  );
}
