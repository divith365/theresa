import type { BackupOverview, BackupRun, BackupSnapshot } from '../../shared/backups';
import { BACKUP_ID_PATTERN, DELETE_BACKUP_CONFIRMATION, RECOVERY_RESOURCE_PATTERN, RESTORE_BACKUP_CONFIRMATION } from '../../shared/backups';
import { json, readJson, recordAdminAction, requireAuth } from '../helpers';
import { type Env, HttpError } from '../types';

const apiRoot = 'https://api.github.com/repos/divith365/theresa/actions/workflows';
const backupWorkflow = '/theresa-backup.yml';
const restoreWorkflow = '/theresa-restore-preview.yml';
const responseHeaders = { 'Cache-Control': 'no-store' };
const manifestKey = /^snapshots\/(\d{8}T\d{6}Z-[0-9a-f]{8})\/manifest\.json$/;
const requestSetting = 'superadmin_backup_last_dispatch';

interface GitHubRun {
  id: number;
  display_title: string;
  created_at: string;
  status: string;
  conclusion: string | null;
}

function workflowRequest(token: string, path: string, init?: RequestInit) {
  return fetch(apiRoot + path, {
    ...init,
    signal: AbortSignal.timeout(4500),
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'Theresa-backups',
    },
  });
}

async function getRuns(token: string, workflow = backupWorkflow) {
  const response = await workflowRequest(token, workflow + '/runs?branch=main&per_page=20');
  if (!response.ok) throw new Error('Workflow runs unavailable.');
  const { workflow_runs } = await response.json<{ workflow_runs: GitHubRun[] }>();
  if (!Array.isArray(workflow_runs)) throw new Error('Workflow response was incomplete.');
  return workflow_runs.filter((run) => !run.display_title?.startsWith('Backup health check'));
}

async function getSnapshots(bucket: R2Bucket): Promise<BackupSnapshot[]> {
  const entries = new Map<string, R2Object>();
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: 'snapshots/', include: ['customMetadata'], cursor });
    for (const object of page.objects) entries.set(object.key, object);
    cursor = page.truncated ? page.cursor : undefined;
    if (entries.size > 4000) throw new Error('The backup history is too large to list.');
  } while (cursor);

  return [...entries.values()].flatMap((object) => {
    const match = manifestKey.exec(object.key);
    if (!match) return [];
    const count = object.customMetadata?.['attachment-count'];
    return [{
      id: match[1],
      completedAt: object.uploaded.toISOString(),
      databaseBytes: entries.get(`snapshots/${match[1]}/database.sql.gz`)?.size ?? null,
      attachmentCount: count !== undefined && /^\d+$/.test(count) ? Number(count) : null,
    }];
  }).sort((a, b) => b.completedAt.localeCompare(a.completedAt)).slice(0, 30);
}

function asBackupRun(run: GitHubRun | undefined): BackupRun | null {
  return run ? { id: run.id, createdAt: run.created_at, status: run.status, conclusion: run.conclusion } : null;
}

async function reserveWorkflowRequest(env: Env, actorId: string, setting: string) {
  // GitHub may not list a dispatched run immediately. Reserve one request
  // across Super Admin sessions before calling GitHub.
  const now = new Date();
  const cutoff = new Date(now.getTime() - 90_000).toISOString();
  const reserved = await env.DB.prepare(`INSERT INTO app_settings (key, value, updated_at, updated_by)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by
    WHERE app_settings.value < ?`).bind(setting, now.toISOString(), now.toISOString(), actorId, cutoff).run();
  if (reserved.meta.changes !== 1) throw new HttpError(409, 'A request was made recently. Refresh its status in a minute.');
}

