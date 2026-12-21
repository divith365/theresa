import { MAX_ROSTER_SELECTION } from '../../shared/roster';
import { assertTeacherRoleLabelsEnabled, getAppModuleSettings } from '../settings';
import { json, readJson, requireAuth } from '../helpers';
import { dayScholarFor, parseStudentHostelStatus, prepareStudentHostelChange } from '../studentHostelStatus';
import { type Env, HttpError, uid } from '../types';

export async function cleanDeletedAttachments(env: Env, objectPattern = '*'): Promise<number> {
  if (env.ATTACHMENTS) {
    const { results } = await env.DB.prepare(
      'SELECT object_key FROM account_attachment_cleanup WHERE object_key GLOB ? LIMIT 100'
    ).bind(objectPattern).all<{ object_key: string }>();
    if (results.length) {
      const keys = results.map((row) => row.object_key);
      const removed = await env.ATTACHMENTS.delete(keys).then(() => true, () => false);
      if (removed) {
        await env.DB.prepare(
          `DELETE FROM account_attachment_cleanup WHERE object_key IN (${keys.map(() => '?').join(', ')})`
        ).bind(...keys).run();
      }
    }
  }
  return (await env.DB.prepare('SELECT COUNT(*) AS count FROM account_attachment_cleanup WHERE object_key GLOB ?')
    .bind(objectPattern)
    .first<{ count: number }>())?.count ?? 0;
}

