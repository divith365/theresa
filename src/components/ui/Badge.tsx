import React from 'react';
import { Check, KeyRound, Lock } from 'lucide-react';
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

const accountStatus = {
  ACTIVE: { title: 'Active', tone: 'emerald', Icon: Check },
  PENDING_PIN: { title: 'Pending PIN', tone: 'amber', Icon: KeyRound },
  LOCKED: { title: 'Locked', tone: 'rose', Icon: Lock },
} as const;

export function StatusBadge({ status, compact = false }: { status: AccountStatus; compact?: boolean }) {
  const { title, tone, Icon } = accountStatus[status];
  if (!compact) return <Badge tone={tone}>{title}</Badge>;
  return (
    <span title={title}>
      <Badge tone={tone} className="size-6 justify-center !p-0 align-middle">
        <Icon className="size-3.5" aria-hidden="true" />
        <span className="sr-only">{title}</span>
      </Badge>
    </span>
  );
}
