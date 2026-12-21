import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import { api } from '../../api/client';
import { queryKeys } from '../../api/hooks';
import { useToast } from '../../context/ToastContext';
import { formatIST, formatMarksValue } from '../../utils/date';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { ErrorBanner, LoadingSkeleton } from '../ui/States';

const VERSION_LABELS = {
  BASELINE: 'Before first upload',
  UPLOAD: 'Excel upload',
  UNDO: 'Upload undone',
  RESTORE: 'Version restored',
  CHECKPOINT: 'Before restore',
};
const PAGE_SIZE = 50;

export function MarksVersionsDialog({ semester, examId, examName, onClose }: {
  semester: number; examId: string; examName: string; onClose: () => void;
}) {
  const client = useQueryClient();
  const { showToast } = useToast();
  const [selected, setSelected] = useState('');
  const [page, setPage] = useState(0);
  const [confirmedRevision, setConfirmedRevision] = useState<number | null>(null);
  const versions = useQuery({
    queryKey: ['marks-versions', semester, examId],
    queryFn: () => api.getMarksVersions(semester, examId),
  });
  const preview = useQuery({
    queryKey: ['marks-version-preview', selected],
    queryFn: () => api.previewMarksVersion(selected),
    enabled: Boolean(selected),
  });
  const restore = useMutation({
    mutationFn: ({ id, revision }: { id: string; revision: number }) => api.restoreMarksVersion(id, revision),
    onSuccess: ({ restored }) => {
      showToast(`Restored ${restored} mark entr${restored === 1 ? 'y' : 'ies'}.`);
      for (const queryKey of [queryKeys.marksGrid(semester, examId), ['marks-versions'], ['marks-version-preview'],
        ['logs'], ['student'], queryKeys.myStudentMarks]) {
        void client.invalidateQueries({ queryKey });
      }
      onClose();
    },
  });
  const changes = preview.data?.changes ?? [];
  const blocked = changes.some((change) => change.exceedsMaximum);
  const pageCount = Math.ceil(changes.length / PAGE_SIZE);
  const currentPage = Math.min(page, Math.max(0, pageCount - 1));
  const selectedVersion = versions.data?.find((version) => version.id === selected);
  const ready = preview.data && !preview.isError && !preview.isFetching && changes.length > 0 && !blocked;

  return (
    <Modal open onClose={() => { if (!restore.isPending) onClose(); }}
      title="Marks Version History" subtitle={`Semester ${semester} · ${examName}`}>
      <div className="space-y-3 text-sm">
        <p className="text-slate-600">Up to 10 versions are kept for this marksheet. Select a version to compare it with current marks.</p>
        {versions.isPending && <LoadingSkeleton rows={2} />}
        {versions.isError && <ErrorBanner message={versions.error.message} onRetry={() => void versions.refetch()} />}
        {versions.data?.length === 0 && <p className="text-slate-600">Version history starts with the next Excel upload.</p>}
        {versions.data && versions.data.length > 0 && (
          <select value={selected} onChange={(event) => {
            setSelected(event.target.value);
            setPage(0);
            setConfirmedRevision(null);
            restore.reset();
          }} disabled={restore.isPending} aria-label="Choose a marks version"
            className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3">
            <option value="">Choose a version</option>
            {versions.data.map((version) => (
              <option key={version.id} value={version.id}>
                {version.version} · {VERSION_LABELS[version.kind]} · {formatIST(version.createdAt)}
              </option>
            ))}
          </select>
        )}
        {selectedVersion && <p className="text-xs text-slate-600">By {selectedVersion.createdBy}</p>}
        {selected && preview.isPending && <LoadingSkeleton rows={2} />}
        {selected && preview.isError && <ErrorBanner message={preview.error.message} />}
        {preview.data && !preview.isError && (changes.length ? <>
          <p className="font-semibold text-slate-900">{changes.length} mark{changes.length === 1 ? '' : 's'} would change</p>
          <ul className="max-h-64 divide-y divide-slate-100 overflow-auto rounded-xl border border-slate-200">
            {changes.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE).map((change, index) => (
              <li key={currentPage * PAGE_SIZE + index} className="flex flex-wrap items-center justify-between gap-2 p-2.5 text-xs">
                <div>
                  <p className="font-semibold">{change.rollNumber} · {change.studentName}</p>
                  <p className="text-slate-600">{change.subjectName}</p>
                </div>
                <div className={change.exceedsMaximum ? 'text-rose-700' : 'text-slate-800'}>
                  {formatMarksValue(change.oldValue, Boolean(change.oldAbsent))} → {formatMarksValue(change.newValue, Boolean(change.newAbsent))}
                  {Boolean(change.exceedsMaximum) && ' · Above maximum'}
                </div>
              </li>
            ))}
          </ul>
          {pageCount > 1 && <div className="flex items-center justify-end gap-2">
            <Button size="sm" variant="outline" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</Button>
            <span className="text-xs text-slate-600">{currentPage + 1} of {pageCount}</span>
            <Button size="sm" variant="outline" disabled={currentPage + 1 === pageCount} onClick={() => setPage(currentPage + 1)}>Next</Button>
          </div>}
        </> : <p className="text-slate-600">This version already matches current marks.</p>)}
        {restore.isError && <ErrorBanner message={restore.error.message} onRetry={() => {
          setConfirmedRevision(null);
          setPage(0);
          restore.reset();
          void preview.refetch();
        }} />}
        {ready && <div className="space-y-3">
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={confirmedRevision === preview.data.revision}
              disabled={restore.isPending} onChange={(event) => setConfirmedRevision(event.target.checked ? preview.data.revision : null)} />
            Apply these changes and save the restore as a new version.
          </label>
          <Button loading={restore.isPending} disabled={confirmedRevision !== preview.data.revision || restore.isError}
            leftIcon={<RotateCcw className="size-4" aria-hidden="true" />}
            onClick={() => restore.mutate({ id: selected, revision: preview.data.revision })}>Restore Version</Button>
        </div>}
      </div>
    </Modal>
  );
}
