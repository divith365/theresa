import { json, readJson, requireAuth } from '../helpers';
import { getAppModuleSettings } from '../settings';
import { type Env, HttpError, uid } from '../types';
import { captureMarksVersion, pruneMarksVersions } from './marksVersions';

const originalChanges = "upload_log_id = ? AND source = 'UPLOAD' AND previous_row_exists IS NOT NULL";
const approved = 'EXISTS (SELECT 1 FROM upload_logs WHERE id = l.upload_log_id AND marks_undo_id = ?)';
const findConflicts = `
  SELECT COALESCE(st.name, 'A removed student') AS student_name,
         COALESCE(sb.name, 'a removed subject') AS subject_name,
         CASE WHEN l.old_value > COALESCE(sb.max_marks, ex.max_marks) THEN 1 ELSE 0 END AS exceeds_maximum
  FROM marks_change_log l
  LEFT JOIN marks m ON m.id = l.marks_id AND m.student_id = l.student_id
    AND m.subject_id = l.subject_id AND m.exam_id = l.exam_id
  LEFT JOIN students st ON st.id = l.student_id
  LEFT JOIN subjects sb ON sb.id = l.subject_id
  LEFT JOIN exams ex ON ex.id = l.exam_id
  WHERE ${originalChanges} AND (
       st.id IS NULL OR sb.id IS NULL OR ex.id IS NULL OR m.id IS NULL
    OR m.updated_at IS NOT l.changed_at OR m.marks_obtained IS NOT l.new_value OR m.is_absent != l.new_absent
    OR l.old_value > COALESCE(sb.max_marks, ex.max_marks)
    OR EXISTS (SELECT 1 FROM marks_change_log newer WHERE newer.marks_id = l.marks_id AND newer.rowid > l.rowid)
  ) LIMIT 1`;

export async function handleMarksUploadAudit(id: string, undo: boolean, method: string, request: Request, env: Env) {
  if (method !== (undo ? 'POST' : 'GET')) return null;
  const actor = await requireAuth(request, env, ['ADMIN']);
  const db = env.DB;
  if (!(await getAppModuleSettings(db)).marksEnabled) {
    throw new HttpError(403, 'Marks & Results are currently disabled by admin.');
  }
  const upload = await db.prepare(`SELECT marks_undo_count AS count, marks_undone_at AS undoneAt, year AS semester, exam_id AS examId
    FROM upload_logs WHERE id = ? AND upload_type = 'MARKS' AND marks_undo_count > 0`)
    .bind(id).first<{ count: number; undoneAt: string | null; semester: number; examId: string }>();
  if (!upload) throw new HttpError(404, 'Before-and-after marks are unavailable for this upload.');

  if (!undo) {
    const { results } = await db.prepare(`
      SELECT l.id, COALESCE(st.name, 'Removed student') AS studentName, st.roll_number AS rollNumber,
        st.registration_number AS registrationNumber, COALESCE(sb.name, 'Removed subject') AS subjectName,
        l.old_value AS oldValue, l.new_value AS newValue, l.old_absent AS oldAbsent, l.new_absent AS newAbsent
      FROM marks_change_log l
      LEFT JOIN students st ON st.id = l.student_id LEFT JOIN subjects sb ON sb.id = l.subject_id
      WHERE ${originalChanges} ORDER BY st.name, st.id, sb.display_order, sb.name`).bind(id).all();
    if (results.length !== upload.count) throw new HttpError(409, 'Some marks history was removed. This upload can no longer be undone.');
    return json({ changes: results, undoneAt: upload.undoneAt }, 200, { 'Cache-Control': 'no-store' });
  }

  if (upload.undoneAt) throw new HttpError(409, 'This marks upload has already been undone.');
  const { confirm } = await readJson<{ confirm?: boolean }>(request);
  if (confirm !== true) throw new HttpError(400, 'Confirm before undoing this upload.');
  const now = new Date().toISOString();
  const undoId = uid('aal');
  const versionClaim = { sql: 'EXISTS (SELECT 1 FROM upload_logs WHERE id = ? AND marks_undo_id = ?)', args: [id, undoId] };

  const [claim] = await db.batch<{ marks_undo_count: number }>([
    // Only the transaction that claims this upload may write marks or audit entries.
    db.prepare(`UPDATE upload_logs SET marks_undo_id = ?, marks_undone_at = ?
      WHERE id = ? AND marks_undo_id IS NULL
        AND marks_undo_count = (SELECT COUNT(*) FROM marks_change_log WHERE ${originalChanges})
        AND NOT EXISTS (${findConflicts})
      RETURNING marks_undo_count`).bind(undoId, now, id, id, id),
    captureMarksVersion(db, upload, 'BASELINE', actor.id, now, versionClaim),
    db.prepare(`INSERT INTO marks_change_log (
        id, marks_id, student_id, subject_id, exam_id, old_value, new_value,
        old_absent, new_absent, changed_by, changed_at, source, upload_log_id
      ) SELECT 'mcl-' || lower(hex(randomblob(16))), l.marks_id, l.student_id, l.subject_id, l.exam_id,
        l.new_value, l.old_value, l.new_absent, l.old_absent, ?, ?, 'MANUAL', l.upload_log_id
      FROM marks_change_log l WHERE ${originalChanges} AND ${approved}`).bind(actor.id, now, id, undoId),
    db.prepare(`UPDATE marks SET marks_obtained = l.old_value, is_absent = l.old_absent, updated_by = ?, updated_at = ?
      FROM marks_change_log l WHERE marks.id = l.marks_id AND ${originalChanges}
        AND l.previous_row_exists = 1 AND ${approved}`).bind(actor.id, now, id, undoId),
    db.prepare(`DELETE FROM marks WHERE id IN (
      SELECT l.marks_id FROM marks_change_log l WHERE ${originalChanges} AND l.previous_row_exists = 0 AND ${approved}
    )`).bind(id, undoId),
    db.prepare(`INSERT INTO admin_action_logs (id, admin_id, action, created_at, details)
      SELECT ?, ?, 'MARKS_UPLOAD_UNDONE', ?, json_object('uploadLogId', id, 'fileName', file_name, 'count', marks_undo_count)
      FROM upload_logs WHERE id = ? AND marks_undo_id = ?`).bind(undoId, actor.id, now, id, undoId),
    captureMarksVersion(db, upload, 'UNDO', actor.id, now, versionClaim),
    pruneMarksVersions(db, upload, versionClaim),
  ]);

  const restored = claim.results[0]?.marks_undo_count;
  if (!restored) {
    const conflict = await db.prepare(findConflicts).bind(id)
      .first<{ student_name: string; subject_name: string; exceeds_maximum: number }>();
    if (conflict) {
      const reason = conflict.exceeds_maximum ? 'the previous mark exceeds the current maximum' : 'the mark changed after upload';
      throw new HttpError(409, `${conflict.student_name} · ${conflict.subject_name}: ${reason}. Nothing was undone.`);
    }
    throw new HttpError(409, 'The audit history changed or this upload has already been undone. Nothing was undone.');
  }
  return json({ restored, undoneAt: now });
}
