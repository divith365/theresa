import { STUDENT_BULK_FIELDS, type StudentBulkAuditRow, type StudentUpdateRow, type StudentUpdateValues } from '../shared/studentBulkUpdate';
import { HttpError } from './types';

export interface BulkStudentRow extends StudentUpdateValues {
  id: string;
  semester: number;
}

export interface StoredStudentChange extends StudentUpdateRow {
  id: string;
  semester: number;
}

const fields = STUDENT_BULK_FIELDS.map(({ key }) => key);
const columns: Record<keyof StudentUpdateValues, string> = {
  name: 's.name', roll: 's.roll_number', registration: 's.registration_number', phone: 'u.phone',
  parent: 's.parent_phone', email: 'sc.email', emergencyContact: 'sc.emergency_contact', address: 'sc.address',
};
export const BULK_STUDENT_SELECT = `SELECT s.id, s.semester, ${fields.map((key) => `${columns[key]} AS ${key}`).join(', ')}
  FROM students s JOIN users u ON u.id = s.user_id AND u.is_active = 1
  LEFT JOIN student_contact_details sc ON sc.student_id = s.id`;

const candidates = `WITH changes AS (
  SELECT json_extract(value, '$.id') AS id, json_extract(value, '$.semester') AS semester,
    ${fields.flatMap((field) => [
      `json_extract(value, '$.before.${field}') AS old_${field}`,
      `json_extract(value, '$.after.${field}') AS ${field}`,
    ]).join(', ')}
  FROM json_each(?)
)`;

export function encodeStudentBatch(value: unknown) {
  const payload = JSON.stringify(value);
  if (new TextEncoder().encode(payload).length > 1_400_000) {
    throw new HttpError(400, 'This update is too large. Export and update the students in smaller groups.');
  }
  return payload;
}

export function toStudentAuditChanges(changes: StoredStudentChange[]): StudentBulkAuditRow[] {
  return changes.map(({ id, name, before, after }) => ({
    id, name,
    fields: fields.filter((field) => before[field] !== after[field])
      .map((field) => ({ field, before: before[field], after: after[field] })),
  }));
}

export async function applyStudentBulkBatch(
  db: D1Database, changes: StoredStudentChange[], now: string,
  ownership: { sql: string; parameters: string[] }, auditStatements: D1PreparedStatement[], conflictMessage: string,
) {
  const payload = encodeStudentBatch(changes);
  try {
    await db.batch([
      // Recheck ownership, edited students and number availability in the write transaction.
      db.prepare(`${candidates} SELECT CASE WHEN NOT EXISTS (${ownership.sql}) OR EXISTS (
        SELECT 1 FROM changes c
        LEFT JOIN students s ON s.id = c.id
        LEFT JOIN users u ON u.id = s.user_id
        LEFT JOIN student_contact_details sc ON sc.student_id = s.id
        WHERE s.id IS NULL OR u.is_active IS NOT 1 OR s.semester IS NOT c.semester
          OR ${fields.map((field) => `${columns[field]} IS NOT c.old_${field}`).join(' OR ')}
          OR (c.registration IS NOT c.old_registration AND c.registration IS NOT NULL AND EXISTS (
            SELECT 1 FROM students other WHERE other.id != c.id AND LOWER(TRIM(other.registration_number)) = LOWER(c.registration)
          ))
          OR (c.phone != c.old_phone AND EXISTS (SELECT 1 FROM users WHERE phone = c.phone))
          OR (LOWER(c.roll) != LOWER(c.old_roll) AND EXISTS (
            SELECT 1 FROM students other JOIN users a ON a.id = other.user_id AND a.is_active = 1
            WHERE other.semester = c.semester AND LOWER(other.roll_number) = LOWER(c.roll)
          ))
      ) OR EXISTS (
        SELECT 1 FROM changes WHERE registration IS NOT old_registration AND registration IS NOT NULL
        GROUP BY LOWER(TRIM(registration)) HAVING COUNT(*) > 1
      ) OR EXISTS (
        SELECT 1 FROM changes WHERE LOWER(roll) != LOWER(old_roll)
        GROUP BY semester, LOWER(roll) HAVING COUNT(*) > 1
      ) THEN json('student bulk update conflict') ELSE NULL END AS checked`).bind(payload, ...ownership.parameters),
      db.prepare(`${candidates} UPDATE users SET phone = c.phone
        FROM changes c JOIN students s ON s.id = c.id WHERE users.id = s.user_id AND c.phone != c.old_phone`).bind(payload),
      db.prepare(`${candidates} UPDATE students SET name = c.name, roll_number = c.roll,
        registration_number = c.registration, parent_phone = c.parent FROM changes c WHERE students.id = c.id
        AND (c.name IS NOT c.old_name OR c.roll IS NOT c.old_roll OR c.registration IS NOT c.old_registration OR c.parent IS NOT c.old_parent)`).bind(payload),
      db.prepare(`${candidates} INSERT INTO student_contact_details (student_id, email, emergency_contact, address, updated_at)
        SELECT c.id, c.email, c.emergencyContact, c.address, ? FROM changes c
        WHERE c.email IS NOT c.old_email OR c.emergencyContact IS NOT c.old_emergencyContact OR c.address IS NOT c.old_address
        ON CONFLICT(student_id) DO UPDATE SET email = excluded.email, emergency_contact = excluded.emergency_contact,
          address = excluded.address, updated_at = excluded.updated_at`).bind(payload, now),
      ...auditStatements,
    ]);
  } catch (error) {
    if (error instanceof Error && /malformed JSON|UNIQUE constraint failed/i.test(error.message)) {
      throw new HttpError(409, conflictMessage);
    }
    throw error;
  }
}
