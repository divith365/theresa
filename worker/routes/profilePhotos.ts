import { detectFileSignature } from '../files';
import { json, readJson, requireAuth } from '../helpers';
import { type Env, HttpError } from '../types';

export async function handleProfilePhotos(path: string, method: string, request: Request, env: Env): Promise<Response | null> {
  const match = /^\/api\/v1\/profile-photos\/(student|teacher)\/([^/]+)$/.exec(path);
  if (!match || (method !== 'GET' && method !== 'PUT')) return null;

  const student = match[1] === 'student';
  const role = student ? 'STUDENT' : 'TEACHER';
  const actor = await requireAuth(request, env, ['ADMIN', role]);
  const id = decodeURIComponent(match[2]);
  const table = student ? 'students' : 'teachers';
  const storage = student ? 'student_photos' : 'teacher_photos';
  const foreignKey = student ? 'student_id' : 'teacher_id';
  const ownerFilter = "u.is_active = 1 AND (? = 'ADMIN' OR p.user_id = ?)";

  if (method === 'GET') {
    const photo = await env.DB.prepare(
      `SELECT f.content_type, f.data_base64 FROM ${storage} f
       JOIN ${table} p ON f.${foreignKey} = p.id JOIN users u ON u.id = p.user_id
       WHERE p.id = ? AND ${ownerFilter}`
    ).bind(id, actor.userType, actor.id).first<{ content_type: string; data_base64: string }>();
    if (!photo) throw new HttpError(404, 'Photo not found.');
    return new Response(Uint8Array.from(atob(photo.data_base64), (char) => char.charCodeAt(0)), {
      headers: { 'Content-Type': photo.content_type, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
    });
  }

  const maxPhotoBytes = 1024 * 1024;
  const { photo } = await readJson<{ photo?: unknown }>(request);
  const image = typeof photo === 'string'
    ? /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(photo)
    : null;
  if (!image || image[2].length > 4 * Math.ceil(maxPhotoBytes / 3)) {
    throw new HttpError(400, 'Choose a JPG, PNG, or WebP photo up to 1 MB after compression.');
  }
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(image[2]), (char) => char.charCodeAt(0));
  } catch {
    throw new HttpError(400, 'Invalid photo.');
  }
  if (detectFileSignature(bytes)?.contentType !== image[1] || bytes.length > maxPhotoBytes) {
    throw new HttpError(400, 'Invalid photo.');
  }

  const now = new Date().toISOString();
  // Keep the existing teacher photo URL so roster avatars use their usual cache behavior.
  const url = student
    ? `/api/v1/profile-photos/student/${encodeURIComponent(id)}?v=${crypto.randomUUID()}`
    : `/api/v1/photos/${encodeURIComponent(id)}?v=${crypto.randomUUID()}`;
  const [saved] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO ${storage} (${foreignKey}, content_type, data_base64, updated_at)
       SELECT p.id, ?, ?, ? FROM ${table} p JOIN users u ON u.id = p.user_id
       WHERE p.id = ? AND ${ownerFilter}
       ON CONFLICT(${foreignKey}) DO UPDATE SET content_type = excluded.content_type,
         data_base64 = excluded.data_base64, updated_at = excluded.updated_at`
    ).bind(image[1], image[2], now, id, actor.userType, actor.id),
    env.DB.prepare(
      `UPDATE ${table} SET photo_url = ?${student ? '' : ', updated_at = ?'}
       WHERE id IN (SELECT p.id FROM ${table} p JOIN users u ON u.id = p.user_id
                    WHERE p.id = ? AND ${ownerFilter})`
    ).bind(...(student ? [url, id, actor.userType, actor.id] : [url, now, id, actor.userType, actor.id])),
  ]);
  if (saved.meta.changes !== 1) throw new HttpError(404, 'Profile not found.');
  return json({ photoUrl: url });
}
