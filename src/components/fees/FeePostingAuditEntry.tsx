import { FEE_ACCOUNTS, FEE_ACCOUNT_LABELS, formatPassbookPeriod } from '../../../shared/feePassbook';
import type { AdminActionLog } from '../../types';
import { formatINR, formatIST } from '../../utils/date';
import { Badge } from '../ui/Badge';

export function FeePostingAuditEntry({ log }: { log: AdminActionLog }) {
  const { kind, account, targetAccount, amountPaise, reason, semester, studentCount, period } = log.details;
  const source = FEE_ACCOUNTS.find((entry) => entry === account);
  const target = FEE_ACCOUNTS.find((entry) => entry === targetAccount);
  const billingPeriod = source && typeof period === 'string' ? formatPassbookPeriod(source, period) : null;
  const title = typeof kind === 'string' ? `Fee ${kind.toLowerCase()} posted` : 'Fee posting';

  return (
    <div className="flex items-start justify-between gap-2 p-4">
      <div className="min-w-0 space-y-1">
        <p className="text-sm font-bold text-slate-900">{title}</p>
        <p className="text-sm text-slate-700">
          {source ? FEE_ACCOUNT_LABELS[source] : 'Fee account'}
          {target && ` → ${FEE_ACCOUNT_LABELS[target]}`}
          {typeof amountPaise === 'number' && ` · ${formatINR(amountPaise / 100)} per student`}
        </p>
        <p className="text-xs text-slate-600">
          {typeof studentCount === 'number' && `${studentCount} student${studentCount === 1 ? '' : 's'}`}
          {typeof semester === 'number' && ` · Semester ${semester}`}
          {billingPeriod && ` · ${billingPeriod}`}
        </p>
        {typeof reason === 'string' && <p className="break-words text-xs text-slate-700"><span className="font-semibold">Reason</span> · {reason}</p>}
        <p className="text-xs text-slate-500">By {log.adminName} · {formatIST(log.createdAt)}</p>
      </div>
      <Badge tone="teal">Fee</Badge>
    </div>
  );
}
