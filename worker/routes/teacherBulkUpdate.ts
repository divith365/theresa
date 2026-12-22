import type { RosterBulkAuditRecord, RosterUpdatePreview, RosterUpdateRow } from '../../shared/studentBulkUpdate';
import { LEGACY_TEACHER_UPDATE_COLUMNS, parseTeacherBulkDetails, TEACHER_BULK_DATE_COLUMNS, TEACHER_BULK_FIELDS, type TeacherUpdateValues } from '../../shared/teacherBulkUpdate';
import { normalizeTeacherJoiningDate } from '../../shared/teacherEmployment';
import { normalizeBirthday } from '../../shared/birthday';
import { parseUploadedSpreadsheet } from '../excel';
import { isValidIndianPhone, json, normalizeIndianPhone, readJson, requireAuth } from '../helpers';
import { type Env, HttpError, uid } from '../types';
import { assertTeacherRoleLabelsEnabled } from '../settings';

type Change = RosterUpdateRow<TeacherUpdateValues> & { id: string };
const previewFilter = "id = ? AND kind = 'TEACHERS' AND created_by = ? AND expires_at > ? AND json_extract(payload, '$.workflow') = 'UPDATE'";
const auditFilter = "id = ? AND action = 'TEACHERS_BULK_UPDATED' AND json_extract(details, '$.auditVersion') = 1";
const teacherSelect = `SELECT t.id, t.name, t.qualification, t.designation, t.joining_date AS joiningDate, u.phone,
  t.birthday, t.email, t.emergency_contact AS emergencyContact, r.name AS roleLabelName
  FROM teachers t JOIN users u ON u.id = t.user_id AND u.is_active = 1
  LEFT JOIN role_labels r ON r.id = t.role_label_id
  WHERE t.id IN (SELECT value FROM json_each(?))`;
type StoredTeacher = TeacherUpdateValues & { id: string };
type TeacherAudit = RosterBulkAuditRecord<keyof TeacherUpdateValues>;
const candidates = `WITH changes AS (
  SELECT json_extract(value, '$.id') AS id,
         json_extract(value, '$.before.name') AS old_name,
         json_extract(value, '$.before.phone') AS old_phone,
         json_extract(value, '$.before.qualification') AS old_qualification,
         json_extract(value, '$.before.designation') AS old_designation,
         json_extract(value, '$.before.joiningDate') AS old_joining_date,
         json_extract(value, '$.after.name') AS name,
         json_extract(value, '$.after.phone') AS phone,
         json_extract(value, '$.after.qualification') AS qualification,
         json_extract(value, '$.after.designation') AS designation,
         json_extract(value, '$.after.joiningDate') AS joining_date,
         json_extract(value, '$.before.birthday') AS old_birthday,
         json_extract(value, '$.after.birthday') AS birthday,
         json_extract(value, '$.before.email') AS old_email,
         json_extract(value, '$.after.email') AS email,
         json_extract(value, '$.before.emergencyContact') AS old_emergency_contact,
         json_extract(value, '$.after.emergencyContact') AS emergency_contact,
         json_extract(value, '$.before.roleLabelName') AS old_role,
         json_extract(value, '$.after.roleLabelName') AS role
  FROM json_each(?)
)`;

function encodeBatch(value: unknown) {
  const payload = JSON.stringify(value);
  if (new TextEncoder().encode(payload).length > 1_400_000) {
    throw new HttpError(400, 'This update is too large. Export and update the teachers in smaller groups.');
  }
  return payload;
}

