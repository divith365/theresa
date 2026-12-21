import {
  STUDENT_BULK_FIELDS, STUDENT_LEGACY_UPDATE_COLUMNS, STUDENT_UPDATE_COLUMNS,
  type StudentBulkAuditRecord, type StudentUpdatePreview,
} from '../../shared/studentBulkUpdate';
import { parseStudentContact } from '../../shared/studentContact';
import { parseUploadedSpreadsheet } from '../excel';
import { isValidIndianPhone, json, normalizeIndianPhone, readJson, requireAuth } from '../helpers';
import { type Env, HttpError, uid } from '../types';
import {
  applyStudentBulkBatch, BULK_STUDENT_SELECT, encodeStudentBatch, toStudentAuditChanges,
  type BulkStudentRow, type StoredStudentChange,
} from '../studentBulkBatch';

const previewFilter = "id = ? AND kind = 'STUDENTS' AND created_by = ? AND expires_at > ? AND json_extract(payload, '$.workflow') = 'UPDATE' AND json_extract(payload, '$.version') = 3";
const auditFilter = "id = ? AND action = 'STUDENTS_BULK_UPDATED' AND json_extract(details, '$.auditVersion') = 1";
const optionalValue = (value?: string) => value?.toUpperCase() === 'CLEAR' ? null : value;

