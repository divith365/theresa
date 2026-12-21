import type { MarksVersion, MarksVersionKind, MarksVersionPreview } from '../../shared/marksVersions';
import { json, readJson, requireAuth } from '../helpers';
import { getAppModuleSettings } from '../settings';
import { HttpError, uid, type Env } from '../types';

const scope = `json_array(
  json((SELECT json_group_array(id) FROM (
    SELECT s.id FROM students s JOIN users u ON u.id = s.user_id AND u.is_active = 1
    WHERE s.semester = sheet.semester ORDER BY s.id
  ))),
  json((SELECT json_group_array(id) FROM (
    SELECT id FROM subjects WHERE semester = sheet.semester ORDER BY id
  )))
)`;
const revision = 'COALESCE((SELECT r.revision FROM marks_scope_revisions r WHERE r.semester = sheet.semester AND r.exam_id = sheet.exam_id), 0)';

const differences = `WITH sheet AS (SELECT * FROM marks_versions WHERE id = ?),
  saved AS (SELECT c.* FROM marks_version_cells c JOIN sheet ON c.version_id = sheet.id),
  current AS (
    SELECT m.* FROM marks m JOIN sheet ON m.exam_id = sheet.exam_id
    JOIN subjects sb ON sb.id = m.subject_id AND sb.semester = sheet.semester
    JOIN students st ON st.id = m.student_id AND st.semester = sheet.semester
    JOIN users u ON u.id = st.user_id AND u.is_active = 1
  ),
  cells AS (SELECT student_id, subject_id FROM saved UNION SELECT student_id, subject_id FROM current),
  edits AS (
    SELECT cells.student_id, cells.subject_id, sheet.exam_id, m.id AS mark_id,
      st.name AS studentName, st.roll_number AS rollNumber, sb.name AS subjectName,
      m.marks_obtained AS oldValue, COALESCE(m.is_absent, 0) AS oldAbsent,
      c.score AS newValue, COALESCE(c.absent, 0) AS newAbsent,
      COALESCE(c.score > COALESCE(sb.max_marks, ex.max_marks), 0) AS exceedsMaximum
    FROM cells CROSS JOIN sheet JOIN exams ex ON ex.id = sheet.exam_id
    JOIN students st ON st.id = cells.student_id JOIN subjects sb ON sb.id = cells.subject_id
    LEFT JOIN current m USING (student_id, subject_id)
    LEFT JOIN saved c USING (student_id, subject_id)
    WHERE m.marks_obtained IS NOT c.score OR COALESCE(m.is_absent, 0) != COALESCE(c.absent, 0)
  )`;

type Sheet = { semester: number; examId: string };
type Claim = { sql: string; args: string[] };

export function captureMarksVersion(db: D1Database, sheet: Sheet, kind: MarksVersionKind, actorId: string, now: string, claim: Claim) {
  const latest = `SELECT * FROM marks_versions v WHERE v.semester = sheet.semester AND v.exam_id = sheet.exam_id
    ORDER BY v.version DESC LIMIT 1`;
  const required = kind === 'BASELINE' ? `AND NOT EXISTS (${latest})`
    : kind === 'CHECKPOINT' ? `AND NOT EXISTS (
      SELECT 1 FROM (${latest}) recent WHERE recent.revision = ${revision} AND recent.scope = ${scope}
    )` : '';
  return db.prepare(`WITH sheet AS (SELECT ? AS semester, ? AS exam_id)
    INSERT INTO marks_versions (id, semester, exam_id, version, revision, scope, kind, created_by, created_at)
    SELECT ?, semester, exam_id, COALESCE((SELECT MAX(version) FROM marks_versions v
      WHERE v.semester = sheet.semester AND v.exam_id = sheet.exam_id), 0) + 1,
      ${revision}, ${scope}, ?, ?, ?
    FROM sheet WHERE (${claim.sql}) ${required}`)
    .bind(sheet.semester, sheet.examId, uid('mvr'), kind, actorId, now, ...claim.args);
}

export function pruneMarksVersions(db: D1Database, { semester, examId }: Sheet, claim: Claim) {
  return db.prepare(`DELETE FROM marks_versions WHERE semester = ? AND exam_id = ?
    AND id IN (SELECT id FROM marks_versions WHERE semester = ? AND exam_id = ? ORDER BY version DESC LIMIT -1 OFFSET 10)
    AND (${claim.sql})`).bind(semester, examId, semester, examId, ...claim.args);
}

