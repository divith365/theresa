import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { STUDENT_BULK_FIELDS, type RosterUpdatePreview, type StudentUpdateValues } from '../../../shared/studentBulkUpdate';
import { TEACHER_BULK_FIELDS, type TeacherUpdateValues } from '../../../shared/teacherBulkUpdate';
import { api } from '../../api/client';
import { queryKeys } from '../../api/hooks';
import { useToast } from '../../context/ToastContext';
import { formatDateDMY } from '../../utils/date';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { ExcelTransferSteps } from './ExcelTransferSteps';

type Values = Partial<StudentUpdateValues & TeacherUpdateValues>;
const studentFields = STUDENT_BULK_FIELDS.map(({ key, column }) => [key, column] as const);
const teacherFields = TEACHER_BULK_FIELDS.map(({ key, column }) => [key, column] as const);

export function RosterBulkUpdateModal({ kind, onClose, onExport, exporting, canExport }: {
  kind: 'student' | 'teacher';
  onClose: () => void;
  onExport: () => Promise<void>;
  exporting: boolean;
  canExport: boolean;
}) {
  const client = useQueryClient();
  const { showToast } = useToast();
  const [preview, setPreview] = useState<RosterUpdatePreview<Values> | null>(null);
  const [busy, setBusy] = useState<'preview' | 'apply' | null>(null);
  const [error, setError] = useState('');
  const isTeacher = kind === 'teacher';
  const rosterLabel = isTeacher ? 'Teachers' : 'Students';
  const fields: ReadonlyArray<readonly [keyof Values, string]> = isTeacher ? teacherFields : studentFields;

  async function previewFile(file: File) {
    if (busy) return;
    setBusy('preview');
    setPreview(null);
    setError('');
    try {
      setPreview(await (isTeacher ? api.previewTeacherBulkUpdate(file) : api.previewStudentBulkUpdate(file)));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not preview the file.');
    } finally {
      setBusy(null);
    }
  }

  async function apply() {
    if (!preview?.previewId || busy) return;
    setBusy('apply');
    setError('');
    try {
      const { updated } = await (isTeacher
        ? api.confirmTeacherBulkUpdate(preview.previewId)
        : api.confirmStudentBulkUpdate(preview.previewId));
      const rosterKeys = isTeacher ? [['teachers'], ['teacher'], queryKeys.myTeacherProfile] : [['students'], ['student'], ['fees']];
      for (const queryKey of [...rosterKeys, ['roster-accounts'], ['search'], queryKeys.adminActionLogs]) {
        void client.invalidateQueries({ queryKey });
      }
      showToast(`Updated ${updated} ${kind}${updated === 1 ? '' : 's'}.`);
      onClose();
    } catch (cause) {
      setPreview(null);
      setError(cause instanceof Error ? cause.message : 'Could not apply the updates.');
    } finally {
      setBusy(null);
    }
  }

  return <Modal open onClose={() => { if (!busy) onClose(); }} title={`Bulk Update ${rosterLabel}`}>
    <div className="space-y-4">
      {!preview && <ExcelTransferSteps
        downloadLabel={`Export ${rosterLabel}`}
        downloadHint={isTeacher
          ? <>Edit the profile columns in a fresh export. Use DD-MM-YYYY for Date of Joining and DD-MM or DD-MM-YYYY for DOB.
            Use an existing Role Label. Blank cells keep the current value. Type CLEAR to remove an optional value.</>
          : <>Edit the name, roll number, registration number, phones, email, emergency contact, or address in a fresh export.
            Type CLEAR to remove an optional value.</>}
        onDownload={() => void onExport()}
        downloadDisabled={!canExport}
        downloading={exporting}
        uploadLabel="Upload Edited Spreadsheet"
        onFile={(file) => void previewFile(file)}
        uploading={busy === 'preview'}
        error={error}
      />}
      {preview && <>
        {preview.errors.length > 0 && <ul className="max-h-36 space-y-1 overflow-y-auto rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
          {preview.errors.map(({ rowNumber, message }) => <li key={rowNumber}>Row {rowNumber} · {message}</li>)}
        </ul>}
        <p className="text-sm font-semibold text-slate-900">
          {preview.changes.length === 0 && preview.errors.length === 0
            ? 'No changes found in the editable columns.'
            : `${preview.changes.length} ${kind} updates`}
        </p>
        {preview.changes.length > 0 && <ul className="max-h-52 divide-y divide-slate-200 overflow-y-auto rounded-lg border border-slate-200">
          {preview.changes.map(({ rowNumber, name, before, after }) => <li key={rowNumber} className="break-words p-2 text-sm">
            <p className="font-medium">{name}</p>
            {fields.filter(([key]) => before[key] !== after[key]).map(([key, label]) => (
              <p key={key} className="text-xs text-slate-700">
                {label} · {key === 'joiningDate' && before[key] ? formatDateDMY(before[key]) : before[key] ?? 'None'}
                {' → '}{key === 'joiningDate' && after[key] ? formatDateDMY(after[key]) : after[key] ?? 'None'}
              </p>
            ))}
          </li>)}
        </ul>}
        {preview.changes.some(({ before, after }) => before.phone !== after.phone) &&
          <p className="text-xs text-amber-800">{rosterLabel} with a new mobile number will use it to sign in.</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={Boolean(busy)} onClick={() => { setPreview(null); setError(''); }}>
            Back
          </Button>
          <Button disabled={!preview.previewId || Boolean(busy)} loading={busy === 'apply'}
            onClick={() => void apply()}>Apply Updates</Button>
        </div>
      </>}
    </div>
  </Modal>;
}
