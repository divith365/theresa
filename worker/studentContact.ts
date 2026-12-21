import type { StudentContactPatch } from '../shared/studentContact';

export function prepareStudentContactSave(db: D1Database, studentId: string, contact: StudentContactPatch) {
  return db.prepare(
    `INSERT INTO student_contact_details (student_id, address, emergency_contact, email, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(student_id) DO UPDATE SET
       address = CASE WHEN ? THEN excluded.address ELSE student_contact_details.address END,
       emergency_contact = CASE WHEN ? THEN excluded.emergency_contact ELSE student_contact_details.emergency_contact END,
       email = CASE WHEN ? THEN excluded.email ELSE student_contact_details.email END,
       updated_at = excluded.updated_at
     RETURNING address, emergency_contact, email`
  ).bind(studentId, contact.address ?? null, contact.emergencyContact ?? null, contact.email ?? null,
    new Date().toISOString(), Number(contact.address !== undefined), Number(contact.emergencyContact !== undefined),
    Number(contact.email !== undefined));
}