export async function handleMarksVersions(path: string, method: string, request: Request, env: Env) {
  const version = path.match(/^\/api\/v1\/marks\/versions\/([a-z0-9-]+)(\/restore)?$/);
  if (method !== (version?.[2] ? 'POST' : 'GET')) return null;
  if (path !== '/api/v1/marks/versions' && !version) return null;
  const actor = await requireAuth(request, env, ['ADMIN']);
  const db = env.DB;
  const settings = await getAppModuleSettings(db);
  if (!settings.marksEnabled) throw new HttpError(403, 'Marks & Results are currently disabled by admin.');
  if (!version) {
    const { searchParams } = new URL(request.url);
    const semester = Number(searchParams.get('semester'));
    const examId = searchParams.get('exam');
    if (!settings.activeSemesters.includes(semester) || !examId) throw new HttpError(400, 'Choose an enabled semester and exam.');
    const { results } = await db.prepare(`SELECT v.id, v.version, v.kind, v.created_at AS createdAt,
      CASE WHEN u.is_super_admin = 1 THEN 'Super Admin' WHEN u.user_type = 'ADMIN' THEN 'College Admin'
        ELSE COALESCE(t.name, 'Former user') END AS createdBy
      FROM marks_versions v LEFT JOIN users u ON u.id = v.created_by LEFT JOIN teachers t ON t.user_id = u.id
      WHERE v.semester = ? AND v.exam_id = ? ORDER BY v.version DESC LIMIT 10`)
      .bind(semester, examId).all<MarksVersion>();
    return json(results, 200, { 'Cache-Control': 'no-store' });
  }

  const id = version[1];
  const sheetQuery = db.prepare(`SELECT semester, exam_id AS examId, ${revision} AS revision, (scope = ${scope}) AS sameScope
    FROM marks_versions sheet WHERE id = ?`).bind(id);
  type SavedSheet = Sheet & { revision: number; sameScope: number };
  if (method === 'GET') {
    const [sheetResult, edits] = await db.batch([
      sheetQuery,
      db.prepare(`${differences} SELECT studentName, rollNumber, subjectName, oldValue, oldAbsent,
        newValue, newAbsent, exceedsMaximum FROM edits ORDER BY studentName, rollNumber, subjectName`).bind(id),
    ]);
    const sheet = sheetResult.results[0] as SavedSheet | undefined;
    validateSheet(sheet, settings.activeSemesters);
    return json({ revision: sheet.revision, changes: edits.results as MarksVersionPreview['changes'] }, 200, { 'Cache-Control': 'no-store' });
  }

  const body = await readJson<{ revision?: number; confirm?: boolean }>(request);
  const expectedRevision = body?.revision;
  if (body?.confirm !== true || typeof expectedRevision !== 'number' || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    throw new HttpError(400, 'Preview and confirm the marks version first.');
  }
  const sheet = await sheetQuery.first<SavedSheet>();
  validateSheet(sheet, settings.activeSemesters);
  const now = new Date().toISOString();
  const restoreId = uid('aal');
  const claim = { sql: 'EXISTS (SELECT 1 FROM admin_action_logs WHERE id = ?)', args: [restoreId] };
  const [applied] = await db.batch<{ restored: number }>([
    // The audit record is also the transaction's claim. No later statement writes without it.
    db.prepare(`${differences} INSERT INTO admin_action_logs (id, admin_id, action, created_at, details)
      SELECT ?, ?, 'MARKS_VERSION_RESTORED', ?, json_object('version', sheet.version,
        'semester', sheet.semester, 'examId', sheet.exam_id, 'count', (SELECT COUNT(*) FROM edits))
      FROM sheet WHERE sheet.scope = ${scope} AND ${revision} = ?
        AND EXISTS (SELECT 1 FROM edits) AND NOT EXISTS (SELECT 1 FROM edits WHERE exceedsMaximum = 1)
      RETURNING json_extract(details, '$.count') AS restored`).bind(id, restoreId, actor.id, now, expectedRevision),
    captureMarksVersion(db, sheet, 'CHECKPOINT', actor.id, now, claim),
    db.prepare(`${differences} INSERT INTO marks_change_log (
        id, marks_id, student_id, subject_id, exam_id, old_value, new_value, old_absent, new_absent,
        changed_by, changed_at, source, version_restore_id
      ) SELECT 'mcl-' || lower(hex(randomblob(16))), COALESCE(mark_id, 'mrk-' || lower(hex(randomblob(16)))),
        student_id, subject_id, exam_id, oldValue, newValue, oldAbsent, newAbsent, ?, ?, 'MANUAL', ?
      FROM edits WHERE ${claim.sql}`).bind(id, actor.id, now, restoreId, restoreId),
    db.prepare(`DELETE FROM marks WHERE id IN (
      SELECT marks_id FROM marks_change_log WHERE version_restore_id = ? AND new_value IS NULL AND new_absent = 0
    )`).bind(restoreId),
    db.prepare(`INSERT INTO marks (id, student_id, subject_id, exam_id, marks_obtained, is_absent, updated_by, updated_at)
      SELECT marks_id, student_id, subject_id, exam_id, new_value, new_absent, changed_by, changed_at
      FROM marks_change_log WHERE version_restore_id = ? AND (new_value IS NOT NULL OR new_absent = 1)
      ON CONFLICT (student_id, subject_id, exam_id) DO UPDATE SET marks_obtained = excluded.marks_obtained,
        is_absent = excluded.is_absent, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).bind(restoreId),
    captureMarksVersion(db, sheet, 'RESTORE', actor.id, now, claim),
    pruneMarksVersions(db, sheet, claim),
  ]);
  const restored = applied.results[0]?.restored;
  if (!restored) throw new HttpError(409, 'Marks, the roster, or subject limits changed, or there is nothing to restore. Open a fresh preview.');
  return json({ restored });
}

function validateSheet<T extends { semester: number; sameScope: number }>(
  sheet: T | null | undefined, activeSemesters: number[],
): asserts sheet is T {
  if (!sheet) throw new HttpError(404, 'This marks version is no longer available.');
  if (!activeSemesters.includes(sheet.semester)) throw new HttpError(403, 'This semester is disabled.');
  if (!sheet.sameScope) throw new HttpError(409, 'The student roster or subjects have changed since this version. It cannot be restored to the current marksheet.');
}
