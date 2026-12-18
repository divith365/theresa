import { STUDENT_UPDATE_COLUMNS, type StudentUpdatePreview, type StudentUpdateRow } from '../../shared/studentBulkUpdate';
import { parseUploadedSpreadsheet } from '../excel';
import { isValidIndianPhone, json, normalizeIndianPhone, readJson, requireAuth } from '../helpers';
import { type Env, HttpError, uid } from '../types';

interface RosterRow {
  id: string;
  name: string;
  semester: number;
  roll: string;
  phone: string;
  parent: string | null;
}

interface StoredChange extends StudentUpdateRow {
  id: string;
  semester: number;
}

const previewFilter = "id = ? AND kind = 'STUDENTS' AND created_by = ? AND expires_at > ? AND json_extract(payload, '$.workflow') = 'UPDATE'";
const candidates = `WITH changes AS (
  SELECT json_extract(value, '$.id') AS id,
         json_extract(value, '$.semester') AS semester,
         json_extract(value, '$.before.roll') AS old_roll,
         json_extract(value, '$.before.phone') AS old_phone,
         json_extract(value, '$.before.parent') AS old_parent,
         json_extract(value, '$.after.roll') AS roll,
         json_extract(value, '$.after.phone') AS phone,
         json_extract(value, '$.after.parent') AS parent
  FROM json_each(?)
)`;

