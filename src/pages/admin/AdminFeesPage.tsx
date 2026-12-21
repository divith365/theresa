import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Info } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../api/client';
import { queryKeys, useModuleSettings } from '../../api/hooks';
import { BILLING_MONTHS, FEE_ACCOUNTS, FEE_ACCOUNT_LABELS, formatPassbookPeriod, passbookBalance, type FeeAccount, type PassbookPosting, type PassbookPostingKind } from '../../../shared/feePassbook';
import { parseFeeAmount } from '../../../shared/feeAmounts';
import { isBillingMonth } from '../../../shared/studentHostelStatus';
import { amountInIndianWords } from '../../../shared/indianCurrencyWords';
import { FeePassbook } from '../../components/fees/FeePassbook';
import { FeeRefreshButton } from '../../components/fees/FeeRefreshButton';
import { PassbookReports } from '../../components/fees/PassbookReports';
import { AppShell } from '../../components/layout/AppShell';
import { Button } from '../../components/ui/Button';
import { Input, Select } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { ErrorBanner, LoadingSkeleton } from '../../components/ui/States';
import { useToast } from '../../context/ToastContext';
import { formatDateDMY, formatINR, getISTDateKey } from '../../utils/date';
import { matchesStudentSearch } from '../../utils/studentSearch';
import { downloadOfficialFeeReceipt, downloadOfficialReceiptWithProof } from '../../utils/officialFeeReceipt';

type Payment = Awaited<ReturnType<typeof api.getPassbookPayments>>[number];
const entryTypeHelp: Record<PassbookPostingKind, string> = {
  BILL: 'Use this for a regular scheduled fee charge.',
  CHARGE: 'Use this to add an extra charge, such as an exam fee or fine.',
  CREDIT: 'Use this to reduce the amount due for a discount, waiver, or correction.',
  REFUND: 'Use this after money has been returned to a student who has an advance balance.',
  TRANSFER: 'Use this to move an advance balance from one fee account to another.',
};


type Tab = 'payments' | 'history' | 'post' | 'passbook' | 'reports';

