import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Undo2 } from 'lucide-react';
import { api } from '../../api/client';
import { queryKeys } from '../../api/hooks';
import { useToast } from '../../context/ToastContext';
import type { UploadLog } from '../../types';
import { formatIST, formatMarksValue } from '../../utils/date';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/Modal';
import { ErrorBanner, LoadingSkeleton } from '../ui/States';

export function MarksUploadAudit({ upload }: { upload: UploadLog }) {
  const [open, setOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState('');
  const client = useQueryClient();
  const { showToast } = useToast();
  const queryKey = ['logs', 'marks-upload-audit', upload.id];
  const audit = useQuery({ queryKey, queryFn: () => api.getMarksUploadAudit(upload.id), enabled: open });
  const undo = useMutation({
    mutationFn: () => api.undoMarksUpload(upload.id),
    onSuccess: ({ restored, undoneAt }) => {
      setConfirmOpen(false);
      if (audit.data) client.setQueryData(queryKey, { ...audit.data, undoneAt });
      showToast(`Restored ${restored} mark entr${restored === 1 ? 'y' : 'ies'}.`);
      for (const key of [queryKey, ['logs', 'uploads'], ['logs', 'marks-changes'],
        queryKeys.adminActionLogs, ['marks'], queryKeys.myStudentMarks, ['student']]) {
        void client.invalidateQueries({ queryKey: key });
      }
    },
    onError: (failure) => {
      setConfirmOpen(false);
      setError(failure instanceof Error ? failure.message : 'Could not undo this upload.');
      void audit.refetch();
    },
  });
  const undoneAt = audit.data?.undoneAt ?? upload.marksUndoneAt;

  return (
    <details className="group border-t border-slate-100 pt-2" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold text-teal-800 [&::-webkit-details-marker]:hidden">
        <ChevronDown aria-hidden="true" className="size-4 transition-transform group-open:rotate-180" />
        {upload.marksUndoCount} marks changed{undoneAt ? ' · Undone' : ''}
      </summary>
      {open && <div className="mt-2 space-y-3">
        {audit.isPending && <LoadingSkeleton rows={2} />}
        {audit.isError && <ErrorBanner message={audit.error.message} onRetry={() => void audit.refetch()} />}
        {audit.data && <>
          <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
            {audit.data.changes.map((mark) => (
              <li key={mark.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                <div>
                  <p className="font-semibold text-slate-900">{mark.studentName}{mark.registrationNumber && ` · Reg No. ${mark.registrationNumber}`}</p>
                  <p className="text-slate-600">{mark.subjectName}{mark.rollNumber && ` · Roll ${mark.rollNumber}`}</p>
                </div>
                <p className="font-semibold tabular-nums text-slate-800">
                  {formatMarksValue(mark.oldValue, Boolean(mark.oldAbsent))} → {formatMarksValue(mark.newValue, Boolean(mark.newAbsent))}
                </p>
              </li>
            ))}
          </ul>
          {undoneAt ? <p className="text-xs text-slate-600">Undone {formatIST(undoneAt)}</p> :
            <Button size="sm" variant="outline" leftIcon={<Undo2 aria-hidden="true" className="size-4" />}
              disabled={audit.isError} onClick={() => { setError(''); setConfirmOpen(true); }}>Undo Marks Upload</Button>}
        </>}
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      </div>}
      <ConfirmDialog open={confirmOpen} onClose={() => { if (!undo.isPending) setConfirmOpen(false); }}
        onConfirm={() => undo.mutate()} loading={undo.isPending}
        title="Undo marks upload?"
        description="Restore the previous marks for this upload. If an affected mark has since changed or a previous score exceeds the current maximum, the entire upload will stay as it is."
        confirmLabel="Undo Marks Upload" />
    </details>
  );
}