async function applyBatch(
  db: D1Database, changes: Change[], now: string, claim: { sql: string; values: string[] },
  auditStatements: D1PreparedStatement[], conflictMessage: string,
) {
  if (changes.some(({ before, after }) => before.roleLabelName !== after.roleLabelName)) {
    await assertTeacherRoleLabelsEnabled(db);
  }
  const payload = encodeBatch(changes);
  try {
    await db.batch([
      // Check the claim and roster in the same transaction as the writes.
      db.prepare(`${candidates} SELECT CASE WHEN NOT EXISTS (${claim.sql}) OR EXISTS (
        SELECT 1 FROM changes c LEFT JOIN teachers t ON t.id = c.id LEFT JOIN users u ON u.id = t.user_id
        WHERE t.id IS NULL OR u.is_active IS NOT 1 OR t.name IS NOT c.old_name
          OR t.qualification IS NOT c.old_qualification OR u.phone IS NOT c.old_phone
          OR t.designation IS NOT c.old_designation OR t.joining_date IS NOT c.old_joining_date
          OR t.birthday IS NOT c.old_birthday OR t.email IS NOT c.old_email OR t.emergency_contact IS NOT c.old_emergency_contact
          OR (SELECT name FROM role_labels WHERE id = t.role_label_id) IS NOT c.old_role
          OR (c.role IS NOT NULL AND NOT EXISTS (SELECT 1 FROM role_labels WHERE name = c.role COLLATE BINARY))
          OR (c.phone != c.old_phone AND EXISTS (SELECT 1 FROM users WHERE phone = c.phone))
      ) THEN json('teacher bulk update conflict') ELSE NULL END AS checked`).bind(payload, ...claim.values),
      db.prepare(`${candidates} UPDATE users SET phone = c.phone
        FROM changes c JOIN teachers t ON t.id = c.id WHERE users.id = t.user_id AND c.phone != c.old_phone`).bind(payload),
      db.prepare(`${candidates} UPDATE teachers SET name = c.name, qualification = c.qualification,
        designation = c.designation, joining_date = c.joining_date, birthday = c.birthday,
        email = c.email, emergency_contact = c.emergency_contact,
        role_label_id = CASE WHEN c.role IS NOT c.old_role THEN (SELECT id FROM role_labels WHERE name = c.role COLLATE BINARY) ELSE role_label_id END,
        updated_at = ?
        FROM changes c WHERE teachers.id = c.id`).bind(payload, now),
      ...auditStatements,
    ]);
  } catch (error) {
    if (error instanceof Error && /malformed JSON|UNIQUE constraint failed/i.test(error.message)) {
      throw new HttpError(409, conflictMessage);
    }
    throw error;
  }
}

