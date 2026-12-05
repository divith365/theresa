import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Copy, IndianRupee, Save } from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys } from '../../api/hooks';
import { useToast } from '../../context/ToastContext';
import type { FeeType } from '../../types';
import { DEFAULT_RECEIPT_START, parseReceiptNumber, type HostelComponent } from '../../../shared/hostelFees';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { ErrorBanner, LoadingSkeleton } from '../ui/States';

const YEARS = [1, 2, 3, 4] as const;

type FeeYear = typeof YEARS[number];
type FeeDraft = {
  values: Record<FeeYear, string>;
  followingYearOne: FeeYear[];
};

function toDraft(src?: Record<number, number | null>): FeeDraft {
  const values = { 1: '', 2: '', 3: '', 4: '' };
  for (const year of YEARS) {
    const amount = src?.[year];
    if (amount != null) values[year] = String(amount);
  }
  return { values, followingYearOne: YEARS.filter((year) => year !== 1 && !values[year]) };
}

function updateDraft(draft: FeeDraft, year: FeeYear, value: string): FeeDraft {
  const values = { ...draft.values, [year]: value };
  if (year !== 1) {
    return { values, followingYearOne: draft.followingYearOne.filter((entry) => entry !== year) };
  }
  for (const entry of draft.followingYearOne) values[entry] = value;
  return { ...draft, values };
}

function copyYearOne(draft: FeeDraft): FeeDraft {
  const followingYearOne = YEARS.filter((year) => year !== 1);
  return updateDraft({ ...draft, followingYearOne }, 1, draft.values[1]);
}

function FeeRateFields({ id, title, draft, saving, onChange }: {
  id: string;
  title: string;
  draft: FeeDraft;
  saving: boolean;
  onChange: React.Dispatch<React.SetStateAction<FeeDraft>>;
}) {
  const canCopy = draft.values[1] !== '' && YEARS.some((year) => draft.values[year] !== draft.values[1]);
  return (
    <fieldset disabled={saving} aria-labelledby={`${id}-heading`}
      className="min-w-0 space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
      <div className="flex min-h-9 items-center justify-between gap-1.5">
        <h3 id={`${id}-heading`} className={`text-xs font-bold uppercase tracking-wider ${id === 'college' ? 'text-teal-800' : 'text-sky-800'}`}>
          {title}
        </h3>
        <button type="button" onClick={() => onChange(copyYearOne)} disabled={!canCopy}
          aria-label={`Copy Year 1 to all years for ${title}`} title="Copy Year 1 to all"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-teal-700 hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:opacity-50 disabled:hover:bg-transparent">
          <Copy aria-hidden="true" className="h-4 w-4" />
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2.5">
        {YEARS.map((year) => (
          <div key={year}>
            <label htmlFor={`fee-${id}-y${year}`} className="mb-1 block text-xs font-semibold text-slate-700">
              BSc Year {year}
            </label>
            <input id={`fee-${id}-y${year}`} type="number" min={0} step="0.01" value={draft.values[year]}
              onChange={(event) => {
                const value = event.currentTarget.value;
                onChange((previous) => updateDraft(previous, year, value));
              }}
              className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 tabular-nums focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100" />
          </div>
        ))}
      </div>
    </fieldset>
  );
}

