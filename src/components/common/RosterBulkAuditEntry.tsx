import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Undo2 } from 'lucide-react';
import { STUDENT_BULK_FIELDS } from '../../../shared/studentBulkUpdate';
import { TEACHER_BULK_FIELDS } from '../../../shared/teacherBulkUpdate';
import { api } from '../../api/client';
import { queryKeys } from '../../api/hooks';
import { useToast } from '../../context/ToastContext';
import type { AdminActionLog } from '../../types';
import { formatDateDMY, formatIST } from '../../utils/date';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/Modal';
import { ErrorBanner, LoadingSkeleton } from '../ui/States';

export function RosterBulkAuditEntry({ log }: { log: AdminActionLog }) {
  const isTeacher = log.action === 'TEACHERS_BULK_UPDATED';
  const roster = isTeacher ? 'teachers' : 'students';
  const label = isTeacher ? 'teacher' : 'student';
  const title = isTeacher ? 'Teachers' : 'Students';
  const fieldLabels = isTeacher ? TEACHER_BULK_FIELDS : STUDENT_BULK_FIELDS;
  const [open, setOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [undoError, setUndoError] = useState('');
  const client = useQueryClient();
  const { showToast } = useToast();
  const queryKey = ['logs', 'roster-bulk-change', roster, log.id];
  const summary = useQuery({ queryKey, queryFn: () => api.getRosterBulkAudit(roster, log.id), enabled: open });
  const undo = useMutation({
    mutationFn: () => api.undoRosterBulkUpdate(roster, log.id),
    onMutate: () => setUndoError(''),
    onSuccess: ({ updated }) => {
      setConfirmOpen(false);
      showToast(`Reverted updates for ${updated} ${label}${updated === 1 ? '' : 's'}.`);
      const affected = isTeacher ? [['teachers'], ['teacher']] : [['students'], ['student'], ['fees'], ['marks']];
      for (const key of [queryKey, queryKeys.adminActionLogs, ['roster-accounts'], ['search'], ...affected]) {
        void client.invalidateQueries({ queryKey: key });
      }
    },
    onError: (error) => {
      setConfirmOpen(false);
      setUndoError(error instanceof Error ? error.message : 'Could not undo this update.');
      void summary.refetch();
    },
  });
  const revertedAt = summary.data?.undoneAt ?? (typeof log.details.undoneAt === 'string' ? log.details.undoneAt : null);

  return (
    <details className="group" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 hover:bg-slate-50 [&::-webkit-details-marker]:hidden">
        <span>
          <span className="block text-sm font-bold text-slate-900">{title} bulk updated · {String(log.details.count)} {log.details.count === 1 ? label : roster}</span>
          <span className="block text-xs text-slate-500">By {log.adminName} · {formatIST(log.createdAt)}</span>
        </span>
        <span className="flex items-center gap-2">
          {revertedAt && <Badge tone="slate">Undone</Badge>}
          <ChevronDown aria-hidden="true" className="size-4 text-slate-600 transition-transform group-open:rotate-180" />
        </span>
      </summary>
      {open && <div className="space-y-3 px-4 pb-4">
        {summary.isPending && <LoadingSkeleton rows={2} />}
        {summary.isError && <ErrorBanner message="Could not load the before-and-after values." onRetry={() => void summary.refetch()} />}
        {summary.data && <>
          <ul className="max-h-80 divide-y divide-slate-200 overflow-y-auto rounded-xl border border-slate-200">
            {summary.data.changes.map(({ id, name, fields }) => (
              <li key={id} className="space-y-2 p-3">
                <p className="text-sm font-semibold text-slate-900">{name}</p>
                <dl className="space-y-1">
                  {fields.map(({ field, before, after }) => (
                    <div key={field} className="grid gap-1 text-xs sm:grid-cols-[8rem_minmax(0,1fr)]">
                      <dt className="font-medium text-slate-600">{fieldLabels.find(({ key }) => key === field)?.column}</dt>
                      <dd className="break-words text-slate-800">
                        {field === 'joiningDate' && before ? formatDateDMY(before) : before ?? 'None'}
                        {' → '}{field === 'joiningDate' && after ? formatDateDMY(after) : after ?? 'None'}
                      </dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
          {revertedAt ? <p className="text-xs text-slate-600">Undone {formatIST(revertedAt)}</p> :
            <Button size="sm" variant="outline" leftIcon={<Undo2 aria-hidden="true" className="size-4" />}
              onClick={() => { setUndoError(''); setConfirmOpen(true); }}>Undo Bulk Update</Button>}
          {undoError && <p role="alert" className="text-sm text-rose-700">{undoError}</p>}
        </>}
      </div>}
      <ConfirmDialog open={confirmOpen} onClose={() => { if (!undo.isPending) setConfirmOpen(false); }}
        onConfirm={() => undo.mutate()} loading={undo.isPending}
        title={`Undo ${label} bulk update?`}
        description="This will restore the previous values for this batch. If an edited field has since changed or a previous number is now in use, no updates will be undone."
        confirmLabel="Undo Bulk Update" />
    </details>
  );
}
