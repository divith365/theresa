import { json } from './helpers';
import { handleAdminRoutes } from './routes/admin';
import { handleAccountRoutes } from './routes/accounts';
import { handleAttendanceRoutes } from './routes/attendance';
import { handleAuthRoutes } from './routes/auth';
import { handleBackupRoutes } from './routes/backups';
import { handleFeeRoutes } from './routes/fees';
import { handleLeaveRoutes } from './routes/leaves';
import { handleMarksRoutes } from './routes/marks';
import { handleMeRoutes } from './routes/me';
import { handleNoticeRoutes } from './routes/notices';
import { handleProfilePhotos } from './routes/profilePhotos';
import { handlePushRoutes } from './routes/push';
import { handleScheduledGreetingRoutes } from './routes/scheduledGreetings';
import { handleStudentRoutes } from './routes/students';
import { ensureSeeded } from './seed';
import { type Env, HttpError, type WaitUntilContext } from './types';
import { PRODUCTION_RESTORE_LOCK_KEY } from '../shared/backups';

// The lock lives outside D1 so replacing D1 cannot reopen the portal early.
// Each restore waits longer than this cache and drains in-flight requests.
let restoreCheck: { bucket: R2Bucket; until: number; pending: Promise<boolean> } | undefined;
function isProductionRestoreLocked(bucket: R2Bucket) {
  if (restoreCheck?.bucket !== bucket || restoreCheck.until <= Date.now()) {
    restoreCheck = { bucket, until: Date.now() + 2000, pending: bucket.head(PRODUCTION_RESTORE_LOCK_KEY).then(Boolean) };
  }
  return restoreCheck.pending;
}

export async function handleApiRequest(
  request: Request,
  env: Env,
  ctx: WaitUntilContext
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const started = performance.now();
  let startupMs = 0;

  const timed = (response: Response) => {
    const duration = performance.now() - started;
    const headers = new Headers(response.headers);
    headers.append(
      'Server-Timing',
      `worker;dur=${duration.toFixed(1)}, startup;dur=${startupMs.toFixed(1)}`
    );
    if (duration >= 1000) {
      console.info(
        JSON.stringify({
          event: 'slow_api_request',
          method: request.method,
          status: response.status,
          durationMs: Math.round(duration),
          startupMs: Math.round(startupMs),
          rayId: request.headers.get('CF-Ray'),
        })
      );
    }
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };

  try {
    if (env.BACKUPS && await isProductionRestoreLocked(env.BACKUPS).catch(() => true)) {
      return timed(json({ error: 'The portal is temporarily unavailable for backup maintenance. Please try again shortly.' },
        503, { 'Cache-Control': 'no-store', 'Retry-After': '30' }));
    }
    try {
      await ensureSeeded(env);
    } finally {
      startupMs = performance.now() - started;
    }

    const res =
      (await handleAuthRoutes(path, request.method, request, env)) ??
      (await handleBackupRoutes(path, request.method, request, env)) ??
      (await handleAccountRoutes(path, request.method, request, env)) ??
      (await handleScheduledGreetingRoutes(path, request.method, request, env)) ??
      (await handleAdminRoutes(path, request.method, request, env)) ??
      (await handleStudentRoutes(path, request.method, request, env)) ??
      (await handleMarksRoutes(path, request.method, request, env)) ??
      (await handleProfilePhotos(path, request.method, request, env)) ??
      (await handleMeRoutes(path, request.method, request, env)) ??
      (await handleNoticeRoutes(path, request.method, request, env, ctx)) ??
      (await handlePushRoutes(path, request.method, request, env)) ??
      (await handleLeaveRoutes(path, request.method, request, env)) ??
      (await handleAttendanceRoutes(path, request.method, request, env)) ??
      (await handleFeeRoutes(path, request.method, request, env, ctx));

    return timed(res ?? json({ error: 'API endpoint not found.' }, 404));
  } catch (err) {
    if (err instanceof HttpError) {
      return timed(
        json(
          {
            error: err.message,
            code: err.code,
            details: err.details,
          },
          err.status
        )
      );
    }
    console.error('Worker unhandled error:', err);
    return timed(json({ error: 'Internal server error.' }, 500));
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/api/')) {
      return handleApiRequest(request, env, ctx);
    }
    return env.ASSETS ? env.ASSETS.fetch(request) : json({ error: 'Not found.' }, 404);
  },
} satisfies ExportedHandler<Env>;
