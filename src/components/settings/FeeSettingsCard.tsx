import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, IndianRupee, Save } from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys } from '../../api/hooks';
import { useToast } from '../../context/ToastContext';
import type { FeeType } from '../../types';
import { DEFAULT_RECEIPT_START, parseReceiptNumber, type HostelComponent } from '../../../shared/hostelFees';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { ErrorBanner, LoadingSkeleton } from '../ui/States';

const YEARS = [1, 2, 3, 4] as const;

type FeeDraftMap = Record<number, string>;

function toDraftMap(src?: Record<number, number | null>): FeeDraftMap {
  const out: FeeDraftMap = { 1: '', 2: '', 3: '', 4: '' };
  for (const yr of YEARS) {
    const val = src?.[yr];
    out[yr] = val !== null && val !== undefined ? String(val) : '';
  }
  return out;
}

export function FeeSettingsCard() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const targetsQuery = useQuery({
    queryKey: queryKeys.feeTargets,
    queryFn: () => api.getFeeTargets(),
  });

  const [collegeDraft, setCollegeDraft] = useState<FeeDraftMap>({ 1: '', 2: '', 3: '', 4: '' });
  const [hostelDraft, setHostelDraft] = useState<FeeDraftMap>({ 1: '', 2: '', 3: '', 4: '' });
  const [foodDraft, setFoodDraft] = useState<FeeDraftMap>(toDraftMap());
  const [receiptStart, setReceiptStart] = useState(String(DEFAULT_RECEIPT_START));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!targetsQuery.data) return;
    setCollegeDraft(toDraftMap(targetsQuery.data.college));
    setHostelDraft(toDraftMap(targetsQuery.data.accommodation));
    setFoodDraft(toDraftMap(targetsQuery.data.food));
    setReceiptStart(String(targetsQuery.data.receiptStart));
  }, [targetsQuery.data]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetsQuery.data) return;

    const updates: Array<{ feeType: FeeType | HostelComponent; year: number; totalFee: number | null }> = [];
    const checkDraft = (
      feeType: FeeType | HostelComponent,
      draft: FeeDraftMap,
      initial: Record<number, number | null>
    ): boolean => {
      for (const yr of YEARS) {
        const raw = draft[yr].trim();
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
    if (!checkDraft('ACCOMMODATION', hostelDraft, targetsQuery.data.accommodation)) return;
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
              Set the annual college fee and separate monthly accommodation and food rates by BSc Nursing year.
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
        {/* College Fee Setting */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
          <p className="text-xs font-bold uppercase tracking-wider text-teal-800">
            College Fee Setting (Annual ₹)
          </p>
          <div className="grid grid-cols-2 gap-2.5">
            {YEARS.map((yr) => (
              <div key={`college-${yr}`}>
                <label
                  htmlFor={`fee-college-y${yr}`}
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  BSc Year {yr}
                </label>
                <input
                  id={`fee-college-y${yr}`}
                  type="number"
                  min={0}
                  step="0.01"
                  value={collegeDraft[yr]}
                  onChange={(e) =>
                    setCollegeDraft((prev) => ({ ...prev, [yr]: e.target.value }))
                  }
                  placeholder="e.g., 85000"
                  className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 tabular-nums placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
                />
              </div>
            ))}
          </div>
        </div>

        {/* Hostel Fee Setting */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
          <p className="text-xs font-bold uppercase tracking-wider text-sky-800">
            Accommodation (Monthly ₹)
          </p>
          <div className="grid grid-cols-2 gap-2.5">
            {YEARS.map((yr) => (
              <div key={`hostel-${yr}`}>
                <label
                  htmlFor={`fee-hostel-y${yr}`}
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  BSc Year {yr}
                </label>
                <input
                  id={`fee-hostel-y${yr}`}
                  type="number"
                  min={0}
                  step="0.01"
                  value={hostelDraft[yr]}
                  onChange={(e) =>
                    setHostelDraft((prev) => ({ ...prev, [yr]: e.target.value }))
                  }
                  placeholder="e.g., 6500"
                  className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 tabular-nums placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
                />
              </div>
            ))}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
          <p className="text-xs font-bold uppercase tracking-wider text-sky-800">Food (Monthly ₹)</p>
          <div className="grid grid-cols-2 gap-2.5">
            {YEARS.map((yr) => <Input key={yr} label={`BSc Year ${yr}`} type="number" min={0} step="0.01"
              value={foodDraft[yr]} onChange={(event) => setFoodDraft((previous) => ({ ...previous, [yr]: event.target.value }))} />)}
          </div>
        </div>
      </div>

      <div className="max-w-sm">
        <Input label="Starting Official Receipt Number" type="text" inputMode="numeric" pattern="[0-9]+" maxLength={9}
          required value={receiptStart} onChange={(event) => setReceiptStart(event.target.value)}
          hint={`Next automatic number: ${targetsQuery.data?.nextReceiptNumber ?? DEFAULT_RECEIPT_START}. Issued numbers are never reused.`} />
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
