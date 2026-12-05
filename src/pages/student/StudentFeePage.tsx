import React, { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Award,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  Hourglass,
  Image as ImageIcon,
  IndianRupee,
  Plus,
  ShieldOff,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys, useModuleSettings } from '../../api/hooks';
import { CollegeBanner } from '../../components/common/CollegeBanner';
import {
  buildReceiptDownloadName,
  getReceiptDownloadUrl,
  ReceiptPreviewModal,
  type PreviewableReceipt,
} from '../../components/fees/ReceiptPreviewModal';
import { HostelAllocationLines, HostelAllocationsEditor, type HostelDraft } from '../../components/fees/HostelAllocationsEditor';
import { HostelPaymentCoverage } from '../../components/fees/HostelPaymentCoverage';
import { AppShell } from '../../components/layout/AppShell';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { ConfirmDialog, Modal } from '../../components/ui/Modal';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/ui/States';
import { useToast } from '../../context/ToastContext';
import type { FeeReceiptStatus, FeeType, StudentFeeReceipt } from '../../types';
import { formatDateDMY, formatINR, formatISTDateTimeDMY, formatMonthYYYYMM, getISTDateKey } from '../../utils/date';
import { compressReceiptImageToWebp } from '../../utils/image';
import { parseFeeAmount } from '../../../shared/feeAmounts';
import { monthlyAllocations, parseHostelAllocations } from '../../../shared/hostelFees';
import { downloadOfficialFeeReceipt } from '../../utils/officialFeeReceipt';

type ReceiptUpload = Parameters<typeof api.uploadFeeReceipt>[0];

const ALLOWED_MIME = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

function FeeStatusBadge({ status }: { status: FeeReceiptStatus }) {
  if (status === 'RECEIVED') {
    return (
      <Badge tone="emerald">
        <CheckCircle2 className="h-3.5 w-3.5" />
        Verified / Received
      </Badge>
    );
  }
  if (status === 'REJECTED') {
    return (
      <Badge tone="rose">
        <XCircle className="h-3.5 w-3.5" />
        Declined
      </Badge>
    );
  }
  return (
    <Badge tone="amber">
      <Hourglass className="h-3.5 w-3.5" />
      Pending Verification
    </Badge>
  );
}

function formatFileKB(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  return kb >= 1024 ? `${(kb / 1024).toFixed(2)} MB` : `${Math.round(kb)} KB`;
}