export function AdminFeesPage() {
  const [params] = useSearchParams();
  const today = getISTDateKey(new Date().toISOString());
  const [tab, setTab] = useState<Tab>(params.has('studentId') || params.has('q') || params.get('view') === 'passbook' ? 'passbook' : 'payments');
  const [studentId, setStudentId] = useState(params.get('studentId') ?? '');
  const selectedPassbookRef = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState(params.get('q') ?? '');
  const [paymentSearch, setPaymentSearch] = useState('');
  const [paymentSemester, setPaymentSemester] = useState<number | 'ALL'>('ALL');
  const [historySearch, setHistorySearch] = useState('');
  const [historyQuery, setHistoryQuery] = useState('');
  const [studentSemesterFilter, setStudentSemesterFilter] = useState<number | 'ALL' | 'CHOOSE'>('CHOOSE');
  const [postingSearch, setPostingSearch] = useState('');
  const [postingSemester, setPostingSemester] = useState<number | 'ALL' | 'CHOOSE'>('CHOOSE');
  const [selected, setSelected] = useState<string[]>([]);
  const [account, setAccount] = useState<FeeAccount>('COLLEGE');
  const [targetAccount, setTargetAccount] = useState<FeeAccount>('ACCOMMODATION');
  const [kind, setKind] = useState<PassbookPostingKind>('BILL');
  const [showEntryTypeHelp, setShowEntryTypeHelp] = useState(false);
  const [period, setPeriod] = useState('');
  const [hostelMonth, setHostelMonth] = useState(today.slice(0, 7));
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [posting, setPosting] = useState<PassbookPosting | null>(null);
  const [payment, setPayment] = useState<Payment | null>(null);
  const [reviewMode, setReviewMode] = useState<'RECEIVED' | 'REJECTED'>('RECEIVED');
  const [reviewAmount, setReviewAmount] = useState('');
  const [reviewDate, setReviewDate] = useState('');
  const [reviewNumber, setReviewNumber] = useState('');
  const [reviewNote, setReviewNote] = useState('');
  const [reviewNoteTouched, setReviewNoteTouched] = useState(false);
  const [reviewAccount, setReviewAccount] = useState<FeeAccount | ''>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const client = useQueryClient();
  const { showToast } = useToast();
  const modules = useModuleSettings();
  const enabledSemesters = modules.data?.activeSemesters ?? [];
  const payments = useQuery({ queryKey: ['fees', 'passbook-payments', paymentSemester],
    queryFn: () => api.getPassbookPayments(paymentSemester),
    enabled: tab === 'payments',
    refetchInterval: 10 * 1000, refetchOnWindowFocus: 'always' });
  const receiptHistory = useQuery({ queryKey: ['fees', 'approved-receipt-history', historyQuery, studentSemesterFilter],
    queryFn: () => api.getApprovedFeeReceipts(historyQuery, studentSemesterFilter === 'CHOOSE' ? 'ALL' : studentSemesterFilter),
    enabled: tab === 'history' && studentSemesterFilter !== 'CHOOSE',
    refetchInterval: 15 * 1000, refetchOnWindowFocus: 'always' });
  const showRoster = tab === 'post' || tab === 'passbook';
  const rosterSemester = tab === 'post' ? postingSemester : studentSemesterFilter;
  const hostelPosting = account !== 'COLLEGE' && (kind === 'BILL' || kind === 'CHARGE');
  const periodIsMonth = kind === 'BILL' && isBillingMonth(period);
  const eligibilityMonth = hostelPosting ? periodIsMonth ? period : hostelMonth : undefined;
  const rosterMonth = tab === 'post' && isBillingMonth(eligibilityMonth) ? eligibilityMonth : undefined;
  const roster = useQuery({ queryKey: ['fees', 'passbook-roster', rosterSemester, rosterMonth],
    queryFn: () => api.getPassbookRoster(rosterSemester === 'CHOOSE' ? 'ALL' : rosterSemester, rosterMonth),
    enabled: showRoster && rosterSemester !== 'CHOOSE' });
  const passbook = useQuery({ queryKey: ['fees', 'passbook', studentId], queryFn: () => api.getStudentPassbook(studentId),
    enabled: tab === 'passbook' && Boolean(studentId),
    refetchInterval: 15 * 1000, refetchOnWindowFocus: 'always' });
  const reviewPassbook = useQuery({
    queryKey: ['fees', 'review-passbook', payment?.studentId],
    queryFn: () => api.getStudentPassbook(payment!.studentId),
    enabled: Boolean(payment && payment.status === 'PENDING' && reviewMode === 'RECEIVED'),
    refetchInterval: 15 * 1000,
    refetchOnWindowFocus: 'always',
  });
  const students = roster.data ?? [];
  const q = search.trim().toLowerCase();
  const paymentQuery = paymentSearch.trim().toLowerCase();
  const searchableStudents = students.filter((student) => enabledSemesters.includes(student.semester));
  const visiblePayments = (payments.data ?? []).filter((item) => [
    item.studentName, item.rollNumber, item.registrationNumber ?? '', item.phone,
    item.account ? FEE_ACCOUNT_LABELS[item.account] : 'hostel',
    item.officialReceiptNumber ? `receipt ${item.officialReceiptNumber}` : '',
  ].some((value) => value.toLowerCase().includes(paymentQuery)));
  useEffect(() => {
    if (modules.isSuccess && typeof postingSemester === 'number' && !enabledSemesters.includes(postingSemester)) {
      setPostingSemester('CHOOSE');
      setSelected([]);
    }
  }, [modules.isSuccess, enabledSemesters, postingSemester]);
  const matches = searchableStudents.filter((student) => matchesStudentSearch(student, q) &&
    (studentSemesterFilter === 'ALL' || (typeof studentSemesterFilter === 'number' && student.semester === studentSemesterFilter)));
  const cohort = students.filter((student) => postingSemester === 'CHOOSE' ? false : postingSemester === 'ALL'
    ? enabledSemesters.includes(student.semester)
    : student.semester === postingSemester && enabledSemesters.includes(student.semester));
  const postingQuery = postingSearch.trim().toLowerCase();
  const visibleCohort = cohort.filter((student) => matchesStudentSearch(student, postingQuery));
  const selectedIds = new Set(selected);
  const activeSelection = cohort.filter((student) => selectedIds.has(student.id)).map((student) => student.id);
  const postingIds = new Set(posting?.studentIds);
  const selectionNames = students.filter((student) => postingIds.has(student.id));
  const skipsDayScholars = posting?.billingMonth !== undefined;
  const dayScholarsInPosting = skipsDayScholars ? selectionNames.filter((student) => student.dayScholar).length : 0;
  const reviewNeedsAccount = payment && !payment.account && !payment.hostelAllocations?.length;
  const defaultReviewNote = useMemo(() => {
    const entries = reviewPassbook.data?.entries;
    if (!payment || !entries || payment.status !== 'PENDING' || reviewMode !== 'RECEIVED') return '';
    let allocations: Array<{ account: FeeAccount; amountPaise: number }> = [];
    if (payment.hostelAllocations?.length) {
      allocations = payment.hostelAllocations.map((item) => ({ account: item.component, amountPaise: Math.round(item.amount * 100) }));
    } else {
      const account = payment.account ?? reviewAccount;
      if (!account) return '';
      try {
        allocations = [{ account, amountPaise: Math.round(parseFeeAmount(reviewAmount) * 100) }];
      } catch {
        return '';
      }
    }
    return allocations.map(({ account, amountPaise }) => {
      const afterPayment = passbookBalance(entries, account) - amountPaise;
      const label = FEE_ACCOUNT_LABELS[account];
      if (afterPayment > 0) return `${label} balance due after approval: ${formatINR(afterPayment / 100)}`;
      if (afterPayment < 0) return `${label} advance after approval: ${formatINR(Math.abs(afterPayment) / 100)}`;
      return `${label} balance after approval: settled`;
    }).join(' · ');
  }, [reviewPassbook.data?.entries, payment, reviewMode, reviewAccount, reviewAmount]);
  useEffect(() => {
    if (!reviewNoteTouched && defaultReviewNote) setReviewNote(defaultReviewNote);
  }, [defaultReviewNote, reviewNoteTouched]);
  const [billingYear, billingMonth] = period.split('-');

  useEffect(() => {
    const timer = window.setTimeout(() => setHistoryQuery(historySearch.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [historySearch]);

  useEffect(() => {
    if (modules.isSuccess && typeof studentSemesterFilter === 'number' && !enabledSemesters.includes(studentSemesterFilter)) {
      setStudentSemesterFilter('CHOOSE');
    }
  }, [modules.isSuccess, enabledSemesters, studentSemesterFilter]);

  useEffect(() => {
    if (modules.isSuccess && typeof paymentSemester === 'number' && !enabledSemesters.includes(paymentSemester)) {
      setPaymentSemester('ALL');
    }
  }, [modules.isSuccess, enabledSemesters, paymentSemester]);

  useEffect(() => {
    if (tab === 'passbook' && studentId) selectedPassbookRef.current?.scrollIntoView({ block: 'start' });
  }, [tab, studentId]);

  async function refreshPayments() {
    const result = await payments.refetch();
    if (result.isSuccess) showToast('Payment submissions refreshed.');
  }

  function renderStudentSemesterFilter() {
    return <Select label="Semester" value={studentSemesterFilter} onChange={(event) => {
      setStudentSemesterFilter(event.target.value === 'CHOOSE' ? 'CHOOSE' : event.target.value === 'ALL' ? 'ALL' : Number(event.target.value));
      if (tab === 'passbook') setStudentId('');
    }}>
      <option value="CHOOSE">Choose semester</option>
      <option value="ALL">All enabled semesters</option>
      {enabledSemesters.map((semester) => <option key={semester} value={semester}>Semester {semester}</option>)}
    </Select>;
  }

  function changeAccount(next: FeeAccount) {
    setAccount(next);
    if (next === targetAccount) setTargetAccount(FEE_ACCOUNTS.find((value) => value !== next)!);
    setPeriod(next !== 'COLLEGE' ? today.slice(0, 7) : '');
  }

  function preparePosting(event: FormEvent) {
    event.preventDefault();
    if (!activeSelection.length) return;
    const checkHostelStatus = hostelPosting && (kind === 'BILL' || activeSelection.length > 1);
    if (checkHostelStatus && !isBillingMonth(eligibilityMonth)) {
      setError('Choose a valid hostel billing month.');
      return;
    }
    setError('');
    setPosting({
      operationId: crypto.randomUUID(), account, kind, amount, reason: reason.trim(), period,
      ...(kind === 'TRANSFER' ? { targetAccount } : {}),
      semester: typeof postingSemester === 'number' ? postingSemester : undefined,
      studentIds: activeSelection,
      ...(checkHostelStatus ? { billingMonth: eligibilityMonth } : {}),
    });
  }

  async function post() {
    if (!posting || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await api.postPassbookEntries(posting);
      const dayScholarSkipped = result.dayScholarSkipped ?? 0;
      const othersSkipped = result.selected - result.posted - dayScholarSkipped;
      showToast(`Posted ${result.posted} of ${result.selected} entries.${dayScholarSkipped ? ` ${dayScholarSkipped} day scholar${dayScholarSkipped === 1 ? '' : 's'} skipped.` : ''}${othersSkipped ? ' Already posted entries were skipped.' : ''}`);
      setPosting(null);
      setSelected([]);
      if (result.posted) void client.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      await client.invalidateQueries({ queryKey: ['fees'] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not post the entries.');
    } finally {
      setBusy(false);
    }
  }

  function openPayment(item: Payment) {
    setPayment(item);
    setReviewMode('RECEIVED');
    setReviewAmount(String(item.paidAmount ?? ''));
    setReviewDate(item.paymentDate ?? today);
    setReviewNumber('');
    setReviewNote('');
    setReviewNoteTouched(false);
    setReviewAccount('');
    setError('');
  }

  async function review(event: FormEvent) {
    event.preventDefault();
    if (!payment || busy) return;
    setError('');
    setBusy(true);
    try {
      if (payment.status === 'RECEIVED') {
        if (!reviewAccount) throw new Error('Choose a hostel account.');
        await api.assignHistoricalPassbookPayment(payment.id, reviewAccount);
        showToast('Historical payment assigned.');
      } else {
        const result = await api.reviewFeeReceipt(payment.id, {
          status: reviewMode, receivedAmount: reviewMode === 'RECEIVED' ? parseFeeAmount(reviewAmount) : null,
          receivedDate: reviewDate, officialReceiptNumber: reviewNumber.trim(), adminComment: reviewNote,
          account: reviewAccount || undefined, expectedUpdatedAt: payment.updatedAt,
        });
        showToast(reviewMode === 'RECEIVED' ? `Approved · Receipt #${result.officialReceiptNumber}` : 'Payment declined.');
      }
      setPayment(null);
      await client.invalidateQueries({ queryKey: ['fees'] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the review.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell title="Fee Passbooks" showBack backTo="/admin"
      headerRight={tab === 'payments' && <FeeRefreshButton label="Refresh payment submissions"
        fetching={payments.isFetching} onRefresh={() => void refreshPayments()} />}>
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {([['post', 'Post Charges or Credits'], ['payments', 'Review Payments'], ['history', 'Approved History'], ['passbook', 'Student Passbooks'], ['reports', 'Reports']] as const).map(([value, label]) =>
            <Button key={value} size="sm" aria-pressed={tab === value} variant={tab === value ? 'primary' : 'outline'}
              onClick={() => setTab(value)}>{label}</Button>)}
        </div>
        {tab === 'payments' && (
          <section className="space-y-3">
            <div className="grid grid-cols-2 gap-2 sm:gap-3">
              <Input label="Find student payments" placeholder="Name, roll no., reg no., or phone"
                value={paymentSearch} onChange={(event) => setPaymentSearch(event.target.value)} />
              <Select label="Semester" value={paymentSemester} onChange={(event) =>
                setPaymentSemester(event.target.value === 'ALL' ? 'ALL' : Number(event.target.value))}>
                <option value="ALL">All semesters</option>
                {enabledSemesters.map((semester) => <option key={semester} value={semester}>Semester {semester}</option>)}
              </Select>
            </div>
            {payments.isPending && <LoadingSkeleton />}
            {payments.isError && <ErrorBanner message={payments.error.message} onRetry={() => void refreshPayments()} />}
            {payments.isSuccess && payments.data.length === 0 && <p className="text-sm text-slate-600">
              {paymentSemester === 'ALL' ? 'No payments awaiting review or assignment.' : 'No payments awaiting review or assignment in this semester.'}
            </p>}
            {payments.data && payments.data.length > 0 && !visiblePayments.length && <p className="text-sm text-slate-600">No payments match that student search.</p>}
            {visiblePayments.map((item) => (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3">
                <div className="text-sm">
                  <p className="font-semibold">{item.rollNumber} · {item.studentName}</p>
                  <p className="text-slate-600">{item.account ? FEE_ACCOUNT_LABELS[item.account] : 'Historical hostel payment'} · {formatINR(item.receivedAmount ?? item.paidAmount)}</p>
                  <p className="text-xs text-slate-500">Sem {item.semester} · {formatDateDMY(item.paymentDate ?? getISTDateKey(item.createdAt))}</p>
                </div>
                <Button size="sm" variant="outline" onClick={() => openPayment(item)}>{item.status === 'RECEIVED' ? 'Assign Account' : 'Review'}</Button>
              </div>
            ))}
          </section>
        )}
        {tab === 'history' && (
          <section className="space-y-3">
            <div className="grid grid-cols-2 gap-2 sm:gap-3">
              <Input label="Find approved receipts" placeholder="Name, roll no., reg no., or phone"
                value={historySearch} onChange={(event) => setHistorySearch(event.target.value)} />
              {renderStudentSemesterFilter()}
            </div>
            {studentSemesterFilter === 'CHOOSE' && <p className="text-sm text-slate-600">Choose an enabled semester to load approved receipts.</p>}
            {receiptHistory.isPending && studentSemesterFilter !== 'CHOOSE' && <LoadingSkeleton />}
            {receiptHistory.isError && <ErrorBanner message="Could not load approved receipt history." onRetry={() => void receiptHistory.refetch()} />}
            {receiptHistory.isSuccess && !receiptHistory.data.length && <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">
              {historyQuery ? 'No approved receipts match this student search.' : 'No approved receipts yet.'}
            </p>}
            {receiptHistory.data?.map((item) => (
              <article key={item.id} className="space-y-3 rounded-xl border border-slate-200 bg-white p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 text-sm">
                    <p className="font-semibold">{item.studentName} · {item.rollNumber}</p>
                    <p className="text-xs text-slate-600">{item.registrationNumber ? `Reg ${item.registrationNumber} · ` : ''}Sem {item.semesterAtSubmission ?? '—'}{item.phone ? ` · ${item.phone}` : ''}</p>
                    <p className="mt-1 text-slate-700">Receipt #{item.officialReceiptNumber} · {FEE_ACCOUNT_LABELS[item.account ?? 'COLLEGE']} · {formatINR(item.receivedAmount ?? 0)}</p>
                    <p className="text-xs text-slate-600">Received {formatDateDMY(item.receivedDate ?? item.issuedAt ?? item.createdAt)} · Issued {formatDateDMY(item.issuedAt ?? item.receivedDate ?? item.createdAt)}</p>
                    {item.adminComment && <p className="mt-1 break-words text-xs text-slate-600">Admin note: {item.adminComment}</p>}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => void downloadOfficialFeeReceipt(item.id)
                    .catch((cause) => showToast(cause instanceof Error ? cause.message : 'Could not create receipt PDF.', 'error'))}>
                    Official Receipt PDF
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => void downloadOfficialReceiptWithProof(item.id)
                    .catch((cause) => showToast(cause instanceof Error ? cause.message : 'Could not create receipt with proof.', 'error'))}>
                    Receipt + Verified Proof PDF
                  </Button>
                  <a className="inline-flex min-h-9 items-center rounded-lg px-3 text-sm font-medium text-teal-700 underline"
                    href={item.receiptUrl} target="_blank" rel="noreferrer">View Original Proof</a>
                </div>
              </article>
            ))}
          </section>
        )}
        {showRoster && roster.isError && <ErrorBanner message="Could not load the student list." onRetry={() => void roster.refetch()} />}
        {showRoster && roster.isPending && rosterSemester !== 'CHOOSE' && <LoadingSkeleton />}
        {tab === 'passbook' && <div className="grid grid-cols-2 gap-2 sm:gap-3">
          <Input label="Find students" placeholder="Name, roll no., reg no., or phone" value={search} onChange={(event) => {
            setSearch(event.target.value);
            setStudentId('');
          }} />
          {renderStudentSemesterFilter()}
        </div>}
        {tab === 'reports' && <PassbookReports onOpenStudent={(id) => { setSearch(''); setStudentId(id); setTab('passbook'); }} />}
        {tab === 'passbook' && (
          <section className="space-y-3">
            {studentSemesterFilter === 'CHOOSE' && <p className="text-sm text-slate-600">Choose an enabled semester to load students.</p>}
            {studentId && <div ref={selectedPassbookRef} className="scroll-mt-24">
              {passbook.isPending && <LoadingSkeleton />}
              {passbook.isError && <ErrorBanner message="Could not load this passbook." onRetry={() => void passbook.refetch()} />}
              {passbook.data && <FeePassbook key={studentId} entries={passbook.data.entries} student={passbook.data.student} admin />}
            </div>}
            {roster.isSuccess && (q || typeof studentSemesterFilter === 'number') && <div className="overflow-hidden rounded-xl border border-slate-200 bg-white" aria-live="polite">
              <p className="border-b border-slate-100 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-600">
                {matches.length} matching {matches.length === 1 ? 'student' : 'students'}
              </p>
              {matches.length ? <ul className="divide-y divide-slate-100">
                {matches.map((student) => <li key={student.id}>
                  <button type="button" onClick={() => {
                    if (student.id === studentId) selectedPassbookRef.current?.scrollIntoView({ block: 'start' });
                    setStudentId(student.id);
                    setSearch('');
                  }}
                    className="flex min-h-14 w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-teal-700">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-slate-900">{student.name}</span>
                      <span className="block truncate text-xs text-slate-600">Roll {student.rollNumber}{student.registrationNumber ? ` · Reg ${student.registrationNumber}` : ''}{student.phone ? ` · ${student.phone}` : ''}</span>
                    </span>
                    <span className="shrink-0 text-xs font-medium text-teal-700">Sem {student.semester} · Open</span>
                  </button>
                </li>)}
              </ul> : <p className="px-3 py-4 text-sm text-slate-600">No students match that search.</p>}
            </div>}
          </section>
        )}
        {tab === 'post' && modules.isSuccess && (
          <form onSubmit={preparePosting} className="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
            {modules.data && !modules.data.studentFeeEnabled && (
              <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                Students can see these entries after student fee access is enabled.{' '}
                <Link to="/admin/settings" className="font-semibold underline">Open Portal Settings</Link>
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <Select label={kind === 'TRANSFER' ? 'Source account' : 'Fee account'} value={account} onChange={(event) => changeAccount(event.target.value as FeeAccount)}>
                {FEE_ACCOUNTS.map((value) => <option key={value} value={value}>{FEE_ACCOUNT_LABELS[value]}</option>)}
              </Select>
              <div className="relative">
                <Select label="Entry type" value={kind} onChange={(event) => setKind(event.target.value as PassbookPostingKind)}>
                <option value="BILL">Scheduled fee charge</option><option value="CHARGE">Other charge</option>
                <option value="CREDIT">Credit adjustment or waiver</option><option value="REFUND">Record refund paid</option>
                <option value="TRANSFER">Transfer advance</option>
                </Select>
                <button type="button" aria-label="Entry type help" aria-expanded={showEntryTypeHelp}
                  aria-controls="entry-type-help" title={entryTypeHelp[kind]}
                  onClick={() => setShowEntryTypeHelp((visible) => !visible)}
                  className="absolute right-3 top-0 inline-flex min-h-9 min-w-9 items-center justify-center rounded-full text-slate-400 hover:bg-teal-50 hover:text-teal-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600">
                  <Info aria-hidden="true" className="h-4 w-4" />
                </button>
                {showEntryTypeHelp && <p id="entry-type-help" className="mt-1 rounded-lg bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-600">{entryTypeHelp[kind]}</p>}
              </div>
              {kind === 'TRANSFER' && <Select label="Destination account" value={targetAccount}
                onChange={(event) => setTargetAccount(event.target.value as FeeAccount)}>
                {FEE_ACCOUNTS.filter((value) => value !== account).map((value) =>
                  <option key={value} value={value}>{FEE_ACCOUNT_LABELS[value]}</option>)}
              </Select>}
              {kind === 'BILL' && (account === 'FOOD' ? (
                <fieldset>
                  <legend className="mb-1.5 text-sm font-medium text-slate-700">Billing month</legend>
                  <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
                    <Select aria-label="Billing month" required value={billingMonth}
                      onChange={(event) => setPeriod(`${billingYear}-${event.target.value}`)}>
                      {BILLING_MONTHS.map((label, index) => {
                        const value = String(index + 1).padStart(2, '0');
                        return <option key={value} value={value}>{label}</option>;
                      })}
                    </Select>
                    <span aria-hidden="true">-</span>
                    <Input aria-label="Billing year" type="text" inputMode="numeric" pattern="[0-9]{4}" maxLength={4}
                      required value={billingYear} onChange={(event) => setPeriod(`${event.target.value}-${billingMonth}`)} />
                  </div>
                </fieldset>
              ) : <Input label="Billing cycle" required maxLength={30} placeholder="2026-27"
                value={period} onChange={(event) => setPeriod(event.target.value)} />)}
              {hostelPosting && !periodIsMonth && (kind === 'BILL' && account !== 'FOOD' || kind === 'CHARGE' && activeSelection.length > 1) && (
                <Input label="Hostel eligibility month" type="month" value={hostelMonth} required
                  onChange={(event) => setHostelMonth(event.target.value)} />
              )}
              <Input label="Amount per student (₹)" value={amount} type="number" min="0.01" max="100000000" step="0.01" required
                hint={amountInIndianWords(amount) || undefined}
                onChange={(event) => setAmount(event.target.value)} />
              <Input label="Reason" value={reason} required maxLength={200} onChange={(event) => setReason(event.target.value)} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Select label="Semester" value={postingSemester} onChange={(event) => {
                const value = event.target.value;
                setPostingSemester(value === 'CHOOSE' ? 'CHOOSE' : value === 'ALL' ? 'ALL' : Number(value));
                setSelected([]);
                setPostingSearch('');
              }}>
                <option value="CHOOSE">Choose semester</option>
                <option value="ALL">All enabled semesters</option>
                {enabledSemesters.map((semester) =>
                  <option key={semester} value={semester}>Semester {semester}</option>)}
              </Select>
              <Input label="Find students" placeholder="Name, roll no., reg no., phone, or semester" value={postingSearch} onChange={(event) => setPostingSearch(event.target.value)} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" variant="outline" disabled={!visibleCohort.length}
                onClick={() => setSelected((current) => [...new Set([...current, ...visibleCohort.map((student) => student.id)])])}>
                {postingSemester === 'CHOOSE' ? 'Choose semester first' : postingQuery ? 'Select matching students' : postingSemester === 'ALL'
                  ? 'Select all students in enabled semesters' : `Select all in Semester ${postingSemester}`}
              </Button>
              <Button type="button" size="sm" variant="outline" disabled={!selected.length}
                onClick={() => setSelected([])}>Clear selection</Button>
              <span className="text-sm">{activeSelection.length} selected</span>
            </div>
            {postingSemester === 'CHOOSE' && <p className="text-sm text-slate-600">Choose an enabled semester to load students.</p>}
            <div className="max-h-60 divide-y divide-slate-100 overflow-auto rounded-lg border border-slate-200">
              {visibleCohort.map((student) => <label key={student.id} className="flex items-center gap-2 p-2 text-sm">
                <input type="checkbox" checked={selectedIds.has(student.id)} onChange={(event) =>
                  setSelected(event.target.checked ? [...selected, student.id] : selected.filter((id) => id !== student.id))} />
                {student.rollNumber} · {student.name} · Sem {student.semester}
                {student.dayScholar && <span className="text-xs font-medium text-slate-600">Day Scholar</span>}
              </label>)}
              {!visibleCohort.length && postingSemester !== 'CHOOSE' && <p className="p-2 text-sm text-slate-600">
                {postingQuery ? 'No students match your search.' : 'No active students in this selection.'}
              </p>}
            </div>
            {hostelPosting && <p className="text-sm text-slate-600">Hostel bills and bulk hostel charges skip day scholars for the selected month.</p>}
            {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
            <Button type="submit" disabled={!activeSelection.length}>Review Posting</Button>
          </form>
        )}
      </div>
      <Modal open={Boolean(posting)} onClose={() => { if (!busy) setPosting(null); }} title="Confirm Passbook Posting">
        {posting && <div className="space-y-3">
          <p className="text-sm">{posting.kind === 'TRANSFER'
            ? `${FEE_ACCOUNT_LABELS[posting.account]} → ${FEE_ACCOUNT_LABELS[posting.targetAccount!]}`
            : FEE_ACCOUNT_LABELS[posting.account]} · {formatINR(parseFeeAmount(posting.amount))} per student
            {posting.period && posting.kind === 'BILL' && ` · ${formatPassbookPeriod(posting.account, posting.period)}`}</p>
          <p className="text-sm font-semibold">{posting.kind === 'TRANSFER' ? 'Advance transfer' : posting.kind === 'CREDIT' ? 'Credit' : posting.kind === 'REFUND' ? 'Refund paid' : 'Charge'} · {posting.reason}</p>
          <p className="text-sm">{posting.semester && `Semester ${posting.semester} · `}{posting.studentIds.length} selected</p>
          {skipsDayScholars && <p className="text-sm text-slate-700">
            {formatPassbookPeriod('FOOD', posting.billingMonth)} · {dayScholarsInPosting} day scholar{dayScholarsInPosting === 1 ? '' : 's'} will be skipped.
          </p>}
          <p className="text-sm">{formatINR(parseFeeAmount(posting.amount) * (posting.studentIds.length - dayScholarsInPosting))}
            {posting.kind === 'BILL' ? ' before checking for duplicate bills' : ''}</p>
          <ul className="max-h-40 list-inside list-disc overflow-auto text-sm">
            {selectionNames.map((student) => <li key={student.id}>{student.rollNumber} · {student.name} · Sem {student.semester}
              {skipsDayScholars && student.dayScholar && ' · Day Scholar (skip)'}</li>)}
          </ul>
          {posting.kind === 'BILL' && <p className="text-sm text-slate-600">Charges already posted for this account and period will be skipped.</p>}
          {posting.kind === 'CREDIT' && <p className="text-sm text-slate-600">This credit reduces the amount due. Any excess becomes advance credit in this fee account.</p>}
          {posting.kind === 'REFUND' && <p className="text-sm text-slate-600">Record this only after sending the refund. Every selected account needs sufficient advance credit.</p>}
          {posting.kind === 'TRANSFER' && <p className="text-sm text-slate-600">Each selected student must have enough advance credit in the source account. Matching entries will appear in both account passbooks.</p>}
          {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
          <Button loading={busy} onClick={() => void post()}>Post Entries</Button>
        </div>}
      </Modal>
      <Modal open={Boolean(payment)} onClose={() => { if (!busy) setPayment(null); }} title={payment?.status === 'RECEIVED' ? 'Assign Historical Payment' : 'Review Payment'}>
        {payment && <form onSubmit={(event) => void review(event)} className="space-y-3">
          <p className="text-sm">{payment.rollNumber} · {payment.studentName}</p>
          <a className="text-sm font-medium text-teal-700 underline" href={payment.receiptUrl} target="_blank" rel="noreferrer">Open payment proof</a>
          {payment.studentComment && <p className="break-words text-sm text-slate-700">Student note: {payment.studentComment}</p>}
          {payment.status === 'PENDING' && <Select label="Decision" value={reviewMode} disabled={busy}
            onChange={(event) => {
              setReviewMode(event.target.value as typeof reviewMode);
              setReviewNote('');
              setReviewNoteTouched(false);
            }}>
            <option value="RECEIVED">Approve</option><option value="REJECTED">Decline</option>
          </Select>}
          {reviewMode === 'RECEIVED' && reviewNeedsAccount && <Select label="Hostel account" value={reviewAccount}
            required disabled={busy} onChange={(event) => setReviewAccount(event.target.value as FeeAccount | '')}>
            <option value="">Choose an account</option><option value="ACCOMMODATION">Hostel Accommodation</option><option value="FOOD">Hostel Food</option>
          </Select>}
          {payment.status === 'PENDING' && reviewMode === 'RECEIVED' && <>
            {reviewPassbook.isPending && <p className="text-xs text-slate-500">Calculating the student&apos;s balance after this payment…</p>}
            {reviewPassbook.isError && <ErrorBanner message="Could not calculate the current balance. Enter the admin note manually or retry." onRetry={() => void reviewPassbook.refetch()} />}
            {payment.hostelAllocations?.length ? <p className="text-sm">Historical split · {payment.hostelAllocations.map((item) =>
              `${FEE_ACCOUNT_LABELS[item.component]} ${formatINR(item.amount)}`).join(' · ')}</p> : null}
            <Input label="Verified amount (₹)" type="number" min="0.01" step="0.01" required disabled={busy || Boolean(payment.hostelAllocations?.length)}
              hint={amountInIndianWords(reviewAmount) || undefined}
              value={reviewAmount} onChange={(event) => setReviewAmount(event.target.value)} />
            <Input label="Received date" type="date" required disabled={busy} value={reviewDate} onChange={(event) => setReviewDate(event.target.value)} />
            <Input label="Official receipt number" type="number" min="1" max="999999999" step="1" disabled={busy}
              hint="Leave blank for the next available number." value={reviewNumber} onChange={(event) => setReviewNumber(event.target.value)} />
          </>}
          {payment.status === 'PENDING' && <Input label={reviewMode === 'REJECTED' ? 'Reason for declining' : 'Admin note'} required
            hint={reviewMode === 'RECEIVED' ? 'Prefilled with the balance after approval. Editable; the student can see this note.' : 'The student can see this note.'}
            disabled={busy} maxLength={400} value={reviewNote} onChange={(event) => {
              setReviewNote(event.target.value);
              setReviewNoteTouched(true);
            }} />}
          {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
          <Button type="submit" loading={busy}>{payment.status === 'RECEIVED' ? 'Assign Payment' : reviewMode === 'RECEIVED' ? 'Approve and Issue Receipt' : 'Decline Payment'}</Button>
        </form>}
      </Modal>
    </AppShell>
  );
}