export async function handleStudentBulkUpdate(path: string, method: string, request: Request, env: Env) {
  if (method !== 'POST') return null;
  const actor = await requireAuth(request, env, ['ADMIN']);
  const db = env.DB;
  const now = new Date().toISOString();
  if (path === '/api/v1/students/bulk-update/preview') {
    const file = (await request.formData()).get('file');
    if (!(file instanceof File)) throw new HttpError(400, 'Choose an Excel file from Students → Export.');
    const { rows, headers } = await parseUploadedSpreadsheet(file);
    if (!STUDENT_UPDATE_COLUMNS.every((column) => headers.includes(column.toLowerCase()))) {
      throw new HttpError(400, 'Download a fresh file from Students → Export. Keep the existing columns and fill in the New columns.');
    }

    const edited = rows.filter(({ values }) => values['new roll number'] || values['new student phone'] || values['new parent phone']);
    const ids = edited.map(({ values }) => values['student id']);
    const rolls = edited.map(({ values }) => values['new roll number']?.toLowerCase());
    const phones = edited.map(({ values }) => normalizeIndianPhone(values['new student phone'] ?? ''));
    const [roster, usedPhones] = await db.batch<RosterRow>([
      db.prepare(`SELECT s.id, s.name, s.semester, s.roll_number AS roll, s.parent_phone AS parent, u.phone
        FROM students s JOIN users u ON u.id = s.user_id AND u.is_active = 1
        WHERE s.id IN (SELECT value FROM json_each(?))
           OR LOWER(s.roll_number) IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids), JSON.stringify(rolls)),
      db.prepare('SELECT phone FROM users WHERE phone IN (SELECT value FROM json_each(?))').bind(JSON.stringify(phones)),
    ]);
    const students = new Map(roster.results.map((student) => [student.id, student]));
    const occupiedRolls = new Set(roster.results.map((student) => `${student.semester}:${student.roll.toLowerCase()}`));
    const occupiedPhones = new Set(usedPhones.results.map(({ phone }) => phone));
    const seenIds = new Set<string>();
    const changes: StoredChange[] = [];
    const errors: StudentUpdatePreview['errors'] = [];
    for (const { rowNumber, values } of edited) {
      const id = values['student id'];
      const student = students.get(id);
      if (!student || seenIds.has(id)) {
        errors.push({ rowNumber, message: 'Student ID is missing, repeated, or no longer belongs to an active student.' });
        continue;
      }
      seenIds.add(id);
      const newRoll = values['new roll number'];
      const newPhone = values['new student phone'];
      const newParent = values['new parent phone'];
      const before = { roll: student.roll, phone: student.phone, parent: student.parent };
      const after = {
        roll: newRoll || before.roll,
        phone: newPhone ? normalizeIndianPhone(newPhone) : before.phone,
        parent: newParent ? (newParent.toUpperCase() === 'CLEAR' ? null : normalizeIndianPhone(newParent)) : before.parent,
      };
      if ((newRoll && values['roll number'] !== before.roll) ||
          (newPhone && normalizeIndianPhone(values['student phone'] ?? '') !== before.phone) ||
          (newParent && normalizeIndianPhone(values['parent phone'] ?? '') !== (before.parent ?? ''))) {
        errors.push({ rowNumber, message: 'This student has changed since export. Download a fresh export and reapply the edit.' });
        continue;
      }
      if ((newPhone && (newPhone.replace(/\D/g, '').length !== 10 || !isValidIndianPhone(after.phone))) ||
          (newParent && after.parent !== null && (newParent.replace(/\D/g, '').length !== 10 || !isValidIndianPhone(after.parent)))) {
        errors.push({ rowNumber, message: 'Enter a valid 10-digit mobile number.' });
        continue;
      }
      const phoneChanged = after.phone !== before.phone;
      const rollChanged = after.roll.toLowerCase() !== before.roll.toLowerCase();
      const rollKey = `${student.semester}:${after.roll.toLowerCase()}`;
      if ((phoneChanged && occupiedPhones.has(after.phone)) || (rollChanged && occupiedRolls.has(rollKey))) {
        errors.push({ rowNumber, message: 'The new student phone or roll number is already in use.' });
        continue;
      }
      if (phoneChanged) occupiedPhones.add(after.phone);
      if (rollChanged) occupiedRolls.add(rollKey);
      if (before.roll !== after.roll || phoneChanged || before.parent !== after.parent) {
        changes.push({ rowNumber, id, name: student.name, semester: student.semester, before, after });
      }
    }
    let previewId: string | null = null;
    if (changes.length && !errors.length) {
      previewId = uid('prev-stu-update');
      const expiry = new Date(Date.now() + 30 * 60 * 1000).toISOString();
      await db.batch([
        db.prepare('DELETE FROM bulk_previews WHERE expires_at < ?').bind(now),
        db.prepare("INSERT INTO bulk_previews (id, kind, created_by, payload, expires_at) VALUES (?, 'STUDENTS', ?, ?, ?)")
          .bind(previewId, actor.id, JSON.stringify({ workflow: 'UPDATE', changes }), expiry),
      ]);
    }
    return json({ previewId, changes, errors } satisfies StudentUpdatePreview);
  }

  if (path !== '/api/v1/students/bulk-update/confirm') return null;
  const { previewId } = await readJson<{ previewId?: string }>(request);
  if (typeof previewId !== 'string') throw new HttpError(400, 'Preview the update first.');
  const claim = [previewId, actor.id, now];
  const stored = await db.prepare(`SELECT payload FROM bulk_previews WHERE ${previewFilter}`)
    .bind(...claim).first<{ payload: string }>();
  if (!stored) throw new HttpError(409, 'This preview expired or was already applied. Upload the export again.');
  const { changes } = JSON.parse(stored.payload) as { changes: StoredChange[] };
  const payload = JSON.stringify(changes);
  try {
    await db.batch([
      // Abort the transaction if a preview was consumed, a student changed, or a value was taken after preview.
      db.prepare(`${candidates} SELECT CASE WHEN NOT EXISTS (
        SELECT 1 FROM bulk_previews WHERE ${previewFilter}
      ) OR EXISTS (
        SELECT 1 FROM changes c
        LEFT JOIN students s ON s.id = c.id
        LEFT JOIN users u ON u.id = s.user_id
        WHERE s.id IS NULL OR u.is_active IS NOT 1 OR s.semester IS NOT c.semester
          OR s.roll_number IS NOT c.old_roll OR s.parent_phone IS NOT c.old_parent OR u.phone IS NOT c.old_phone
          OR (c.phone != c.old_phone AND EXISTS (SELECT 1 FROM users WHERE phone = c.phone))
          OR (LOWER(c.roll) != LOWER(c.old_roll) AND EXISTS (
            SELECT 1 FROM students other JOIN users account ON account.id = other.user_id AND account.is_active = 1
            WHERE other.semester = c.semester AND LOWER(other.roll_number) = LOWER(c.roll)
          ))
      ) THEN json('student bulk update conflict') ELSE NULL END AS checked`).bind(payload, ...claim),
      db.prepare(`${candidates} UPDATE users SET phone = c.phone
        FROM changes c JOIN students s ON s.id = c.id WHERE users.id = s.user_id AND c.phone != c.old_phone`).bind(payload),
      db.prepare(`${candidates} UPDATE students SET roll_number = c.roll, parent_phone = c.parent
        FROM changes c WHERE students.id = c.id`).bind(payload),
      db.prepare('INSERT INTO admin_action_logs (id, admin_id, action, created_at, details) VALUES (?, ?, ?, ?, ?)')
        .bind(uid('aal'), actor.id, 'STUDENTS_BULK_UPDATED', now, JSON.stringify({
          count: changes.length, studentIds: changes.map(({ id }) => id),
        })),
      db.prepare(`DELETE FROM bulk_previews WHERE ${previewFilter}`).bind(...claim),
    ]);
  } catch (error) {
    if (error instanceof Error && /malformed JSON|UNIQUE constraint failed/i.test(error.message)) {
      throw new HttpError(409, 'A student or number changed after preview. Download a fresh export and preview the edits again.');
    }
    throw error;
  }
  return json({ updated: changes.length });
}
