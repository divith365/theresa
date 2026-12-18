import type { RosterUpdatePreview, RosterUpdateRow } from '../../shared/studentBulkUpdate';
import { TEACHER_UPDATE_COLUMNS, type TeacherUpdateValues } from '../../shared/teacherBulkUpdate';
import { parseUploadedSpreadsheet } from '../excel';
import { isValidIndianPhone, json, normalizeIndianPhone, readJson, requireAuth } from '../helpers';
import { type Env, HttpError, uid } from '../types';

type Change = RosterUpdateRow<TeacherUpdateValues> & { id: string };
const previewFilter = "id = ? AND kind = 'TEACHERS' AND created_by = ? AND expires_at > ? AND json_extract(payload, '$.workflow') = 'UPDATE'";
const candidates = `WITH changes AS (
  SELECT json_extract(value, '$.id') AS id,
         json_extract(value, '$.before.name') AS old_name,
         json_extract(value, '$.before.phone') AS old_phone,
         json_extract(value, '$.before.qualification') AS old_qualification,
         json_extract(value, '$.after.name') AS name,
         json_extract(value, '$.after.phone') AS phone,
         json_extract(value, '$.after.qualification') AS qualification
  FROM json_each(?)
)`;

export async function handleTeacherBulkUpdate(path: string, method: string, request: Request, env: Env) {
  if (method !== 'POST') return null;
  const actor = await requireAuth(request, env, ['ADMIN']);
  const db = env.DB;
  const now = new Date().toISOString();
  if (path === '/api/v1/teachers/bulk-update/preview') {
    const file = (await request.formData()).get('file');
    if (!(file instanceof File)) throw new HttpError(400, 'Choose an Excel file from Teachers → Export.');
    const { rows, headers } = await parseUploadedSpreadsheet(file);
    if (!TEACHER_UPDATE_COLUMNS.every((column) => headers.includes(column.toLowerCase()))) {
      throw new HttpError(400, 'Download a fresh file from Teachers → Export and fill in the New columns.');
    }
    const edited = rows.filter(({ values }) => values['new name'] || values['new phone'] || values['new qualification']);
    const ids = edited.map(({ values }) => values['teacher id']);
    const phones = edited.map(({ values }) => normalizeIndianPhone(values['new phone'] ?? ''));
    const [roster, usedPhones] = await db.batch<TeacherUpdateValues & { id: string }>([
      db.prepare(`SELECT t.id, t.name, t.qualification, u.phone
        FROM teachers t JOIN users u ON u.id = t.user_id AND u.is_active = 1
        WHERE t.id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)),
      db.prepare('SELECT phone FROM users WHERE phone IN (SELECT value FROM json_each(?))').bind(JSON.stringify(phones)),
    ]);
    const teachers = new Map(roster.results.map((teacher) => [teacher.id, teacher]));
    const occupiedPhones = new Set(usedPhones.results.map(({ phone }) => phone));
    const seenIds = new Set<string>();
    const changes: Change[] = [];
    const errors: RosterUpdatePreview<TeacherUpdateValues>['errors'] = [];
    for (const { rowNumber, values } of edited) {
      const id = values['teacher id'];
      const teacher = teachers.get(id);
      if (!teacher || seenIds.has(id)) {
        errors.push({ rowNumber, message: 'Teacher ID is missing, repeated, or no longer belongs to an active teacher.' });
        continue;
      }
      seenIds.add(id);
      const newName = values['new name'];
      const newPhone = values['new phone'];
      const newQualification = values['new qualification'];
      const before = { name: teacher.name, phone: teacher.phone, qualification: teacher.qualification };
      const after = {
        name: newName || before.name,
        phone: newPhone ? normalizeIndianPhone(newPhone) : before.phone,
        qualification: newQualification ? (newQualification.toUpperCase() === 'CLEAR' ? null : newQualification) : before.qualification,
      };
      if ((newName && values.name !== before.name) ||
          (newPhone && normalizeIndianPhone(values.phone ?? '') !== before.phone) ||
          (newQualification && (values.qualification || null) !== before.qualification)) {
        errors.push({ rowNumber, message: 'This teacher has changed since export. Download a fresh export and reapply the edit.' });
        continue;
      }
      if (newName && newName.length > 100) {
        errors.push({ rowNumber, message: 'Name must be 100 characters or fewer.' });
        continue;
      }
      if (newQualification && newQualification.length > 160) {
        errors.push({ rowNumber, message: 'Qualification must be 160 characters or fewer.' });
        continue;
      }
      if (newPhone && (newPhone.replace(/\D/g, '').length !== 10 || !isValidIndianPhone(after.phone))) {
        errors.push({ rowNumber, message: 'Enter a valid 10-digit mobile number.' });
        continue;
      }
      const phoneChanged = after.phone !== before.phone;
      if (phoneChanged && occupiedPhones.has(after.phone)) {
        errors.push({ rowNumber, message: 'The new mobile number is already in use.' });
        continue;
      }
      if (phoneChanged) occupiedPhones.add(after.phone);
      if (before.name !== after.name || phoneChanged || before.qualification !== after.qualification) {
        changes.push({ id, rowNumber, name: before.name, before, after });
      }
    }
    let previewId: string | null = null;
    if (changes.length && !errors.length) {
      previewId = uid('prev-teacher-update');
      const expiry = new Date(Date.now() + 30 * 60 * 1000).toISOString();
      await db.batch([
        db.prepare('DELETE FROM bulk_previews WHERE expires_at < ?').bind(now),
        db.prepare("INSERT INTO bulk_previews (id, kind, created_by, payload, expires_at) VALUES (?, 'TEACHERS', ?, ?, ?)")
          .bind(previewId, actor.id, JSON.stringify({ workflow: 'UPDATE', changes }), expiry),
      ]);
    }
    return json({ previewId, changes, errors } satisfies RosterUpdatePreview<TeacherUpdateValues>);
  }

  if (path !== '/api/v1/teachers/bulk-update/confirm') return null;
  const { previewId } = await readJson<{ previewId?: string }>(request);
  if (typeof previewId !== 'string') throw new HttpError(400, 'Preview the update first.');
  const claim = [previewId, actor.id, now];
  const stored = await db.prepare(`SELECT payload FROM bulk_previews WHERE ${previewFilter}`)
    .bind(...claim).first<{ payload: string }>();
  if (!stored) throw new HttpError(409, 'This preview expired or was already applied. Upload the export again.');
  const { changes } = JSON.parse(stored.payload) as { changes: Change[] };
  const payload = JSON.stringify(changes);
  try {
    await db.batch([
      // Check the preview and the roster inside the same transaction as the writes.
      db.prepare(`${candidates} SELECT CASE WHEN NOT EXISTS (
        SELECT 1 FROM bulk_previews WHERE ${previewFilter}
      ) OR EXISTS (
        SELECT 1 FROM changes c LEFT JOIN teachers t ON t.id = c.id LEFT JOIN users u ON u.id = t.user_id
        WHERE t.id IS NULL OR u.is_active IS NOT 1 OR t.name IS NOT c.old_name
          OR t.qualification IS NOT c.old_qualification OR u.phone IS NOT c.old_phone
          OR (c.phone != c.old_phone AND EXISTS (SELECT 1 FROM users WHERE phone = c.phone))
      ) THEN json('teacher bulk update conflict') ELSE NULL END AS checked`).bind(payload, ...claim),
      db.prepare(`${candidates} UPDATE users SET phone = c.phone
        FROM changes c JOIN teachers t ON t.id = c.id WHERE users.id = t.user_id AND c.phone != c.old_phone`).bind(payload),
      db.prepare(`${candidates} UPDATE teachers SET name = c.name, qualification = c.qualification, updated_at = ?
        FROM changes c WHERE teachers.id = c.id`).bind(payload, now),
      db.prepare('INSERT INTO admin_action_logs (id, admin_id, action, created_at, details) VALUES (?, ?, ?, ?, ?)')
        .bind(uid('aal'), actor.id, 'TEACHERS_BULK_UPDATED', now, JSON.stringify({
          count: changes.length, teacherIds: changes.map(({ id }) => id),
        })),
      db.prepare(`DELETE FROM bulk_previews WHERE ${previewFilter}`).bind(...claim),
    ]);
  } catch (error) {
    if (error instanceof Error && /malformed JSON|UNIQUE constraint failed/i.test(error.message)) {
      throw new HttpError(409, 'A teacher or mobile number changed after preview. Download a fresh export and preview the edits again.');
    }
    throw error;
  }
  return json({ updated: changes.length });
}
