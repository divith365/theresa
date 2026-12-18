import type { BackupOverview, BackupRun, BackupSnapshot } from '../../shared/backups';
import { json, readJson, recordAdminAction, requireAuth } from '../helpers';
import { type Env, HttpError } from '../types';

const apiRoot = 'https://api.github.com/repos/divith365/theresa/actions/workflows/theresa-backup.yml';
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

async function getRuns(token: string) {
  const response = await workflowRequest(token, '/runs?branch=main&per_page=20');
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

export async function handleBackupRoutes(path: string, method: string, request: Request, env: Env) {
  if (path !== '/api/v1/superadmin/backups' || (method !== 'GET' && method !== 'POST')) return null;
  const actor = await requireAuth(request, env, ['ADMIN']);
  if (!actor.isSuperAdmin) throw new HttpError(403, 'Super Admin access required.');
  const token = env.BACKUP_GITHUB_TOKEN;

  if (method === 'GET') {
    const [history, workflows] = await Promise.allSettled([
      env.BACKUPS ? getSnapshots(env.BACKUPS) : Promise.reject(new Error('Backup storage is unavailable.')),
      token ? getRuns(token) : Promise.resolve([]),
    ]);
    const runs = workflows.status === 'fulfilled' ? workflows.value : [];
    const active = runs.find((run) => run.status !== 'completed');
    return json({
      historyAvailable: history.status === 'fulfilled',
      workflowAccess: !token ? 'not-configured' : workflows.status === 'fulfilled' ? 'ready' : 'unavailable',
      latestRun: asBackupRun(active ?? runs[0]),
      backupRunning: Boolean(active),
      snapshots: history.status === 'fulfilled' ? history.value : [],
    } satisfies BackupOverview, 200, responseHeaders);
  }

  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) throw new HttpError(403, 'Invalid request origin.');
  if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) {
    throw new HttpError(415, 'A JSON request is required.');
  }
  await readJson<unknown>(request);
  if (!token) throw new HttpError(503, 'Backup Now is not configured in this environment.');
  let runs: GitHubRun[];
  try {
    runs = await getRuns(token);
  } catch {
    throw new HttpError(502, 'Could not check the backup workflow. Try again shortly.');
  }
  if (runs.some((run) => run.status !== 'completed')) throw new HttpError(409, 'A backup is already queued or running.');

  // GitHub does not always list a dispatched run immediately. Reserve one request
  // across Super Admin sessions before calling GitHub.
  const now = new Date();
  const cutoff = new Date(now.getTime() - 90_000).toISOString();
  const reserved = await env.DB.prepare(`INSERT INTO app_settings (key, value, updated_at, updated_by)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by
    WHERE app_settings.value < ?`).bind(requestSetting, now.toISOString(), now.toISOString(), actor.id, cutoff).run();
  if (reserved.meta.changes !== 1) throw new HttpError(409, 'A backup was requested recently. Refresh its status in a minute.');

  try {
    const dispatched = await workflowRequest(token, '/dispatches', { method: 'POST', body: JSON.stringify({ ref: 'main' }) });
    if (!dispatched.ok) throw new Error('Workflow dispatch rejected.');
  } catch {
    throw new HttpError(502, 'GitHub did not confirm the backup request. Check the workflow before trying again.');
  }
  await recordAdminAction(env.DB, actor.id, 'BACKUP_REQUESTED', null, 'Theresa nightly backup').catch(() => {});
  return json({ queued: true }, 202, responseHeaders);
}
