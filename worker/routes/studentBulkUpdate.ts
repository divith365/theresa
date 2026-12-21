import { STUDENT_LEGACY_UPDATE_COLUMNS, STUDENT_UPDATE_COLUMNS, type StudentUpdatePreview, type StudentUpdateRow } from '../../shared/studentBulkUpdate';
import { parseUploadedSpreadsheet } from '../excel';
import { isValidIndianPhone, json, normalizeIndianPhone, readJson, requireAuth } from '../helpers';
import { type Env, HttpError, uid } from '../types';

interface RosterRow {
  id: string;
  name: string;
  semester: number;
  roll: string;
  registration: string | null;
  phone: string;
  parent: string | null;
}

interface StoredChange extends StudentUpdateRow {
  id: string;
  semester: number;
}

const previewFilter = "id = ? AND kind = 'STUDENTS' AND created_by = ? AND expires_at > ? AND json_extract(payload, '$.workflow') = 'UPDATE' AND json_extract(payload, '$.version') = 2";
const candidates = `WITH changes AS (
  SELECT json_extract(value, '$.id') AS id,
         json_extract(value, '$.semester') AS semester,
         json_extract(value, '$.before.roll') AS old_roll,
         json_extract(value, '$.before.registration') AS old_registration,
         json_extract(value, '$.before.phone') AS old_phone,
         json_extract(value, '$.before.parent') AS old_parent,
         json_extract(value, '$.after.roll') AS roll,
         json_extract(value, '$.after.registration') AS registration,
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
    const directEdit = STUDENT_UPDATE_COLUMNS.every((column) => headers.includes(column.toLowerCase()));
    const legacyEdit = STUDENT_LEGACY_UPDATE_COLUMNS.every((column) => headers.includes(column.toLowerCase()));
    const editHeaders = ['roll number', 'student phone', 'parent phone', ...(directEdit ? ['registration number'] : [])];
    if ((!directEdit && !legacyEdit) || !editHeaders.every((column) => headers.includes(column))) {
      throw new HttpError(400, 'Download a fresh file from Students → Export and keep all workbook columns.');
    }

    const edited = rows.flatMap(({ rowNumber, values }) => {
      const original = {
        roll: values[directEdit ? 'original roll number' : 'roll number'],
        registration: values[directEdit ? 'original registration number' : 'registration number'],
        phone: values[directEdit ? 'original student phone' : 'student phone'],
        parent: values[directEdit ? 'original parent phone' : 'parent phone'],
      };
      const updatedValue = (column: string, previous: string) => {
        const value = values[directEdit ? column : 'new ' + column];
        if (directEdit ? value !== previous : Boolean(value)) return value;
        return undefined;
      };
      const newRoll = updatedValue('roll number', original.roll);
      const newRegistration = directEdit ? updatedValue('registration number', original.registration) || undefined : undefined;
      const newPhone = updatedValue('student phone', original.phone);
      const newParent = updatedValue('parent phone', original.parent) || undefined;
      if (newRoll === undefined && newRegistration === undefined && newPhone === undefined && newParent === undefined) return [];
      return [{ rowNumber, id: values['student id'], original, newRoll, newRegistration, newPhone, newParent }];
    });
    if (edited.length === 0) {
      if (legacyEdit && !directEdit) {
        throw new HttpError(400, 'Download a fresh export to edit the regular columns, including Registration Number. Older exports only read the supported New columns.');
      }
      return json({ previewId: null, changes: [], errors: [] } satisfies StudentUpdatePreview);
    }

    const ids = edited.map(({ id }) => id);
    const rolls = edited.map(({ newRoll }) => newRoll?.toLowerCase());
    const registrations = edited.flatMap(({ newRegistration }) =>
      newRegistration && newRegistration.toUpperCase() !== 'CLEAR' ? [newRegistration.toLowerCase()] : []);
    const phones = edited.map(({ newPhone }) => normalizeIndianPhone(newPhone ?? ''));
    const [roster, usedPhones, usedRegistrations] = await db.batch<RosterRow>([
      db.prepare(`SELECT s.id, s.name, s.semester, s.roll_number AS roll, s.registration_number AS registration, s.parent_phone AS parent, u.phone
        FROM students s JOIN users u ON u.id = s.user_id AND u.is_active = 1
        WHERE s.id IN (SELECT value FROM json_each(?))
           OR LOWER(s.roll_number) IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids), JSON.stringify(rolls)),
      db.prepare('SELECT phone FROM users WHERE phone IN (SELECT value FROM json_each(?))').bind(JSON.stringify(phones)),
      db.prepare(`SELECT id, LOWER(TRIM(registration_number)) AS registration FROM students
        WHERE LOWER(TRIM(registration_number)) IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(registrations)),
    ]);
    const students = new Map(roster.results.map((student) => [student.id, student]));
    const occupiedRolls = new Set(roster.results.map((student) => `${student.semester}:${student.roll.toLowerCase()}`));
    const occupiedPhones = new Set(usedPhones.results.map(({ phone }) => phone));
    const registrationOwners = new Map<string, Set<string>>();
    for (const { id, registration } of usedRegistrations.results) {
      if (registration === null) continue;
      const owners = registrationOwners.get(registration) ?? new Set<string>();
      owners.add(id);
      registrationOwners.set(registration, owners);
    }
    const seenIds = new Set<string>();
    const changes: StoredChange[] = [];
    const errors: StudentUpdatePreview['errors'] = [];
    for (const { rowNumber, id, original, newRoll, newRegistration, newPhone, newParent } of edited) {
      const student = students.get(id);
      if (!student || seenIds.has(id)) {
        errors.push({ rowNumber, message: 'Student ID is missing, repeated, or no longer belongs to an active student.' });
        continue;
      }
      seenIds.add(id);
      const before = { roll: student.roll, registration: student.registration, phone: student.phone, parent: student.parent };
      if (!directEdit && original.registration !== undefined && original.registration !== (before.registration ?? '')) {
        errors.push({ rowNumber, message: 'Download a fresh student export to edit a registration number.' });
        continue;
      }
      const after = {
        roll: newRoll ?? before.roll,
        registration: newRegistration ? (newRegistration.toUpperCase() === 'CLEAR' ? null : newRegistration) : before.registration,
        phone: newPhone === undefined ? before.phone : normalizeIndianPhone(newPhone),
        parent: newParent ? (newParent.toUpperCase() === 'CLEAR' ? null : normalizeIndianPhone(newParent)) : before.parent,
      };
      if ((newRoll !== undefined && original.roll !== before.roll) ||
          (newRegistration && original.registration !== (before.registration ?? '')) ||
          (newPhone !== undefined && normalizeIndianPhone(original.phone ?? '') !== before.phone) ||
          (newParent && normalizeIndianPhone(original.parent ?? '') !== (before.parent ?? ''))) {
        errors.push({ rowNumber, message: 'This student has changed since export. Download a fresh export and reapply the edit.' });
        continue;
      }
      if (!after.roll) {
        errors.push({ rowNumber, message: 'Roll Number is required.' });
        continue;
      }
      if ((newPhone !== undefined && (newPhone.replace(/\D/g, '').length !== 10 || !isValidIndianPhone(after.phone))) ||
          (newParent && after.parent !== null && (newParent.replace(/\D/g, '').length !== 10 || !isValidIndianPhone(after.parent)))) {
        errors.push({ rowNumber, message: 'Enter a valid 10-digit mobile number.' });
        continue;
      }
      const phoneChanged = after.phone !== before.phone;
      const registrationChanged = after.registration !== before.registration;
      const rollChanged = after.roll.toLowerCase() !== before.roll.toLowerCase();
      const rollKey = `${student.semester}:${after.roll.toLowerCase()}`;
      if ((phoneChanged && occupiedPhones.has(after.phone)) || (rollChanged && occupiedRolls.has(rollKey))) {
        errors.push({ rowNumber, message: 'The new student phone or roll number is already in use.' });
        continue;
      }
      if (registrationChanged && after.registration) {
        const registration = after.registration.toLowerCase();
        const owners = registrationOwners.get(registration) ?? new Set<string>();
        if (owners.size > Number(owners.has(id))) {
          errors.push({ rowNumber, message: 'The university registration number is already assigned to another student.' });
          continue;
        }
        owners.add(id);
        registrationOwners.set(registration, owners);
      }
      if (phoneChanged) occupiedPhones.add(after.phone);
      if (rollChanged) occupiedRolls.add(rollKey);
      if (before.roll !== after.roll || registrationChanged || phoneChanged || before.parent !== after.parent) {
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
          .bind(previewId, actor.id, JSON.stringify({ workflow: 'UPDATE', version: 2, changes }), expiry),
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
          OR s.registration_number IS NOT c.old_registration
          OR (c.registration IS NOT c.old_registration AND c.registration IS NOT NULL AND EXISTS (
            SELECT 1 FROM students other WHERE other.id != c.id
              AND LOWER(TRIM(other.registration_number)) = LOWER(c.registration)
          ))
          OR (c.phone != c.old_phone AND EXISTS (SELECT 1 FROM users WHERE phone = c.phone))
          OR (LOWER(c.roll) != LOWER(c.old_roll) AND EXISTS (
            SELECT 1 FROM students other JOIN users account ON account.id = other.user_id AND account.is_active = 1
            WHERE other.semester = c.semester AND LOWER(other.roll_number) = LOWER(c.roll)
          ))
      ) THEN json('student bulk update conflict') ELSE NULL END AS checked`).bind(payload, ...claim),
      db.prepare(`${candidates} UPDATE users SET phone = c.phone
        FROM changes c JOIN students s ON s.id = c.id WHERE users.id = s.user_id AND c.phone != c.old_phone`).bind(payload),
      db.prepare(`${candidates} UPDATE students SET roll_number = c.roll, registration_number = c.registration, parent_phone = c.parent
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
