import { json } from './helpers';
import { handleAdminRoutes } from './routes/admin';
import { handleAccountRoutes } from './routes/accounts';
import { handleAttendanceRoutes } from './routes/attendance';
import { handleAuthRoutes } from './routes/auth';
import { handleFeeRoutes } from './routes/fees';
import { handleLeaveRoutes } from './routes/leaves';
import { handleMarksRoutes } from './routes/marks';
import { handleMeRoutes } from './routes/me';
import { handleNoticeRoutes } from './routes/notices';
import { handlePushRoutes } from './routes/push';
import { handleStudentRoutes } from './routes/students';
import { ensureSeeded } from './seed';
import { type Env, HttpError } from './types';

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path.startsWith('/api/')) {
      try {
        await ensureSeeded(env);

        const res =
          (await handleAuthRoutes(path, request.method, request, env)) ??
          (await handleAccountRoutes(path, request.method, request, env)) ??
          (await handleAdminRoutes(path, request.method, request, env)) ??
          (await handleStudentRoutes(path, request.method, request, env)) ??
          (await handleMarksRoutes(path, request.method, request, env)) ??
          (await handleMeRoutes(path, request.method, request, env)) ??
          (await handleNoticeRoutes(path, request.method, request, env, ctx)) ??
          (await handlePushRoutes(path, request.method, request, env)) ??
          (await handleLeaveRoutes(path, request.method, request, env)) ??
          (await handleAttendanceRoutes(path, request.method, request, env)) ??
          (await handleFeeRoutes(path, request.method, request, env, ctx));

        if (res) return res;
        return json({ error: 'API endpoint not found.' }, 404);
      } catch (err) {
        if (err instanceof HttpError) {
          return json(
            {
              error: err.message,
              code: err.code,
              details: err.details,
            },
            err.status
          );
        }
        console.error('Worker unhandled error:', err);
        return json({ error: 'Internal server error.' }, 500);
      }
    }

    // Serve static SPA assets
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
