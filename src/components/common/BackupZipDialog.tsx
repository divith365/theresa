import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Download, ExternalLink } from 'lucide-react';
import type { BackupSnapshot } from '../../../shared/backups';
import { api } from '../../api/client';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { ErrorBanner, LoadingSkeleton } from '../ui/States';

export function BackupZipDialog({ snapshot, onClose }: { snapshot: BackupSnapshot; onClose: () => void }) {
  const [requestedAt, setRequestedAt] = useState(0);
  const status = useQuery({
    queryKey: ['superadmin', 'backup-zip', snapshot.id],
    queryFn: () => api.getBackupZipStatus(snapshot.id),
    refetchInterval: ({ state }) => {
      const { ready, run } = state.data ?? {};
      const awaitingRun = Date.now() - requestedAt < 90_000 && (!run || Date.parse(run.createdAt) < requestedAt - 5000);
      return ready ? false : awaitingRun || (run && run.status !== 'completed') ? 10_000 : false;
    },
  });
  const prepare = useMutation({
    mutationFn: () => api.prepareBackupZip(snapshot.id),
    onSuccess: () => {
      setRequestedAt(Date.now());
      void status.refetch();
    },
  });
  const run = status.data?.run;
  const preparing = !status.data?.ready && (
    (run && run.status !== 'completed') ||
    (Date.now() - requestedAt < 90_000 && (!run || Date.parse(run.createdAt) < requestedAt - 5000))
  );

  return (
    <Modal open onClose={onClose} title="Download Backup ZIP" subtitle={snapshot.id}>
      <div className="space-y-3 text-sm text-slate-700">
        <p>The ZIP contains the database snapshot, backup manifest, and the original payment proofs and notice attachments referenced by this backup.</p>
        {snapshot.attachmentCount !== null && <p>{snapshot.attachmentCount} R2 attachment{snapshot.attachmentCount === 1 ? '' : 's'} in this snapshot.</p>}
        <p>Save this unencrypted ZIP in a secure location outside Cloudflare.</p>
        {status.isPending && <LoadingSkeleton rows={1} />}
        {status.isError && <ErrorBanner message={status.error.message} onRetry={() => void status.refetch()} />}
        {prepare.isError && <ErrorBanner message={prepare.error.message} />}
        {preparing && <p role="status">Preparing the ZIP. You can close this window and return later.</p>}
        {!status.data?.ready && !preparing && run?.status === 'completed' && (
          <p role="status">The ZIP is unavailable. You can prepare it again.</p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {run && !status.data?.ready && (
            <a className="inline-flex items-center gap-1 font-medium text-teal-700 underline"
              href={`https://github.com/divith365/theresa/actions/runs/${run.id}`} target="_blank" rel="noreferrer">
              View run <ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
          )}
          {status.data?.ready ? (
            <a href={api.backupZipUrl(snapshot.id)} referrerPolicy="no-referrer"
              className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-teal-700 px-3 font-semibold text-white hover:bg-teal-800">
              <Download className="size-4" aria-hidden="true" /> Download ZIP
            </a>
          ) : status.data && !preparing ? (
            <Button type="button" size="sm" loading={prepare.isPending} onClick={() => prepare.mutate()}>Prepare ZIP</Button>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}