export async function handleBackupRoutes(path: string, method: string, request: Request, env: Env) {
  const backupAction = path.match(/^\/api\/v1\/superadmin\/backups\/([^/]+)\/(delete|restore-preview)$/);
  if (path !== '/api/v1/superadmin/backups' && !backupAction) return null;
  if (method !== 'POST' && (backupAction || method !== 'GET')) return null;
  const actor = await requireAuth(request, env, ['ADMIN']);
  if (!actor.isSuperAdmin) throw new HttpError(403, 'Super Admin access required.');
  const token = env.BACKUP_GITHUB_TOKEN;

  if (method === 'GET') {
    const [history, workflows, restoreWorkflows] = await Promise.allSettled([
      env.BACKUPS ? getSnapshots(env.BACKUPS) : Promise.reject(new Error('Backup storage is unavailable.')),
      token ? getRuns(token) : Promise.resolve([]),
      token ? getRuns(token, restoreWorkflow) : Promise.resolve([]),
    ]);
    const runs = workflows.status === 'fulfilled' ? workflows.value : [];
    const active = runs.find((run) => run.status !== 'completed');
    const restores = restoreWorkflows.status === 'fulfilled' ? restoreWorkflows.value : [];
    const activeRestore = restores.find((run) => run.status !== 'completed');
    return json({
      historyAvailable: history.status === 'fulfilled',
      workflowAccess: !token ? 'not-configured' : workflows.status === 'fulfilled' ? 'ready' : 'unavailable',
      latestRun: asBackupRun(active ?? runs[0]),
      backupRunning: Boolean(active),
      latestRestoreRun: asBackupRun(activeRestore ?? restores[0]),
      restoreRunning: Boolean(activeRestore),
      snapshots: history.status === 'fulfilled' ? history.value : [],
    } satisfies BackupOverview, 200, responseHeaders);
  }

  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) throw new HttpError(403, 'Invalid request origin.');
  if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) {
    throw new HttpError(415, 'A JSON request is required.');
  }
  const body = await readJson<{ confirmation?: unknown; database?: unknown; bucket?: unknown } | null>(request);
  if (backupAction) {
    const [, id, action] = backupAction;
    if (!BACKUP_ID_PATTERN.test(id)) throw new HttpError(400, 'Choose a valid backup.');
    const deleting = action === 'delete';
    const confirmation = deleting ? DELETE_BACKUP_CONFIRMATION : RESTORE_BACKUP_CONFIRMATION;
    if (body?.confirmation !== confirmation) throw new HttpError(400, `Type ${confirmation} to continue.`);
    const storage = env.BACKUPS;
    if (!storage) throw new HttpError(503, 'Backup storage is unavailable.');
    const prefix = `snapshots/${id}/`;
    if (!await storage.head(prefix + 'manifest.json')) throw new HttpError(404, 'That completed backup was not found.');

    if (deleting) {
      if (token) {
        let restores: GitHubRun[];
        try {
          restores = await getRuns(token, restoreWorkflow);
        } catch {
          throw new HttpError(502, 'Could not check for an active restore. Try deleting again shortly.');
        }
        if (restores.some((run) => run.status !== 'completed' && run.display_title === `Restore preview ${id}`)) {
          throw new HttpError(409, 'Wait for this backup’s restore preview to finish before deleting it.');
        }
      }
      await recordAdminAction(env.DB, actor.id, 'BACKUP_DELETE_REQUESTED', null, id);
      // Hide the completion marker before removing the dump. Shared objects
      // remain available for every other snapshot that references them.
      await storage.delete(prefix + 'manifest.json');
      await storage.delete(prefix + 'database.sql.gz');
      await recordAdminAction(env.DB, actor.id, 'BACKUP_DELETED', null, id).catch(() => {});
      return json({ deleted: true }, 200, responseHeaders);
    }

    const database = body?.database;
    const bucket = body?.bucket;
    if (typeof database !== 'string' || typeof bucket !== 'string' ||
        !RECOVERY_RESOURCE_PATTERN.test(database) || !RECOVERY_RESOURCE_PATTERN.test(bucket)) {
      throw new HttpError(400, 'Enter recovery database and bucket names that start with theresa-restore-.');
    }
    if (!token) throw new HttpError(503, 'Restore Preview is not configured in this environment.');
    if (!await storage.head(prefix + 'database.sql.gz')) throw new HttpError(409, 'This backup is missing its database snapshot.');
    let restores: GitHubRun[];
    try {
      restores = await getRuns(token, restoreWorkflow);
    } catch {
      throw new HttpError(502, 'Could not check the restore workflow. Try again shortly.');
    }
    if (restores.some((run) => run.status !== 'completed')) throw new HttpError(409, 'A restore preview is already queued or running.');
    await reserveWorkflowRequest(env, actor.id, 'superadmin_restore_last_dispatch');
    try {
      const dispatched = await workflowRequest(token, restoreWorkflow + '/dispatches', {
        method: 'POST',
        body: JSON.stringify({ ref: 'main', inputs: { backup_id: id, database, bucket, confirmation } }),
      });
      if (!dispatched.ok) throw new Error('Restore dispatch rejected.');
    } catch {
      throw new HttpError(502, 'GitHub did not confirm the restore request. Check the workflow before trying again.');
    }
    await recordAdminAction(env.DB, actor.id, 'BACKUP_RESTORE_PREVIEW_REQUESTED', null, id, { database, bucket }).catch(() => {});
    return json({ queued: true }, 202, responseHeaders);
  }

  if (!token) throw new HttpError(503, 'Backup Now is not configured in this environment.');
  let runs: GitHubRun[];
  try {
    runs = await getRuns(token);
  } catch {
    throw new HttpError(502, 'Could not check the backup workflow. Try again shortly.');
  }
  if (runs.some((run) => run.status !== 'completed')) throw new HttpError(409, 'A backup is already queued or running.');

  await reserveWorkflowRequest(env, actor.id, requestSetting);

  try {
    const dispatched = await workflowRequest(token, backupWorkflow + '/dispatches', { method: 'POST', body: JSON.stringify({ ref: 'main' }) });
    if (!dispatched.ok) throw new Error('Workflow dispatch rejected.');
  } catch {
    throw new HttpError(502, 'GitHub did not confirm the backup request. Check the workflow before trying again.');
  }
  await recordAdminAction(env.DB, actor.id, 'BACKUP_REQUESTED', null, 'Theresa nightly backup').catch(() => {});
  return json({ queued: true }, 202, responseHeaders);
}
