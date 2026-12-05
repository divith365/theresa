import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FolderArchive,
  Hourglass,
  IndianRupee,
  Settings2,
  ShieldAlert,
  Trash2,
  Users,
  XCircle,
} from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys, useModuleSettings } from '../../api/hooks';
import {
  buildReceiptDownloadName,
  getReceiptDownloadUrl,
  ReceiptPreviewModal,
  type PreviewableReceipt,
} from '../../components/fees/ReceiptPreviewModal';
import { HostelMonthSelect } from '../../components/fees/HostelMonthSelect';
import { HostelAllocationLines, HostelAllocationsEditor, toHostelDraft, type HostelDraft } from '../../components/fees/HostelAllocationsEditor';
import { AppShell } from '../../components/layout/AppShell';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { ConfirmDialog, Modal } from '../../components/ui/Modal';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/ui/States';
import { useToast } from '../../context/ToastContext';
import type {
  AdminFeeFilterParams,
  AdminFeeReceiptRow,
  AdminStudentFeeBalanceRow,
  FeeReceiptStatus,
  FeeType,
} from '../../types';
import { formatINR, formatISTShort, formatMonthYYYYMM, getISTDateKey } from '../../utils/date';
import { downloadFeeBalancesExcel } from '../../utils/feeExports';
import { parseFeeAmount } from '../../../shared/feeAmounts';
import { HOSTEL_COMPONENTS, HOSTEL_LABELS, parseHostelAllocations, type HostelComponent } from '../../../shared/hostelFees';
import { downloadOfficialFeeReceipt } from '../../utils/officialFeeReceipt';

type ViewMode = 'receipts' | 'balances';
type SortOption = NonNullable<AdminFeeFilterParams['sort']>;

const SEMESTER_COLORS = [
  'border-sky-200 bg-sky-50 text-sky-800',
  'border-emerald-200 bg-emerald-50 text-emerald-800',
  'border-violet-200 bg-violet-50 text-violet-800',
  'border-amber-200 bg-amber-50 text-amber-900',
  'border-rose-200 bg-rose-50 text-rose-800',
  'border-teal-200 bg-teal-50 text-teal-800',
  'border-indigo-200 bg-indigo-50 text-indigo-800',
  'border-orange-200 bg-orange-50 text-orange-900',
];

function semesterColor(semester: number | 'ALL') {
  return SEMESTER_COLORS[Number(semester) - 1] ?? 'border-slate-300 bg-slate-100 text-slate-700';
}

