import { greetingDateInIST, parseScheduledGreeting, type DashboardGreeting, type ScheduledGreeting } from '../../shared/scheduledGreetings';
import { json, readJson, requireAuth } from '../helpers';
import { HttpError, uid, type Env } from '../types';

const adminPath = '/api/v1/admin/scheduled-greetings';
const dashboardPath = '/api/v1/me/scheduled-greetings';
const noStore = { 'Cache-Control': 'no-store' };
const fields = 'id, message, audience, starts_on AS startsOn, ends_on AS endsOn, animate';
type GreetingRow = Omit<ScheduledGreeting, 'animate'> & { animate: number };

export async function handleScheduledGreetingRoutes(path: string, method: string, request: Request, env: Env) {
  if (path === dashboardPath && method === 'GET') {
    const actor = await requireAuth(request, env, ['STUDENT', 'TEACHER']);
    const today = greetingDateInIST();
    const { results } = await env.DB.prepare(`SELECT id, message, animate FROM scheduled_greetings
      WHERE starts_on <= ? AND ends_on >= ? AND audience IN (?, 'BOTH')
      ORDER BY starts_on DESC, created_at DESC, id`).bind(today, today, actor.userType)
      .all<Pick<GreetingRow, 'id' | 'message' | 'animate'>>();
    return json(results.map((row): DashboardGreeting => ({ ...row, animate: row.animate === 1 })), 200, noStore);
  }

  const id = path.match(/^\/api\/v1\/admin\/scheduled-greetings\/([\w-]+)$/)?.[1];
  if (path !== adminPath && !id) return null;
  await requireAuth(request, env, ['ADMIN']);

  if (path === adminPath && method === 'GET') {
    const { results } = await env.DB.prepare(`SELECT ${fields} FROM scheduled_greetings
      ORDER BY starts_on DESC, created_at DESC, id`).all<GreetingRow>();
    return json(results.map((row): ScheduledGreeting => ({ ...row, animate: row.animate === 1 })), 200, noStore);
  }
  if (id && method === 'DELETE') {
    const result = await env.DB.prepare('DELETE FROM scheduled_greetings WHERE id = ?').bind(id).run();
    if (!result.meta.changes) throw new HttpError(404, 'Greeting not found.');
    return json({ deleted: true });
  }
  if (!(path === adminPath && method === 'POST') && !(id && method === 'PUT')) return null;

  const parsed = parseScheduledGreeting(await readJson<unknown>(request));
  if ('error' in parsed) throw new HttpError(400, parsed.error);
  const greeting = parsed.greeting;
  const values = [greeting.message, greeting.audience, greeting.startsOn, greeting.endsOn, Number(greeting.animate)];
  if (id) {
    const result = await env.DB.prepare(`UPDATE scheduled_greetings SET message = ?, audience = ?, starts_on = ?, ends_on = ?, animate = ?
      WHERE id = ?`).bind(...values, id).run();
    if (!result.meta.changes) throw new HttpError(404, 'Greeting not found.');
    return json({ id, ...greeting });
  }
  const newId = uid('greet');
  await env.DB.prepare(`INSERT INTO scheduled_greetings (id, message, audience, starts_on, ends_on, animate, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(newId, ...values, new Date().toISOString()).run();
  return json({ id: newId, ...greeting }, 201);
}
