import { useEffect, useMemo, useState } from 'react';
import { useBlocker } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ArrowUpDown, History, RotateCcw, Save, Search } from 'lucide-react';
import type { MarksImportMode } from '../../../shared/semesterTemplates';
import { api, ApiError } from '../../api/client';
import { queryKeys, useExamsAndSubjects, useModuleSettings } from '../../api/hooks';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import type { StudentMarkCellEdit } from '../../types';
import { UploadWizardModal } from '../../components/common/UploadWizardModal';
import { ExcelHeaderActions } from '../../components/common/ExcelHeaderActions';
import { MarksVersionsDialog } from '../../components/common/MarksVersionsDialog';
import { AppShell } from '../../components/layout/AppShell';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/Modal';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/ui/States';
import { formatMarksValue } from '../../utils/date';
import { exportMarksGridToExcel } from '../../utils/excel';

type SortKey = 'roll' | 'name' | string; // string = subjectId
type SortDir = 'asc' | 'desc';

interface ParsedEdit {
  valid: boolean;
  marksObtained: number | null;
  isAbsent: boolean;
  error?: string;
}

function parseCellInput(raw: string, maxMarks: number): ParsedEdit {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === '–') {
    return { valid: true, marksObtained: null, isAbsent: false };
  }
  if (trimmed.toUpperCase() === 'AB') {
    return { valid: true, marksObtained: null, isAbsent: true };
  }
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    return { valid: false, marksObtained: null, isAbsent: false, error: `Enter 0–${maxMarks} or AB` };
  }
  const num = Number(trimmed);
  if (num < 0 || num > maxMarks) {
    return { valid: false, marksObtained: null, isAbsent: false, error: `Max ${maxMarks}` };
  }
  if (Math.round(num * 10) !== num * 10) {
    return { valid: false, marksObtained: null, isAbsent: false, error: 'Max 1 decimal' };
  }
  return { valid: true, marksObtained: num, isAbsent: false };
}