export function StudentFeePage() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement | null>(null);

  const todayIST = getISTDateKey(new Date().toISOString());
  const currentMonth = todayIST.slice(0, 7);

  const modulesQuery = useModuleSettings();
  const feeEnabled = modulesQuery.data?.studentFeeEnabled ?? true;

  const [filterTab, setFilterTab] = useState<'ALL' | FeeType>('ALL');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [feeType, setFeeType] = useState<FeeType>('COLLEGE');
  const [hostelDraft, setHostelDraft] = useState<HostelDraft>([]);
  const [queuedReceipts, setQueuedReceipts] = useState<ReceiptUpload[]>([]);
  const [paymentDate, setPaymentDate] = useState(todayIST);
  const [paidAmount, setPaidAmount] = useState('');
  const [studentComment, setStudentComment] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [uploading, setUploading] = useState(false);

  const [previewTarget, setPreviewTarget] = useState<PreviewableReceipt | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StudentFeeReceipt | null>(null);
  const [deleting, setDeleting] = useState(false);

  const feesQuery = useQuery({
    queryKey: queryKeys.myFees,
    queryFn: () => api.getMyFees(),
    enabled: feeEnabled,
  });
  const previouslyPaidHostel = (['FOOD', 'ACCOMMODATION'] as const).reduce((totals, component) => {
    totals[component] = (feesQuery.data?.items ?? [])
      .filter((receipt) => receipt.feeType === 'HOSTEL' && receipt.status === 'RECEIVED')
      .flatMap((receipt) => receipt.hostelAllocations ?? [])
      .filter((allocation) => allocation.component === component)
      .flatMap(monthlyAllocations)
      .filter((line) => line.month === currentMonth)
      .reduce((sum, line) => sum + line.amount, 0);
    return totals;
  }, { FOOD: 0, ACCOMMODATION: 0 });

  const openUploadModal = (initialType: FeeType = 'COLLEGE') => {
    setFeeType(initialType);
    setHostelDraft([]);
    setQueuedReceipts([]);
    setPaymentDate(todayIST);
    setPaidAmount('');
    setStudentComment('');
    setFile(null);
    setUploadError('');
    setUploadOpen(true);
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    e.target.value = '';
    if (!picked) return;
    setUploadError('');
    const mime = picked.type.toLowerCase();
    if (!ALLOWED_MIME.has(mime) && !/\.(jpe?g|png|webp|pdf)$/i.test(picked.name)) {
      setUploadError('Only JPG, PNG, WebP images or PDF receipts are allowed.');
      return;
    }
    const isPdf = mime === 'application/pdf' || picked.name.toLowerCase().endsWith('.pdf');
    if (isPdf) {
      if (picked.size > 5 * 1024 * 1024) {
        setUploadError('PDF receipt must be 5 MB or smaller.');
        return;
      }
      setCompressing(true);
      try {
        const buf = await picked.arrayBuffer();
        setFile(
          new File([buf], picked.name, {
            type: picked.type || 'application/pdf',
            lastModified: picked.lastModified,
          })
        );
      } catch {
        setUploadError('Could not read the selected PDF file. Please pick it again.');
      } finally {
        setCompressing(false);
      }
      return;
    }

    if (picked.size > 15 * 1024 * 1024) {
      setUploadError('Receipt photo must be 15 MB or smaller.');
      return;
    }

    setCompressing(true);
    try {
      const compressed = await compressReceiptImageToWebp(picked);
      const buf = await compressed.arrayBuffer();
      setFile(
        new File([buf], compressed.name, {
          type: compressed.type || 'image/webp',
          lastModified: compressed.lastModified,
        })
      );
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to prepare receipt image.');
    } finally {
      setCompressing(false);
    }
  };

  function prepareReceipt(): ReceiptUpload {
    const amount = parseFeeAmount(paidAmount);
    if (!(amount > 0)) {
      throw new Error('Enter a paid amount greater than zero, with up to two decimal places.');
    }
    if (!file) {
      throw new Error('Please attach your fee receipt image or PDF.');
    }
    return {
      feeType,
      hostelAllocations: feeType === 'HOSTEL' ? parseHostelAllocations(hostelDraft, amount) : undefined,
      paymentDate: paymentDate || undefined,
      paidAmount: amount,
      studentComment: studentComment.trim() || undefined,
      file,
      submissionId: crypto.randomUUID(),
    };
  }

  function clearReceiptDraft() {
    setFile(null);
    setPaidAmount('');
    setStudentComment('');
    setHostelDraft([]);
  }

  function queueReceipt() {
    try {
      if (queuedReceipts.length >= 9) throw new Error('Upload these receipts before adding more.');
      const next = prepareReceipt();
      setQueuedReceipts((previous) => [...previous, next]);
      clearReceiptDraft();
      setUploadError('');
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Could not add receipt.');
    }
  }

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setUploadError('');
    let remaining = [...queuedReceipts];
    let completed = 0;
    try {
      if (!remaining.length || file || paidAmount || hostelDraft.length || studentComment) remaining.push(prepareReceipt());
      clearReceiptDraft();
      setQueuedReceipts(remaining);
      setUploading(true);
      while (remaining.length > 0) {
        await api.uploadFeeReceipt(remaining[0]);
        completed++;
        remaining = remaining.slice(1);
        setQueuedReceipts(remaining);
      }
      showToast(`${completed} ${completed === 1 ? 'receipt' : 'receipts'} uploaded for verification.`);
      setUploadOpen(false);
    } catch (err) {
      setUploadError(
        err instanceof Error && err.message ? err.message : 'Failed to upload receipt.'
      );
    } finally {
      setUploading(false);
      if (completed) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.myFees });
        void queryClient.invalidateQueries({ queryKey: ['fees'] });
      }
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteMyFeeReceipt(deleteTarget.id);
      void queryClient.invalidateQueries({ queryKey: queryKeys.myFees });
      void queryClient.invalidateQueries({ queryKey: ['fees'] });
      showToast('Receipt removed.', 'info');
      setDeleteTarget(null);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to delete receipt.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const data = feesQuery.data;
  const visibleItems = (data?.items ?? []).filter(
    (item) => filterTab === 'ALL' || item.feeType === filterTab
  );

  return (
    <AppShell
      title="Fee & Receipts"
      subtitle={
        data
          ? `${data.student.rollNumber} · Semester ${data.student.semester}`
          : 'BSc Nursing · Student Portal'
      }
    >
      <div className="space-y-4">
        <CollegeBanner compact />

        {modulesQuery.isLoading ? (
          <LoadingSkeleton rows={3} />
        ) : !feeEnabled ? (
          <EmptyState
            icon={<ShieldOff className="h-6 w-6" />}
            title="Student Fee Module Disabled"
            description="Student fee receipts & payments have been turned off by the college admin."
            action={
              <Button
                variant="primary"
                leftIcon={<Award className="h-4 w-4" />}
                onClick={() => navigate('/student/marks')}
              >
                View My Marks
              </Button>
            }
          />
        ) : feesQuery.isLoading ? (
          <LoadingSkeleton rows={3} />
        ) : feesQuery.isError ? (
          <ErrorBanner
            message={
              feesQuery.error instanceof ApiError
                ? feesQuery.error.message
                : 'Failed to load fee details.'
            }
            onRetry={() => void feesQuery.refetch()}
          />
        ) : data ? (
          <>
            {/* Summary Cards */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-2xl border border-teal-200 bg-teal-50/70 p-4 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-teal-800">
                    College Fee
                  </p>
                  {data.collegeSummary.totalFee !== null && (
                    <Badge tone="teal">Total: {formatINR(data.collegeSummary.totalFee)}</Badge>
                  )}
                </div>
                <p className="text-xl font-bold text-slate-900 tabular-nums">
                  Paid: {formatINR(data.collegeSummary.paidTotal)}
                </p>
                <p className="text-xs font-semibold text-amber-800 tabular-nums">
                  {data.collegeSummary.balanceAmount !== null
                    ? `Pending Balance: ${formatINR(data.collegeSummary.balanceAmount)}`
                    : 'Pending Balance will update once verified'}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Hostel Payments
                  </p>
                  {data.hostelSummary.monthlyFee !== null && (
                    <Badge tone="slate">
                      Monthly: {formatINR(data.hostelSummary.monthlyFee)}
                    </Badge>
                  )}
                </div>
                <p className="text-xl font-bold text-slate-900 tabular-nums">
                  Verified Paid: {formatINR(data.hostelSummary.paidTotal)}
                </p>
                <p className="text-xs text-slate-500">
                  Upload a receipt for accommodation, food, or both.
                </p>
              </div>
            </div>
            {data.hostelSummary.rates && (
              <HostelPaymentCoverage receipts={data.items} rates={data.hostelSummary.rates} currentMonth={currentMonth} />
            )}

            <Button
              variant="primary"
              fullWidth
              leftIcon={<Plus className="h-4 w-4" />}
              onClick={() => openUploadModal(filterTab === 'HOSTEL' ? 'HOSTEL' : 'COLLEGE')}
            >
              Upload Fee Receipt (College / Hostel)
            </Button>

            {/* Category Filter Tabs */}
            <div className="grid grid-cols-3 gap-1.5 rounded-2xl border border-slate-200 bg-white p-1.5">
              {(
                [
                  { key: 'ALL', label: 'All Receipts' },
                  { key: 'COLLEGE', label: 'College Fee' },
                  { key: 'HOSTEL', label: 'Hostel Fee' },
                ] as const
              ).map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setFilterTab(t.key)}
                  className={`min-h-[38px] rounded-xl text-xs font-semibold transition-colors ${
                    filterTab === t.key
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Uploaded Receipts List */}
            {visibleItems.length === 0 ? (
              <EmptyState
                icon={<IndianRupee className="h-6 w-6" />}
                title="No fee receipts uploaded yet"
                description="Upload your College Fee or Monthly Hostel Fee receipt screenshot/PDF here for admin verification."
              />
            ) : (
              <div className="space-y-3">
                {visibleItems.map((r) => {
                  const downloadName = buildReceiptDownloadName({
                    rollNumber: data.student.rollNumber,
                    studentName: data.student.name,
                    studentSemester: data.student.semester,
                    feeType: r.feeType,
                    hostelMonth: r.hostelMonth,
                    receivedDate: r.receivedDate,
                    paymentDate: r.paymentDate,
                    createdAt: r.createdAt,
                    receiptName: r.receiptName,
                    receiptType: r.receiptType,
                  });
                  return (
                  <div
                    key={r.id}
                    className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={r.feeType === 'COLLEGE' ? 'teal' : 'sky'}>
                            {r.feeType === 'COLLEGE' ? 'College Fee' : 'Hostel Fee'}
                          </Badge>
                          {r.feeType === 'HOSTEL' && r.hostelMonth && !r.hostelAllocations?.length && (
                            <Badge tone="slate">{formatMonthYYYYMM(r.hostelMonth)}</Badge>
                          )}
                          <FeeStatusBadge status={r.status} />
                        </div>
                        <p className="text-xs text-slate-500">
                          Uploaded {formatISTDateTimeDMY(r.createdAt)}
                          {r.paymentDate ? ` · Paid date: ${formatDateDMY(r.paymentDate)}` : ''}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          leftIcon={<Eye className="h-3.5 w-3.5" />}
                          onClick={() =>
                            setPreviewTarget({
                              receiptUrl: r.receiptUrl,
                              receiptType: r.receiptType,
                              receiptName: r.receiptName,
                              downloadName,
                              subtitle: `${r.feeType === 'COLLEGE' ? 'College Fee' : `Hostel Fee (${formatMonthYYYYMM(r.hostelMonth)})`}`,
                            })
                          }
                        >
                          View
                        </Button>
                        <a
                          href={getReceiptDownloadUrl(r.receiptUrl)}
                          download={downloadName}
                          aria-label={`Download receipt ${downloadName}`}
                          className="inline-flex h-9 items-center gap-1 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span className="hidden sm:inline">Download</span>
                        </a>
                        {(r.canRemoveSubmission ?? r.status !== 'RECEIVED') && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(r)}
                            aria-label="Delete receipt"
                            className="flex h-9 w-9 items-center justify-center rounded-xl border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>
                    <HostelAllocationLines allocations={r.hostelAllocations} />
                    {r.officialReceiptNumber && r.status === 'RECEIVED' && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-teal-50 px-3 py-2 text-sm">
                        <span>Official receipt <strong>#{r.officialReceiptNumber}</strong>{r.receivedDate && ` · ${formatDateDMY(r.receivedDate)}`}</span>
                        <Button size="sm" variant="outline" onClick={() => void downloadOfficialFeeReceipt(r.id)
                          .catch((error) => showToast(error instanceof Error ? error.message : 'Could not download the official receipt.', 'error'))}>
                          {r.feeType === 'COLLEGE' ? 'College Fee Receipt' : 'Hostel Fee Receipt'}
                        </Button>
                      </div>
                    )}

                    {r.paidAmount != null && (
                      <p className="text-xs font-medium text-slate-700">Amount you entered: {formatINR(r.paidAmount)}</p>
                    )}

                    {r.studentComment && (
                      <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-700">
                        <span className="font-semibold text-slate-600">Your note: </span>
                        {r.studentComment}
                      </p>
                    )}

                    {r.status === 'RECEIVED' && (
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-semibold tabular-nums">
                          <span>Received: {formatINR(r.receivedAmount)}</span>
                          <span>Balance: {formatINR(r.balanceAmount)}</span>
                          {r.receivedDate && <span>Date: {formatDateDMY(r.receivedDate)}</span>}
                        </div>
                        {r.adminComment && (
                          <p className="text-emerald-800">
                            <span className="font-semibold">Admin comment: </span>
                            {r.adminComment}
                          </p>
                        )}
                      </div>
                    )}

                    {r.status === 'REJECTED' && (
                      <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900">
                        <span className="font-semibold">Declined reason: </span>
                        {r.adminComment || 'Receipt was declined by admin. Please re-upload.'}
                      </div>
                    )}
                  </div>
                  );
                })}
              </div>
            )}
          </>
        ) : null}
      </div>

      {/* Upload Receipt Modal */}
      <Modal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        title="Upload Fee Receipt"
        maxWidthClass="max-w-md"
      >
        <form onSubmit={(e) => void handleUploadSubmit(e)} className="space-y-4">
          {uploadError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
              {uploadError}
            </div>
          )}
          {queuedReceipts.length > 0 && (
            <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 px-3">
              {queuedReceipts.map((receipt) => (
                <li key={receipt.submissionId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <div>
                    <p>{receipt.file.name} · {formatINR(receipt.paidAmount)}</p>
                    <HostelAllocationLines allocations={receipt.hostelAllocations} />
                  </div>
                  <Button type="button" size="sm" variant="outline" disabled={uploading}
                    onClick={() => setQueuedReceipts((previous) => previous.filter((item) => item !== receipt))}>Remove</Button>
                </li>
              ))}
            </ul>
          )}

          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700">
              Fee Category <span className="text-rose-600">*</span>
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { key: 'COLLEGE', label: 'College Fee' },
                  { key: 'HOSTEL', label: 'Hostel Fee' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setFeeType(opt.key)}
                  className={`min-h-[42px] rounded-xl border text-xs font-semibold transition-colors ${
                    feeType === opt.key
                      ? 'border-teal-700 bg-teal-700 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {feeType === 'HOSTEL' && (
            <HostelAllocationsEditor value={hostelDraft} onChange={setHostelDraft} month={currentMonth}
              rates={data?.hostelSummary.rates} previouslyPaid={previouslyPaidHostel}
              paymentAmount={paidAmount} disabled={uploading} />
          )}

          <Input label="Amount Paid (₹)" type="number" min="0.01" step="0.01" required={!queuedReceipts.length || Boolean(file)}
            value={paidAmount} onChange={(event) => {
              const nextAmount = event.target.value;
              setPaidAmount(nextAmount);
              if (feeType === 'HOSTEL') {
                setHostelDraft((current) => current.length === 1
                  ? current.map((allocation) => ({ ...allocation, amount: nextAmount }))
                  : current);
              }
            }} />

          <div>
            <label htmlFor="fee-pay-date" className="mb-1 block text-sm font-medium text-slate-700">
              Payment Date (Optional)
            </label>
            <input
              id="fee-pay-date"
              type="date"
              value={paymentDate}
              onChange={(e) => setPaymentDate(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-medium text-slate-700">
              Receipt Image or PDF <span className="text-rose-600">*</span>
            </label>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              onChange={(e) => void handleFilePick(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={compressing}
              className="flex min-h-[54px] w-full items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-3 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <Upload className="h-4 w-4 text-teal-700" />
              <span>
                {compressing
                  ? 'Preparing receipt...'
                  : file
                    ? 'Change Receipt File'
                    : 'Choose Screenshot / Photo / PDF'}
              </span>
            </button>
            {file && (
              <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-teal-200 bg-teal-50 px-3 py-2 text-xs text-teal-900">
                <span className="flex min-w-0 items-center gap-2">
                  {file.type === 'application/pdf' ? (
                    <FileText className="h-4 w-4 shrink-0 text-rose-700" />
                  ) : (
                    <ImageIcon className="h-4 w-4 shrink-0 text-teal-700" />
                  )}
                  <span className="truncate font-semibold">{file.name}</span>
                </span>
                <span className="shrink-0 font-bold tabular-nums">{formatFileKB(file.size)}</span>
              </div>
            )}
          </div>

          <div>
            <label htmlFor="fee-comment" className="mb-1 block text-sm font-medium text-slate-700">
              Comments (Optional)
            </label>
            <textarea
              id="fee-comment"
              rows={3}
              maxLength={400}
              value={studentComment}
              onChange={(e) => setStudentComment(e.target.value)}
              placeholder="e.g., Paid ₹5,000 via UPI / UTR number, remaining pending..."
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
            />
          </div>

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={() => setUploadOpen(false)} disabled={uploading}>
              Cancel
            </Button>
            <Button type="button" variant="outline" onClick={queueReceipt} disabled={uploading || compressing || !file}>
              Add Another Receipt
            </Button>
            <Button type="submit" loading={uploading} disabled={compressing}>
              {queuedReceipts.length ? 'Upload Receipts' : 'Upload Receipt'}
            </Button>
          </div>
        </form>
      </Modal>

      <ReceiptPreviewModal receipt={previewTarget} onClose={() => setPreviewTarget(null)} />

      <ConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleDelete()}
        title="Remove Receipt?"
        description="Delete this uploaded fee receipt? You can upload a fresh receipt anytime."
        confirmLabel="Remove"
        loading={deleting}
        variant="danger"
      />
    </AppShell>
  );
}