export function FeeSettingsCard() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const targetsQuery = useQuery({
    queryKey: queryKeys.feeTargets,
    queryFn: () => api.getFeeTargets(),
  });

  const [collegeDraft, setCollegeDraft] = useState(() => toDraft());
  const [accommodationDraft, setAccommodationDraft] = useState(() => toDraft());
  const [foodDraft, setFoodDraft] = useState(() => toDraft());
  const [receiptStart, setReceiptStart] = useState(String(DEFAULT_RECEIPT_START));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!targetsQuery.data) return;
    setCollegeDraft(toDraft(targetsQuery.data.college));
    setAccommodationDraft(toDraft(targetsQuery.data.accommodation));
    setFoodDraft(toDraft(targetsQuery.data.food));
    setReceiptStart(String(targetsQuery.data.receiptStart));
  }, [targetsQuery.data]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetsQuery.data) return;

    const updates: Array<{ feeType: FeeType | HostelComponent; year: number; totalFee: number | null }> = [];
    const checkDraft = (
      feeType: FeeType | HostelComponent,
      draft: FeeDraft,
      initial: Record<number, number | null>
    ): boolean => {
      for (const yr of YEARS) {
        const raw = draft.values[yr].trim();
        const parsed = raw === '' ? null : Number(raw);
        if (parsed !== null && (!Number.isFinite(parsed) || parsed < 0)) {
          showToast(
            `Enter a valid non-negative amount for ${feeType.toLowerCase()} in Year ${yr}.`,
            'error'
          );
          return false;
        }
        const normalized = parsed === null ? null : Math.round(parsed * 100) / 100;
        const prev = initial[yr] ?? null;
        if (normalized !== prev) {
          updates.push({ feeType, year: yr, totalFee: normalized });
        }
      }
      return true;
    };

    if (!checkDraft('COLLEGE', collegeDraft, targetsQuery.data.college)) return;
    if (!checkDraft('ACCOMMODATION', accommodationDraft, targetsQuery.data.accommodation)) return;
    if (!checkDraft('FOOD', foodDraft, targetsQuery.data.food)) return;
    const start = parseReceiptNumber(receiptStart);
    if (!Number.isFinite(start)) {
      showToast('Enter a starting receipt number from 1 to 999999999.', 'error');
      return;
    }
    const startChanged = start !== targetsQuery.data.receiptStart;

    if (updates.length === 0 && !startChanged) {
      showToast('No fee target changes to save.', 'info');
      return;
    }

    setSaving(true);
    try {
      for (const u of updates) {
        await api.updateFeeTarget({
          scope: 'year',
          feeType: u.feeType,
          year: u.year,
          totalFee: u.totalFee,
        });
      }
      if (startChanged) await api.updateReceiptNumberStart(start);
      void queryClient.invalidateQueries({ queryKey: queryKeys.feeTargets });
      void queryClient.invalidateQueries({ queryKey: ['fees'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      showToast('College & Hostel fee settings saved.');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to save fee settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (targetsQuery.isLoading) return <LoadingSkeleton rows={2} />;
  if (targetsQuery.isError) {
    return (
      <ErrorBanner
        message={
          targetsQuery.error instanceof ApiError
            ? targetsQuery.error.message
            : 'Failed to load fee settings.'
        }
        onRetry={() => void targetsQuery.refetch()}
      />
    );
  }

  return (
    <form
      onSubmit={(e) => void handleSave(e)}
      className="rounded-2xl border border-slate-200 bg-white p-4 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
            <IndianRupee className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-900">College &amp; Hostel Fee Targets</p>
            <p className="mt-0.5 text-xs text-slate-500">
              Enter Year 1 to fill blank years for each fee. You can edit any amount before saving.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => navigate('/admin/fees')}
          className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline"
        >
          <span>Open Student Fees</span>
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <FeeRateFields id="college" title="College Fee Setting (Annual ₹)" draft={collegeDraft}
          saving={saving} onChange={setCollegeDraft} />
        <FeeRateFields id="hostel" title="Accommodation (Monthly ₹)" draft={accommodationDraft}
          saving={saving} onChange={setAccommodationDraft} />
        <FeeRateFields id="food" title="Food (Monthly ₹)" draft={foodDraft}
          saving={saving} onChange={setFoodDraft} />
      </div>

      <div className="max-w-sm">
        <Input label="Starting Official Receipt Number" type="text" inputMode="numeric" pattern="[0-9]+" maxLength={9}
          required value={receiptStart} onChange={(event) => setReceiptStart(event.target.value)} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
        <p className="text-[11px] text-slate-500">
          Leave any field blank to clear its default. Custom per-student fees can be set in Student
          Fees → Student Balances.
        </p>
        <Button type="submit" size="sm" loading={saving} leftIcon={<Save className="h-4 w-4" />}>
          Save Fee Settings
        </Button>
      </div>
    </form>
  );
}