export function MarksPage() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { session } = useAuth();
  const modules = useModuleSettings();
  const activeSemesters = modules.data?.activeSemesters ?? [1, 2, 3, 4, 5, 6, 7, 8];

  const { data: meta } = useExamsAndSubjects(1);
  const [year, setYear] = useState(1);
  const [examId, setExamId] = useState('exam-ia1');
  const [filterText, setFilterText] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('roll');
  const [sortDir, setSortDir] = useState<SortDir>('asc');

  // Pending edits map: `${studentId}:${subjectId}` -> raw string in cell
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [uploadMode, setUploadMode] = useState<MarksImportMode | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [pendingExamSwitch, setPendingExamSwitch] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  useEffect(() => {
    if (activeSemesters.length && !activeSemesters.includes(year)) setYear(activeSemesters[0]);
  }, [modules.data?.activeSemesters, year]);

  const gridQuery = useQuery({
    queryKey: queryKeys.marksGrid(year, examId),
    queryFn: () => api.getMarksGrid(year, examId),
  });

  const grid = gridQuery.data;
  const maxMarks = grid?.exam.maxMarks ?? 75;

  // Compute changed cells and validation errors
  const { changedEdits, invalidCount, cellErrors } = useMemo(() => {
    const edits: StudentMarkCellEdit[] = [];
    const errors: Record<string, string> = {};
    let invalid = 0;

    if (!grid) {
      return { changedEdits: edits, invalidCount: 0, cellErrors: errors };
    }

    const rowMap = new Map(grid.rows.map((r) => [r.studentId, r]));

    for (const [key, rawVal] of Object.entries(drafts)) {
      const [studentId, subjectId] = key.split(':');
      const row = rowMap.get(studentId);
      const orig = row?.cells[subjectId];
      if (!orig) continue;

      const parsed = parseCellInput(rawVal, grid.subjects.find((subject) => subject.id === subjectId)?.maxMarks ?? maxMarks);
      if (!parsed.valid) {
        invalid += 1;
        errors[key] = parsed.error ?? 'Invalid';
        continue;
      }

      if (parsed.marksObtained !== orig.marksObtained || parsed.isAbsent !== orig.isAbsent) {
        edits.push({
          studentId,
          subjectId,
          marksObtained: parsed.marksObtained,
          isAbsent: parsed.isAbsent,
        });
      }
    }

    return { changedEdits: edits, invalidCount: invalid, cellErrors: errors };
  }, [drafts, grid, maxMarks]);

  const hasUnsavedChanges = changedEdits.length > 0 || invalidCount > 0;

  // Warn on browser close/refresh when unsaved edits exist
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasUnsavedChanges]);

  // Warn on in-app route navigation when unsaved edits exist
  const blocker = useBlocker(hasUnsavedChanges);

  const sortedAndFilteredRows = useMemo(() => {
    if (!grid) return [];
    const q = filterText.trim().toLowerCase();
    let list = [...grid.rows];

    if (q) {
      list = list.filter(
        (r) => r.name.toLowerCase().includes(q) || r.rollNumber.toLowerCase().includes(q)
      );
    }

    list.sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'roll') {
        cmp = a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true });
      } else if (sortKey === 'name') {
        cmp = a.name.localeCompare(b.name);
      } else {
        const cellA = a.cells[sortKey];
        const cellB = b.cells[sortKey];
        const valA = cellA?.isAbsent ? -1 : cellA?.marksObtained ?? -2;
        const valB = cellB?.isAbsent ? -1 : cellB?.marksObtained ?? -2;
        cmp = valA - valB;
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });

    return list;
  }, [grid, filterText, sortKey, sortDir]);
  const hasExportableMarks = sortedAndFilteredRows.some((row) =>
    Object.values(row.cells).some((cell) => cell.isAbsent || cell.marksObtained !== null));

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  const handleCellChange = (studentId: string, subjectId: string, value: string) => {
    const key = `${studentId}:${subjectId}`;
    setDrafts((prev) => ({ ...prev, [key]: value }));
  };

  const getCellDisplayValue = (studentId: string, subjectId: string): string => {
    const key = `${studentId}:${subjectId}`;
    if (key in drafts) return drafts[key];
    const row = grid?.rows.find((r) => r.studentId === studentId);
    const cell = row?.cells[subjectId];
    if (!cell) return '';
    if (cell.isAbsent) return 'AB';
    if (cell.marksObtained === null) return '';
    return String(cell.marksObtained);
  };

  const handleExamSelect = (nextExamId: string) => {
    if (nextExamId === examId) return;
    if (hasUnsavedChanges) {
      setPendingExamSwitch(nextExamId);
      return;
    }
    setExamId(nextExamId);
    setDrafts({});
  };

  const handleSave = async () => {
    if (invalidCount > 0) {
      showToast('Fix highlighted invalid marks before saving.', 'error');
      return;
    }
    if (changedEdits.length === 0) return;

    setSaving(true);
    try {
      const res = await api.patchMarks(examId, changedEdits);
      setDrafts({});
      void queryClient.invalidateQueries({ queryKey: queryKeys.marksGrid(year, examId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.examsAndSubjects(year) });
      void queryClient.invalidateQueries({ queryKey: ['student'] });
      void queryClient.invalidateQueries({ queryKey: ['logs'] });
      showToast(`Saved ${res.updatedCount} mark change${res.updatedCount === 1 ? '' : 's'}.`);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to save marks.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return <ArrowUpDown className="h-3.5 w-3.5 text-slate-400" />;
    return sortDir === 'asc' ? (
      <ArrowUp className="h-3.5 w-3.5 text-teal-700" />
    ) : (
      <ArrowDown className="h-3.5 w-3.5 text-teal-700" />
    );
  };

  const handleExport = async () => {
    if (!grid || exporting) return;
    setExporting(true);
    try {
      await exportMarksGridToExcel({
        year,
        examName: grid.exam.name,
        maxMarks: grid.exam.maxMarks,
        subjects: grid.subjects,
        rows: sortedAndFilteredRows,
      });
      showToast(`Exported ${grid.exam.name} marks.`);
    } catch {
      showToast('Could not export the marks.', 'error');
    } finally {
      setExporting(false);
    }
  };

  return (
    <AppShell
      title="Marks Entry"
      subtitle="Enter marks up to each subject’s maximum, or enter AB for absent."
      compactHeaderActions
      headerRight={<ExcelHeaderActions
        download={{ onClick: () => void handleExport(), help: 'Export saved scores for the selected semester and exam',
          disabled: !hasExportableMarks || hasUnsavedChanges, loading: exporting }}
        add={{ onClick: () => setUploadMode('add'), help: 'Download and upload the blank template to enter missing marks',
          disabled: hasUnsavedChanges }}
        update={{ onClick: () => setUploadMode('update'), help: 'Upload an edited marks export to correct saved scores',
          disabled: hasUnsavedChanges }}
      />}
    >
      <div className="space-y-4">
        {/* Selectors + Search */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <select
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            aria-label="Select semester"
            className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium"
          >
            {activeSemesters.map((semester) => (
                <option key={semester} value={semester}>BSc Nursing – Semester {semester}</option>
              ))}
          </select>

          <select
            value={examId}
            onChange={(e) => handleExamSelect(e.target.value)}
            aria-label="Select exam"
            className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium"
          >
            {(meta?.exams ?? []).map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.name}
              </option>
            ))}
          </select>

          <div className="flex min-w-0 items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
              <input
                type="search"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="Student or roll no."
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm"
              />
            </div>
            {session?.userType === 'ADMIN' && <Button type="button" size="sm" variant="outline"
              className="min-h-11 shrink-0" title="View marks version history" disabled={!grid || hasUnsavedChanges || saving}
              leftIcon={<History aria-hidden="true" className="size-4" />} onClick={() => setHistoryOpen(true)}>
              Versions
            </Button>}
          </div>
        </div>

        {/* Sticky Unsaved Changes Bar */}
        {hasUnsavedChanges && (
          <div className="sticky top-[62px] z-20 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-2.5 shadow-sm">
            <div className="text-xs font-semibold text-amber-900">
              {changedEdits.length} unsaved cell change{changedEdits.length === 1 ? '' : 's'}
              {invalidCount > 0 && (
                <span className="ml-2 text-rose-700">({invalidCount} invalid)</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
                onClick={() => setConfirmDiscardOpen(true)}
                disabled={saving}
              >
                Discard
              </Button>
              <Button
                size="sm"
                variant="primary"
                leftIcon={<Save className="h-3.5 w-3.5" />}
                loading={saving}
                disabled={invalidCount > 0 || changedEdits.length === 0}
                onClick={() => void handleSave()}
              >
                Save ({changedEdits.length})
              </Button>
            </div>
          </div>
        )}

        {/* Marks Grid */}
        {gridQuery.isLoading ? (
          <LoadingSkeleton rows={5} />
        ) : gridQuery.isError ? (
          <ErrorBanner
            message={gridQuery.error instanceof ApiError ? gridQuery.error.message : 'Failed to load marks grid.'}
            onRetry={() => void gridQuery.refetch()}
          />
        ) : !grid || sortedAndFilteredRows.length === 0 ? (
          <EmptyState
            title="No students found"
            description="No active students match your filter for this semester."
          />
        ) : (
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="overflow-x-auto marks-scroll">
              <table className="w-full min-w-[640px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="sticky left-0 z-10 min-w-[168px] border-r border-slate-200 bg-slate-50 px-3 py-3">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => toggleSort('roll')}
                          className="inline-flex items-center gap-1 hover:text-slate-900"
                        >
                          <span>Roll</span>
                          {renderSortIcon('roll')}
                        </button>
                        <span className="text-slate-300">/</span>
                        <button
                          type="button"
                          onClick={() => toggleSort('name')}
                          className="inline-flex items-center gap-1 hover:text-slate-900"
                        >
                          <span>Student</span>
                          {renderSortIcon('name')}
                        </button>
                      </div>
                    </th>
                    {grid.subjects.map((sub) => (
                      <th key={sub.id} className="min-w-[112px] px-2.5 py-3 text-center">
                        <button
                          type="button"
                          onClick={() => toggleSort(sub.id)}
                          className="inline-flex items-center justify-center gap-1 hover:text-slate-900"
                        >
                          <span>{sub.name}</span>
                          {renderSortIcon(sub.id)}
                        </button>
                        <div className="text-[10px] font-normal text-slate-400">/ {sub.maxMarks ?? grid.exam.maxMarks}</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sortedAndFilteredRows.map((row) => (
                    <tr key={row.studentId} className="hover:bg-slate-50/50">
                      <td className="sticky left-0 z-10 border-r border-slate-200 bg-white px-3 py-2">
                        <div className="text-xs font-bold text-teal-800 tabular-nums">
                          {row.rollNumber}
                        </div>
                        <div className="max-w-[148px] truncate text-xs font-semibold text-slate-900">
                          {row.name}
                        </div>
                      </td>

                      {grid.subjects.map((sub) => {
                        const key = `${row.studentId}:${sub.id}`;
                        const orig = row.cells[sub.id];
                        const val = getCellDisplayValue(row.studentId, sub.id);
                        const err = cellErrors[key];
                        const parsed = parseCellInput(val, sub.maxMarks ?? maxMarks);
                        const isDirty =
                          key in drafts &&
                          parsed.valid &&
                          (parsed.marksObtained !== orig?.marksObtained ||
                            parsed.isAbsent !== orig?.isAbsent);

                        return (
                          <td key={sub.id} className="px-2 py-2 text-center align-top">
                            <div className="flex flex-col items-center gap-1">
                              <div className="flex items-center gap-1">
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  aria-label={`${row.name} ${sub.name} marks`}
                                  aria-invalid={Boolean(err)}
                                  placeholder="–"
                                  value={val}
                                  onChange={(e) =>
                                    handleCellChange(row.studentId, sub.id, e.target.value)
                                  }
                                  className={`min-h-[40px] w-16 rounded-lg border px-2 text-center text-sm font-semibold tabular-nums focus:outline-none focus:ring-2 ${
                                    err
                                      ? 'border-rose-500 bg-rose-50 text-rose-800 focus:ring-rose-200'
                                      : isDirty
                                        ? 'border-amber-400 bg-amber-50 text-amber-900 focus:ring-amber-200'
                                        : val.toUpperCase() === 'AB'
                                          ? 'border-rose-200 bg-rose-50/70 text-rose-700 focus:border-teal-600 focus:ring-teal-100'
                                          : 'border-slate-200 bg-white text-slate-900 focus:border-teal-600 focus:ring-teal-100'
                                  }`}
                                />
                                <button
                                  type="button"
                                  title="Toggle Absent (AB)"
                                  onClick={() => {
                                    const next =
                                      val.trim().toUpperCase() === 'AB'
                                        ? orig && !orig.isAbsent && orig.marksObtained !== null
                                          ? String(orig.marksObtained)
                                          : ''
                                        : 'AB';
                                    handleCellChange(row.studentId, sub.id, next);
                                  }}
                                  className={`min-h-[40px] rounded-lg border px-1.5 text-[10px] font-bold transition-colors ${
                                    val.trim().toUpperCase() === 'AB'
                                      ? 'border-rose-300 bg-rose-600 text-white'
                                      : 'border-slate-200 bg-slate-50 text-slate-500 hover:bg-slate-100'
                                  }`}
                                >
                                  AB
                                </button>
                              </div>
                              {err ? (
                                <span className="text-[10px] font-semibold text-rose-600">{err}</span>
                              ) : isDirty ? (
                                <span className="text-[10px] text-amber-700 tabular-nums">
                                  was {formatMarksValue(orig.marksObtained, orig.isAbsent)}
                                </span>
                              ) : null}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {historyOpen && grid && <MarksVersionsDialog semester={year} examId={examId}
        examName={grid.exam.name} onClose={() => setHistoryOpen(false)} />}

      <UploadWizardModal
        open={uploadMode !== null}
        onClose={() => setUploadMode(null)}
        type="MARKS"
        defaultExamId={examId}
        defaultSemester={year}
        marksMode={uploadMode ?? 'add'}
      />

      {/* Discard Local Edits Confirmation */}
      <ConfirmDialog
        open={confirmDiscardOpen}
        onClose={() => setConfirmDiscardOpen(false)}
        onConfirm={() => {
          setDrafts({});
          setConfirmDiscardOpen(false);
        }}
        title="Discard Unsaved Marks?"
        description={`Discard ${changedEdits.length + invalidCount} unsaved cell change(s)?`}
        confirmLabel="Discard Changes"
      />

      {/* Exam Switch Unsaved Guard */}
      <ConfirmDialog
        open={pendingExamSwitch !== null}
        onClose={() => setPendingExamSwitch(null)}
        onConfirm={() => {
          if (pendingExamSwitch) {
            setExamId(pendingExamSwitch);
            setDrafts({});
          }
          setPendingExamSwitch(null);
        }}
        title="Unsaved Changes"
        description="You have unsaved marks changes. Switching exams will discard your unsaved edits."
        confirmLabel="Discard & Switch"
      />

      {/* Route Navigation Unsaved Guard */}
      <ConfirmDialog
        open={blocker.state === 'blocked'}
        onClose={() => blocker.reset?.()}
        onConfirm={() => blocker.proceed?.()}
        title="Leave Marks Page?"
        description="You have unsaved marks changes. Leaving this page will discard them."
        confirmLabel="Leave Without Saving"
      />
    </AppShell>
  );
}
