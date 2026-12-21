import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FEE_ACCOUNT_LABELS } from '../../../shared/feePassbook';
import { api } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import type { FeeReceiptStatus, PaymentHistoryItem } from '../../types';
import { formatDateDMY, formatINR, formatIST, getISTDateKey } from '../../utils/date';
import { downloadOfficialFeeReceipt, downloadOfficialReceiptWithProof } from '../../utils/officialFeeReceipt';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Input, Select } from '../ui/Input';
import { ErrorBanner, LoadingSkeleton, Pagination } from '../ui/States';

const statusLabels = {
  ALL: 'All statuses',
  RECEIVED: 'Approved',
  PENDING: 'Pending Review',
  REJECTED: 'Declined',
} as const;
const statusTones = { RECEIVED: 'emerald', PENDING: 'amber', REJECTED: 'rose' } as const;

export function PaymentHistory({ enabledSemesters, active }: { enabledSemesters: number[]; active: boolean }) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [semester, setSemester] = useState<number | 'ALL' | 'CHOOSE'>('CHOOSE');
  const [status, setStatus] = useState<FeeReceiptStatus | 'ALL'>('ALL');
  const [page, setPage] = useState(1);
  const selectedSemester = typeof semester === 'number' && !enabledSemesters.includes(semester) ? 'CHOOSE' : semester;
  const shouldLoad = selectedSemester !== 'CHOOSE' || status !== 'ALL' || Boolean(query);
  const history = useQuery({
    queryKey: ['fees', 'payment-history', query, selectedSemester, status, page],
    queryFn: () => api.getFeePaymentHistory(query, selectedSemester === 'CHOOSE' ? 'ALL' : selectedSemester, status, page),
    enabled: active && shouldLoad,
    refetchOnWindowFocus: 'always',
  });
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  return (
    <section aria-label="Payment history" hidden={!active} className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3">
        <div className="col-span-2 sm:col-span-1">
          <Input label="Find payments" placeholder="Student or receipt number" value={search}
            onChange={(event) => setSearch(event.target.value)} />
        </div>
        <Select label="Semester" value={selectedSemester} onChange={(event) => {
          const value = event.target.value;
          setSemester(value === 'CHOOSE' || value === 'ALL' ? value : Number(value));
          setPage(1);
        }}>
          <option value="CHOOSE">Choose semester</option>
          <option value="ALL">All semesters</option>
          {enabledSemesters.map((value) => <option key={value} value={value}>Semester {value}</option>)}
        </Select>
        <Select label="Status" value={status} onChange={(event) => {
          setStatus(event.target.value as FeeReceiptStatus | 'ALL');
          setPage(1);
        }}>
          {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </Select>
      </div>
      {!shouldLoad && <p className="text-sm text-slate-600">Search or choose a semester or status to see payments.</p>}
      {shouldLoad && history.isPending && <LoadingSkeleton />}
      {history.isError && <ErrorBanner message="Could not load payment history." onRetry={() => void history.refetch()} />}
      {history.isSuccess && !history.data.items.length && <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">
        No payments match these filters.
      </p>}
      {history.data?.items.map((item) => <PaymentHistoryCard key={item.id} item={item} />)}
      {history.data && <Pagination page={history.data.page} totalPages={history.data.totalPages}
        total={history.data.total} onPageChange={setPage} />}
    </section>
  );
}

function PaymentHistoryCard({ item }: { item: PaymentHistoryItem }) {
  const { showToast } = useToast();
  const hasOfficialReceipt = item.status === 'RECEIVED' && Boolean(item.officialReceiptNumber && item.receivedDate);
  const accountLabel = item.hostelAllocations?.length
    ? [...new Set(item.hostelAllocations.map(({ component }) => FEE_ACCOUNT_LABELS[component]))].join(' + ')
    : item.account ? FEE_ACCOUNT_LABELS[item.account] : 'Hostel fee';
  return (
    <article className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3 text-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold text-slate-900">{item.studentName} · {item.rollNumber}</p>
          <p className="text-xs text-slate-600">{item.registrationNumber ? `Reg ${item.registrationNumber} · ` : ''}
            Sem {item.semesterAtSubmission ?? item.semester}{item.phone && ` · ${item.phone}`}
          </p>
        </div>
        <Badge tone={statusTones[item.status]}>{statusLabels[item.status]}</Badge>
      </div>
      <div className="space-y-1">
        <p className="font-medium text-slate-800">
          {accountLabel} · {formatINR(item.status === 'RECEIVED' ? item.receivedAmount : item.paidAmount)}
          {hasOfficialReceipt && ` · Receipt #${item.officialReceiptNumber}`}
        </p>
        <p className="text-xs text-slate-600">
          Submitted {formatDateDMY(getISTDateKey(item.createdAt))}
          {item.paymentDate && ` · Paid ${formatDateDMY(item.paymentDate)}`}
          {item.status === 'RECEIVED' && item.receivedDate && ` · Received ${formatDateDMY(item.receivedDate)}`}
          {hasOfficialReceipt && item.issuedAt && ` · Issued ${formatDateDMY(getISTDateKey(item.issuedAt))}`}
        </p>
        {item.reviewedAt && <p className="text-xs text-slate-600">
          Reviewed {formatIST(item.reviewedAt)}{item.reviewedByName && ` by ${item.reviewedByName}`}
        </p>}
        {item.studentComment && <p className="break-words text-xs text-slate-600"><strong>Student note</strong> · {item.studentComment}</p>}
        {item.adminComment && <p className="break-words text-xs text-slate-600">
          <strong>{item.status === 'REJECTED' ? 'Decline reason' : 'Admin note'}</strong> · {item.adminComment}
        </p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {hasOfficialReceipt && <>
          <Button size="sm" variant="outline" onClick={() => void downloadOfficialFeeReceipt(item.id)
            .catch((cause) => showToast(cause instanceof Error ? cause.message : 'Could not create receipt PDF.', 'error'))}>
            Official Receipt PDF
          </Button>
          <Button size="sm" variant="outline" onClick={() => void downloadOfficialReceiptWithProof(item.id)
            .catch((cause) => showToast(cause instanceof Error ? cause.message : 'Could not create receipt with proof.', 'error'))}>
            Receipt + Verified Proof PDF
          </Button>
        </>}
        {item.receiptUrl && (
          <a className="inline-flex min-h-9 items-center rounded-lg px-3 text-sm font-medium text-teal-700 underline"
            href={item.receiptUrl} target="_blank" rel="noreferrer">View Original Proof</a>
        )}
      </div>
    </article>
  );
}
