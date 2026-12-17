import { useEffect, useRef, useState } from 'react';
import { Download, FileUp, Trash2 } from 'lucide-react';
import { api } from '../../api/client';
import { useQueryClient } from '@tanstack/react-query';
import { queryKeys, useExamsAndSubjects, useModuleSettings } from '../../api/hooks';
import type { CurriculumRow, Exam, Subject } from '../../types';
import { downloadAllCurriculumTemplate, downloadCurriculumTemplate, parseSpreadsheetFile } from '../../utils/excel';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/Modal';

export function CurriculumSettingsCard() {
  const queryClient = useQueryClient();
  const [rows, setRows] = useState<Array<CurriculumRow & { rowNumber: number; error?: string }>>([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [subjectError, setSubjectError] = useState('');
  const [busy, setBusy] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [selectedSemester, setSelectedSemester] = useState<number | null>(null);
  const [subject, setSubject] = useState('');
  const [maximum, setMaximum] = useState('');
  const [editingSubject, setEditingSubject] = useState<Subject | null>(null);
  const subjectInput = useRef<HTMLInputElement>(null);
  const [deleteTarget, setDeleteTarget] = useState<Subject | null>(null);
  const modules = useModuleSettings();
  const activeSemesters = modules.data?.activeSemesters ?? [1, 2, 3, 4, 5, 6, 7, 8];
  const semester = selectedSemester !== null && activeSemesters.includes(selectedSemester)
    ? selectedSemester
    : activeSemesters[0];
  const curriculum = useExamsAndSubjects(semester, Boolean(modules.data));

  useEffect(() => {
    if (!modules.data || selectedSemester === semester) return;
    setSelectedSemester(semester);
    setEditingSubject(null);
    setSubject('');
    setMaximum('');
    setSubjectError('');
    setRows([]);
    setDeleteTarget(null);
  }, [modules.data, selectedSemester, semester]);

  async function toggleSemester(value: number) {
    const next = activeSemesters.includes(value)
      ? activeSemesters.filter((semesterNumber) => semesterNumber !== value)
      : [...activeSemesters, value].sort((a, b) => a - b);
    if (!next.length) return;
    setBusy(true);
    setError('');
    try {
      const updated = await api.updateModuleSettings({ activeSemesters: next });
      queryClient.setQueryData(queryKeys.moduleSettings, updated);
      setMessage(`Semester ${value} ${next.includes(value) ? 'enabled' : 'disabled'}. Existing records are retained.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update semester availability.');
    } finally {
      setBusy(false);
    }
  }

  async function updateSubjects(semesterNumber: number, update: (subjects: Subject[]) => Subject[]) {
    const key = queryKeys.examsAndSubjects(semesterNumber);
    await queryClient.cancelQueries({ queryKey: key });
    queryClient.setQueryData<{ exams: Exam[]; subjects: Subject[] }>(key, (data) =>
      data ? { ...data, subjects: update(data.subjects) } : data
    );
    if (!queryClient.getQueryData(key)) void queryClient.invalidateQueries({ queryKey: key });
    void queryClient.invalidateQueries({ queryKey: ['marks', semesterNumber], refetchType: 'none' });
  }

  function invalidateStudentMarks() {
    void queryClient.invalidateQueries({ queryKey: ['student'], refetchType: 'none' });
    void queryClient.invalidateQueries({ queryKey: queryKeys.myStudentMarks, refetchType: 'none' });
  }

  function resetSubjectForm() {
    setEditingSubject(null);
    setSubject('');
    setMaximum('');
    setSubjectError('');
  }

  async function saveSubjectEdit(target: Subject, name: string, maxMarks?: number) {
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const updated = await api.updateCurriculumSubject(target.id, { subject: name, maxMarks });
      await updateSubjects(updated.semester ?? semester, (subjects) =>
        subjects.map((item) => item.id === updated.id ? updated : item)
          .sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name))
      );
      invalidateStudentMarks();
      resetSubjectForm();
      setMessage(`Updated ${updated.name}.`);
    } catch (cause) {
      setSubjectError(cause instanceof Error ? cause.message : 'Could not update the subject.');
    } finally {
      setBusy(false);
    }
  }

  async function preview(file: File) {
    setPreviewing(true);
    setBusy(true);
    setRows([]);
    setMessage('');
    setError('');
    try {
      const sheet = await parseSpreadsheetFile(file);
      if (sheet.templateSemester !== undefined && sheet.templateSemester !== semester) {
        throw new Error(`This template is for Semester ${sheet.templateSemester}. Select that semester before uploading.`);
      }
      if (!['semester', 'subject', 'maximum marks'].every((header) => sheet.headers.includes(header))) {
        throw new Error('Use the template headers Semester, Subject, and Maximum Marks.');
      }
      const entries = sheet.rows.filter(({ values }) => !(
        sheet.templateSemester !== undefined && Number(values.semester) === sheet.templateSemester &&
        !values.subject && !values['maximum marks']
      ));
      if (entries.length === 0) throw new Error('Add at least one subject and its maximum marks before uploading.');
      if (sheet.templateAllSemesters) setMessage('All Semesters template detected. Rows are checked using the Semester column.');
      const seen = new Set<string>();
      setRows(entries.map(({ rowNumber, values }) => {
        const semester = Number(values.semester || sheet.templateSemester);
        const subject = values.subject ?? '';
        const maxMarks = Number(values['maximum marks']);
        const key = `${semester}:${subject.toLowerCase()}`;
        let rowError: string | undefined;
        if (!Number.isInteger(semester) || semester < 1 || semester > 8) rowError = 'Enter a semester from 1 to 8.';
        else if (!activeSemesters.includes(semester)) rowError = `Semester ${semester} is disabled.`;
        else if (!subject) rowError = 'Enter a subject.';
        else if (!Number.isFinite(maxMarks) || maxMarks <= 0) rowError = 'Maximum marks must be greater than zero.';
        else if (seen.has(key)) rowError = 'Duplicate subject in this semester.';
        seen.add(key);
        return { rowNumber, semester, subject, maxMarks, error: rowError };
      }).sort((a, b) => a.semester - b.semester || a.rowNumber - b.rowNumber));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not read the spreadsheet.');
    } finally {
      setBusy(false);
      setPreviewing(false);
    }
  }

  async function save(input: CurriculumRow[], onSaved: () => void) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await api.saveCurriculum(input);
      const affectedSemesters = [...new Set(input.map((row) => row.semester))];
      await Promise.all(affectedSemesters.map((semesterNumber) => updateSubjects(semesterNumber, (subjects) => {
        const byId = new Map(subjects.map((item) => [item.id, item]));
        for (const item of result.subjects) {
          if (item.semester === semesterNumber) byId.set(item.id, item);
        }
        return [...byId.values()].sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name));
      })));
      invalidateStudentMarks();
      onSaved();
      setMessage(`Saved ${result.saved} ${result.saved === 1 ? 'subject' : 'subjects'}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the curriculum.');
    } finally {
      setBusy(false);
    }
  }

  async function deleteSubject() {
    if (!deleteTarget || busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api.deleteCurriculumSubject(deleteTarget.id);
      await updateSubjects(semester, (subjects) => subjects.filter((item) => item.id !== deleteTarget.id));
      invalidateStudentMarks();
      if (editingSubject?.id === deleteTarget.id) resetSubjectForm();
      setMessage(`Deleted ${deleteTarget.name}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not delete the subject.');
      void queryClient.invalidateQueries({ queryKey: queryKeys.examsAndSubjects(semester) });
    } finally {
      setDeleteTarget(null);
      setBusy(false);
    }
  }

  async function downloadTemplate() {
    setError('');
    const { exams = [], subjects = [] } = curriculum.data ?? {};
    const firstMaximum = exams[0]?.maxMarks;
    const sharedMaximum = exams.every((exam) => exam.maxMarks === firstMaximum) ? firstMaximum : undefined;
    try {
      await downloadCurriculumTemplate(semester, subjects, sharedMaximum);
    } catch {
      setError('Could not download the template.');
    }
  }

  async function downloadAllSemestersTemplate() {
    setError('');
    setBusy(true);
    try {
      const data = await Promise.all(activeSemesters.map((semesterNumber) => api.getExamsAndSubjects(semesterNumber)));
      const entries = data.flatMap((semesterData, index) => {
        const firstMaximum = semesterData.exams[0]?.maxMarks;
        const sharedMaximum = semesterData.exams.every((exam) => exam.maxMarks === firstMaximum) ? firstMaximum : undefined;
        return semesterData.subjects.map((item) => ({
          semester: activeSemesters[index], name: item.name, maxMarks: item.maxMarks ?? sharedMaximum,
        }));
      });
      await downloadAllCurriculumTemplate(entries);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not download the all-semester template.');
    } finally {
      setBusy(false);
    }
  }

  if (!modules.data) {
    return modules.isError
      ? <Button variant="outline" onClick={() => void modules.refetch()}>Retry loading semester settings</Button>
      : <p role="status" className="text-sm text-slate-600">Loading semester settings…</p>;
  }

  return (
    <div className="space-y-3">
      <form className="grid gap-3 sm:grid-cols-3" onSubmit={(event) => {
        event.preventDefault();
        if (busy) return;
        const name = subject.trim();
        const maxMarks = maximum === '' ? undefined : Number(maximum);
        if (!name) {
          setSubjectError('Enter a subject name.');
          return;
        }
        if (maxMarks === undefined ? !editingSubject : !Number.isFinite(maxMarks) || maxMarks <= 0) {
          setSubjectError('Enter maximum marks greater than zero.');
          return;
        }
        if (curriculum.data?.subjects.some((item) => item.id !== editingSubject?.id &&
          item.name.toLowerCase() === name.toLowerCase())) {
          setSubjectError('A subject with this name already exists in the semester.');
          return;
        }
        setSubjectError('');
        if (editingSubject) {
          void saveSubjectEdit(editingSubject, name, maxMarks);
        } else if (maxMarks !== undefined) {
          void save([{ semester, subject: name, maxMarks }], resetSubjectForm);
        }
      }}>
        <label className="text-sm font-medium text-slate-700">
          Semester
          <select value={semester} disabled={busy} onChange={(event) => {
            setSelectedSemester(Number(event.target.value));
            resetSubjectForm();
          }} className="mt-1 block w-full rounded-xl border border-slate-300 px-3 py-2">
            {activeSemesters.map((number) => (
              <option key={number} value={number}>Semester {number}</option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">
          Subject
          <input ref={subjectInput} required value={subject} disabled={busy} onChange={(event) => {
            setSubject(event.target.value);
            setSubjectError('');
          }}
            className="mt-1 block w-full rounded-xl border border-slate-300 px-3 py-2" />
        </label>
        <label className="text-sm font-medium text-slate-700">
          Maximum marks
          <input required={!editingSubject || editingSubject.maxMarks != null}
            placeholder={editingSubject && editingSubject.maxMarks == null ? 'Exam default' : undefined}
            type="number" step="any" min="0" value={maximum} disabled={busy}
            onChange={(event) => {
              setMaximum(event.target.value);
              setSubjectError('');
            }}
            className="mt-1 block w-full rounded-xl border border-slate-300 px-3 py-2" />
        </label>
        <div className="flex flex-wrap items-center gap-2 sm:col-span-3">
          <Button type="submit" disabled={busy}>
            {editingSubject ? 'Save Changes' : 'Add Subject'}
          </Button>
          {editingSubject && <Button type="button" variant="outline" disabled={busy} onClick={resetSubjectForm}>Cancel</Button>}
          <Button type="button" variant="outline" disabled={curriculum.isLoading || busy} leftIcon={<Download className="h-4 w-4" />}
            onClick={() => void downloadTemplate()}>
            This Semester Template
          </Button>
          <Button type="button" variant="outline" disabled={busy} leftIcon={<Download className="h-4 w-4" />}
            onClick={() => void downloadAllSemestersTemplate()}>
            All Semesters Template
          </Button>
          <label title="Upload curriculum spreadsheet" className={`inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-teal-700 bg-teal-700 px-4 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:border-teal-800 hover:bg-teal-800 focus-within:outline-none focus-within:ring-2 focus-within:ring-teal-600 focus-within:ring-offset-2 ${busy ? 'pointer-events-none opacity-60' : ''}`}>
            <FileUp aria-hidden="true" className="h-4 w-4" />
            <span>{previewing ? 'Reading…' : 'Upload'}</span>
            <input type="file" accept=".xlsx,.xls,.csv" disabled={busy} className="sr-only" onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) void preview(file);
            }} />
          </label>
        </div>
        {subjectError && <p role="alert" className="text-sm text-rose-700 sm:col-span-3">{subjectError}</p>}
      </form>
      {curriculum.isError && <p role="alert" className="text-sm text-rose-700">Could not load subjects for this semester.</p>}
      {curriculum.data && curriculum.data.subjects.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-slate-200">
          <table aria-label={`Semester ${semester} subjects`} className="w-full text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <tr>
                <th scope="col" className="px-2 py-2.5 text-left sm:px-3">Subject</th>
                <th scope="col" className="w-16 px-1 py-2.5 text-center sm:w-28">Max Marks</th>
                <th scope="col" className="w-px px-2 py-2.5 text-right sm:px-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {curriculum.data.subjects.map((item) => (
                <tr key={item.id}>
                  <th scope="row" className="min-w-0 break-words px-2 py-2.5 text-left font-medium text-slate-900 sm:px-3">
                    {item.name}
                  </th>
                  <td className="px-1 py-2.5 text-center">
                    {item.maxMarks == null
                      ? <span className="text-xs text-slate-500">Exam default</span>
                      : <span className="font-semibold tabular-nums text-slate-900">{item.maxMarks}</span>}
                  </td>
                  <td className="px-2 py-2 sm:px-3">
                    <div className="flex items-center justify-end gap-1 sm:gap-2">
                      <Button type="button" variant="outline" size="sm" disabled={busy} aria-label={`Edit ${item.name}`} onClick={() => {
                        setEditingSubject(item);
                        setSubject(item.name);
                        setMaximum(item.maxMarks == null ? '' : String(item.maxMarks));
                        setSubjectError('');
                        subjectInput.current?.focus();
                      }}>Edit</Button>
                      <span title={item.canDelete ? `Delete ${item.name}` : 'Subjects with recorded marks or mark history are protected.'}>
                        <button type="button" disabled={busy || !item.canDelete}
                          aria-label={item.canDelete ? `Delete ${item.name}` : `${item.name} cannot be deleted`}
                          onClick={() => setDeleteTarget(item)}
                          className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-300 text-rose-700 hover:bg-rose-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700 disabled:border-slate-200 disabled:text-slate-400 disabled:hover:bg-transparent">
                          <Trash2 aria-hidden="true" className="h-4 w-4" />
                        </button>
                      </span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <section className="border-t border-slate-200 pt-3" aria-labelledby="semester-availability-heading">
        <h3 id="semester-availability-heading" className="text-sm font-semibold text-slate-900">Semester Availability</h3>
        <p className="mt-1 text-xs text-slate-600">Enabled semesters appear in entry and upload options. Turning one off keeps its existing students, subjects, and results.</p>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {Array.from({ length: 8 }, (_, index) => index + 1).map((number) => {
            const enabled = activeSemesters.includes(number);
            return <button key={number} type="button" disabled={busy || (enabled && activeSemesters.length === 1)}
              aria-pressed={enabled} onClick={() => void toggleSemester(number)}
              className={`min-h-10 rounded-lg border px-3 text-sm font-medium ${enabled ? 'border-teal-600 bg-teal-50 text-teal-800' : 'border-slate-300 bg-white text-slate-600'} disabled:opacity-50`}>
              Semester {number} · {enabled ? 'On' : 'Off'}
            </button>;
          })}
        </div>
      </section>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      {message && <p role="status" className="text-sm text-emerald-700">{message}</p>}
      {rows.length > 0 && (
        <>
          <div className="max-h-72 overflow-auto">
            <table className="w-full text-left text-sm">
              <thead><tr>{['Excel row', 'Semester', 'Subject', 'Maximum marks', 'Status'].map((label) => <th key={label} className="p-2">{label}</th>)}</tr></thead>
              <tbody>{rows.map((row) => (
                <tr key={row.rowNumber} className="border-t border-slate-100">
                  <td className="p-2">{row.rowNumber}</td><td className="p-2">{row.semester || '–'}</td>
                  <td className="p-2">{row.subject}</td><td className="p-2">{Number.isFinite(row.maxMarks) && row.maxMarks !== 0 ? row.maxMarks : '–'}</td>
                  <td className={row.error ? 'p-2 text-rose-700' : 'p-2 text-emerald-700'}>{row.error ?? 'Ready'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <Button onClick={() => void save(rows.map(({ semester, subject, maxMarks }) => ({ semester, subject, maxMarks })), () => setRows([]))}
            loading={busy} disabled={rows.some((row) => Boolean(row.error))}>Save Curriculum</Button>
        </>
      )}
      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete Subject"
        description={`Remove ${deleteTarget?.name ?? 'this subject'} from Semester ${semester}? It will be removed from the marks sheet for this semester.`}
        confirmLabel="Delete Subject"
        loading={busy}
        onClose={() => { if (!busy) setDeleteTarget(null); }}
        onConfirm={deleteSubject}
      />
    </div>
  );
}