export async function handleAccountRoutes(path: string, method: string, request: Request, env: Env): Promise<Response | null> {
  const base = '/api/v1/admin/roster-accounts';
  if (path !== base && path !== `${base}/cleanup` && path !== `${base}/security`) return null;
  const admin = await requireAuth(request, env, ['ADMIN']);
  const url = new URL(request.url);

  if (path === `${base}/security` && method === 'POST') {
    const { action, ids, lockedOnly } = await readJson<{ action?: string; ids?: unknown; lockedOnly?: unknown }>(request);
    if ((action !== 'LOCK' && action !== 'UNLOCK' && action !== 'RESET_PIN') ||
        !Array.isArray(ids) || !ids.length || ids.length > MAX_ROSTER_SELECTION ||
        ids.some((id) => typeof id !== 'string' || !id || id.length > 128) ||
        (lockedOnly !== undefined && typeof lockedOnly !== 'boolean') || (action === 'LOCK' && lockedOnly === true)) {
      throw new HttpError(400, `Select up to ${MAX_ROSTER_SELECTION} student or teacher accounts and choose an account action.`);
    }
    if (action === 'LOCK' && !(await getAppModuleSettings(env.DB)).accountLockControlsEnabled) {
      throw new HttpError(403, 'Manual account lock controls are disabled.');
    }
    const now = new Date().toISOString();
    const selected = JSON.stringify([...new Set(ids)]);
    const statusFilter = lockedOnly || action === 'UNLOCK' ? "AND u.status = 'LOCKED'"
      : action === 'LOCK' ? "AND u.status <> 'LOCKED'" : "AND (u.status <> 'PENDING_PIN' OR u.pin_hash IS NOT NULL)";
    const eligible = `u.is_active = 1 AND u.user_type IN ('STUDENT', 'TEACHER')
      AND u.id IN (SELECT value FROM json_each(?)) ${statusFilter}`;
    const update = action === 'LOCK' ? "status = 'LOCKED', locked_at = ?"
      : action === 'UNLOCK' ? "status = CASE WHEN pin_hash IS NULL THEN 'PENDING_PIN' ELSE 'ACTIVE' END, locked_at = NULL"
        : "status = 'PENDING_PIN', pin_hash = NULL, locked_at = NULL";
    const actionLog = action === 'LOCK' ? 'ACCOUNT_LOCKED_BY_ADMIN' : action;
    const [, changed] = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO admin_action_logs (id, admin_id, action, target_user_id, target_name, created_at, details)
         SELECT 'aal-' || lower(hex(randomblob(16))), ?, ?, u.id, COALESCE(t.name, s.name, 'User'), ?, '{"bulk":true}'
         FROM users u LEFT JOIN students s ON s.user_id = u.id LEFT JOIN teachers t ON t.user_id = u.id WHERE ${eligible}`
      ).bind(admin.id, actionLog, now, selected),
      env.DB.prepare(`UPDATE users AS u SET ${update}, failed_attempts = 0 WHERE ${eligible}`)
        .bind(...(action === 'LOCK' ? [now, selected] : [selected])),
    ]);
    return json({ changed: changed.meta.changes });
  }

  if (path === `${base}/cleanup` && method === 'POST') {
    return json({ pendingFiles: await cleanDeletedAttachments(env) });
  }

  if (path === base && method === 'GET') {
    const userType = url.searchParams.get('userType');
    if (userType !== 'STUDENT' && userType !== 'TEACHER') throw new HttpError(400, 'Choose students or teachers.');
    const active = url.searchParams.get('inactive') === 'true' ? 0 : 1;
    const rawSemester = userType === 'STUDENT' ? url.searchParams.get('semester') : null;
    const requestedSemester = rawSemester === null ? null : Number(rawSemester);
    const hostelStatus = userType === 'STUDENT' ? url.searchParams.get('hostelStatus') : null;
    if (hostelStatus !== null && hostelStatus !== 'DAY_SCHOLAR' && hostelStatus !== 'HOSTEL') {
      throw new HttpError(400, 'Choose a valid hostel status filter.');
    }
    if (requestedSemester !== null && (!Number.isInteger(requestedSemester) || requestedSemester < 1 || requestedSemester > 8)) {
      throw new HttpError(400, 'Choose a semester from 1 to 8.');
    }
    const rawPage = Number(url.searchParams.get('page'));
    const page = Number.isSafeInteger(rawPage) ? Math.min(1_000_000, Math.max(1, rawPage)) : 1;
    const q = `%${(url.searchParams.get('q') ?? '').trim().toLowerCase().slice(0, 100)}%`;
    const table = userType === 'STUDENT' ? 'students' : 'teachers';
    const semester = userType === 'STUDENT' ? 'p.semester' : 'NULL';
    const roll = userType === 'STUDENT' ? 'p.roll_number' : 'NULL';
    const roleName = userType === 'TEACHER' ? '(SELECT name FROM role_labels WHERE id = p.role_label_id)' : 'NULL';
    const dayScholar = userType === 'STUDENT' ? dayScholarFor('p.id') : '0';
    const filter = `FROM ${table} p JOIN users u ON u.id = p.user_id
      WHERE u.user_type = ? AND u.is_active = ?
        AND (LOWER(p.name) LIKE ? OR u.phone LIKE ? OR LOWER(COALESCE(${roll}, '')) LIKE ?)
        ${requestedSemester === null ? '' : 'AND p.semester = ?'}
        ${hostelStatus === null ? '' : `AND ${dayScholar} = ?`}`;
    const bindings = requestedSemester === null ? [userType, active, q, q, q] : [userType, active, q, q, q, requestedSemester];
    if (hostelStatus !== null) bindings.push(Number(hostelStatus === 'DAY_SCHOLAR'));
    const allMatching = url.searchParams.get('selection') === 'all';
    const pageSize = allMatching ? MAX_ROSTER_SELECTION : 25;
    const list = (pageNumber: number) => env.DB.prepare(
      `SELECT u.id, p.name, u.phone, ${semester} AS semester, ${roll} AS rollNumber, ${roleName} AS roleLabelName, ${dayScholar} AS dayScholar
       ${filter} ORDER BY p.name COLLATE NOCASE, p.id LIMIT ? OFFSET ?`
    ).bind(...bindings, pageSize, (pageNumber - 1) * pageSize);
    const [count, pending, requested] = await env.DB.batch<Record<string, unknown>>([
      env.DB.prepare(`SELECT COUNT(*) AS total ${filter}`).bind(...bindings),
      env.DB.prepare('SELECT COUNT(*) AS count FROM account_attachment_cleanup'),
      list(allMatching ? 1 : page),
    ]);
    const total = Number(count.results[0]?.total ?? 0);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    if (allMatching && total > MAX_ROSTER_SELECTION) {
      throw new HttpError(400, `Refine your filters to select up to ${MAX_ROSTER_SELECTION} accounts at once.`);
    }
    const currentPage = allMatching ? 1 : Math.min(totalPages, page);
    const items = allMatching || currentPage === page || total === 0 ? requested.results : (await list(currentPage).all()).results;
    return json({ items: items.map((item) => ({ ...item, dayScholar: item.dayScholar === 1 })),
      total, totalPages, page: currentPage, pageSize, pendingFiles: Number(pending.results[0]?.count ?? 0) });
  }

  if (path !== base || method !== 'POST') return null;
  const { userType, action, ids, roleLabelId, semester, hostelStatus } = await readJson<{
    userType?: string; action?: string; ids?: string[]; roleLabelId?: string | null; semester?: number; hostelStatus?: unknown;
  }>(request);
  if ((userType !== 'STUDENT' && userType !== 'TEACHER') ||
      !Array.isArray(ids) || !ids.length || ids.length > MAX_ROSTER_SELECTION ||
      ids.some((id) => typeof id !== 'string' || !id || id.length > 128)) {
    throw new HttpError(400, `Select up to ${MAX_ROSTER_SELECTION} student or teacher accounts.`);
  }
  const uniqueIds = [...new Set(ids)];
  const table = userType === 'STUDENT' ? 'students' : 'teachers';
  const now = new Date().toISOString();
  if (action === 'HOSTEL_STATUS') {
    if (userType !== 'STUDENT') throw new HttpError(400, 'Hostel status can only be set for students.');
    const change = parseStudentHostelStatus(hostelStatus);
    const [eligible, , updated] = await env.DB.batch<{ count: number }>(
      [...prepareStudentHostelChange(env.DB, uniqueIds, change, admin.id, now)],
    );
    if (eligible.results[0]?.count !== uniqueIds.length) {
      throw new HttpError(409, 'A selected student is no longer active. Refresh the list and try again.');
    }
    return json({ changed: updated.meta.changes });
  }
  if (action === 'MOVE_SEMESTER') {
    if (userType !== 'STUDENT' || typeof semester !== 'number' || !Number.isInteger(semester) ||
        !(await getAppModuleSettings(env.DB)).activeSemesters.includes(semester)) {
      throw new HttpError(400, 'Choose an enabled destination semester.');
    }

    // Every statement uses the same eligibility and conflict checks inside one D1 batch.
    const selected = JSON.stringify(uniqueIds);
    const scope = `WITH selected AS (
      SELECT s.id, s.user_id, s.name, s.roll_number, s.semester
      FROM students s JOIN users u ON u.id = s.user_id
      WHERE u.is_active = 1 AND u.user_type = 'STUDENT' AND u.id IN (SELECT value FROM json_each(?1))
    ), moving AS (
      SELECT * FROM selected WHERE semester <> ?2
    ), conflicts AS (
      SELECT candidate.roll_number FROM moving candidate
      JOIN students other ON other.id <> candidate.id AND LOWER(other.roll_number) = LOWER(candidate.roll_number)
      JOIN users u ON u.id = other.user_id AND u.is_active = 1
      WHERE other.semester = ?2 OR other.id IN (SELECT id FROM selected)
    ), eligible AS (
      SELECT * FROM moving WHERE (SELECT COUNT(*) FROM selected) = ?3 AND NOT EXISTS (SELECT 1 FROM conflicts)
    )`;
    const [, check, updated] = await env.DB.batch<Record<string, unknown>>([
      env.DB.prepare(
        `${scope} INSERT INTO admin_action_logs (id, admin_id, action, target_user_id, target_name, created_at, details)
         SELECT 'aal-' || lower(hex(randomblob(16))), ?4, 'STUDENT_SEMESTER_CHANGED', user_id, name, ?5,
                json_object('studentId', id, 'fromSemester', semester, 'toSemester', ?2)
         FROM eligible`
      ).bind(selected, semester, uniqueIds.length, admin.id, now),
      env.DB.prepare(
        `${scope} SELECT (SELECT COUNT(*) FROM selected) AS activeCount,
          (SELECT roll_number FROM conflicts LIMIT 1) AS conflictingRoll, (SELECT COUNT(*) FROM eligible) AS eligibleCount`
      ).bind(selected, semester, uniqueIds.length),
      env.DB.prepare(
        `${scope} UPDATE students SET semester = ?2, year = ?4 WHERE id IN (SELECT id FROM eligible)`
      ).bind(selected, semester, uniqueIds.length, Math.ceil(semester / 2)),
    ]);
    const selection = check.results[0];
    if (selection?.activeCount !== uniqueIds.length) {
      throw new HttpError(409, 'A selected account is no longer active. Refresh the list and try again.');
    }
    if (selection.conflictingRoll != null) {
      throw new HttpError(409, `Roll number ${selection.conflictingRoll} would be duplicated in Semester ${semester}. No students were moved.`);
    }
    return json({ changed: updated.meta.changes });
  }

  if (action === 'ASSIGN_ROLE') {
    if (userType !== 'TEACHER' ||
        (roleLabelId !== null && (typeof roleLabelId !== 'string' || !roleLabelId || roleLabelId.length > 128))) {
      throw new HttpError(400, 'Choose a teacher role or clear the role assignment.');
    }
    await assertTeacherRoleLabelsEnabled(env.DB);
    const selected = JSON.stringify(uniqueIds);
    const roleIsValid = '(? IS NULL OR EXISTS (SELECT 1 FROM role_labels WHERE id = ?))';
    const eligible = `u.user_type = 'TEACHER' AND u.is_active = 1
      AND u.id IN (SELECT value FROM json_each(?)) AND t.role_label_id IS NOT ? AND ${roleIsValid}`;
    const [role, , updated] = await env.DB.batch<Record<string, unknown>>([
      env.DB.prepare(`SELECT ${roleIsValid} AS valid`).bind(roleLabelId, roleLabelId),
      env.DB.prepare(
        `INSERT INTO admin_action_logs (id, admin_id, action, target_user_id, target_name, created_at, details)
         SELECT 'aal-' || lower(hex(randomblob(16))), ?, 'ROLE_ASSIGNED', u.id, t.name, ?,
                json_object('roleLabel', (SELECT name FROM role_labels WHERE id = ?))
         FROM teachers t JOIN users u ON u.id = t.user_id WHERE ${eligible}`
      ).bind(admin.id, now, roleLabelId, selected, roleLabelId, roleLabelId, roleLabelId),
      env.DB.prepare(
        `UPDATE teachers SET role_label_id = ?, updated_at = ? WHERE id IN (
          SELECT t.id FROM teachers t JOIN users u ON u.id = t.user_id WHERE ${eligible}
        )`
      ).bind(roleLabelId, now, selected, roleLabelId, roleLabelId, roleLabelId),
    ]);
    if (role.results[0]?.valid !== 1) throw new HttpError(404, 'Selected teacher role no longer exists.');
    return json({ changed: updated.meta.changes });
  }

  if (action === 'DEACTIVATE') {
    const selected = JSON.stringify(uniqueIds);
    const eligible = `u.user_type = ? AND u.is_active = 1 AND u.id IN (SELECT value FROM json_each(?))
      AND EXISTS (SELECT 1 FROM ${table} p WHERE p.user_id = u.id)`;
    const [, updated] = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO admin_action_logs (id, admin_id, action, target_user_id, target_name, created_at, details)
         SELECT 'aal-' || lower(hex(randomblob(16))), ?, ?, u.id, p.name, ?, '{}'
         FROM users u JOIN ${table} p ON p.user_id = u.id WHERE ${eligible}`
      ).bind(admin.id, `${userType}_DEACTIVATED`, now, userType, selected),
      env.DB.prepare(`UPDATE users AS u SET is_active = 0 WHERE ${eligible}`).bind(userType, selected),
    ]);
    return json({ changed: updated.meta.changes });
  }

  if (action === 'PURGE') {
    return purgeInactiveAccounts(env, admin.id, userType, uniqueIds, now);
  }

  if (action !== 'REACTIVATE') throw new HttpError(400, 'Choose a valid account action.');

  const scope = `WITH selected AS (
    SELECT u.id, p.name FROM users u JOIN ${table} p ON p.user_id = u.id
    WHERE u.user_type = ? AND u.is_active = 0 AND u.id IN (SELECT value FROM json_each(?))
  ), conflicts AS (${userType === 'STUDENT' ? `
    SELECT candidate.roll_number FROM students candidate JOIN selected wanted ON wanted.id = candidate.user_id
    JOIN students other ON other.id <> candidate.id AND other.semester = candidate.semester
      AND LOWER(other.roll_number) = LOWER(candidate.roll_number)
    JOIN users u ON u.id = other.user_id
    WHERE u.is_active = 1 OR other.user_id IN (SELECT id FROM selected)
  ` : 'SELECT NULL AS roll_number WHERE 0'}), eligible AS (
    SELECT id, name FROM selected
    WHERE (SELECT COUNT(*) FROM selected) = ? AND NOT EXISTS (SELECT 1 FROM conflicts)
  )`;
  const selected = JSON.stringify(uniqueIds);
  const [check, , updated] = await env.DB.batch<Record<string, unknown>>([
    env.DB.prepare(
      `${scope} SELECT (SELECT COUNT(*) FROM selected) AS inactiveCount,
       (SELECT roll_number FROM conflicts LIMIT 1) AS conflictingRoll, (SELECT COUNT(*) FROM eligible) AS eligibleCount`
    ).bind(userType, selected, uniqueIds.length),
    env.DB.prepare(
      `${scope}
       INSERT INTO admin_action_logs (id, admin_id, action, target_user_id, target_name, created_at, details)
       SELECT 'aal-' || lower(hex(randomblob(16))), ?, ?, id, name, ?, '{}' FROM eligible`
    ).bind(userType, selected, uniqueIds.length, admin.id, `${userType}_REACTIVATED`, now),
    env.DB.prepare(`${scope} UPDATE users SET is_active = 1 WHERE id IN (SELECT id FROM eligible)`)
      .bind(userType, selected, uniqueIds.length),
  ]);
  if (check.results[0]?.inactiveCount !== uniqueIds.length) {
    throw new HttpError(409, 'Some selected accounts are no longer inactive. Refresh the list and try again.');
  }
  if (check.results[0]?.conflictingRoll != null) {
    throw new HttpError(409, `Roll number ${check.results[0].conflictingRoll} would be duplicated. No accounts were reactivated.`);
  }
  return json({ changed: updated.meta.changes });
}