export async function handleStudentBulkUpdate(path: string, method: string, request: Request, env: Env) {
  const audit = path.match(/^\/api\/v1\/students\/bulk-update\/audit\/([a-z0-9-]+)(\/undo)?$/);
  if (audit ? method !== (audit[2] ? 'POST' : 'GET') : method !== 'POST') return null;
  const actor = await requireAuth(request, env, ['ADMIN']);
  const db = env.DB;
  const now = new Date().toISOString();
  if (audit) {
    const logId = audit[1];
    const log = await db.prepare(`SELECT details FROM admin_action_logs WHERE ${auditFilter}`).bind(logId).first<{ details: string }>();
    if (!log) throw new HttpError(404, 'Before-and-after details are not available for this batch.');
    const { count, changes, undoneAt } = JSON.parse(log.details) as StudentBulkAuditRecord;
    if (method === 'GET') return json({ count, changes, undoneAt: undoneAt ?? null }, 200, { 'Cache-Control': 'no-store' });
    if (undoneAt) throw new HttpError(409, 'This batch has already been undone.');
    const { confirm } = await readJson<{ confirm?: boolean }>(request);
    if (confirm !== true) throw new HttpError(400, 'Confirm before undoing this batch.');
    const { results } = await db.prepare(`${BULK_STUDENT_SELECT} WHERE s.id IN (SELECT value FROM json_each(?))`)
      .bind(JSON.stringify(changes.map(({ id }) => id))).all<BulkStudentRow>();
    const students = new Map(results.map((student) => [student.id, student]));
    const reverse = changes.map(({ id, name, fields }, index): StoredStudentChange => {
      const student = students.get(id);
      if (!student) throw new HttpError(409, `${name} is no longer an active student. Nothing was undone.`);
      const { id: studentId, semester, ...before } = student;
      const after = { ...before };
      for (const field of fields) {
        if (before[field.field] !== field.after) {
          const label = STUDENT_BULK_FIELDS.find(({ key }) => key === field.field)?.column;
          throw new HttpError(409, `${name}’s ${label} changed after this batch. Nothing was undone.`);
        }
        Object.assign(after, { [field.field]: field.before });
      }
      return { id: studentId, name, semester, rowNumber: index + 1, before, after };
    });
    const undoId = uid('aal');
    await applyStudentBulkBatch(db, reverse, now, {
      sql: `SELECT 1 FROM admin_action_logs WHERE ${auditFilter} AND json_extract(details, '$.undoneAt') IS NULL`,
      parameters: [logId],
    }, [
      db.prepare("UPDATE admin_action_logs SET details = json_set(details, '$.undoneAt', ?, '$.undoLogId', ?) WHERE id = ?")
        .bind(now, undoId, logId),
      db.prepare('INSERT INTO admin_action_logs (id, admin_id, action, created_at, details) VALUES (?, ?, ?, ?, ?)')
        .bind(undoId, actor.id, 'STUDENTS_BULK_UPDATE_UNDONE', now, JSON.stringify({ count: reverse.length, originalLogId: logId })),
    ], 'A student changed, a previous number is now in use, or the batch has already been undone. Nothing was undone.');
    return json({ updated: reverse.length });
  }
  if (path === '/api/v1/students/bulk-update/preview') {
    const file = (await request.formData()).get('file');
    if (!(file instanceof File)) throw new HttpError(400, 'Choose an Excel file from Students → Export.');
    const { rows, headers } = await parseUploadedSpreadsheet(file);
    const directEdit = STUDENT_UPDATE_COLUMNS.every((column) => headers.includes(column.toLowerCase()));
    const legacyEdit = STUDENT_LEGACY_UPDATE_COLUMNS.every((column) => headers.includes(column.toLowerCase()));
    const editHeaders = directEdit ? STUDENT_BULK_FIELDS.map(({ column }) => column.toLowerCase())
      : ['roll number', 'student phone', 'parent phone'];
    if ((!directEdit && !legacyEdit) || !editHeaders.every((column) => headers.includes(column))) {
      throw new HttpError(400, 'Download a fresh file from Students → Export and keep all workbook columns.');
    }

    const edited = rows.flatMap(({ rowNumber, values }) => {
      const original = {
        name: values['original name'],
        roll: values[directEdit ? 'original roll number' : 'roll number'],
        registration: values[directEdit ? 'original registration number' : 'registration number'],
        phone: values[directEdit ? 'original student phone' : 'student phone'],
        parent: values[directEdit ? 'original parent phone' : 'parent phone'],
        email: values['original email id'],
        emergencyContact: values['original emergency contact'],
        address: values['original address'],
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
      const newName = directEdit ? updatedValue('name', original.name) : undefined;
      const newEmail = directEdit ? updatedValue('email id', original.email) || undefined : undefined;
      const newEmergency = directEdit ? updatedValue('emergency contact', original.emergencyContact) || undefined : undefined;
      const newAddress = directEdit ? updatedValue('address', original.address) || undefined : undefined;
      if ([newRoll, newRegistration, newPhone, newParent, newName, newEmail, newEmergency, newAddress].every((value) => value === undefined)) return [];
      return [{ rowNumber, id: values['student id'], original, newRoll, newRegistration, newPhone, newParent, newName, newEmail, newEmergency, newAddress }];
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
    const [roster, usedPhones, usedRegistrations] = await db.batch<BulkStudentRow>([
      db.prepare(`${BULK_STUDENT_SELECT}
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
    const changes: StoredStudentChange[] = [];
    const errors: StudentUpdatePreview['errors'] = [];
    for (const { rowNumber, id, original, newRoll, newRegistration, newPhone, newParent, newName, newEmail, newEmergency, newAddress } of edited) {
      const student = students.get(id);
      if (!student || seenIds.has(id)) {
        errors.push({ rowNumber, message: 'Student ID is missing, repeated, or no longer belongs to an active student.' });
        continue;
      }
      seenIds.add(id);
      const { id: studentId, semester, ...before } = student;
      if (!directEdit && original.registration !== undefined && original.registration !== (before.registration ?? '')) {
        errors.push({ rowNumber, message: 'Download a fresh student export to edit a registration number.' });
        continue;
      }
      const { contact, error: contactError } = parseStudentContact({
        email: optionalValue(newEmail), emergencyContact: optionalValue(newEmergency), address: optionalValue(newAddress),
      }, normalizeIndianPhone);
      if (!contact) {
        errors.push({ rowNumber, message: contactError });
        continue;
      }
      const after = {
        ...before, ...contact,
        name: newName ?? before.name,
        roll: newRoll ?? before.roll,
        registration: newRegistration ? (newRegistration.toUpperCase() === 'CLEAR' ? null : newRegistration) : before.registration,
        phone: newPhone === undefined ? before.phone : normalizeIndianPhone(newPhone),
        parent: newParent ? (newParent.toUpperCase() === 'CLEAR' ? null : normalizeIndianPhone(newParent)) : before.parent,
      };
      if ((newRoll !== undefined && original.roll !== before.roll) ||
          (newRegistration && original.registration !== (before.registration ?? '')) ||
          (newPhone !== undefined && normalizeIndianPhone(original.phone ?? '') !== before.phone) ||
          (newParent && normalizeIndianPhone(original.parent ?? '') !== (before.parent ?? '')) ||
          (newName !== undefined && original.name !== before.name) ||
          (newEmail && original.email !== (before.email ?? '')) ||
          (newEmergency && normalizeIndianPhone(original.emergencyContact ?? '') !== (before.emergencyContact ?? '')) ||
          (newAddress && original.address !== (before.address ?? ''))) {
        errors.push({ rowNumber, message: 'This student has changed since export. Download a fresh export and reapply the edit.' });
        continue;
      }
      if (!after.roll) {
        errors.push({ rowNumber, message: 'Roll Number is required.' });
        continue;
      }
      if (!after.name || after.name.length > 100) {
        errors.push({ rowNumber, message: 'Student name is required and must be 100 characters or fewer.' });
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
        if ([...owners].some((owner) => owner !== id)) {
          errors.push({ rowNumber, message: 'The university registration number is already assigned to another student.' });
          continue;
        }
        owners.add(id);
        registrationOwners.set(registration, owners);
      }
      if (phoneChanged) occupiedPhones.add(after.phone);
      if (rollChanged) occupiedRolls.add(rollKey);
      if (STUDENT_BULK_FIELDS.some(({ key }) => before[key] !== after[key])) {
        changes.push({ rowNumber, id: studentId, name: before.name, semester, before, after });
      }
    }
    let previewId: string | null = null;
    if (changes.length && !errors.length) {
      previewId = uid('prev-stu-update');
      const expiry = new Date(Date.now() + 30 * 60 * 1000).toISOString();
      await db.batch([
        db.prepare('DELETE FROM bulk_previews WHERE expires_at < ?').bind(now),
        db.prepare("INSERT INTO bulk_previews (id, kind, created_by, payload, expires_at) VALUES (?, 'STUDENTS', ?, ?, ?)")
          .bind(previewId, actor.id, encodeStudentBatch({ workflow: 'UPDATE', version: 3, changes }), expiry),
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
  const { changes } = JSON.parse(stored.payload) as { changes: StoredStudentChange[] };
  await applyStudentBulkBatch(db, changes, now, { sql: `SELECT 1 FROM bulk_previews WHERE ${previewFilter}`, parameters: claim }, [
    db.prepare('INSERT INTO admin_action_logs (id, admin_id, action, created_at, details) VALUES (?, ?, ?, ?, ?)')
      .bind(uid('aal'), actor.id, 'STUDENTS_BULK_UPDATED', now, encodeStudentBatch({
        count: changes.length, auditVersion: 1, changes: toStudentAuditChanges(changes),
      })),
    db.prepare(`DELETE FROM bulk_previews WHERE ${previewFilter}`).bind(...claim),
  ], 'A student or number changed after preview. Download a fresh export and preview the edits again.');
  return json({ updated: changes.length });
}
