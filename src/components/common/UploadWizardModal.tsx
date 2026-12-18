import React, { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
  XCircle,
} from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys, useExamsAndSubjects, useModuleSettings } from '../../api/hooks';
import { useToast } from '../../context/ToastContext';
import type {
  BulkConfirmResult,
  MarksBulkPreview,
  StudentBulkPreview,
  TeacherBulkPreview,
  UploadType,
} from '../../types';
import { formatMarksValue } from '../../utils/date';
import {
  downloadErrorReport,
  downloadMarksTemplate,
  downloadStudentTemplate,
  downloadTeacherTemplate,
  exportMarksGridToExcel,
} from '../../utils/excel';
import type { MarksImportMode } from '../../../shared/semesterTemplates';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Select } from '../ui/Input';
import { Modal } from '../ui/Modal';

interface UploadWizardModalProps {
  open: boolean;
  onClose: () => void;
  type: UploadType;
  defaultExamId?: string;
  defaultSemester?: number;
  marksMode?: MarksImportMode;
}

export function UploadWizardModal({
  open,
  onClose,
  type,
  defaultExamId,
  defaultSemester = 1,
  marksMode = 'add',
}: UploadWizardModalProps) {
  const updatingMarks = type === 'MARKS' && marksMode === 'update';
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const modules = useModuleSettings();
  const activeSemesters = modules.data?.activeSemesters ?? [1, 2, 3, 4, 5, 6, 7, 8];
  const fileRef = useRef<HTMLInputElement | null>(null);

  const { data: meta } = useExamsAndSubjects(1);
  const [year, setYear] = useState(defaultSemester);
  const [examId, setExamId] = useState(defaultExamId ?? 'exam-ia1');
  const [fileError, setFileError] = useState('');
  const [loading, setLoading] = useState(false);

  const [teacherPreview, setTeacherPreview] = useState<TeacherBulkPreview | null>(null);
  const [studentPreview, setStudentPreview] = useState<StudentBulkPreview | null>(null);
  const [marksPreview, setMarksPreview] = useState<MarksBulkPreview | null>(null);
  const [result, setResult] = useState<BulkConfirmResult | null>(null);

  useEffect(() => {
    if (open) {
      setYear(activeSemesters.includes(defaultSemester) ? defaultSemester : activeSemesters[0] ?? 1);
      setExamId(defaultExamId ?? meta?.exams[0]?.id ?? 'exam-ia1');
      setFileError('');
      setTeacherPreview(null);
      setStudentPreview(null);
      setMarksPreview(null);
      setResult(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  }, [open, defaultExamId, defaultSemester, meta?.exams, modules.data?.activeSemesters]);

  const title =
    type === 'TEACHERS'
      ? 'Add Teachers in Bulk'
      : type === 'STUDENTS'
        ? 'Add Students in Bulk'
        : updatingMarks ? 'Bulk Update Marks' : 'Add Marks in Bulk';

  const handleDownloadTemplate = async () => {
    try {
      if (type === 'TEACHERS') {
        await downloadTeacherTemplate();
        return;
      }
      if (type === 'STUDENTS') {
        await downloadStudentTemplate(year);
        return;
      }
      const grid = await api.getMarksGrid(year, examId);
      if (updatingMarks) {
        if (!grid.rows.some((row) => Object.values(row.cells).some((cell) => cell.isAbsent || cell.marksObtained !== null))) {
          showToast('There are no saved marks for the selected semester and exam.', 'info');
          return;
        }
        await exportMarksGridToExcel({ year, examName: grid.exam.name, maxMarks: grid.exam.maxMarks,
          subjects: grid.subjects, rows: grid.rows });
        return;
      }
      const students = grid.rows.map((r) => ({ rollNumber: r.rollNumber, name: r.name }));
      await downloadMarksTemplate(students, grid.exam.name, year, grid.subjects.map((subject) => ({
        name: subject.name,
        maxMarks: subject.maxMarks ?? grid.exam.maxMarks,
      })));
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to generate the Excel template.', 'error');
    }
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileError('');
    setLoading(true);
    try {
      if (type === 'TEACHERS') {
        const prev = await api.previewTeachersBulk(file);
        setTeacherPreview(prev);
      } else if (type === 'STUDENTS') {
        const prev = await api.previewStudentsBulk(file, year);
        setStudentPreview(prev);
      } else {
        const prev = await api.previewMarksBulk(file, year, examId, marksMode);
        setMarksPreview(prev);
      }
    } catch (err) {
      setFileError(err instanceof Error ? err.message : 'Failed to parse uploaded file.');
    } finally {
      setLoading(false);
    }
  };

  const handleConfirm = async () => {
    setLoading(true);
    setFileError('');
    try {
      let res: BulkConfirmResult;
      if (type === 'TEACHERS' && teacherPreview) {
        res = await api.confirmTeachersBulk(teacherPreview.previewId);
        void queryClient.invalidateQueries({ queryKey: ['teachers'] });
      } else if (type === 'STUDENTS' && studentPreview) {
        res = await api.confirmStudentsBulk(studentPreview.previewId);
        void queryClient.invalidateQueries({ queryKey: ['students'] });
      } else if (type === 'MARKS' && marksPreview) {
        res = await api.confirmMarksBulk(marksPreview.previewId);
        void queryClient.invalidateQueries({ queryKey: ['marks'] });
        void queryClient.invalidateQueries({ queryKey: queryKeys.examsAndSubjects(marksPreview.year) });
        void queryClient.invalidateQueries({ queryKey: ['student'] });
        void queryClient.invalidateQueries({ queryKey: queryKeys.myStudentMarks });
      } else {
        return;
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminStats });
      void queryClient.invalidateQueries({ queryKey: ['logs'] });
      setResult(res);
      showToast('Upload applied successfully.');
    } catch (err) {
      setFileError(err instanceof ApiError ? err.message : 'Failed to apply upload.');
    } finally {
      setLoading(false);
    }
  };

  const resetToUploadStep = () => {
    setTeacherPreview(null);
    setStudentPreview(null);
    setMarksPreview(null);
    setFileError('');
    if (fileRef.current) fileRef.current.value = '';
  };

  const hasPreview = Boolean(teacherPreview || studentPreview || marksPreview);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      subtitle={type === 'STUDENTS'
        ? 'Use the upload template to create new student accounts.'
        : type === 'TEACHERS'
          ? 'Use the upload template to create new teacher accounts.'
          : 'Supported: .xlsx or .csv · Max 5 MB · Max 1,000 rows'}
      maxWidthClass="max-w-2xl"
    >
      {/* STEP 3: RESULT SUMMARY */}
      {result && (
        <div className="space-y-5">
          <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
            <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-700" />
            <div>
              <h3 className="text-sm font-bold text-emerald-900">Upload Completed</h3>
              <p className="mt-0.5 text-xs text-emerald-800">
                Changes have been saved and recorded in Upload Logs.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 text-center">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <p className="text-xs text-slate-500">Added</p>
              <p className="mt-1 text-xl font-bold text-emerald-700 tabular-nums">{result.rowsAdded}</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <p className="text-xs text-slate-500">Updated</p>
              <p className="mt-1 text-xl font-bold text-teal-700 tabular-nums">{result.rowsUpdated}</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <p className="text-xs text-slate-500">Failed</p>
              <p className="mt-1 text-xl font-bold text-rose-700 tabular-nums">{result.rowsFailed}</p>
            </div>
          </div>

          {result.errors.length > 0 && (
            <div className="space-y-2 rounded-2xl border border-rose-200 bg-rose-50/70 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold text-rose-900">
                  {result.errors.length} row/cell issue{result.errors.length === 1 ? '' : 's'} skipped
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  leftIcon={<Download className="h-3.5 w-3.5" />}
                  onClick={() => downloadErrorReport(result.errors, type.toLowerCase())}
                >
                  Download Error Report (.xlsx)
                </Button>
              </div>
              <ul className="max-h-40 space-y-1 overflow-y-auto text-xs text-rose-800">
                {result.errors.map((err, i) => (
                  <li key={i}>
                    Row {err.rowNumber} ({err.field}
                    {err.identifier ? ` · ${err.identifier}` : ''}): {err.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex justify-end">
            <Button onClick={onClose}>Done</Button>
          </div>
        </div>
      )}

      {/* STEP 1: SELECT OPTIONS, DOWNLOAD TEMPLATE, UPLOAD FILE */}
      {!result && !hasPreview && (
        <div className="space-y-5">
          {type !== 'TEACHERS' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Select
                label="Program & Semester"
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
              >
                {activeSemesters.map((semester) => (
                <option key={semester} value={semester}>BSc Nursing – Semester {semester}</option>
              ))}
              </Select>

              {type === 'MARKS' && (
                <Select
                  label="Exam"
                  value={examId}
                  onChange={(e) => setExamId(e.target.value)}
                >
                  {(meta?.exams ?? []).map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.name}
                    </option>
                  ))}
                </Select>
              )}
            </div>
          )}

          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="flex items-start justify-between gap-3 sm:items-center">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-100 text-teal-800">
                  <FileSpreadsheet className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-slate-900">{updatingMarks ? '1. Export Saved Marks' : '1. Download Excel Template'}</p>
                  <p className="text-xs text-slate-500">
                    {type === 'MARKS'
                      ? updatingMarks
                        ? 'Edit saved scores in the export, then upload it here to preview corrections.'
                        : 'Use this blank template to enter missing marks for the selected semester and exam. Use Bulk Update for corrections.'
                      : <>
                        Includes required headers and a sample row.
                        <span className="block">(delete sample row before uploading)</span>
                      </>}
                  </p>
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={updatingMarks ? 'Export saved marks' : 'Download Excel template'}
                title={updatingMarks ? 'Export saved marks' : 'Download Excel template'}
                className="h-10 w-10 shrink-0"
                onClick={() => void handleDownloadTemplate()}
              >
                <Download aria-hidden="true" className="h-4 w-4" />
              </Button>
            </div>
          </div>

          <div className="rounded-2xl border-2 border-dashed border-slate-300 bg-white p-6 text-center">
            <Upload className="mx-auto h-8 w-8 text-teal-700" />
            <p className="mt-2 text-sm font-semibold text-slate-900">
              2. Upload Filled Spreadsheet
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Nothing is saved until you inspect the validation preview and confirm.
            </p>
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={(e) => void handleFileSelected(e)}
              className="hidden"
              id={`bulk-file-${type}`}
            />
            <div className="mt-4">
              <Button
                type="button"
                loading={loading}
                onClick={() => fileRef.current?.click()}
                leftIcon={<Upload className="h-4 w-4" />}
              >
                Choose .xlsx or .csv File
              </Button>
            </div>
          </div>

          {fileError && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
              <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{fileError}</span>
            </div>
          )}
        </div>
      )}

      {/* STEP 2A: TEACHERS PREVIEW */}
      {!result && teacherPreview && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs">
            <span className="font-semibold text-slate-700">{teacherPreview.fileName}</span>
            <div className="flex items-center gap-2">
              <Badge tone="emerald">{teacherPreview.validRows.length} Valid</Badge>
              <Badge tone={teacherPreview.errors.length > 0 ? 'rose' : 'slate'}>
                {teacherPreview.errors.length} Rejected
              </Badge>
            </div>
          </div>

          {teacherPreview.validRows.length > 0 && (
            <div className="max-h-48 overflow-y-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Row</th>
                    <th className="px-3 py-2">Name</th>
                    <th className="px-3 py-2">Phone</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {teacherPreview.validRows.map((r) => (
                    <tr key={r.rowNumber}>
                      <td className="px-3 py-2 tabular-nums text-slate-500">{r.rowNumber}</td>
                      <td className="px-3 py-2 font-medium text-slate-900">{r.name}</td>
                      <td className="px-3 py-2 tabular-nums text-slate-700">{r.phone}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <ErrorPreviewList errors={teacherPreview.errors} prefix="teachers" />

          <PreviewFooter
            hasValid={teacherPreview.validRows.length > 0}
            hasErrors={teacherPreview.errors.length > 0}
            loading={loading}
            onBack={resetToUploadStep}
            onConfirm={() => void handleConfirm()}
          />
        </div>
      )}

      {/* STEP 2B: STUDENTS PREVIEW */}
      {!result && studentPreview && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs">
            <span className="font-semibold text-slate-700">
              {studentPreview.fileName} · Semester {studentPreview.year}
            </span>
            <div className="flex items-center gap-2">
              <Badge tone="emerald">{studentPreview.validRows.length} Valid</Badge>
              <Badge tone={studentPreview.errors.length > 0 ? 'rose' : 'slate'}>
                {studentPreview.errors.length} Rejected
              </Badge>
            </div>
          </div>

          {studentPreview.validRows.length > 0 && (
            <div className="max-h-52 overflow-auto rounded-xl border border-slate-200">
              <table className="w-full min-w-[460px] text-left text-xs">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Row</th>
                    <th className="px-3 py-2">Roll No</th>
                    <th className="px-3 py-2">Name</th>
                    <th className="px-3 py-2">Phone</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {studentPreview.validRows.map((r) => (
                    <tr key={r.rowNumber}>
                      <td className="px-3 py-2 tabular-nums text-slate-500">{r.rowNumber}</td>
                      <td className="px-3 py-2 font-semibold text-slate-900">{r.rollNumber}</td>
                      <td className="px-3 py-2 text-slate-800">{r.name}</td>
                      <td className="px-3 py-2 tabular-nums text-slate-700">{r.phone}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <ErrorPreviewList errors={studentPreview.errors} prefix="students" />

          <PreviewFooter
            hasValid={studentPreview.validRows.length > 0}
            hasErrors={studentPreview.errors.length > 0}
            loading={loading}
            onBack={resetToUploadStep}
            onConfirm={() => void handleConfirm()}
          />
        </div>
      )}

      {/* STEP 2C: MARKS OVERWRITE PREVIEW */}
      {!result && marksPreview && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs">
            <span className="font-semibold text-slate-700">
              {marksPreview.examName} · {marksPreview.fileName}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone="emerald">{marksPreview.newEntries.length} New</Badge>
              <Badge tone="amber">{marksPreview.updates.length} Will Update</Badge>
              <Badge tone="slate">{marksPreview.unchangedCount} Unchanged</Badge>
              <Badge tone={marksPreview.errors.length > 0 ? 'rose' : 'slate'}>
                {marksPreview.errors.length} Errors
              </Badge>
            </div>
          </div>

          {marksPreview.updates.length > 0 && (
            <div className="space-y-1.5 rounded-xl border border-amber-200 bg-amber-50/60 p-3">
              <p className="flex items-center gap-1.5 text-xs font-bold text-amber-900">
                <AlertTriangle className="h-3.5 w-3.5" />
                Will Overwrite Existing Marks ({marksPreview.updates.length})
              </p>
              <div className="max-h-40 overflow-y-auto rounded-lg border border-amber-200 bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="bg-amber-50 text-amber-900">
                    <tr>
                      <th className="px-2.5 py-1.5">Student</th>
                      <th className="px-2.5 py-1.5">Subject</th>
                      <th className="px-2.5 py-1.5 text-right">Change</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-amber-100">
                    {marksPreview.updates.map((u, idx) => (
                      <tr key={idx}>
                        <td className="px-2.5 py-1.5 font-medium text-slate-900">
                          {u.rollNumber} · {u.studentName}
                        </td>
                        <td className="px-2.5 py-1.5 text-slate-700">{u.subjectName}</td>
                        <td className="px-2.5 py-1.5 text-right tabular-nums">
                          <span className="text-slate-400 line-through">
                            {formatMarksValue(u.oldValue, u.oldAbsent)}
                          </span>
                          <span className="mx-1 text-slate-400">→</span>
                          <span className="font-bold text-amber-900">
                            {formatMarksValue(u.newValue, u.newAbsent)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {marksPreview.newEntries.length > 0 && (
            <div className="space-y-1.5 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
              <p className="text-xs font-bold text-emerald-900">
                New Entries ({marksPreview.newEntries.length})
              </p>
              <div className="max-h-36 overflow-y-auto rounded-lg border border-emerald-200 bg-white">
                <table className="w-full text-left text-xs">
                  <tbody className="divide-y divide-emerald-100">
                    {marksPreview.newEntries.map((n, idx) => (
                      <tr key={idx}>
                        <td className="px-2.5 py-1.5 font-medium text-slate-900">
                          {n.rollNumber} · {n.studentName}
                        </td>
                        <td className="px-2.5 py-1.5 text-slate-700">{n.subjectName}</td>
                        <td className="px-2.5 py-1.5 text-right font-bold text-emerald-700 tabular-nums">
                          {formatMarksValue(n.newValue, n.newAbsent)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <ErrorPreviewList errors={marksPreview.errors} prefix="marks" />

          {marksPreview.newEntries.length === 0 &&
            marksPreview.updates.length === 0 &&
            marksPreview.errors.length === 0 && (
              <p className="rounded-xl bg-slate-100 px-3 py-3 text-center text-xs font-medium text-slate-600">
                All cells in the uploaded file match existing values. Nothing to update.
              </p>
            )}

          <PreviewFooter
            hasValid={marksPreview.newEntries.length + marksPreview.updates.length > 0 &&
              (!updatingMarks || marksPreview.errors.length === 0)}
            hasErrors={marksPreview.errors.length > 0}
            validOnlyLabel={updatingMarks ? 'Resolve Errors to Apply' : 'Apply Valid Marks Only'}
            loading={loading}
            onBack={resetToUploadStep}
            onConfirm={() => void handleConfirm()}
          />
        </div>
      )}
    </Modal>
  );
}

function ErrorPreviewList({
  errors,
  prefix,
}: {
  errors: Array<{ rowNumber: number; field: string; identifier?: string; reason: string }>;
  prefix: string;
}) {
  if (errors.length === 0) return null;
  return (
    <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50/70 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-bold text-rose-900">
          Errors Found ({errors.length})
        </p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          leftIcon={<Download className="h-3.5 w-3.5" />}
          onClick={() => downloadErrorReport(errors, prefix)}
        >
          Error Report
        </Button>
      </div>
      <ul className="max-h-36 space-y-1 overflow-y-auto text-xs text-rose-800">
        {errors.map((e, idx) => (
          <li key={idx}>
            Row {e.rowNumber} · {e.field}
            {e.identifier ? ` (${e.identifier})` : ''}: {e.reason}
          </li>
        ))}
      </ul>
    </div>
  );
}

function PreviewFooter({
  hasValid,
  hasErrors,
  validOnlyLabel = 'Apply Valid Rows Only',
  loading,
  onBack,
  onConfirm,
}: {
  hasValid: boolean;
  hasErrors: boolean;
  validOnlyLabel?: string;
  loading: boolean;
  onBack: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="flex flex-col-reverse gap-2 border-t border-slate-200 pt-3 sm:flex-row sm:justify-between">
      <Button type="button" variant="outline" onClick={onBack} disabled={loading}>
        Cancel &amp; Fix File
      </Button>
      <Button
        type="button"
        disabled={!hasValid}
        loading={loading}
        onClick={onConfirm}
      >
        {hasErrors ? validOnlyLabel : 'Confirm & Apply'}
      </Button>
    </div>
  );
}
