import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Award, Eye, EyeOff, IndianRupee } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client';
import { queryKeys, useDashboardGreetings, useModuleSettings } from '../../api/hooks';
import { AppShell } from '../../components/layout/AppShell';
import { CollegeBanner } from '../../components/common/CollegeBanner';
import { WelcomeGreeting } from '../../components/common/WelcomeGreeting';
import { ProfilePhoto } from '../../components/common/ProfilePhoto';
import { ErrorBanner, LoadingSkeleton } from '../../components/ui/States';
import { useAuth } from '../../context/AuthContext';
import { FEE_ACCOUNTS, FEE_ACCOUNT_LABELS, type FeeAccount } from '../../../shared/feePassbook';
import { formatDateDMY, formatINR } from '../../utils/date';

const accountTone: Record<FeeAccount, string> = {
  COLLEGE: 'border-blue-200 bg-blue-50/60',
  ACCOMMODATION: 'border-purple-200 bg-purple-50/60',
  FOOD: 'border-teal-200 bg-teal-50/60',
};

export function StudentDashboardPage() {
  const { session } = useAuth();
  const greetings = useDashboardGreetings(session?.userId);
  const [hiddenFeeAmounts, setHiddenFeeAmounts] = useState<Record<FeeAccount, boolean>>({
    COLLEGE: false, ACCOMMODATION: false, FOOD: false,
  });
  const settings = useModuleSettings();
  const feeEnabled = settings.data?.feeManagementEnabled === true && settings.data.studentFeeEnabled;
  const marksEnabled = settings.data?.marksEnabled === true;
  const profile = useQuery({ queryKey: queryKeys.myStudentProfile, queryFn: api.getMyStudentProfile });
  const fees = useQuery({ queryKey: queryKeys.myFees, queryFn: api.getMyFees, enabled: feeEnabled, refetchOnWindowFocus: 'always' });
  const marks = useQuery({ queryKey: [...queryKeys.myStudentMarks, 'dashboard'], queryFn: () => api.getMyStudentMarks(), enabled: marksEnabled });

  const latestPayments = useMemo(() => {
    const entries = fees.data?.entries ?? [];
    return Object.fromEntries(FEE_ACCOUNTS.map((account) => [account,
      entries.filter((entry) => entry.account === account && entry.kind === 'PAYMENT')
        .sort((a, b) => b.date.localeCompare(a.date))[0] ?? null,
    ])) as Record<FeeAccount, typeof entries[number] | null>;
  }, [fees.data?.entries]);

  const recordedSubjects = marks.data
    ? new Set(marks.data.marks.filter((mark) => mark.marksObtained !== null || mark.isAbsent).map((mark) => mark.subjectId)).size
    : 0;
  const studentName = profile.data?.name || marks.data?.student.name || session?.name || 'Student';

  return <AppShell title="Student Dashboard" subtitle="Your college account at a glance">
    <div className="space-y-5">
      <CollegeBanner compact />
      <section className="relative flex items-center justify-between gap-3 overflow-hidden rounded-2xl bg-gradient-to-r from-teal-800 to-teal-600 p-5 text-white shadow-sm">
        <div className="min-w-0 break-words">
          <WelcomeGreeting birthday={profile.data?.birthday} greetings={greetings.data} />
          <h2 className="mt-1 text-xl font-bold">{studentName}</h2>
          <p className="mt-1 text-sm text-teal-100">{profile.data?.rollNumber ? `Roll No. ${profile.data.rollNumber}` : 'Your results and account summary'}</p>
        </div>
        {profile.data?.photoUrl && (
          <ProfilePhoto
            src={profile.data.photoUrl}
            alt=""
            className="size-14 shrink-0 rounded-xl object-cover ring-2 ring-white/40 sm:size-16"
          />
        )}
      </section>

      {feeEnabled && <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Fee Passbook</h2>
          <Link to="/student/fee" className="inline-flex min-h-9 items-center gap-1 text-sm font-semibold text-teal-700">Open passbook <ArrowRight className="h-4 w-4" /></Link>
        </div>
        {fees.isPending ? <LoadingSkeleton rows={2} /> : fees.isError ? <ErrorBanner message="Could not load your fee summary." onRetry={() => void fees.refetch()} /> : fees.data && (
          <div className="grid grid-cols-3 gap-1.5 sm:gap-3">
            {FEE_ACCOUNTS.map((account) => {
              const balance = fees.data!.entries.filter((entry) => entry.account === account && !entry.historical)
                .reduce((sum, entry) => sum + entry.amountPaise, 0) / 100;
              const last = latestPayments[account];
              const hidden = hiddenFeeAmounts[account];
              return <article key={account} className={`relative min-w-0 rounded-xl border p-2 sm:rounded-2xl sm:p-4 ${accountTone[account]}`}>
                <button type="button" onClick={() => setHiddenFeeAmounts((current) => ({ ...current, [account]: !current[account] }))}
                  aria-label={`${hidden ? 'Show' : 'Hide'} ${FEE_ACCOUNT_LABELS[account]} amounts`}
                  title={`${hidden ? 'Show' : 'Hide'} amounts`}
                  className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-md text-slate-600 hover:bg-white/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 sm:right-2 sm:top-2">
                  {hidden ? <EyeOff aria-hidden="true" className="h-3.5 w-3.5" /> : <Eye aria-hidden="true" className="h-3.5 w-3.5" />}
                </button>
                <div className="flex min-h-8 items-start gap-1 pr-5 text-[10px] font-semibold leading-tight text-slate-800 sm:items-center sm:gap-2 sm:pr-7 sm:text-sm">
                  <IndianRupee className="mt-0.5 h-3 w-3 shrink-0 sm:mt-0 sm:h-4 sm:w-4" />{FEE_ACCOUNT_LABELS[account]}
                </div>
                <p className="mt-2 text-[9px] leading-tight text-slate-500 sm:mt-3 sm:text-xs">{balance < 0 ? 'Advance balance' : 'Balance due'}</p>
                <p className="text-sm font-bold tabular-nums text-slate-900 sm:text-xl">{hidden ? '••••' : formatINR(Math.abs(balance))}</p>
                <p className="mt-1 break-words text-[9px] leading-tight text-slate-600 sm:mt-2 sm:text-xs">
                  {last ? `Last paid ${hidden ? '••••' : formatINR(Math.abs(last.amountPaise) / 100)} · ${formatDateDMY(last.date)}` : 'No payments recorded yet'}
                </p>
              </article>;
            })}
          </div>
        )}
      </section>}

      {marksEnabled && <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Marks & Results</h2>
          <Link to="/student/marks" className="inline-flex min-h-9 items-center gap-1 text-sm font-semibold text-teal-700">View marks <ArrowRight className="h-4 w-4" /></Link>
        </div>
        {marks.isPending ? <LoadingSkeleton rows={1} /> : marks.isError ? <ErrorBanner message="Could not load your marks summary." onRetry={() => void marks.refetch()} /> : marks.data && (
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-50 text-amber-700"><Award className="h-5 w-5" /></span>
              <div>
                <p className="font-semibold text-slate-900">Semester {marks.data.student.semester ?? marks.data.resultSemester}</p>
                <p className="text-sm text-slate-600">{recordedSubjects} of {marks.data.subjects.length} subjects have results entered</p>
              </div>
            </div>
            {marks.data.availableSemesters.length > 1 && <p className="text-xs text-slate-500">Results available for {marks.data.availableSemesters.length} semesters</p>}
          </div>
        )}
      </section>}

      {!feeEnabled && !marksEnabled && <div className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-600">Your college has not enabled any dashboard modules yet.</div>}
    </div>
  </AppShell>;
}
