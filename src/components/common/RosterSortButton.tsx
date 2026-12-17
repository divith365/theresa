import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';

export function rosterSortDirection(sort: string, field: string): 'ascending' | 'descending' | undefined {
  if (sort === `${field}_asc`) return 'ascending';
  if (sort === `${field}_desc`) return 'descending';
  return undefined;
}

export function RosterSortButton<Field extends string>({ field, label, sort, onSort, compact = false }: {
  field: Field;
  label: string;
  sort: string;
  onSort: (field: Field) => void;
  compact?: boolean;
}) {
  const active = sort.startsWith(`${field}_`);
  const ascending = sort === `${field}_asc`;
  const Icon = active ? (ascending ? ArrowUp : ArrowDown) : ArrowUpDown;
  return (
    <button type="button" onClick={() => onSort(field)}
      aria-label={`Sort by ${label} ${ascending ? 'descending' : 'ascending'}`}
      className={`inline-flex items-center gap-1 whitespace-nowrap font-semibold hover:text-teal-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 ${active ? 'text-teal-800' : ''} ${compact ? 'min-h-9 rounded-lg border border-slate-200 bg-white px-2' : 'uppercase tracking-wide'}`}>
      {label}
      <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
    </button>
  );
}