async function purgeInactiveAccounts(
  env: Env,
  adminId: string,
  userType: 'STUDENT' | 'TEACHER',
  userIds: string[],
  now: string,
): Promise<Response> {
  const table = userType === 'STUDENT' ? 'students' : 'teachers';
  const selection = JSON.stringify(userIds);
  // The full selection must still be inactive. Recheck inside the transaction so
  // a stale selection can't delete some people while skipping others.
  const scope = `WITH eligible AS (
    SELECT id, phone FROM users WHERE user_type = ? AND is_active = 0
      AND id IN (SELECT value FROM json_each(?))
  ), target_users AS (
    SELECT id, phone FROM eligible WHERE (SELECT COUNT(*) FROM eligible) = ?
  ), target_profiles AS (
    SELECT id FROM ${table} WHERE user_id IN (SELECT id FROM target_users)
  )`;
  const users = '(SELECT id FROM target_users)';
  const profiles = '(SELECT id FROM target_profiles)';
  const statements: D1PreparedStatement[] = [];
  const add = (sql: string, ...bindings: string[]) => {
    statements.push(env.DB.prepare(`${scope} ${sql}`).bind(userType, selection, userIds.length, ...bindings));
  };

  if (userType === 'STUDENT') {
    add(`INSERT OR IGNORE INTO account_attachment_cleanup (object_key)
         SELECT receipt_r2_key FROM student_fee_receipts WHERE student_id IN ${profiles} AND receipt_r2_key <> ''`);
    for (const related of ['student_fee_receipts', 'student_fee_targets', 'hostel_fee_targets',
      'marks_change_log', 'marks', 'student_contact_details']) {
      add(`DELETE FROM ${related} WHERE student_id IN ${profiles}`);
    }
  } else {
    for (const related of ['teacher_attendance', 'teacher_leaves', 'teacher_leave_allocations',
      'teacher_wfh_permissions', 'teacher_photos']) {
      add(`DELETE FROM ${related} WHERE teacher_id IN ${profiles}`);
    }
  }

  add(`INSERT OR IGNORE INTO account_attachment_cleanup (object_key)
       SELECT attachment_r2_key FROM notices WHERE created_by IN ${users}
         AND attachment_r2_key IS NOT NULL AND attachment_r2_key <> ''`);
  add(`DELETE FROM notice_reads WHERE user_id IN ${users} OR notice_id IN
       (SELECT id FROM notices WHERE created_by IN ${users})`);
  add(`DELETE FROM notices WHERE created_by IN ${users}`);
  add(`DELETE FROM push_subscriptions WHERE user_id IN ${users}`);
  add(`DELETE FROM student_activity_logs WHERE student_user_id IN ${users} OR actor_user_id IN ${users}`);
  add(`DELETE FROM upload_logs WHERE uploaded_by IN ${users}`);
  add(`DELETE FROM bulk_previews WHERE created_by IN ${users}`);
  add(`DELETE FROM login_logs WHERE user_id IN ${users} OR phone_attempted IN (SELECT phone FROM target_users)`);
  add(`DELETE FROM admin_action_logs WHERE target_user_id IN ${users}`);
  add(`UPDATE marks SET updated_by = '' WHERE updated_by IN ${users}`);
  add(`UPDATE marks_change_log SET changed_by = '' WHERE changed_by IN ${users}`);
  for (const [related, field] of [
    ['app_settings', 'updated_by'], ['college_holidays', 'created_by'],
    ['student_fee_targets', 'updated_by'], ['student_fee_receipts', 'reviewed_by'],
    ['teacher_leave_allocations', 'updated_by'], ['teacher_leaves', 'reviewed_by'],
    ['teacher_wfh_permissions', 'updated_by'], ['users', 'created_by'], ['students', 'created_by'],
  ]) {
    add(`UPDATE ${related} SET ${field} = NULL WHERE ${field} IN ${users}`);
  }
  add(
    `INSERT INTO admin_action_logs (id, admin_id, action, target_user_id, target_name, created_at, details)
     SELECT 'aal-' || lower(hex(randomblob(16))), ?, ?, NULL, NULL, ?, '{}' FROM target_users`,
    adminId, `${userType}_PERMANENTLY_DELETED`, now
  );
  add(`DELETE FROM ${table} WHERE user_id IN ${users}`);
  add(`DELETE FROM users WHERE id IN ${users}`);
  const results = await env.DB.batch(statements);
  const changed = results.at(-1)?.meta.changes ?? 0;
  if (changed !== userIds.length) {
    throw new HttpError(409, 'One or more accounts are no longer inactive. Refresh the list before deleting.');
  }

  const pendingFiles = await cleanDeletedAttachments(env).catch(() => null);
  return json({ changed, pendingFiles });
}
