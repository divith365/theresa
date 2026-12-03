import { json, readJson, requireAuth } from '../helpers';
import { assertNotificationsEnabledForRole, getAppModuleSettings } from '../settings';
import { type Env, HttpError, uid } from '../types';

export async function handlePushRoutes(
  path: string,
  method: string,
  request: Request,
  env: Env
): Promise<Response | null> {
  if (path === '/api/v1/push/public-key' && method === 'GET') {
    const user = await requireAuth(request, env);
    assertNotificationsEnabledForRole(await getAppModuleSettings(env.DB), user.userType);
    const publicKey = env.VAPID_PUBLIC_KEY?.trim() || '';
    if (!publicKey) {
      throw new HttpError(503, 'Push notifications are not configured on the server.');
    }
    return json({ publicKey });
  }

  if (path === '/api/v1/push/subscribe' && method === 'POST') {
    const user = await requireAuth(request, env);
    assertNotificationsEnabledForRole(await getAppModuleSettings(env.DB), user.userType);
    const body = await readJson<{
      endpoint?: string;
      keys?: { p256dh?: string; auth?: string };
    }>(request);

    const endpoint = (body.endpoint ?? '').trim();
    const p256dh = (body.keys?.p256dh ?? '').trim();
    const auth = (body.keys?.auth ?? '').trim();

    if (!endpoint || !endpoint.startsWith('https://')) {
      throw new HttpError(400, 'Valid HTTPS push subscription endpoint is required.');
    }
    if (!p256dh || !auth) {
      throw new HttpError(400, 'Push subscription encryption keys (p256dh, auth) are required.');
    }

    const ua = (request.headers.get('User-Agent') || '').slice(0, 200);
    const now = new Date().toISOString();

    await env.DB.prepare(
      `INSERT INTO push_subscriptions (
         id, user_id, endpoint, p256dh_key, auth_key, user_agent, created_at, last_success_at, is_active
       ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 1)
       ON CONFLICT(endpoint) DO UPDATE SET
         user_id = excluded.user_id,
         p256dh_key = excluded.p256dh_key,
         auth_key = excluded.auth_key,
         user_agent = excluded.user_agent,
         is_active = 1`
    )
      .bind(uid('psub'), user.id, endpoint, p256dh, auth, ua, now)
      .run();

    return json({ ok: true });
  }

  if (path === '/api/v1/push/unsubscribe' && method === 'POST') {
    const user = await requireAuth(request, env);
    const body = await readJson<{ endpoint?: string }>(request);
    const endpoint = (body.endpoint ?? '').trim();
    if (!endpoint) {
      throw new HttpError(400, 'Subscription endpoint is required.');
    }

    await env.DB.prepare(
      'UPDATE push_subscriptions SET is_active = 0 WHERE endpoint = ? AND user_id = ?'
    )
      .bind(endpoint, user.id)
      .run();

    return json({ ok: true });
  }

  return null;
}
