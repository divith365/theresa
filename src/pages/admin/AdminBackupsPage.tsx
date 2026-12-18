import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CloudUpload, ExternalLink, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import { Navigate } from 'react-router-dom';
import {
  BACKUP_WORKFLOW_URL, DELETE_BACKUP_CONFIRMATION, RECOVERY_RESOURCE_PATTERN,
  RESTORE_BACKUP_CONFIRMATION, RESTORE_WORKFLOW_URL, type BackupRun, type BackupSnapshot,
} from '../../../shared/backups';
import { api } from '../../api/client';
import { AppShell } from '../../components/layout/AppShell';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { ErrorBanner, LoadingSkeleton } from '../../components/ui/States';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { formatISTDateTimeDMY } from '../../utils/date';

function RunStatus({ run }: { run: BackupRun }) {
  if (run.status === 'in_progress') return <Badge tone="amber">Running</Badge>;
  if (run.status !== 'completed') return <Badge tone="amber">Queued</Badge>;
  if (run.conclusion === 'success') return <Badge tone="emerald">Completed</Badge>;
  if (run.conclusion === 'cancelled') return <Badge tone="slate">Cancelled</Badge>;
  return <Badge tone="rose">Failed</Badge>;
}

function formatSize(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
}

export function AdminBackupsPage() {
  const { session } = useAuth();
  const { showToast } = useToast();
  const [requestedAt, setRequestedAt] = useState(0);
  const [restoreRequestedAt, setRestoreRequestedAt] = useState(0);
  const [error, setError] = useState('');
  const [selection, setSelection] = useState<{ snapshot: BackupSnapshot; action: 'delete' | 'restore' } | null>(null);
  const [confirmation, setConfirmation] = useState('');
  const [recoveryDatabase, setRecoveryDatabase] = useState('');
  const [recoveryBucket, setRecoveryBucket] = useState('');
  const [actionError, setActionError] = useState('');
  const query = useQuery({
    queryKey: ['superadmin', 'backups'],
    queryFn: api.getBackupOverview,
    enabled: session?.isSuperAdmin === true,
    refetchInterval: ({ state }) => {
      const run = state.data?.latestRun;
      const waiting = Date.now() < requestedAt + 90_000 && (!run || Date.parse(run.createdAt) < requestedAt - 5000);
      const restore = state.data?.latestRestoreRun;
      const waitingRestore = Date.now() < restoreRequestedAt + 90_000 && (!restore || Date.parse(restore.createdAt) < restoreRequestedAt - 5000);
      return state.data?.backupRunning || waiting || state.data?.restoreRunning || waitingRestore ? 12_000 : false;
    },
  });
  const data = query.data;
  const run = data?.latestRun;
  const restoreRun = data?.latestRestoreRun;
  const pendingDispatch = Date.now() < requestedAt + 90_000 && (!run || Date.parse(run.createdAt) < requestedAt - 5000);
  const pendingRestore = Date.now() < restoreRequestedAt + 90_000 && (!restoreRun || Date.parse(restoreRun.createdAt) < restoreRequestedAt - 5000);
  const start = useMutation({
    mutationFn: api.startBackup,
    onMutate: () => setError(''),
    onSuccess: () => {
      setRequestedAt(Date.now());
      showToast('Backup queued.');
      void query.refetch();
    },
    onError: (cause) => {
      setError(cause instanceof Error ? cause.message : 'Could not start the backup.');
      void query.refetch();
    },
  });
  const operate = useMutation({
    mutationFn: async (selected: NonNullable<typeof selection>) => {
      if (selected.action === 'delete') await api.deleteBackup(selected.snapshot.id, confirmation);
      else await api.restoreBackupPreview(selected.snapshot.id, {
        confirmation, database: recoveryDatabase.trim(), bucket: recoveryBucket.trim(),
      });
      return selected.action;
    },
    onMutate: () => setActionError(''),
    onSuccess: (action) => {
      if (action === 'restore') setRestoreRequestedAt(Date.now());
      setSelection(null);
      showToast(action === 'delete' ? 'Backup snapshot deleted.' : 'Restore preview queued.');
      void query.refetch();
    },
    onError: (cause) => {
      setActionError(cause instanceof Error ? cause.message : 'Could not complete the backup action.');
      void query.refetch();
    },
  });
  function selectAction(snapshot: BackupSnapshot, action: 'delete' | 'restore') {
    setConfirmation('');
    setRecoveryDatabase('');
    setRecoveryBucket('');
    setActionError('');
    setSelection({ snapshot, action });
  }
  if (!session?.isSuperAdmin) return <Navigate to="/admin" replace />;
  const latest = data?.snapshots[0];
  const overdue = latest && Date.now() - Date.parse(latest.completedAt) > 26 * 60 * 60 * 1000;
  const nextRunNote = data?.workflowAccess === 'not-configured' ? 'Manual backup is currently available in GitHub Actions.'
    : data?.workflowAccess === 'unavailable' ? 'Workflow status is unavailable right now.' : null;
  const deleting = selection?.action === 'delete';
  const requiredPhrase = deleting ? DELETE_BACKUP_CONFIRMATION : RESTORE_BACKUP_CONFIRMATION;
  const targetsValid = RECOVERY_RESOURCE_PATTERN.test(recoveryDatabase.trim()) && RECOVERY_RESOURCE_PATTERN.test(recoveryBucket.trim());

  return (
    <AppShell title="Backups" showBack backTo="/admin" headerRight={
      <Button type="button" size="sm" variant="outline" aria-label="Refresh backups" title="Refresh backups"
        className="w-10 gap-0 px-0" loading={query.isFetching} onClick={() => void query.refetch()}
        leftIcon={<RefreshCw aria-hidden="true" className="size-4" />} />
    }>
      <div className="space-y-4">
        {query.isPending && <LoadingSkeleton />}
        {query.isError && <ErrorBanner message="Could not load backup information." onRetry={() => void query.refetch()} />}
        {data && <>
          <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-semibold text-slate-900">Backup status</h2>
                <p className="mt-1 text-sm text-slate-600">Nightly at 2:00 AM IST.</p>
              </div>
              <Button type="button" size="sm" loading={start.isPending}
                disabled={data.workflowAccess !== 'ready' || data.backupRunning || pendingDispatch}
                leftIcon={<CloudUpload aria-hidden="true" className="size-4" />} onClick={() => start.mutate()}>
                Backup Now
              </Button>
            </div>
            <div className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <p className="text-xs font-medium text-slate-600">Last successful backup</p>
                <p className="mt-1 font-semibold text-slate-900">{latest ? formatISTDateTimeDMY(latest.completedAt)
                  : data.historyAvailable ? 'No completed backup found' : 'History unavailable'}</p>
                {overdue && <p className="mt-1 text-xs font-medium text-rose-700">No completed backup in the last 26 hours.</p>}
              </div>
              <div>
                <p className="text-xs font-medium text-slate-600">Latest run</p>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  {pendingDispatch ? <Badge tone="amber">Queued</Badge> : run ? <RunStatus run={run} /> : <span>—</span>}
                  {run && !pendingDispatch && <span className="text-xs text-slate-600">{formatISTDateTimeDMY(run.createdAt)}</span>}
                </div>
              </div>
            </div>
            {nextRunNote && <p className="text-sm text-slate-600">{nextRunNote}</p>}
            {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
            <a href={run && !pendingDispatch ? `https://github.com/divith365/theresa/actions/runs/${run.id}` : BACKUP_WORKFLOW_URL}
              target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-teal-700 underline">
              {run && !pendingDispatch ? 'View run in GitHub' : 'Open GitHub Actions'} <ExternalLink aria-hidden="true" className="size-3.5" />
            </a>
          </section>
          {(restoreRun || pendingRestore) && <section className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-4">
            <div className="flex items-center gap-2">
              <h2 className="font-semibold text-slate-900">Restore preview</h2>
              {pendingRestore ? <Badge tone="amber">Queued</Badge> : restoreRun && <RunStatus run={restoreRun} />}
            </div>
            <a href={restoreRun && !pendingRestore ? `https://github.com/divith365/theresa/actions/runs/${restoreRun.id}` : RESTORE_WORKFLOW_URL}
              target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-teal-700 underline">
              View in GitHub <ExternalLink aria-hidden="true" className="size-3.5" />
            </a>
          </section>}
          <section className="space-y-2">
            <h2 className="font-semibold text-slate-900">Backup history</h2>
            {data.snapshots.length === 0
              ? <p className="text-sm text-slate-600">{data.historyAvailable ? 'No completed backups yet.' : 'Could not load the backup history.'}</p>
              : <ul className="divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white">
                {data.snapshots.map((snapshot) => <li key={snapshot.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{formatISTDateTimeDMY(snapshot.completedAt)}</p>
                    <p className="break-all text-xs text-slate-600">{snapshot.id}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-xs text-slate-600">
                      {snapshot.databaseBytes !== null ? `D1 · ${formatSize(snapshot.databaseBytes)}` : 'D1 snapshot'}
                      {snapshot.attachmentCount !== null && ` · ${snapshot.attachmentCount} attachments`}
                    </p>
                    <Button type="button" size="sm" variant="outline"
                      disabled={data.workflowAccess !== 'ready' || data.restoreRunning || pendingRestore || snapshot.databaseBytes === null}
                      leftIcon={<RotateCcw aria-hidden="true" className="size-3.5" />}
                      onClick={() => selectAction(snapshot, 'restore')}>Restore Preview</Button>
                    <Button type="button" size="sm" variant="outline" aria-label={`Delete backup ${snapshot.id}`}
                      title="Delete backup" disabled={data.restoreRunning || pendingRestore}
                      leftIcon={<Trash2 aria-hidden="true" className="size-3.5 text-rose-700" />}
                      onClick={() => selectAction(snapshot, 'delete')}>Delete</Button>
                  </div>
                </li>)}
              </ul>}
          </section>
        </>}
      </div>
      <Modal open={Boolean(selection)} onClose={() => { if (!operate.isPending) setSelection(null); }}
        title={deleting ? 'Delete backup' : 'Restore preview'} subtitle={selection?.snapshot.id}>
        {selection && <form className="space-y-3" onSubmit={(event) => {
          event.preventDefault();
          if (confirmation === requiredPhrase && (deleting || targetsValid) && !operate.isPending) operate.mutate(selection);
        }}>
          <p className="text-sm text-slate-700">{deleting
            ? 'This permanently removes the selected snapshot. Attachment copies shared by other backups stay in storage.'
            : 'Restore this backup into a new, empty D1 database and R2 bucket. Both recovery names must start with theresa-restore-.'}</p>
          {!deleting && <>
            <Input label="Recovery D1 database" value={recoveryDatabase} onChange={(event) => setRecoveryDatabase(event.target.value)}
              placeholder="theresa-restore-drill" autoCapitalize="none" spellCheck={false} required />
            <Input label="Recovery R2 bucket" value={recoveryBucket} onChange={(event) => setRecoveryBucket(event.target.value)}
              placeholder="theresa-restore-drill" autoCapitalize="none" spellCheck={false} required />
          </>}
          <Input label={`Type ${requiredPhrase}`} value={confirmation} onChange={(event) => setConfirmation(event.target.value)}
            autoComplete="off" spellCheck={false} required />
          {actionError && <p role="alert" className="text-sm text-rose-700">{actionError}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={operate.isPending} onClick={() => setSelection(null)}>Cancel</Button>
            <Button type="submit" variant={deleting ? 'danger' : 'primary'} loading={operate.isPending}
              disabled={confirmation !== requiredPhrase || (!deleting && !targetsValid)}>
              {deleting ? 'Delete Backup' : 'Restore Preview'}
            </Button>
          </div>
        </form>}
      </Modal>
    </AppShell>
  );
}