function SemesterBadge({ semester }: { semester: number }) {
  return <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${semesterColor(semester)}`}>Semester {semester}</span>;
}

function suggestedReviewBalance(receipt: AdminFeeReceiptRow, amount: number): number | null {
  if (receipt.status === 'RECEIVED' && receipt.receivedAmount === amount && receipt.balanceAmount !== null) {
    return receipt.balanceAmount;
  }
  if (receipt.studentTotalFee === null || !Number.isFinite(amount)) return null;
  const previouslyVerified = receipt.status === 'RECEIVED' ? (receipt.receivedAmount ?? 0) : 0;
  const priorPaid = Math.max(0, receipt.studentPaidTotal - previouslyVerified);
  return Math.max(0, Math.round((receipt.studentTotalFee - priorPaid - amount) * 100) / 100);
}

function balanceNote(balance: number) {
  return `Pending balance: ${formatINR(balance)}.`;
}

function FeeStatusBadge({ status }: { status: FeeReceiptStatus }) {
  if (status === 'RECEIVED') {
    return (
      <Badge tone="emerald">
        <CheckCircle2 className="h-3.5 w-3.5" />
        Received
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
      Pending
    </Badge>
  );
}

export function AdminFeesPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const todayIST = getISTDateKey(new Date().toISOString());

  const modulesQuery = useModuleSettings();
  const feeEnabled = modulesQuery.data?.studentFeeEnabled ?? true;
  const [enablingModule, setEnablingModule] = useState(false);

  const initialFeeType: FeeType =
    searchParams.get('feeType') === 'HOSTEL' ? 'HOSTEL' : 'COLLEGE';
  const initialQ = searchParams.get('q') ?? '';
  const initialStatus = searchParams.get('status');
  const initialHostelMonth = searchParams.get('hostelMonth') ?? '';

  // Main separated category + sub-view
  const [feeType, setFeeType] = useState<FeeType>(initialFeeType);
  const [viewMode, setViewMode] = useState<ViewMode>(searchParams.get('view') === 'balances' ? 'balances' : 'receipts');

  // Filters
  const [semesterFilter, setSemesterFilter] = useState<'ALL' | number>('ALL');
  useEffect(() => {
    if (typeof semesterFilter === 'number' && modulesQuery.data?.activeSemesters && !modulesQuery.data.activeSemesters.includes(semesterFilter)) {
      setSemesterFilter('ALL');
    }
  }, [modulesQuery.data?.activeSemesters, semesterFilter]);
  const [statusFilter, setStatusFilter] = useState<'ALL' | FeeReceiptStatus>(
    initialStatus === 'RECEIVED' || initialStatus === 'REJECTED' || initialStatus === 'ALL' ? initialStatus : 'PENDING'
  );
  const [hostelMonth, setHostelMonth] = useState(/^\d{4}-(0[1-9]|1[0-2])$/.test(initialHostelMonth) ? initialHostelMonth : '');
  const [startDate, setStartDate] = useState(searchParams.get('startDate') ?? '');
  const [endDate, setEndDate] = useState(searchParams.get('endDate') ?? '');
  const [searchQ, setSearchQ] = useState(initialQ);
  const [sort, setSort] = useState<SortOption>('newest');

  // Downloads & preview
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [exportingBalances, setExportingBalances] = useState(false);
  const [previewTarget, setPreviewTarget] = useState<PreviewableReceipt | null>(null);

  // Verify / Reject Modal state
  const [reviewTarget, setReviewTarget] = useState<{
    receipt: AdminFeeReceiptRow;
    mode: 'RECEIVED' | 'REJECTED';
  } | null>(null);
  const [recAmount, setRecAmount] = useState('');
  const [receiptNumber, setReceiptNumber] = useState('');
  const [reviewAllocations, setReviewAllocations] = useState<HostelDraft>([]);
  const [balanceOverride, setBalanceOverride] = useState<string | null>(null);
  const [recDate, setRecDate] = useState(todayIST);
  const [commentOverride, setCommentOverride] = useState<string | null>(null);
  const [savingReview, setSavingReview] = useState(false);
  const verifiedAmount = parseFeeAmount(recAmount);
  const suggestedBalance = reviewTarget?.mode === 'RECEIVED'
    ? suggestedReviewBalance(reviewTarget.receipt, verifiedAmount)
    : null;
  const balAmount = balanceOverride ?? (suggestedBalance === null ? '' : String(suggestedBalance));
  const verifiedBalance = parseFeeAmount(balAmount);
  const adminComment = commentOverride ?? (reviewTarget?.mode === 'RECEIVED' && reviewTarget.receipt.feeType === 'COLLEGE' && Number.isFinite(verifiedBalance)
    ? balanceNote(verifiedBalance) : '');

  // Delete confirm
  const [deleteTarget, setDeleteTarget] = useState<AdminFeeReceiptRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Set Student-Specific Total Fee Modal
  const [targetModal, setTargetModal] = useState<AdminStudentFeeBalanceRow | null>(null);
  const [targetFeeInput, setTargetFeeInput] = useState('');
  const [targetComponent, setTargetComponent] = useState<HostelComponent>('ACCOMMODATION');
  const [savingTarget, setSavingTarget] = useState(false);

  const activeFilters: AdminFeeFilterParams = {
    feeType,
    semester: semesterFilter,
    status: statusFilter,
    hostelMonth: feeType === 'HOSTEL' && hostelMonth ? hostelMonth : undefined,
    startDate: startDate || undefined,
    endDate: endDate || undefined,
    q: searchQ.trim() || undefined,
    sort,
  };

  const feesQuery = useQuery({
    queryKey: queryKeys.adminFees(activeFilters as unknown as Record<string, unknown>),
    queryFn: () => api.getAdminFees(activeFilters),
  });

  const handleEnableModule = async () => {
    setEnablingModule(true);
    try {
      await api.updateModuleSettings({ studentFeeEnabled: true });
      void queryClient.invalidateQueries({ queryKey: queryKeys.moduleSettings });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      showToast('Student Fee module enabled.');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to enable module.', 'error');
    } finally {
      setEnablingModule(false);
    }
  };

  const handleDownloadZip = async () => {
    setDownloadingZip(true);
    try {
      await api.downloadFeeReceiptsZip(activeFilters);
      showToast('Downloaded ZIP archive of matching receipts.');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to download ZIP.', 'error');
    } finally {
      setDownloadingZip(false);
    }
  };

  const handleExportBalances = async () => {
    setExportingBalances(true);
    try {
      const exportFilters: AdminFeeFilterParams = {
        feeType: 'COLLEGE',
        semester: semesterFilter,
        status: 'ALL',
        year: 'ALL',
        q: searchQ.trim() || undefined,
        sort: 'newest',
      };
      const [college, hostel] = await Promise.all([
        api.getAdminFees(exportFilters),
        feeType === 'HOSTEL' ? api.getAdminFees({ ...exportFilters, feeType: 'HOSTEL', hostelMonth: hostelMonth || undefined }) : null,
      ]);
      const activeSemesters = modulesQuery.data?.activeSemesters ?? [];
      const semesters = semesterFilter === 'ALL' ? activeSemesters : activeSemesters.filter((semester) => semester === semesterFilter);
      let hostelPeriods: Array<{ balances: AdminStudentFeeBalanceRow[]; month: string }> | undefined;
      if (hostel) {
        const months = hostelMonth ? [hostelMonth] : (hostel.availableHostelMonths ?? []);
        hostelPeriods = [];
        for (let index = 0; index < months.length; index += 6) {
          const results = await Promise.all(months.slice(index, index + 6).map(async (month) => ({
            month,
            response: await api.getAdminFees({ ...exportFilters, feeType: 'HOSTEL', hostelMonth: month }),
          })));
          hostelPeriods.push(...results.map(({ month, response }) => ({ month, balances: response.studentBalances })));
        }
      }
      await downloadFeeBalancesExcel(college.studentBalances, semesters, hostelPeriods, Boolean(hostel && !hostelMonth));
      showToast(hostel && !hostelMonth
        ? `Exported the fee summary with ${hostelPeriods?.length ?? 0} monthly hostel sheets.`
        : 'Exported the fee summary and semester sheets to Excel.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to export fee balances.', 'error');
    } finally {
      setExportingBalances(false);
    }
  };

  const openReviewModal = (receipt: AdminFeeReceiptRow, mode: 'RECEIVED' | 'REJECTED') => {
    setReviewTarget({ receipt, mode });
    setRecDate(receipt.receivedDate || receipt.paymentDate || todayIST);
    const amount = receipt.receivedAmount ?? receipt.paidAmount;
    setRecAmount(amount == null ? '' : String(amount));
    setReceiptNumber(receipt.officialReceiptNumber == null ? '' : String(receipt.officialReceiptNumber));
    setReviewAllocations(toHostelDraft(receipt.hostelAllocations));
    setBalanceOverride(null);
    const priorAutoNote = receipt.balanceAmount == null ? null : balanceNote(receipt.balanceAmount);
    setCommentOverride(receipt.adminComment === priorAutoNote ? null : receipt.adminComment);
  };

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewTarget) return;
    const confirming = reviewTarget.mode === 'RECEIVED';
    const isHostel = reviewTarget.receipt.feeType === 'HOSTEL';
    if (confirming && (!Number.isFinite(verifiedAmount) || (!isHostel && !Number.isFinite(verifiedBalance)))) {
      showToast('Enter a valid received amount and pending balance.', 'error');
      return;
    }

    setSavingReview(true);
    try {
      const updated = await api.reviewFeeReceipt(reviewTarget.receipt.id, {
        status: reviewTarget.mode,
        receivedAmount: confirming ? verifiedAmount : null,
        balanceAmount: confirming && !isHostel ? verifiedBalance : null,
        receivedDate: reviewTarget.mode === 'RECEIVED' ? recDate : null,
        adminComment: adminComment.trim() || null,
        officialReceiptNumber: confirming ? receiptNumber.trim() : undefined,
        hostelAllocations: confirming && isHostel ? parseHostelAllocations(reviewAllocations, verifiedAmount) : undefined,
        expectedUpdatedAt: reviewTarget.receipt.updatedAt,
      });
      void queryClient.invalidateQueries({ queryKey: ['fees'] });
      void queryClient.invalidateQueries({ queryKey: ['student'] });
      void queryClient.invalidateQueries({ queryKey: ['students'] });
      void queryClient.invalidateQueries({ queryKey: ['search'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      showToast(
        reviewTarget.mode === 'RECEIVED'
          ? `Issued official receipt #${updated.officialReceiptNumber} for ${reviewTarget.receipt.studentName}.`
          : `Declined receipt for ${reviewTarget.receipt.studentName}.`,
        reviewTarget.mode === 'RECEIVED' ? 'success' : 'info'
      );
      setReviewTarget(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save verification.', 'error');
    } finally {
      setSavingReview(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteAdminFeeReceipt(deleteTarget.id);
      void queryClient.invalidateQueries({ queryKey: ['fees'] });
      void queryClient.invalidateQueries({ queryKey: ['student'] });
      void queryClient.invalidateQueries({ queryKey: ['students'] });
      void queryClient.invalidateQueries({ queryKey: ['search'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      showToast('Fee receipt deleted.', 'info');
      setDeleteTarget(null);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to delete receipt.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const openStudentTargetModal = (stu: AdminStudentFeeBalanceRow) => {
    setTargetModal(stu);
    setTargetComponent('ACCOMMODATION');
    const amount = feeType === 'COLLEGE' ? stu.totalFee : stu.hostelRates?.ACCOMMODATION;
    setTargetFeeInput(amount == null ? '' : String(amount));
  };

  const handleSaveTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetModal) return;
    const parsed = targetFeeInput.trim() === '' ? null : Number(targetFeeInput);
    if (parsed !== null && (!Number.isFinite(parsed) || parsed < 0)) {
      showToast('Enter a valid non-negative amount.', 'error');
      return;
    }

    setSavingTarget(true);
    try {
      await api.updateFeeTarget({
        scope: 'student',
        feeType: feeType === 'HOSTEL' ? targetComponent : 'COLLEGE',
        year: targetModal.year,
        studentId: targetModal.studentId,
        totalFee: parsed,
      });
      void queryClient.invalidateQueries({ queryKey: ['fees'] });
      void queryClient.invalidateQueries({ queryKey: ['student'] });
      void queryClient.invalidateQueries({ queryKey: ['students'] });
      void queryClient.invalidateQueries({ queryKey: ['search'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      showToast('Student fee target saved.');
      setTargetModal(null);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to save fee target.', 'error');
    } finally {
      setSavingTarget(false);
    }
  };

  const data = feesQuery.data;
  const items = data?.items ?? [];
  const balances = data?.studentBalances ?? [];

  return (
    <AppShell
      title="Student Fee Receipts"
      subtitle="View and verify fees for active students"
      showBack
      backTo="/admin"
      headerRight={
        <Button
          size="sm"
          variant="primary"
          loading={downloadingZip}
          disabled={items.length === 0}
          leftIcon={<FolderArchive className="h-4 w-4" />}
          onClick={() => void handleDownloadZip()}
        >
          Download Bulk ZIP ({items.length})
        </Button>
      }
    >
      <div className="space-y-4">
        {!modulesQuery.isLoading && !feeEnabled && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
            <div className="flex items-center gap-2.5 text-amber-900">
              <ShieldAlert className="h-5 w-5 shrink-0" />
              <div className="text-xs">
                <p className="font-bold">Student Fee Module is Disabled</p>
                <p>Students cannot view or upload fee receipts until you enable it.</p>
              </div>
            </div>
            <Button
              size="sm"
              variant="primary"
              loading={enablingModule}
              onClick={() => void handleEnableModule()}
            >
              Enable Module
            </Button>
          </div>
        )}

        {/* Separated Main Fee Type Tabs: College vs Hostel */}
        <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-slate-200 bg-white p-1.5">
          {(
            [
              { key: 'COLLEGE', label: 'College Fee' },
              { key: 'HOSTEL', label: 'Hostel Fee' },
            ] as const
          ).map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setFeeType(t.key)}
              className={`min-h-[42px] rounded-xl text-sm font-bold transition-colors ${
                feeType === t.key ? 'bg-teal-700 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Summary Strip */}
        {data && (
          <div className="space-y-2">
            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3">
                <p className="text-[11px] font-semibold text-amber-800">Pending Receipts</p>
                <p className="mt-0.5 text-lg font-bold text-amber-900 tabular-nums">
                  {data.summary.pendingCount}
                </p>
              </div>
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3">
                <p className="text-[11px] font-semibold text-emerald-800">Total Received</p>
                <p className="mt-0.5 text-lg font-bold text-emerald-900 tabular-nums">
                  {formatINR(data.summary.totalReceivedAmount)}
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-3">
                <p className="text-[11px] font-semibold text-slate-500">Total Balance Due</p>
                <p className="mt-0.5 text-lg font-bold text-slate-900 tabular-nums">
                  {formatINR(data.summary.totalPendingBalance)}
                </p>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => navigate('/admin/settings')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:underline"
              >
                <Settings2 className="h-3.5 w-3.5" />
                <span>Configure College &amp; Hostel Fee Defaults in Portal Settings</span>
              </button>
            </div>
          </div>
        )}

        {/* Filters Card */}
        <section className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-3">
          {/* Semester filter */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {(['ALL', ...(modulesQuery.data?.activeSemesters ?? [1, 2, 3, 4, 5, 6, 7, 8])] as const).map((number) => (
                <button
                  key={number}
                  type="button"
                  onClick={() => setSemesterFilter(number)}
                  aria-pressed={semesterFilter === number}
                  aria-label={number === 'ALL' ? 'All semesters' : `Semester ${number}`}
                  className={`min-h-[36px] rounded-lg border px-2 text-xs font-semibold transition-shadow sm:px-3 ${semesterColor(number)} ${
                    semesterFilter === number ? 'ring-2 ring-current ring-offset-1' : 'hover:shadow-sm'
                  }`}
                >
                  <span className="sm:hidden">{number === 'ALL' ? 'All Sem' : `Sem${number}`}</span>
                  <span className="hidden sm:inline">{number === 'ALL' ? 'All semesters' : `Semester ${number}`}</span>
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" leftIcon={<Download className="h-4 w-4" />}
                loading={exportingBalances}
                disabled={!modulesQuery.data}
                onClick={() => void handleExportBalances()}>
                Export Excel
              </Button>
              <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1">
                <button
                  type="button"
                  onClick={() => setViewMode('receipts')}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    viewMode === 'receipts' ? 'bg-white text-teal-800 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Receipts ({items.length})
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('balances')}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    viewMode === 'balances' ? 'bg-white text-teal-800 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Student Balances ({balances.length})
                </button>
              </div>
            </div>
          </div>
          {/* Search and hostel month for the combined export */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:items-end">
            <input
              type="search"
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              placeholder="Search name or roll no..."
              className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
            />

            <fieldset className="flex flex-col gap-1">
              <legend className="text-[11px] font-semibold text-slate-600">Hostel month for export</legend>
              <HostelMonthSelect value={hostelMonth} onChange={setHostelMonth}
                currentYear={todayIST.slice(0, 4)} allowAll />
              <p className="text-[11px] text-slate-500">All months exports a summary and a separate sheet for each month.</p>
            </fieldset>
          </div>

          {/* Pending Verification + Sort in single line next-to-next */}
          <div className="grid grid-cols-2 gap-2">
            <select
              aria-label="Filter receipt status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ALL' | FeeReceiptStatus)}
              className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800"
            >
              <option value="PENDING">Pending Verification</option>
              <option value="ALL">All Statuses</option>
              <option value="RECEIVED">Verified / Received</option>
              <option value="REJECTED">Declined</option>
            </select>

            <select
              aria-label="Sort receipts and balances"
              value={sort}
              onChange={(e) => setSort(e.target.value as SortOption)}
              className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800"
            >
              <option value="newest">Sort: Newest First</option>
              <option value="oldest">Sort: Oldest First</option>
              <option value="balance_desc">Sort: Balance High → Low</option>
              <option value="balance_asc">Sort: Balance Low → High</option>
              <option value="received_desc">Sort: Paid High → Low</option>
            </select>
          </div>

          {/* Start Date & End Date next-to-next with sample dates */}
          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-1">
              <label htmlFor="fee-start-date" className="text-[11px] font-semibold text-slate-600">
                Start Date <span className="font-normal text-slate-400">(e.g. 2026-12-01)</span>
              </label>
              <input
                id="fee-start-date"
                type="date"
                aria-label="Filter from date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-800"
              />
            </div>

            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-1">
                <label htmlFor="fee-end-date" className="text-[11px] font-semibold text-slate-600">
                  End Date <span className="font-normal text-slate-400">(e.g. 2026-12-31)</span>
                </label>
                {(startDate || endDate) && (
                  <button
                    type="button"
                    onClick={() => {
                      setStartDate('');
                      setEndDate('');
                    }}
                    className="text-[11px] font-semibold text-teal-700 hover:underline"
                  >
                    Clear
                  </button>
                )}
              </div>
              <input
                id="fee-end-date"
                type="date"
                aria-label="Filter to date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-800"
              />
            </div>
          </div>
        </section>

        {/* Content List */}
        {feesQuery.isLoading ? (
          <LoadingSkeleton rows={4} />
        ) : feesQuery.isError ? (
          <ErrorBanner
            message={
              feesQuery.error instanceof ApiError
                ? feesQuery.error.message
                : 'Failed to load fee receipts.'
            }
            onRetry={() => void feesQuery.refetch()}
          />
        ) : viewMode === 'receipts' ? (
          items.length === 0 ? (
            <EmptyState
              icon={<IndianRupee className="h-6 w-6" />}
              title="No fee receipts found"
              description="Try switching the status filter to All Statuses or adjusting semester or date filters."
            />
          ) : (
            <div className="space-y-3">
              {items.map((r) => {
                const downloadName = buildReceiptDownloadName({
                  rollNumber: r.rollNumber,
                  studentName: r.studentName,
                  studentSemester: r.studentSemester,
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
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-slate-900">
                          {r.rollNumber} · {r.studentName}
                        </span>
                        <SemesterBadge semester={r.studentSemester} />
                        {r.feeType === 'HOSTEL' && r.hostelMonth && !r.hostelAllocations?.length && (
                          <Badge tone="sky">{formatMonthYYYYMM(r.hostelMonth)}</Badge>
                        )}
                        <FeeStatusBadge status={r.status} />
                        {r.status === 'RECEIVED' && r.officialReceiptNumber && <Badge tone="teal">Receipt #{r.officialReceiptNumber}</Badge>}
                      </div>
                      <p className="text-xs text-slate-500">
                        Uploaded {formatISTShort(r.createdAt)}
                        {r.paymentDate ? ` · Paid: ${r.paymentDate}` : ''}
                        {r.studentCurrentBalance !== null
                          ? ` · Current Balance: ${formatINR(r.studentCurrentBalance)}`
                          : ''}
                      </p>
                      <HostelAllocationLines allocations={r.hostelAllocations} />
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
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
                            subtitle: `${r.rollNumber} ${r.studentName} · ${
                              r.feeType === 'COLLEGE'
                                ? 'College Fee'
                                : `Hostel (${formatMonthYYYYMM(r.hostelMonth)})`
                            }`,
                          })
                        }
                      >
                        View
                      </Button>

                      <a
                        href={getReceiptDownloadUrl(r.receiptUrl)}
                        download={downloadName}
                        aria-label={`Download ${downloadName}`}
                        className="inline-flex h-9 items-center gap-1 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Download</span>
                      </a>
                      {r.status === 'RECEIVED' && r.officialReceiptNumber && (
                        <Button size="sm" variant="outline"
                          onClick={() => void downloadOfficialFeeReceipt(r.id)
                            .catch((error) => showToast(error instanceof Error ? error.message : 'Could not download the official receipt.', 'error'))}>
                          {r.feeType === 'COLLEGE' ? 'College Fee Receipt' : 'Hostel Fee Receipt'}
                        </Button>
                      )}

                      <Button
                        size="sm"
                        variant="primary"
                        leftIcon={
                          r.status === 'RECEIVED' ? (
                            <Edit3 className="h-3.5 w-3.5" />
                          ) : (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          )
                        }
                        onClick={() => openReviewModal(r, 'RECEIVED')}
                      >
                        {r.status === 'RECEIVED' ? 'Edit Verified' : 'Mark Received'}
                      </Button>

                      {r.status !== 'REJECTED' && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openReviewModal(r, 'REJECTED')}
                        >
                          Decline
                        </Button>
                      )}

                      <button
                        type="button"
                        onClick={() => setDeleteTarget(r)}
                        aria-label="Delete receipt"
                        className="flex h-9 w-9 items-center justify-center rounded-xl border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {r.paidAmount != null && (
                    <p className="text-xs font-medium text-slate-700">Student reported: {formatINR(r.paidAmount)}</p>
                  )}

                  {r.studentComment && (
                    <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-700">
                      <span className="font-semibold text-slate-600">Student note: </span>
                      {r.studentComment}
                    </p>
                  )}

                  {r.status === 'RECEIVED' && (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-semibold tabular-nums">
                        <span>Received: {formatINR(r.receivedAmount)}</span>
                        <span>Pending Balance: {formatINR(r.balanceAmount)}</span>
                        {r.receivedDate && <span>Statement Date: {r.receivedDate}</span>}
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
                      <span className="font-semibold">Declined: </span>
                      {r.adminComment || 'Receipt declined.'}
                    </div>
                  )}
                </div>
                );
              })}
            </div>
          )
        ) : balances.length === 0 ? (
          <EmptyState
            icon={<Users className="h-6 w-6" />}
            title="No students match filters"
            description="Adjust the semester or search query to inspect student balances."
          />
        ) : (
          <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
            {balances.map((stu) => (
              <div
                key={stu.studentId}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-slate-900">
                      {stu.rollNumber} · {stu.name}
                    </span>
                    <SemesterBadge semester={stu.semester} />
                    {stu.pendingReceiptCount > 0 && (
                      <Badge tone="amber">{stu.pendingReceiptCount} pending receipt(s)</Badge>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums">
                    <span className="text-slate-600">
                      {feeType === 'COLLEGE' ? <>Total Fee: <span className="font-semibold">{formatINR(stu.totalFee)}</span></>
                        : <>Accommodation: {formatINR(stu.hostelRates?.ACCOMMODATION)} · Food: {formatINR(stu.hostelRates?.FOOD)} / month</>}
                    </span>
                    <span className="text-emerald-700 font-semibold">
                      Paid: {formatINR(stu.paidTotal)}
                    </span>
                    <span
                      className={`font-bold ${
                        (stu.balanceAmount ?? 0) > 0 ? 'text-rose-700' : 'text-teal-800'
                      }`}
                    >
                      Balance: {formatINR(stu.balanceAmount)}
                    </span>
                    {stu.latestReceivedDate && (
                      <span className="text-slate-400">Last Paid: {stu.latestReceivedDate}</span>
                    )}
                  </div>
                </div>

                <Button
                  size="sm"
                  variant="outline"
                  leftIcon={<Edit3 className="h-3.5 w-3.5" />}
                  onClick={() => openStudentTargetModal(stu)}
                >
                  Set Fee
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Verify / Mark Received or Decline Modal */}
      <Modal
        open={reviewTarget !== null}
        onClose={() => setReviewTarget(null)}
        title={
          reviewTarget?.mode === 'RECEIVED'
            ? 'Verify & Mark Receipt Received'
            : 'Decline Fee Receipt'
        }
        subtitle={
          reviewTarget
            ? `${reviewTarget.receipt.rollNumber} · ${reviewTarget.receipt.studentName} (Semester ${reviewTarget.receipt.studentSemester})`
            : undefined
        }
        maxWidthClass="max-w-md"
      >
        {reviewTarget && (
          <form onSubmit={(e) => void handleReviewSubmit(e)} className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
              <div>
                <p className="font-semibold text-slate-800">
                  {reviewTarget.receipt.feeType === 'COLLEGE'
                    ? `College Fee Receipt${reviewTarget.receipt.collegeYear ? ` · BSc Year ${reviewTarget.receipt.collegeYear}` : ''}`
                    : 'Hostel Payment'}
                </p>
                {reviewTarget.receipt.paidAmount != null && (
                  <p className="text-slate-600">Student reported: {formatINR(reviewTarget.receipt.paidAmount)}</p>
                )}
                {reviewTarget.receipt.feeType === 'COLLEGE' && reviewTarget.receipt.studentTotalFee !== null && (
                  <p className="text-slate-600 tabular-nums">
                    Target: {formatINR(reviewTarget.receipt.studentTotalFee)} · Paid so far:{' '}
                    {formatINR(reviewTarget.receipt.studentPaidTotal)}
                  </p>
                )}
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                leftIcon={<Eye className="h-3.5 w-3.5" />}
                onClick={() =>
                  setPreviewTarget({
                    receiptUrl: reviewTarget.receipt.receiptUrl,
                    receiptType: reviewTarget.receipt.receiptType,
                    receiptName: reviewTarget.receipt.receiptName,
                  })
                }
              >
                Inspect File
              </Button>
            </div>

            {reviewTarget.mode === 'RECEIVED' && (
              <>
                {reviewTarget.receipt.feeType === 'HOSTEL' && (
                  <HostelAllocationsEditor value={reviewAllocations} onChange={setReviewAllocations}
                    month={reviewTarget.receipt.hostelMonth ?? todayIST.slice(0, 7)} disabled={savingReview} />
                )}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Input
                    label="Received Amount (₹)"
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    value={recAmount}
                    onChange={(e) => setRecAmount(e.target.value)}
                    placeholder="e.g., 5000"
                  />

                  {reviewTarget.receipt.feeType === 'COLLEGE' && <Input
                    label="Pending Balance (₹)"
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    value={balAmount}
                    onChange={(e) => setBalanceOverride(e.target.value)}
                    placeholder="e.g., 15000"
                    hint={
                      reviewTarget.receipt.studentTotalFee !== null
                        ? 'Auto-calculated (editable)'
                        : undefined
                    }
                  />}
                </div>
                <Input label="Official Receipt Number" type="text" inputMode="numeric" pattern="[0-9]+" maxLength={9}
                  value={receiptNumber} onChange={(event) => setReceiptNumber(event.target.value)}
                  placeholder="Leave blank for automatic numbering" />

                <div>
                  <label htmlFor="rev-date" className="mb-1 block text-sm font-medium text-slate-700">
                    Received Date (Bank Statement) <span className="text-rose-600">*</span>
                  </label>
                  <input
                    id="rev-date"
                    type="date"
                    required
                    value={recDate}
                    onChange={(e) => setRecDate(e.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
                  />
                </div>
              </>
            )}

            <div>
              <label htmlFor="rev-comment" className="mb-1 block text-sm font-medium text-slate-700">
                {reviewTarget.mode === 'RECEIVED' ? 'Admin Note (Optional)' : 'Decline Reason'}{' '}
                {reviewTarget.mode === 'REJECTED' && <span className="text-rose-600">*</span>}
              </label>
              <textarea
                id="rev-comment"
                rows={3}
                maxLength={400}
                required={reviewTarget.mode === 'REJECTED'}
                value={adminComment}
                onChange={(e) => setCommentOverride(e.target.value)}
                placeholder={
                  reviewTarget.mode === 'RECEIVED'
                    ? 'e.g., Recvd 5000, pending 15000 — verified in bank statement'
                    : 'e.g., Blurred screenshot / UTR mismatch — please upload clear receipt'
                }
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
              />
            </div>

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="outline"
                onClick={() => setReviewTarget(null)}
                disabled={savingReview}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant={reviewTarget.mode === 'RECEIVED' ? 'primary' : 'danger'}
                loading={savingReview}
              >
                {reviewTarget.mode === 'RECEIVED' ? 'Confirm Received' : 'Confirm Decline'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Set Student-Specific Total Fee Modal */}
      <Modal
        open={targetModal !== null}
        onClose={() => setTargetModal(null)}
        title={`Set ${feeType === 'COLLEGE' ? 'College' : 'Monthly Hostel'} Fee`}
        subtitle={
          targetModal
            ? `${targetModal.rollNumber} · ${targetModal.name} (Semester ${targetModal.semester})`
            : undefined
        }
        maxWidthClass="max-w-sm"
      >
        {targetModal && (
          <form onSubmit={(e) => void handleSaveTarget(e)} className="space-y-4">
            {feeType === 'HOSTEL' && (
              <label className="block text-sm font-medium text-slate-700">Hostel fee
                <select value={targetComponent} className="mt-1 block min-h-10 w-full rounded-xl border border-slate-300 px-3"
                  onChange={(event) => {
                    const component = event.target.value as HostelComponent;
                    setTargetComponent(component);
                    const rate = targetModal.hostelRates?.[component];
                    setTargetFeeInput(rate == null ? '' : String(rate));
                  }}>
                  {HOSTEL_COMPONENTS.map((component) => <option key={component} value={component}>{HOSTEL_LABELS[component]}</option>)}
                </select>
              </label>
            )}
            <Input
              label={feeType === 'COLLEGE' ? 'Total Annual College Fee (₹)' : `Monthly ${HOSTEL_LABELS[targetComponent]} Fee (₹)`}
              type="number"
              min={0}
              step="0.01"
              value={targetFeeInput}
              onChange={(e) => setTargetFeeInput(e.target.value)}
              placeholder="Leave blank to use year default"
              hint="Used to auto-calculate remaining student balance on receipt approval"
            />

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="outline"
                onClick={() => setTargetModal(null)}
                disabled={savingTarget}
              >
                Cancel
              </Button>
              <Button type="submit" loading={savingTarget}>
                Save Fee Target
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <ReceiptPreviewModal receipt={previewTarget} onClose={() => setPreviewTarget(null)} />

      <ConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleDelete()}
        title="Delete Fee Receipt?"
        description={
          deleteTarget
            ? `Permanently delete this ${deleteTarget.feeType.toLowerCase()} fee receipt for ${deleteTarget.studentName} (${deleteTarget.rollNumber})?`
            : ''
        }
        confirmLabel="Delete Receipt"
        loading={deleting}
        variant="danger"
      />
    </AppShell>
  );
}
