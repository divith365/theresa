import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Download, Upload } from 'lucide-react';
import type { RosterUpdatePreview, StudentUpdateValues } from '../../../shared/studentBulkUpdate';
import type { TeacherUpdateValues } from '../../../shared/teacherBulkUpdate';
import { api } from '../../api/client';
import { queryKeys } from '../../api/hooks';
import { useToast } from '../../context/ToastContext';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

type Values = Partial<StudentUpdateValues & TeacherUpdateValues>;
const studentFields = [
  ['roll', 'Roll No.'],
  ['phone', 'Student phone'],
  ['parent', 'Parent phone'],
] as const satisfies ReadonlyArray<readonly [keyof StudentUpdateValues, string]>;
const teacherFields = [
  ['name', 'Name'],
  ['phone', 'Mobile number'],
  ['qualification', 'Qualification'],
] as const satisfies ReadonlyArray<readonly [keyof TeacherUpdateValues, string]>;

export function RosterBulkUpdateModal({ kind, onClose, onExport, exporting, canExport }: {
  kind: 'student' | 'teacher';
  onClose: () => void;
  onExport: () => Promise<void>;
  exporting: boolean;
  canExport: boolean;
}) {
  const client = useQueryClient();
  const { showToast } = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<RosterUpdatePreview<Values> | null>(null);
  const [busy, setBusy] = useState<'preview' | 'apply' | null>(null);
  const [error, setError] = useState('');
  const isTeacher = kind === 'teacher';
  const rosterLabel = isTeacher ? 'Teachers' : 'Students';
  const fields: ReadonlyArray<readonly [keyof Values, string]> = isTeacher ? teacherFields : studentFields;

  async function previewFile() {
    if (!file || busy) return;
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
    <div className="space-y-3">
      <p className="text-sm text-slate-700">
        Export the current list, fill only the New columns, then upload the edited Excel file.
        Leave a New cell blank to keep its current value. Enter CLEAR to remove {isTeacher ? 'a qualification' : 'a parent phone'}.
      </p>
      <Button variant="outline" loading={exporting} disabled={!canExport || Boolean(busy)}
        leftIcon={<Download aria-hidden="true" className="h-4 w-4" />} onClick={() => void onExport()}>
        Export {rosterLabel}
      </Button>
      <label className="block text-sm font-medium text-slate-800">
        Edited {kind} export
        <input type="file" accept=".xlsx,.xls,.csv" disabled={Boolean(busy)}
          className="mt-1 block w-full min-w-0 text-xs file:mr-2 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-3 file:font-semibold"
          onChange={(event) => { setFile(event.target.files?.[0] ?? null); setPreview(null); setError(''); }} />
      </label>
      <Button variant="outline" fullWidth loading={busy === 'preview'} disabled={!file || Boolean(busy)}
        leftIcon={<Upload aria-hidden="true" className="h-4 w-4" />} onClick={() => void previewFile()}>
        Upload and Preview
      </Button>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      {preview && <>
        {preview.errors.length > 0 && <ul className="max-h-36 space-y-1 overflow-y-auto rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
          {preview.errors.map(({ rowNumber, message }) => <li key={rowNumber}>Row {rowNumber} · {message}</li>)}
        </ul>}
        <p className="text-sm font-semibold text-slate-900">{preview.changes.length} {kind} updates</p>
        {preview.changes.length > 0 && <ul className="max-h-52 divide-y divide-slate-200 overflow-y-auto rounded-lg border border-slate-200">
          {preview.changes.map(({ rowNumber, name, before, after }) => <li key={rowNumber} className="break-words p-2 text-sm">
            <p className="font-medium">{name}</p>
            {fields.filter(([key]) => before[key] !== after[key]).map(([key, label]) => (
              <p key={key} className="text-xs text-slate-700">{label} · {before[key] ?? 'None'} → {after[key] ?? 'None'}</p>
            ))}
          </li>)}
        </ul>}
        {preview.changes.some(({ before, after }) => before.phone !== after.phone) &&
          <p className="text-xs text-amber-800">{rosterLabel} with a new mobile number will use it to sign in.</p>}
        <Button fullWidth disabled={!preview.previewId || Boolean(busy)} loading={busy === 'apply'}
          onClick={() => void apply()}>Apply Updates</Button>
      </>}
    </div>
  </Modal>;
}
