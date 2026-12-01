import React from 'react';
import type { AccountStatus } from '../../types';

type BadgeTone = 'emerald' | 'amber' | 'rose' | 'slate' | 'teal' | 'sky';

const TONE_CLASSES: Record<BadgeTone, string> = {
  emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  amber: 'bg-amber-50 text-amber-800 border-amber-200',
  rose: 'bg-rose-50 text-rose-700 border-rose-200',
  slate: 'bg-slate-100 text-slate-700 border-slate-200',
  teal: 'bg-teal-50 text-teal-800 border-teal-200',
  sky: 'bg-sky-50 text-sky-800 border-sky-200',
};

export function Badge({
  tone = 'slate',
  children,
  className = '',
}: {
  tone?: BadgeTone;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${TONE_CLASSES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function StatusBadge({ status }: { status: AccountStatus }) {
  if (status === 'ACTIVE') return <Badge tone="emerald">Active</Badge>;
  if (status === 'PENDING_PIN') return <Badge tone="amber">Pending PIN</Badge>;
  return <Badge tone="rose">Locked</Badge>;
}