export async function handleTeacherBulkUpdate(path: string, method: string, request: Request, env: Env) {
  const audit = path.match(/^\/api\/v1\/teachers\/bulk-update\/audit\/([a-z0-9-]+)(\/undo)?$/);
  if (audit ? method !== (audit[2] ? 'POST' : 'GET') : method !== 'POST') return null;
  const actor = await requireAuth(request, env, ['ADMIN']);
  const db = env.DB;
  const now = new Date().toISOString();
  if (audit) {
    const logId = audit[1];
    const log = await db.prepare(`SELECT details FROM admin_action_logs WHERE ${auditFilter}`).bind(logId).first<{ details: string }>();
    if (!log) throw new HttpError(404, 'Before-and-after details are not available for this batch.');
    const { count, changes, undoneAt } = JSON.parse(log.details) as TeacherAudit;
    if (method === 'GET') return json({ count, changes, undoneAt: undoneAt ?? null }, 200, { 'Cache-Control': 'no-store' });
    if (undoneAt) throw new HttpError(409, 'This batch has already been undone.');
    const { confirm } = await readJson<{ confirm?: boolean }>(request);
    if (confirm !== true) throw new HttpError(400, 'Confirm before undoing this batch.');
    const { results } = await db.prepare(teacherSelect).bind(JSON.stringify(changes.map(({ id }) => id))).all<StoredTeacher>();
    const teachers = new Map(results.map(({ id, ...teacher }) => [id, teacher]));
    const reverse = changes.map(({ id, name, fields }, index): Change => {
      const before = teachers.get(id);
      if (!before) throw new HttpError(409, `${name} is no longer an active teacher. Nothing was undone.`);
      const after = { ...before };
      for (const { field, before: previous, after: applied } of fields) {
        if (before[field] !== applied) {
          const label = TEACHER_BULK_FIELDS.find(({ key }) => key === field)?.column;
          throw new HttpError(409, `${name}’s ${label} changed after this batch. Nothing was undone.`);
        }
        Object.assign(after, { [field]: previous });
      }
      return { id, name, rowNumber: index + 1, before, after };
    });
    const undoId = uid('aal');
    await applyBatch(db, reverse, now, {
      sql: `SELECT 1 FROM admin_action_logs WHERE ${auditFilter} AND json_extract(details, '$.undoneAt') IS NULL`,
      values: [logId],
    }, [
      db.prepare("UPDATE admin_action_logs SET details = json_set(details, '$.undoneAt', ?, '$.undoLogId', ?) WHERE id = ?")
        .bind(now, undoId, logId),
      db.prepare('INSERT INTO admin_action_logs (id, admin_id, action, created_at, details) VALUES (?, ?, ?, ?, ?)')
        .bind(undoId, actor.id, 'TEACHERS_BULK_UPDATE_UNDONE', now, JSON.stringify({ count: reverse.length, originalLogId: logId })),
    ], 'A teacher changed, a previous phone number is now in use, or the batch has already been undone. Nothing was undone.');
    return json({ updated: reverse.length });
  }
  if (path === '/api/v1/teachers/bulk-update/preview') {
    const file = (await request.formData()).get('file');
    if (!(file instanceof File)) throw new HttpError(400, 'Choose an Excel file from Teachers → Export.');
    const { rows, headers } = await parseUploadedSpreadsheet(file, undefined, TEACHER_BULK_DATE_COLUMNS);
    const direct = headers.includes('teacher id') && TEACHER_BULK_FIELDS.some(({ column }) =>
      headers.includes(column.toLowerCase()) && headers.includes(`original ${column.toLowerCase()}`));
    const legacy = LEGACY_TEACHER_UPDATE_COLUMNS.every((column) => headers.includes(column.toLowerCase()));
    if (!direct && !legacy) throw new HttpError(400, 'Download a fresh file from Teachers → Export and edit the supported columns.');

    const edited = rows.flatMap(({ rowNumber, values }) => {
      const original: Partial<Record<keyof TeacherUpdateValues, string>> = {};
      const edit: Partial<Record<keyof TeacherUpdateValues, string>> = {};
      for (const { key, column } of TEACHER_BULK_FIELDS) {
        const header = column.toLowerCase();
        if (direct ? !headers.includes(`original ${header}`) : !LEGACY_TEACHER_UPDATE_COLUMNS.some((label) => label.toLowerCase() === `new ${header}`)) continue;
        const originalValue = values[direct ? `original ${header}` : header] ?? '';
        const inputValue = values[direct ? header : `new ${header}`] ?? '';
        const previous = key === 'joiningDate' ? normalizeTeacherJoiningDate(originalValue) : originalValue;
        const value = key === 'joiningDate' ? normalizeTeacherJoiningDate(inputValue)
          : key === 'birthday' ? normalizeBirthday(inputValue) ?? inputValue : inputValue;
        if (!value || (direct && value === previous)) continue;
        original[key] = previous;
        edit[key] = value;
      }
      return Object.keys(edit).length ? [{ rowNumber, id: values['teacher id'], original, edit }] : [];
    });
    if (!edited.length) return json({ previewId: null, changes: [], errors: [] });
    const editsRoles = edited.some(({ edit }) => edit.roleLabelName !== undefined);
    if (editsRoles) await assertTeacherRoleLabelsEnabled(db);
    const roles = editsRoles ? (await db.prepare('SELECT name FROM role_labels').all<{ name: string }>()).results : [];
    const ids = edited.map(({ id }) => id);
    const phones = edited.map(({ edit }) => normalizeIndianPhone(edit.phone ?? ''));
    const [roster, usedPhones] = await db.batch<StoredTeacher>([
      db.prepare(teacherSelect).bind(JSON.stringify(ids)),
      db.prepare('SELECT phone FROM users WHERE phone IN (SELECT value FROM json_each(?))').bind(JSON.stringify(phones)),
    ]);
    const teachers = new Map(roster.results.map(({ id, ...teacher }) => [id, teacher]));
    const occupiedPhones = new Set(usedPhones.results.map(({ phone }) => phone));
    const seenIds = new Set<string>();
    const changes: Change[] = [];
    const errors: RosterUpdatePreview<TeacherUpdateValues>['errors'] = [];
    for (const { rowNumber, id, original, edit } of edited) {
      const before = teachers.get(id);
      if (!before || seenIds.has(id)) {
        errors.push({ rowNumber, message: 'Teacher ID is missing, repeated, or no longer belongs to an active teacher.' });
        continue;
      }
      seenIds.add(id);
      const { name: newName, phone: newPhone } = edit;
      const optionalValue = (value: string | undefined) => value?.toUpperCase() === 'CLEAR' ? null : value;
      const parsed = parseTeacherBulkDetails(Object.fromEntries(Object.entries(edit).map(([key, value]) => [key, optionalValue(value)])));
      if (!parsed.details) {
        errors.push({ rowNumber, message: parsed.error });
        continue;
      }
      const { details } = parsed;
      const role = edit.roleLabelName && details.roleLabelName
        ? roles.find(({ name }) => name === details.roleLabelName) : undefined;
      if (edit.roleLabelName && details.roleLabelName && !role) {
        errors.push({ rowNumber, message: 'Role Label must match an existing teacher role.' });
        continue;
      }
      const after = {
        ...before,
        ...Object.fromEntries(Object.entries(details).filter(([key]) => Object.hasOwn(edit, key))),
        name: newName || before.name,
        phone: newPhone ? normalizeIndianPhone(newPhone) : before.phone,
        roleLabelName: edit.roleLabelName ? role?.name ?? null : before.roleLabelName,
      };
      if (TEACHER_BULK_FIELDS.some(({ key }) => edit[key] !== undefined &&
        (key === 'phone' ? normalizeIndianPhone(original[key] ?? '') : original[key] ?? '') !== (before[key] ?? ''))) {
        errors.push({ rowNumber, message: 'This teacher has changed since export. Download a fresh export and reapply the edit.' });
        continue;
      }
      if (newName && (newName.length > 100 || newName.toUpperCase() === 'CLEAR')) {
        errors.push({ rowNumber, message: 'Enter a name of 100 characters or fewer.' });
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
      if (TEACHER_BULK_FIELDS.some(({ key }) => before[key] !== after[key])) {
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
          .bind(previewId, actor.id, encodeBatch({ workflow: 'UPDATE', changes }), expiry),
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
  if (changes.some(({ before }) => before.birthday === undefined)) {
    throw new HttpError(409, 'This preview was created before the update. Upload the export again.');
  }
  const auditChanges = changes.map(({ id, name, before, after }) => ({
    id, name,
    fields: TEACHER_BULK_FIELDS.filter(({ key }) => before[key] !== after[key])
      .map(({ key }) => ({ field: key, before: before[key], after: after[key] })),
  }));
  await applyBatch(db, changes, now, { sql: `SELECT 1 FROM bulk_previews WHERE ${previewFilter}`, values: claim }, [
    db.prepare('INSERT INTO admin_action_logs (id, admin_id, action, created_at, details) VALUES (?, ?, ?, ?, ?)')
      .bind(uid('aal'), actor.id, 'TEACHERS_BULK_UPDATED', now, encodeBatch({
        count: changes.length, auditVersion: 1, teacherIds: changes.map(({ id }) => id), changes: auditChanges,
      })),
    db.prepare(`DELETE FROM bulk_previews WHERE ${previewFilter}`).bind(...claim),
  ], 'A teacher or mobile number changed after preview. Download a fresh export and preview the edits again.');
  return json({ updated: changes.length });
}
