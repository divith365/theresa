import { isBillingMonth, type StudentHostelStatusChange } from '../shared/studentHostelStatus';
import { HttpError } from './types';

export const currentBillingMonthSql = "strftime('%Y-%m', 'now', '+330 minutes')";

export function dayScholarFor(studentIdSql: string, monthSql = currentBillingMonthSql) {
  return `COALESCE((SELECT h.day_scholar FROM student_hostel_status h
    WHERE h.student_id = ${studentIdSql} AND h.effective_month <= ${monthSql}
    ORDER BY h.effective_month DESC LIMIT 1), 0)`;
}

export function parseStudentHostelStatus(value: unknown): StudentHostelStatusChange {
  const patch = value as Partial<StudentHostelStatusChange> | null;
  if (typeof patch?.dayScholar !== 'boolean' || !isBillingMonth(patch.effectiveMonth)) {
    throw new HttpError(400, 'Choose a hostel status and a valid effective month.');
  }
  return { dayScholar: patch.dayScholar, effectiveMonth: patch.effectiveMonth };
}

export function prepareStudentHostelChange(
  db: D1Database, userIds: string[], change: StudentHostelStatusChange, actorId: string, now: string,
) {
  const selected = JSON.stringify(userIds);
  const status = Number(change.dayScholar);
  const scope = `WITH input AS (SELECT ? AS ids, ? AS month, ? AS selection_count, ? AS status), eligible AS (
    SELECT s.id, s.user_id, s.name FROM students s JOIN users u ON u.id = s.user_id AND u.is_active = 1
    WHERE s.user_id IN (SELECT value FROM json_each((SELECT ids FROM input)))
  ), updating AS (
    SELECT e.*, input.month, input.status, ${dayScholarFor('e.id', 'input.month')} AS previous_status
    FROM eligible e CROSS JOIN input
    WHERE (SELECT COUNT(*) FROM eligible) = input.selection_count AND ${dayScholarFor('e.id', 'input.month')} <> input.status
  )`;
  const args = [selected, change.effectiveMonth, userIds.length, status];
  return [
    db.prepare(`SELECT COUNT(*) AS count FROM students s JOIN users u ON u.id = s.user_id AND u.is_active = 1
      WHERE s.user_id IN (SELECT value FROM json_each(?))`).bind(selected),
    db.prepare(`${scope} INSERT INTO admin_action_logs (id, admin_id, action, target_user_id, target_name, created_at, details)
      SELECT 'aal-' || lower(hex(randomblob(16))), ?, 'STUDENT_HOSTEL_STATUS_CHANGED', user_id, name, ?,
        json_object('studentId', id, 'dayScholar', json(CASE status WHEN 1 THEN 'true' ELSE 'false' END),
          'effectiveMonth', month, 'previousStatus', CASE previous_status WHEN 1 THEN 'Day Scholar' ELSE 'Hostel Student' END)
      FROM updating`).bind(...args, actorId, now),
    db.prepare(`${scope} INSERT INTO student_hostel_status (student_id, effective_month, day_scholar)
      SELECT id, month, status FROM updating WHERE true
      ON CONFLICT (student_id, effective_month) DO UPDATE SET day_scholar = excluded.day_scholar`).bind(...args),
  ] as const;
}
