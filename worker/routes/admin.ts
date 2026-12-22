import { parseTeacherEmployment, type TeacherEmploymentPatch } from '../../shared/teacherEmployment';
import { BIRTHDAY_FORMAT_ERROR, normalizeBirthday } from '../../shared/birthday';
import { teacherBulkAddDetails, TEACHER_BULK_DATE_COLUMNS, type TeacherUpdateValues } from '../../shared/teacherBulkUpdate';
import { hashPin } from '../crypto';
import { handleTeacherBulkUpdate } from './teacherBulkUpdate';
import { parseUploadedSpreadsheet } from '../excel';
import {
  isPhoneTaken,
  isValidIndianPhone,
  json,
  normalizeIndianPhone,
  readJson,
  recordAdminAction,
  recordStudentActivity,
  requireAuth,
  validatePinFormat,
} from '../helpers';
import { assertTeacherRoleLabelsEnabled, getAppModuleSettings } from '../settings';
import { type AccountStatus, type Env, HttpError, uid, type UserType } from '../types';

type TeacherUpdate = TeacherEmploymentPatch & {
  birthday?: string | null;
  name?: string;
  phone?: string;
  roleLabelId?: string | null;
  qualification?: string;
  emergencyContact?: string | null;
  email?: string | null;
};
type BulkTeacherRow = Pick<TeacherUpdateValues, 'name' | 'phone'> & Partial<TeacherUpdateValues> & { rowNumber: number };

export async function handleAdminRoutes(
  path: string,
  method: string,
  request: Request,
  env: Env
): Promise<Response | null> {
  if (path.startsWith('/api/v1/teachers/bulk-update/')) {
    return handleTeacherBulkUpdate(path, method, request, env);
  }
  // Stats
  if (path === '/api/v1/admin/stats' && method === 'GET') {
    await requireAuth(request, env, ['ADMIN']);
    const cutoff24h = new Date(Date.now() - 24 * 3600 * 1000).toISOString();

    const stats = await env.DB.prepare(
      `SELECT
         (SELECT COUNT(*) FROM students s JOIN users u ON u.id = s.user_id WHERE u.is_active = 1) AS totalStudents,
         (SELECT COUNT(*) FROM teachers t JOIN users u ON u.id = t.user_id WHERE u.is_active = 1) AS totalTeachers,
         (SELECT COUNT(*) FROM users WHERE is_active = 1 AND status = 'PENDING_PIN') AS pendingPinCount,
         (SELECT COUNT(*) FROM users WHERE is_active = 1 AND status = 'LOCKED') AS lockedCount,
         (SELECT COUNT(*) FROM login_logs WHERE created_at >= ?
            AND result IN ('FAIL_WRONG_PIN', 'FAIL_LOCKED', 'FAIL_UNKNOWN_PHONE', 'FAIL_DEACTIVATED')) AS failedLogins24h,
         (SELECT uploaded_at FROM upload_logs WHERE upload_type = 'MARKS'
            ORDER BY uploaded_at DESC LIMIT 1) AS lastMarksUploadAt`
    ).bind(cutoff24h).first();

    return json(stats);
  }

  // Locked Users
  if (path === '/api/v1/admin/accounts/bulk-lock' && method === 'POST') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    if (!(await getAppModuleSettings(env.DB)).accountLockControlsEnabled) {
      throw new HttpError(403, 'Manual account lock controls are disabled by admin.');
    }
    const body = await readJson<{ userType?: UserType; action?: 'LOCK' | 'UNLOCK' }>(request);
    if (!['TEACHER', 'STUDENT'].includes(body.userType ?? '') || !['LOCK', 'UNLOCK'].includes(body.action ?? '')) {
      throw new HttpError(400, 'Choose teachers or students and lock or unlock.');
    }
    const now = body.action === 'LOCK' ? new Date().toISOString() : null;
    const result = await env.DB.prepare(
      body.action === 'LOCK'
        ? `UPDATE users SET status = 'LOCKED', failed_attempts = 0, locked_at = ?
           WHERE is_active = 1 AND user_type = ? AND status != 'LOCKED'`
        : `UPDATE users SET status = CASE WHEN pin_hash IS NULL THEN 'PENDING_PIN' ELSE 'ACTIVE' END,
             failed_attempts = 0, locked_at = NULL
           WHERE is_active = 1 AND user_type = ? AND status = 'LOCKED'`
    ).bind(...(body.action === 'LOCK' ? [now, body.userType] : [body.userType])).run();
    await recordAdminAction(env.DB, admin.id, body.action === 'LOCK' ? 'ACCOUNTS_BULK_LOCKED' : 'ACCOUNTS_BULK_UNLOCKED', null,
      `${body.userType === 'TEACHER' ? 'Teachers' : 'Students'} (${result.meta.changes} accounts)`);
    return json({ ok: true, changed: result.meta.changes });
  }

  const lockMatch = path.match(/^\/api\/v1\/users\/([^/]+)\/lock$/);
  if (lockMatch && method === 'POST') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    const targetId = decodeURIComponent(lockMatch[1]);
    const target = await env.DB.prepare(
      `SELECT u.id, u.user_type, u.is_super_admin, COALESCE(t.name, s.name, 'User') AS name
       FROM users u LEFT JOIN teachers t ON t.user_id = u.id LEFT JOIN students s ON s.user_id = u.id
       WHERE u.id = ? AND u.is_active = 1 AND (u.user_type != 'ADMIN' OR u.is_super_admin = 0)`
    ).bind(targetId).first<{ id: string; user_type: UserType; is_super_admin: number; name: string }>();
    if (!target) throw new HttpError(404, 'User not found.');
    if (target.user_type === 'ADMIN') {
      if (!admin.isSuperAdmin) throw new HttpError(403, 'Super Admin access required to lock the College Admin.');
    } else if (!(await getAppModuleSettings(env.DB)).accountLockControlsEnabled) {
      throw new HttpError(403, 'Manual account lock controls are disabled by admin.');
    }
    await env.DB.prepare("UPDATE users SET status = 'LOCKED', locked_at = ?, failed_attempts = 0 WHERE id = ?")
      .bind(new Date().toISOString(), target.id).run();
    await recordAdminAction(env.DB, admin.id, 'ACCOUNT_LOCKED_BY_ADMIN', target.id, target.name);
    return json({ ok: true });
  }

  if (path === '/api/v1/admin/locked-users' && method === 'GET') {
    await requireAuth(request, env, ['ADMIN']);
    const rows = await env.DB.prepare(
      `SELECT u.id AS user_id, u.user_type, u.phone, u.failed_attempts, u.locked_at,
              t.name AS teacher_name, r.name AS role_label_name,
              s.name AS student_name, s.roll_number
       FROM users u
       LEFT JOIN teachers t ON t.user_id = u.id
       LEFT JOIN role_labels r ON r.id = t.role_label_id
       LEFT JOIN students s ON s.user_id = u.id
       WHERE u.is_active = 1 AND u.status = 'LOCKED'
       ORDER BY u.locked_at DESC`
    ).all<{
      user_id: string;
      user_type: UserType;
      phone: string;
      failed_attempts: number;
      locked_at: string | null;
      teacher_name: string | null;
      role_label_name: string | null;
      student_name: string | null;
      roll_number: string | null;
    }>();

    return json(
      rows.results.map((r) => ({
        userId: r.user_id,
        userType: r.user_type,
        name: r.teacher_name ?? r.student_name ?? 'User',
        phone: r.phone,
        rollNumber: r.roll_number ?? undefined,
        roleLabelName: r.role_label_name,
        failedAttempts: r.failed_attempts,
        lockedAt: r.locked_at,
      }))
    );
  }

  if (path === '/api/v1/superadmin/admin-accounts' && method === 'GET') {
    const superAdmin = await requireAuth(request, env, ['ADMIN']);
    if (!superAdmin.isSuperAdmin) throw new HttpError(403, 'Super Admin access required.');
    const rows = await env.DB.prepare(
      `SELECT id, phone, status, failed_attempts, locked_at, must_change_pin FROM users
       WHERE user_type = 'ADMIN' AND is_super_admin = 0 AND is_active = 1 ORDER BY created_at ASC`
    ).all<{ id: string; phone: string; status: AccountStatus; failed_attempts: number; locked_at: string | null; must_change_pin: number }>();
    return json(rows.results.map((r) => ({ userId: r.id, phone: r.phone, status: r.status, failedAttempts: r.failed_attempts, lockedAt: r.locked_at, mustChangePin: r.must_change_pin === 1 })));
  }

  if (path === '/api/v1/superadmin/admin-accounts' && method === 'POST') {
    const superAdmin = await requireAuth(request, env, ['ADMIN']);
    if (!superAdmin.isSuperAdmin) throw new HttpError(403, 'Super Admin access required.');
    const body = await readJson<{ phone?: string; temporaryPin?: string }>(request);
    const phone = normalizeIndianPhone(typeof body.phone === 'string' ? body.phone : '');
    if (!isValidIndianPhone(phone)) throw new HttpError(400, 'Enter a valid 10-digit Indian mobile number.');
    const temporaryPin = typeof body.temporaryPin === 'string' ? body.temporaryPin : '';
    validatePinFormat(temporaryPin);

    const userId = uid('usr');
    const result = await env.DB.prepare(
      `INSERT INTO users (id, phone, user_type, pin_hash, status, created_at, created_by, must_change_pin)
       VALUES (?, ?, 'ADMIN', ?, 'ACTIVE', ?, ?, 1)
       ON CONFLICT(phone) DO NOTHING`
    ).bind(userId, phone, await hashPin(temporaryPin), new Date().toISOString(), superAdmin.id).run();
    if (result.meta.changes !== 1) throw new HttpError(409, 'That phone number is already used by another account.');
    await recordAdminAction(env.DB, superAdmin.id, 'COLLEGE_ADMIN_CREATED', userId, phone);
    return json({ userId }, 201);
  }

  const collegeAdminReset = path.match(/^\/api\/v1\/superadmin\/admin-accounts\/([^/]+)\/reset-pin$/);
  if (collegeAdminReset && method === 'POST') {
    const superAdmin = await requireAuth(request, env, ['ADMIN']);
    if (!superAdmin.isSuperAdmin) throw new HttpError(403, 'Super Admin access required.');
    const userId = decodeURIComponent(collegeAdminReset[1]);
    const body = await readJson<{ temporaryPin?: string }>(request);
    const temporaryPin = typeof body.temporaryPin === 'string' ? body.temporaryPin : '';
    validatePinFormat(temporaryPin);

    const result = await env.DB.prepare(
      `UPDATE users SET pin_hash = ?, must_change_pin = 1, session_version = session_version + 1,
         status = 'ACTIVE', failed_attempts = 0, locked_at = NULL
       WHERE id = ? AND user_type = 'ADMIN' AND is_super_admin = 0 AND is_active = 1`
    ).bind(await hashPin(temporaryPin), userId).run();
    if (result.meta.changes !== 1) throw new HttpError(404, 'College Admin account not found.');
    await recordAdminAction(env.DB, superAdmin.id, 'COLLEGE_ADMIN_PIN_RESET', userId, 'Temporary PIN set');
    return json({ ok: true });
  }

  const superAdminAccountMatch = path.match(/^\/api\/v1\/superadmin\/admin-accounts\/([^/]+)$/);
  if (superAdminAccountMatch && method === 'PATCH') {
    const superAdmin = await requireAuth(request, env, ['ADMIN']);
    if (!superAdmin.isSuperAdmin) throw new HttpError(403, 'Super Admin access required.');
    const targetId = decodeURIComponent(superAdminAccountMatch[1]);
    const body = await readJson<{ phone?: string }>(request);
    const phone = normalizeIndianPhone(body.phone ?? '');
    if (!isValidIndianPhone(phone)) throw new HttpError(400, 'Enter a valid 10-digit Indian mobile number.');
    const target = await env.DB.prepare("SELECT id FROM users WHERE id = ? AND user_type = 'ADMIN' AND is_super_admin = 0 AND is_active = 1")
      .bind(targetId).first<{ id: string }>();
    if (!target) throw new HttpError(404, 'College Admin account not found.');
    if (await isPhoneTaken(env.DB, phone, target.id)) throw new HttpError(409, 'That phone number is already used by another account.');
    await env.DB.prepare('UPDATE users SET phone = ? WHERE id = ?').bind(phone, target.id).run();
    await recordAdminAction(env.DB, superAdmin.id, 'COLLEGE_ADMIN_PHONE_UPDATED', target.id, phone);
    return json({ ok: true, phone });
  }

  // Reset PIN
  const resetMatch = path.match(/^\/api\/v1\/users\/([^/]+)\/reset-pin$/);
  if (resetMatch && method === 'POST') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    const targetId = decodeURIComponent(resetMatch[1]);
    const target = await env.DB.prepare(
      `SELECT u.id, u.user_type, COALESCE(t.name, s.name, 'User') AS name
       FROM users u
       LEFT JOIN teachers t ON t.user_id = u.id
       LEFT JOIN students s ON s.user_id = u.id
       WHERE u.id = ? AND u.is_active = 1`
    )
      .bind(targetId)
      .first<{ id: string; user_type: UserType; name: string }>();

    if (!target) throw new HttpError(404, 'User not found.');
    if (target.user_type === 'ADMIN') {
      throw new HttpError(400, 'Use Change PIN in Profile to update the Admin PIN.');
    }

    await env.DB.prepare(
      "UPDATE users SET pin_hash = NULL, status = 'PENDING_PIN', failed_attempts = 0, locked_at = NULL WHERE id = ?"
    )
      .bind(target.id)
      .run();

    await recordAdminAction(env.DB, admin.id, 'PIN_RESET', target.id, target.name);
    if (target.user_type === 'STUDENT') {
      await recordStudentActivity(env.DB, {
        studentUserId: target.id,
        actorUserId: admin.id,
        actorName: admin.name,
        actorRole: 'ADMIN',
        category: 'ACCOUNT',
        action: 'PIN_RESET',
        summary: 'Admin reset PIN (account set to Pending PIN)',
      }).catch(() => {});
    }
    return json({ ok: true });
  }

  // Unlock User
  const unlockMatch = path.match(/^\/api\/v1\/users\/([^/]+)\/unlock$/);
  if (unlockMatch && method === 'POST') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    const targetId = decodeURIComponent(unlockMatch[1]);
    const target = await env.DB.prepare(
      `SELECT u.id, u.user_type, u.is_super_admin, u.pin_hash, u.status, COALESCE(t.name, s.name, 'User') AS name
       FROM users u
       LEFT JOIN teachers t ON t.user_id = u.id
       LEFT JOIN students s ON s.user_id = u.id
       WHERE u.id = ? AND u.is_active = 1`
    )
      .bind(targetId)
      .first<{ id: string; user_type: UserType; is_super_admin: number; pin_hash: string | null; status: AccountStatus; name: string }>();

    if (!target) throw new HttpError(404, 'User not found.');
    if (target.user_type === 'ADMIN' && (!admin.isSuperAdmin || target.is_super_admin === 1)) {
      throw new HttpError(403, 'Only Super Admin can unlock the College Admin account.');
    }
    if (target.status !== 'LOCKED') throw new HttpError(400, 'Account is not locked.');

    const nextStatus: AccountStatus = target.pin_hash ? 'ACTIVE' : 'PENDING_PIN';
    await env.DB.prepare(
      'UPDATE users SET status = ?, failed_attempts = 0, locked_at = NULL WHERE id = ?'
    )
      .bind(nextStatus, target.id)
      .run();

    await recordAdminAction(env.DB, admin.id, 'UNLOCK', target.id, target.name);
    if (target.user_type === 'STUDENT') {
      await recordStudentActivity(env.DB, {
        studentUserId: target.id,
        actorUserId: admin.id,
        actorName: admin.name,
        actorRole: 'ADMIN',
        category: 'ACCOUNT',
        action: 'ACCOUNT_UNLOCKED',
        summary: 'Admin unlocked student account',
      }).catch(() => {});
    }
    return json({ ok: true });
  }

  // Roles CRUD
  if (path === '/api/v1/roles' && method === 'GET') {
    await requireAuth(request, env, ['ADMIN']);
    await assertTeacherRoleLabelsEnabled(env.DB);
    const rows = await env.DB.prepare(
      'SELECT id, name, created_at FROM role_labels ORDER BY name ASC'
    ).all<{ id: string; name: string; created_at: string }>();
    return json(rows.results.map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at })));
  }

  if (path === '/api/v1/roles' && method === 'POST') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    await assertTeacherRoleLabelsEnabled(env.DB);
    const body = await readJson<{ name?: string }>(request);
    const trimmed = (body.name ?? '').trim();
    if (!trimmed) throw new HttpError(400, 'Role name is required.');

    const dup = await env.DB.prepare('SELECT id FROM role_labels WHERE LOWER(name) = LOWER(?)')
      .bind(trimmed)
      .first();
    if (dup) throw new HttpError(409, `Role "${trimmed}" already exists.`);

    const role = { id: uid('role'), name: trimmed, createdAt: new Date().toISOString() };
    await env.DB.prepare('INSERT INTO role_labels (id, name, created_at) VALUES (?, ?, ?)')
      .bind(role.id, role.name, role.createdAt)
      .run();
    await recordAdminAction(env.DB, admin.id, 'ROLE_CREATED', null, role.name);
    return json(role, 201);
  }

  const roleMatch = path.match(/^\/api\/v1\/roles\/([^/]+)$/);
  if (roleMatch && method === 'PATCH') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    await assertTeacherRoleLabelsEnabled(env.DB);
    const roleId = decodeURIComponent(roleMatch[1]);
    const body = await readJson<{ name?: string }>(request);
    const trimmed = (body.name ?? '').trim();
    if (!trimmed) throw new HttpError(400, 'Role name is required.');

    const existing = await env.DB.prepare('SELECT id, name, created_at FROM role_labels WHERE id = ?')
      .bind(roleId)
      .first<{ id: string; name: string; created_at: string }>();
    if (!existing) throw new HttpError(404, 'Role label not found.');

    const dup = await env.DB.prepare(
      'SELECT id FROM role_labels WHERE id != ? AND LOWER(name) = LOWER(?)'
    )
      .bind(roleId, trimmed)
      .first();
    if (dup) throw new HttpError(409, `Role "${trimmed}" already exists.`);

    await env.DB.prepare('UPDATE role_labels SET name = ? WHERE id = ?').bind(trimmed, roleId).run();
    await recordAdminAction(env.DB, admin.id, 'ROLE_UPDATED', null, trimmed, {
      oldName: existing.name,
      newName: trimmed,
    });
    return json({ id: existing.id, name: trimmed, createdAt: existing.created_at });
  }

  if (roleMatch && method === 'DELETE') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    await assertTeacherRoleLabelsEnabled(env.DB);
    const roleId = decodeURIComponent(roleMatch[1]);
    const existing = await env.DB.prepare('SELECT id, name FROM role_labels WHERE id = ?')
      .bind(roleId)
      .first<{ id: string; name: string }>();
    if (!existing) throw new HttpError(404, 'Role label not found.');

    const assigned = await env.DB.prepare(
      'SELECT COUNT(*) AS c FROM teachers t JOIN users u ON u.id = t.user_id WHERE u.is_active = 1 AND t.role_label_id = ?'
    )
      .bind(roleId)
      .first<{ c: number }>();

    if ((assigned?.c ?? 0) > 0) {
      throw new HttpError(
        409,
        `Cannot delete "${existing.name}" because it is assigned to ${assigned?.c} active teacher(s).`
      );
    }
    await env.DB.prepare('DELETE FROM role_labels WHERE id = ?').bind(roleId).run();
    await recordAdminAction(env.DB, admin.id, 'ROLE_DELETED', null, existing.name);
    return json({ ok: true });
  }

  // Teachers List & Create
  if (path === '/api/v1/teachers' && method === 'GET') {
    await requireAuth(request, env, ['ADMIN']);
    const url = new URL(request.url);
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const sort = url.searchParams.get('sort');
    const nameDirection = sort === 'name_desc' ? 'DESC' : 'ASC';
    const statusOrder = sort === 'status_asc' ? 'u.status ASC, '
      : sort === 'status_desc' ? 'u.status DESC, ' : '';
    const page = Math.max(1, Number(url.searchParams.get('page') ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get('pageSize') ?? 25) || 25));

    const whereClause = q
      ? "WHERE u.is_active = 1 AND (LOWER(t.name) LIKE ? OR u.phone LIKE ? OR LOWER(COALESCE(r.name, '')) LIKE ?)"
      : 'WHERE u.is_active = 1';
    const likeQ = `%${q}%`;

    const countStmt = q
      ? env.DB.prepare(
          `SELECT COUNT(*) AS c FROM teachers t JOIN users u ON u.id = t.user_id LEFT JOIN role_labels r ON r.id = t.role_label_id ${whereClause}`
        ).bind(likeQ, likeQ, likeQ)
      : env.DB.prepare(
          `SELECT COUNT(*) AS c FROM teachers t JOIN users u ON u.id = t.user_id ${whereClause}`
        );

    const listSql = `SELECT t.id, t.user_id, t.name, u.phone, u.status, u.failed_attempts, u.is_active,
              t.role_label_id, r.name AS role_label_name, t.photo_url, t.qualification, t.emergency_contact,
              t.email, t.designation, t.joining_date, t.birthday, t.updated_at, t.created_at
       FROM teachers t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN role_labels r ON r.id = t.role_label_id
       ${whereClause}
       ORDER BY ${statusOrder}t.name COLLATE NOCASE ${nameDirection}, t.id
       LIMIT ? OFFSET ?`;

    type TeacherListRow = Parameters<typeof mapTeacherRow>[0];
    const listStmt = (pageNumber: number) => {
      const offset = (pageNumber - 1) * pageSize;
      return q
        ? env.DB.prepare(listSql).bind(likeQ, likeQ, likeQ, pageSize, offset)
        : env.DB.prepare(listSql).bind(pageSize, offset);
    };
    const [count, requestedRows] = await env.DB.batch<unknown>([countStmt, listStmt(page)]);
    const total = (count.results[0] as { c: number } | undefined)?.c ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const rows = safePage === page || total === 0
      ? requestedRows.results as TeacherListRow[]
      : (await listStmt(safePage).all<TeacherListRow>()).results;

    return json({
      items: rows.map(mapTeacherRow),
      total,
      page: safePage,
      pageSize,
      totalPages,
    });
  }

  if (path === '/api/v1/teachers' && method === 'POST') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    const body = await readJson<TeacherUpdate>(request);
    const birthday = normalizeBirthday(body.birthday);
    if (body.birthday != null && !birthday) throw new HttpError(400, BIRTHDAY_FORMAT_ERROR);
    const employment = parseTeacherEmployment(body);
    if (employment.error) throw new HttpError(400, employment.error);
    const { designation = null, joiningDate = null } = employment;
    const name = (body.name ?? '').trim();
    const rawPhone = body.phone ?? '';
    const phone = normalizeIndianPhone(rawPhone);
    const email = readTeacherEmail(body.email);
    const qualification = (body.qualification ?? '').trim();
    const rawEmergencyContact = (body.emergencyContact ?? '').trim();
    const emergencyContact = rawEmergencyContact ? normalizeIndianPhone(rawEmergencyContact) : null;

    if (!name) throw new HttpError(400, 'Teacher name is required.');
    if (name.length > 100) throw new HttpError(400, 'Teacher name must be 100 characters or fewer.');
    if (rawPhone.replace(/\D/g, '').length > 10) throw new HttpError(400, 'Teacher mobile number cannot exceed 10 digits.');
    if (!isValidIndianPhone(phone)) throw new HttpError(400, 'Enter a valid 10-digit Indian mobile number.');
    if (qualification.length > 160) throw new HttpError(400, 'Qualification must be 160 characters or fewer.');
    if (rawEmergencyContact && rawEmergencyContact.replace(/\D/g, '').length > 10) {
      throw new HttpError(400, 'Emergency contact cannot exceed 10 digits.');
    }
    if (rawEmergencyContact && !isValidIndianPhone(rawEmergencyContact)) {
      throw new HttpError(400, 'Enter a valid 10-digit Indian emergency contact number.');
    }
    if (await isPhoneTaken(env.DB, phone)) {
      throw new HttpError(409, `Phone number ${phone} is already registered to another account.`);
    }

    let role: { id: string; name: string } | null = null;
    if (body.roleLabelId) {
      await assertTeacherRoleLabelsEnabled(env.DB);
      role = await env.DB.prepare('SELECT id, name FROM role_labels WHERE id = ?')
        .bind(body.roleLabelId)
        .first<{ id: string; name: string }>();
      if (!role) throw new HttpError(404, 'Selected role label not found.');
    }

    const now = new Date().toISOString();
    const userId = uid('usr-tch');
    const teacherId = uid('tch');

    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO users (id, phone, user_type, pin_hash, status, failed_attempts, is_active, created_at, created_by) VALUES (?, ?, 'TEACHER', NULL, 'PENDING_PIN', 0, 1, ?, ?)"
      ).bind(userId, phone, now, admin.id),
      env.DB.prepare(
        `INSERT INTO teachers (id, user_id, name, role_label_id, qualification, emergency_contact,
          email, designation, joining_date, birthday, updated_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(teacherId, userId, name, role?.id ?? null, qualification || null, emergencyContact, email, designation, joiningDate, birthday, now, now),
    ]);

    await recordAdminAction(env.DB, admin.id, 'TEACHER_CREATED', userId, name, {
      phone,
      roleLabel: role?.name ?? null,
    });

    return json(
      {
        id: teacherId,
        userId,
        name,
        phone,
        status: 'PENDING_PIN',
        failedAttempts: 0,
        isActive: true,
        roleLabelId: role?.id ?? null,
        roleLabelName: role?.name ?? null,
        photoUrl: null,
        qualification: qualification || null,
        designation,
        joiningDate,
        birthday,
        emergencyContact,
        email,
        updatedAt: now,
        createdAt: now,
      },
      201
    );
  }

  // Teachers Bulk Upload
  if (path === '/api/v1/teachers/bulk/preview' && method === 'POST') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) throw new HttpError(400, 'Excel or CSV file is required.');

    const parsed = await parseUploadedSpreadsheet(file, undefined, TEACHER_BULK_DATE_COLUMNS);
    if (parsed.headers.some((header) => ['teacher id', 'status', 'new name', 'new phone', 'new qualification'].includes(header))) {
      throw new HttpError(400, 'This is a teacher export. Use Bulk Update to edit teachers, or download the Add Teachers template.');
    }
    const validRows: BulkTeacherRow[] = [];
    const errors: Array<{ rowNumber: number; field: string; identifier?: string; reason: string }> = [];
    const seenPhones = new Set<string>();
    const includesRoles = parsed.rows.some((row) => row.values['role label']);
    if (includesRoles) await assertTeacherRoleLabelsEnabled(env.DB);
    const roles = includesRoles ? new Set((await env.DB.prepare('SELECT name FROM role_labels').all<{name: string}>()).results.map(({ name }) => name)) : new Set<string>();

    for (const row of parsed.rows) {
      const rawName = row.values['name'] ?? '';
      const rawPhone = row.values['phone'] ?? '';
      const phone = normalizeIndianPhone(rawPhone);

      if (!rawName || rawName.length > 100) {
        errors.push({ rowNumber: row.rowNumber, field: 'Name', identifier: rawPhone, reason: 'Enter a name of 1 to 100 characters.' });
        continue;
      }
      if (rawPhone.replace(/\D/g, '').length !== 10 || !isValidIndianPhone(phone)) {
        errors.push({
          rowNumber: row.rowNumber,
          field: 'Phone',
          identifier: rawName,
          reason: 'Phone must be a valid 10-digit Indian mobile number.',
        });
        continue;
      }
      if (seenPhones.has(phone)) {
        errors.push({
          rowNumber: row.rowNumber,
          field: 'Phone',
          identifier: phone,
          reason: 'Duplicate phone number within this upload file.',
        });
        continue;
      }
      if (await isPhoneTaken(env.DB, phone)) {
        errors.push({
          rowNumber: row.rowNumber,
          field: 'Phone',
          identifier: phone,
          reason: 'Phone number already exists in the system.',
        });
        continue;
      }

      const { details, error } = teacherBulkAddDetails(row.values);
      if (!details) {
        errors.push({ rowNumber: row.rowNumber, field: 'Details', identifier: rawName, reason: error });
        continue;
      }
      if (details.roleLabelName && !roles.has(details.roleLabelName)) {
        errors.push({ rowNumber: row.rowNumber, field: 'Role Label', identifier: rawName, reason: 'Role Label must match an existing teacher role.' });
        continue;
      }
      seenPhones.add(phone);
      validRows.push({ rowNumber: row.rowNumber, name: rawName, phone, ...details });
    }

    const preview = {
      previewId: uid('prev-tch'),
      fileName: file.name,
      totalRows: parsed.rows.length,
      validRows,
      errors,
    };

    const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    await env.DB.prepare("DELETE FROM bulk_previews WHERE expires_at < ?").bind(new Date().toISOString()).run();
    await env.DB.prepare(
      "INSERT INTO bulk_previews (id, kind, created_by, payload, expires_at) VALUES (?, 'TEACHERS', ?, ?, ?)"
    )
      .bind(preview.previewId, admin.id, JSON.stringify(preview), expiresAt)
      .run();

    return json(preview);
  }

  if (path === '/api/v1/teachers/bulk/confirm' && method === 'POST') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    const body = await readJson<{ previewId?: string }>(request);
    if (!body.previewId) throw new HttpError(400, 'previewId is required.');

    const stored = await env.DB.prepare(
      "SELECT payload, expires_at FROM bulk_previews WHERE id = ? AND kind = 'TEACHERS' AND created_by = ? AND json_extract(payload, '$.workflow') IS NULL"
    )
      .bind(body.previewId, admin.id)
      .first<{ payload: string; expires_at: string }>();

    if (!stored || stored.expires_at < new Date().toISOString()) {
      throw new HttpError(404, 'Upload preview expired or invalid. Please upload the file again.');
    }

    const preview = JSON.parse(stored.payload) as {
      fileName: string;
      totalRows: number;
      validRows: BulkTeacherRow[];
      errors: Array<{ rowNumber: number; field: string; identifier?: string; reason: string }>;
    };

    const now = new Date().toISOString();
    const stmts: D1PreparedStatement[] = [];
    let added = 0;
    const includesRoles = preview.validRows.some((row) => row.roleLabelName);
    if (includesRoles) await assertTeacherRoleLabelsEnabled(env.DB);
    const roles = includesRoles ? new Map((await env.DB.prepare('SELECT id, name FROM role_labels').all<{id: string; name: string}>()).results.map(({ id, name }) => [name, id])) : new Map<string, string>();
    if (preview.validRows.some((row) => row.roleLabelName && !roles.has(row.roleLabelName))) {
      throw new HttpError(409, 'A role changed after preview. Upload the workbook again.');
    }

    for (const row of preview.validRows) {
      if (await isPhoneTaken(env.DB, row.phone)) continue;
      const userId = uid('usr-tch');
      const tchId = uid('tch');
      stmts.push(
        env.DB.prepare(
          "INSERT INTO users (id, phone, user_type, pin_hash, status, failed_attempts, is_active, created_at, created_by) VALUES (?, ?, 'TEACHER', NULL, 'PENDING_PIN', 0, 1, ?, ?)"
        ).bind(userId, row.phone, now, admin.id),
        env.DB.prepare(
          `INSERT INTO teachers (id, user_id, name, qualification, designation, joining_date, birthday,
            email, emergency_contact, role_label_id, updated_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(tchId, userId, row.name, row.qualification ?? null, row.designation ?? null, row.joiningDate ?? null,
          row.birthday ?? null, row.email ?? null, row.emergencyContact ?? null, roles.get(row.roleLabelName ?? '') ?? null, now, now)
      );
      added += 1;
    }

    const uploadLogId = uid('upl');
    stmts.push(
      env.DB.prepare(
        "INSERT INTO upload_logs (id, upload_type, uploaded_by, uploaded_at, file_name, year, exam_id, rows_total, rows_added, rows_updated, rows_failed, result_summary) VALUES (?, 'TEACHERS', ?, ?, ?, NULL, NULL, ?, ?, 0, ?, ?)"
      ).bind(
        uploadLogId,
        admin.id,
        now,
        preview.fileName,
        preview.totalRows,
        added,
        preview.errors.length,
        JSON.stringify(preview.errors)
      ),
      env.DB.prepare('DELETE FROM bulk_previews WHERE id = ?').bind(body.previewId)
    );

    for (let i = 0; i < stmts.length; i += 80) {
      await env.DB.batch(stmts.slice(i, i + 80));
    }

    return json({
      uploadLogId,
      rowsTotal: preview.totalRows,
      rowsAdded: added,
      rowsUpdated: 0,
      rowsFailed: preview.errors.length,
      errors: preview.errors,
    });
  }

  // Teacher Detail / Update / Role / Delete
  const tchRoleMatch = path.match(/^\/api\/v1\/teachers\/([^/]+)\/role$/);
  if (tchRoleMatch && method === 'PATCH') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    const teacherId = decodeURIComponent(tchRoleMatch[1]);
    const body = await readJson<{ roleLabelId?: string | null }>(request);
    return updateTeacherInternal(env, admin.id, teacherId, { roleLabelId: body.roleLabelId ?? null });
  }

  const tchMatch = path.match(/^\/api\/v1\/teachers\/([^/]+)$/);
  if (tchMatch && method === 'GET') {
    await requireAuth(request, env, ['ADMIN']);
    const teacherId = decodeURIComponent(tchMatch[1]);
    const row = await getTeacherById(env.DB, teacherId);
    if (!row) throw new HttpError(404, 'Teacher not found.');
    return json(row);
  }

  if (tchMatch && method === 'PATCH') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    const teacherId = decodeURIComponent(tchMatch[1]);
    const body = await readJson<TeacherUpdate>(request);
    return updateTeacherInternal(env, admin.id, teacherId, body);
  }

  if (tchMatch && method === 'DELETE') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    const teacherId = decodeURIComponent(tchMatch[1]);
    const existing = await getTeacherById(env.DB, teacherId);
    if (!existing) throw new HttpError(404, 'Teacher not found.');

    await env.DB.batch([
      env.DB.prepare('UPDATE users SET is_active = 0 WHERE id = ?').bind(existing.userId),
      env.DB.prepare('UPDATE teachers SET updated_at = ? WHERE id = ?').bind(
        new Date().toISOString(),
        teacherId
      ),
    ]);
    await recordAdminAction(env.DB, admin.id, 'TEACHER_DELETED', existing.userId, existing.name);
    return json({ ok: true });
  }

  // Audit Logs
  if (path === '/api/v1/admin/logs/uploads' && method === 'GET') {
    await requireAuth(request, env, ['ADMIN']);
    const url = new URL(request.url);
    const type = url.searchParams.get('type') ?? 'ALL';
    const userFilter = (url.searchParams.get('user') ?? '').trim().toLowerCase();
    const dateFilter = url.searchParams.get('date') ?? '';

    const rows = await env.DB.prepare(
      `SELECT u.id, u.upload_type, u.uploaded_by,
              CASE WHEN usr.is_super_admin = 1 THEN 'Super Admin' WHEN usr.user_type = 'ADMIN' THEN 'College Admin'
                   ELSE COALESCE(t.name, s.name, 'User') END AS uploaded_by_name,
              u.uploaded_at, u.file_name, u.year, u.exam_id, e.name AS exam_name,
              u.rows_total, u.rows_added, u.rows_updated, u.rows_failed, u.result_summary, u.marks_undo_count, u.marks_undone_at
       FROM upload_logs u
       LEFT JOIN users usr ON usr.id = u.uploaded_by
       LEFT JOIN teachers t ON t.user_id = u.uploaded_by
       LEFT JOIN students s ON s.user_id = u.uploaded_by
       LEFT JOIN exams e ON e.id = u.exam_id
       ORDER BY u.uploaded_at DESC
       LIMIT 200`
    ).all<{
      id: string;
      upload_type: string;
      uploaded_by: string;
      uploaded_by_name: string;
      uploaded_at: string;
      file_name: string;
      year: number | null;
      exam_id: string | null;
      exam_name: string | null;
      rows_total: number;
      rows_added: number;
      rows_updated: number;
      rows_failed: number;
      result_summary: string;
      marks_undo_count: number | null;
      marks_undone_at: string | null;
    }>();

    let items = rows.results.map((r) => ({
      id: r.id,
      uploadType: r.upload_type,
      uploadedBy: r.uploaded_by,
      uploadedByName: r.uploaded_by_name,
      uploadedAt: r.uploaded_at,
      fileName: r.file_name,
      year: r.year,
      examId: r.exam_id,
      examName: r.exam_name,
      rowsTotal: r.rows_total,
      rowsAdded: r.rows_added,
      rowsUpdated: r.rows_updated,
      rowsFailed: r.rows_failed,
      resultSummary: JSON.parse(r.result_summary || '[]'),
      marksUndoCount: r.marks_undo_count,
      marksUndoneAt: r.marks_undone_at,
    }));

    if (type !== 'ALL') items = items.filter((i) => i.uploadType === type);
    if (userFilter) items = items.filter((i) => i.uploadedByName.toLowerCase().includes(userFilter));
    if (dateFilter) items = items.filter((i) => getISTDateKey(i.uploadedAt) === dateFilter);

    return json(items);
  }

  if (path === '/api/v1/admin/logs/marks-changes' && method === 'GET') {
    await requireAuth(request, env, ['ADMIN']);
    if (!(await getAppModuleSettings(env.DB)).marksEnabled) throw new HttpError(403, 'Marks & Results are currently disabled by admin.');
    const url = new URL(request.url);
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const source = url.searchParams.get('source') ?? 'ALL';

    const rows = await env.DB.prepare(
      `SELECT m.id, m.marks_id, m.student_id, st.name AS student_name, st.roll_number,
              m.subject_id, sb.name AS subject_name, m.exam_id, ex.name AS exam_name,
              m.old_value, m.new_value, m.old_absent, m.new_absent, m.changed_by,
              CASE WHEN usr.user_type = 'ADMIN' THEN 'College Admin' ELSE COALESCE(t.name, 'User') END AS changed_by_name,
              m.changed_at, CASE WHEN m.version_restore_id IS NOT NULL THEN 'RESTORE'
                WHEN m.source = 'MANUAL' AND m.upload_log_id IS NOT NULL THEN 'UNDO' ELSE m.source END AS source
       FROM marks_change_log m
       JOIN students st ON st.id = m.student_id
       JOIN subjects sb ON sb.id = m.subject_id
       JOIN exams ex ON ex.id = m.exam_id
       LEFT JOIN users usr ON usr.id = m.changed_by
       LEFT JOIN teachers t ON t.user_id = m.changed_by
       ORDER BY m.changed_at DESC
       LIMIT 300`
    ).all<{
      id: string;
      marks_id: string;
      student_id: string;
      student_name: string;
      roll_number: string;
      subject_id: string;
      subject_name: string;
      exam_id: string;
      exam_name: string;
      old_value: number | null;
      new_value: number | null;
      old_absent: number;
      new_absent: number;
      changed_by: string;
      changed_by_name: string;
      changed_at: string;
      source: string;
    }>();

    let items = rows.results.map((r) => ({
      id: r.id,
      marksId: r.marks_id,
      studentId: r.student_id,
      studentName: r.student_name,
      rollNumber: r.roll_number,
      subjectId: r.subject_id,
      subjectName: r.subject_name,
      examId: r.exam_id,
      examName: r.exam_name,
      oldValue: r.old_value,
      newValue: r.new_value,
      oldAbsent: r.old_absent === 1,
      newAbsent: r.new_absent === 1,
      changedBy: r.changed_by,
      changedByName: r.changed_by_name,
      changedAt: r.changed_at,
      source: r.source,
    }));

    if (source !== 'ALL') items = items.filter((i) => i.source === source);
    if (q) {
      items = items.filter(
        (i) =>
          i.studentName.toLowerCase().includes(q) ||
          i.rollNumber.toLowerCase().includes(q) ||
          i.subjectName.toLowerCase().includes(q) ||
          i.changedByName.toLowerCase().includes(q)
      );
    }

    return json(items);
  }

  if (path === '/api/v1/admin/logs/logins' && method === 'GET') {
    await requireAuth(request, env, ['ADMIN']);
    const url = new URL(request.url);
    const result = url.searchParams.get('result') ?? 'ALL';
    const phone = (url.searchParams.get('phone') ?? '').trim();
    const date = url.searchParams.get('date') ?? '';

    const rows = await env.DB.prepare(
      `SELECT l.id, l.phone_attempted, l.user_id, l.user_type, l.result, l.ip, l.user_agent, l.created_at,
              CASE WHEN u.is_super_admin = 1 THEN 'Super Admin' WHEN l.user_type = 'ADMIN' THEN 'College Admin'
                   ELSE COALESCE(t.name, s.name) END AS user_name
       FROM login_logs l
       LEFT JOIN users u ON u.id = l.user_id
       LEFT JOIN teachers t ON t.user_id = l.user_id
       LEFT JOIN students s ON s.user_id = l.user_id
       ORDER BY l.created_at DESC
       LIMIT 300`
    ).all<{
      id: string;
      phone_attempted: string;
      user_id: string | null;
      user_type: UserType | null;
      result: string;
      ip: string;
      user_agent: string;
      created_at: string;
      user_name: string | null;
    }>();

    let items = rows.results.map((r) => ({
      id: r.id,
      phoneAttempted: r.phone_attempted,
      userId: r.user_id,
      userName: r.user_name,
      userType: r.user_type,
      result: r.result,
      ip: r.ip,
      userAgent: r.user_agent,
      createdAt: r.created_at,
    }));

    if (result !== 'ALL') items = items.filter((i) => i.result === result);
    if (phone) items = items.filter((i) => i.phoneAttempted.includes(phone));
    if (date) items = items.filter((i) => getISTDateKey(i.createdAt) === date);

    return json(items);
  }

  if (path === '/api/v1/admin/logs/actions' && method === 'GET') {
    await requireAuth(request, env, ['ADMIN']);
    const { feeManagementEnabled } = await getAppModuleSettings(env.DB);
    const rows = await env.DB.prepare(
      `SELECT a.id, a.admin_id, a.action, a.target_user_id, a.target_name, a.created_at,
              CASE WHEN a.action IN ('STUDENTS_BULK_UPDATED', 'TEACHERS_BULK_UPDATED') AND json_valid(a.details) THEN json_remove(a.details, '$.changes')
                   ELSE a.details END AS details,
              CASE WHEN u.is_super_admin = 1 THEN 'Super Admin' WHEN u.user_type = 'ADMIN' THEN 'College Admin'
                   ELSE COALESCE(t.name, 'College Admin') END AS actor_name
       FROM admin_action_logs a
       LEFT JOIN users u ON u.id = a.admin_id
       LEFT JOIN teachers t ON t.user_id = a.admin_id
       WHERE ? = 1 OR a.action <> 'FEE_PASSBOOK_POSTED'
       ORDER BY a.created_at DESC
       LIMIT 200`
    ).bind(Number(feeManagementEnabled)).all<{
      id: string;
      admin_id: string;
      action: string;
      target_user_id: string | null;
      target_name: string | null;
      created_at: string;
      details: string;
      actor_name: string;
    }>();

    return json(
      rows.results.map((r) => ({
        id: r.id,
        adminId: r.admin_id,
        adminName: r.actor_name,
        action: r.action,
        targetUserId: r.target_user_id,
        targetName: r.target_name,
        createdAt: r.created_at,
        details: JSON.parse(r.details || '{}'),
      }))
    );
  }

  if (path === '/api/v1/admin/logs/student-activity' && method === 'GET') {
    await requireAuth(request, env, ['ADMIN']);
    const { feeManagementEnabled, marksEnabled } = await getAppModuleSettings(env.DB);
    const url = new URL(request.url);
    const category = url.searchParams.get('category') ?? 'ALL';
    const actorRole = url.searchParams.get('actorRole') ?? 'ALL';
    const studentId = (url.searchParams.get('studentId') ?? '').trim();
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const date = (url.searchParams.get('date') ?? '').trim();

    const conditions: string[] = [];
    const bindings: unknown[] = [];

    if (!feeManagementEnabled) conditions.push("category != 'FEE'");
    if (!marksEnabled) conditions.push("category != 'MARKS'");
    if (category && category !== 'ALL') {
      conditions.push('category = ?');
      bindings.push(category);
    }
    if (actorRole && actorRole !== 'ALL') {
      conditions.push('actor_role = ?');
      bindings.push(actorRole);
    }
    if (studentId) {
      conditions.push('student_id = ?');
      bindings.push(studentId);
    }
    if (q) {
      conditions.push(
        '(LOWER(student_name) LIKE ? OR LOWER(roll_number) LIKE ? OR LOWER(actor_name) LIKE ? OR LOWER(action) LIKE ? OR LOWER(summary) LIKE ?)'
      );
      const pat = `%${q}%`;
      bindings.push(pat, pat, pat, pat, pat);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = date ? 500 : 300;
    const rows = await env.DB.prepare(
      `SELECT id, student_id, student_user_id, roll_number, student_name, student_year,
              actor_user_id, actor_name, actor_role, category, action, summary, details, created_at
       FROM student_activity_logs
       ${whereSql}
       ORDER BY created_at DESC
       LIMIT ${limit}`
    )
      .bind(...bindings)
      .all<{
        id: string;
        student_id: string;
        student_user_id: string;
        roll_number: string;
        student_name: string;
        student_year: number;
        actor_user_id: string;
        actor_name: string;
        actor_role: UserType;
        category: string;
        action: string;
        summary: string;
        details: string;
        created_at: string;
      }>();

    let items = rows.results.map((r) => {
      let parsedDetails: Record<string, unknown> = {};
      try {
        parsedDetails = JSON.parse(r.details || '{}') as Record<string, unknown>;
      } catch {
        parsedDetails = {};
      }
      return {
        id: r.id,
        studentId: r.student_id,
        studentUserId: r.student_user_id,
        rollNumber: r.roll_number,
        studentName: r.student_name,
        studentYear: r.student_year,
        actorUserId: r.actor_user_id,
        actorName: r.actor_name,
        actorRole: r.actor_role,
        category: r.category,
        action: r.action,
        summary: r.summary,
        details: parsedDetails,
        createdAt: r.created_at,
      };
    });

    if (date) {
      items = items.filter((i) => getISTDateKey(i.createdAt) === date).slice(0, 300);
    }

    return json(items);
  }

  if (path === '/api/v1/admin/logs/clear' && method === 'POST') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    const body = await readJson<{ scope?: string }>(request);
    const scope = body.scope;

    if (scope === 'logins' || scope === 'actions') {
      if (!admin.isSuperAdmin) throw new HttpError(403, 'Only Super Admin can clear these audit logs.');
      const table = scope === 'logins' ? 'login_logs' : 'admin_action_logs';
      const filter = scope === 'actions' ? "WHERE action <> 'LOGS_CLEARED'" : '';
      // Keep the latest clear record, even when there are no other actions left to clear.
      const deleteFilter = scope === 'actions' ? `WHERE id NOT IN (
        SELECT id FROM admin_action_logs WHERE action = 'LOGS_CLEARED' ORDER BY created_at DESC, rowid DESC LIMIT 1
      )` : '';
      const [, deleted] = await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO admin_action_logs (id, admin_id, action, target_user_id, target_name, created_at, details)
           SELECT ?, ?, 'LOGS_CLEARED', NULL, ?, ?, json_object('scope', ?, 'deletedCount', COUNT(*))
           FROM ${table} ${filter} HAVING COUNT(*) > 0`
        ).bind(uid('aal'), admin.id, `${scope} logs`, new Date().toISOString(), scope),
        env.DB.prepare(`DELETE FROM ${table} ${deleteFilter}`),
      ]);
      return json({ ok: true, deletedCount: deleted.meta.changes });
    }

    const TABLE_BY_SCOPE: Record<string, string[]> = {
      uploads: ['upload_logs'],
      marks: ['marks_change_log'],
      studentActivity: ['student_activity_logs'],
      all: ['upload_logs', 'marks_change_log', 'student_activity_logs'],
    };

    const tables = scope ? TABLE_BY_SCOPE[scope] : undefined;
    if (!tables) {
      throw new HttpError(
        400,
        "College Admins can clear only 'uploads', 'marks', 'studentActivity', or 'all'. Login and action audit logs are retained."
      );
    }

    const deletes = tables.map((t) => env.DB.prepare(`DELETE FROM ${t}`));
    const results = await env.DB.batch(scope === 'marks' ? [
      ...deletes,
      env.DB.prepare('UPDATE upload_logs SET marks_undo_count = NULL WHERE marks_undo_count IS NOT NULL'),
    ] : deletes);
    const deletedCount = results.slice(0, deletes.length).reduce((sum, r) => sum + (r.meta?.changes ?? 0), 0);

    await recordAdminAction(env.DB, admin.id, 'LOGS_CLEARED', null, `${scope} logs`, {
        scope,
        deletedCount,
      });

    return json({ ok: true, deletedCount });
  }

  return null;
}

function getISTDateKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function mapTeacherRow(r: {
  id: string;
  user_id: string;
  name: string;
  phone: string;
  status: AccountStatus;
  failed_attempts: number;
  is_active: number;
  role_label_id: string | null;
  role_label_name: string | null;
  photo_url: string | null;
  qualification: string | null;
  designation: string | null;
  joining_date: string | null;
  birthday: string | null;
  emergency_contact: string | null;
  email: string | null;
  updated_at: string;
  created_at: string;
}) {
  return {
    id: r.id,
    userId: r.user_id,
    name: r.name,
    phone: r.phone,
    status: r.status,
    failedAttempts: r.failed_attempts,
    isActive: r.is_active === 1,
    roleLabelId: r.role_label_id,
    roleLabelName: r.role_label_name,
    photoUrl: r.photo_url,
    qualification: r.qualification,
    designation: r.designation,
    joiningDate: r.joining_date,
    birthday: r.birthday,
    emergencyContact: r.emergency_contact,
    email: r.email,
    updatedAt: r.updated_at,
    createdAt: r.created_at,
  };
}

async function getTeacherById(db: D1Database, teacherId: string) {
  const row = await db
    .prepare(
      `SELECT t.id, t.user_id, t.name, u.phone, u.status, u.failed_attempts, u.is_active,
              t.role_label_id, r.name AS role_label_name, t.photo_url, t.qualification, t.emergency_contact,
              t.email, t.designation, t.joining_date, t.birthday, t.updated_at, t.created_at
       FROM teachers t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN role_labels r ON r.id = t.role_label_id
       WHERE t.id = ? AND u.is_active = 1`
    )
    .bind(teacherId)
    .first<Parameters<typeof mapTeacherRow>[0]>();
  return row ? mapTeacherRow(row) : null;
}

function readTeacherEmail(value: string | null | undefined): string | null {
  if (value != null && typeof value !== 'string') throw new HttpError(400, 'Enter a valid email address.');
  const email = value?.trim() || null;
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    throw new HttpError(400, 'Enter a valid email address.');
  }
  return email;
}

async function updateTeacherInternal(
  env: Env,
  adminId: string,
  teacherId: string,
  input: TeacherUpdate
) {
  const existing = await getTeacherById(env.DB, teacherId);
  if (!existing) throw new HttpError(404, 'Teacher not found.');
  const birthday = normalizeBirthday(input.birthday);
  if (input.birthday != null && !birthday) throw new HttpError(400, BIRTHDAY_FORMAT_ERROR);
  const employment = parseTeacherEmployment(input);
  if (employment.error) throw new HttpError(400, employment.error);

  let nextName = existing.name;
  if (input.name !== undefined) {
    const trimmed = input.name.trim();
    if (!trimmed) throw new HttpError(400, 'Teacher name is required.');
    if (trimmed.length > 100) throw new HttpError(400, 'Teacher name must be 100 characters or fewer.');
    nextName = trimmed;
  }

  let nextPhone = existing.phone;
  if (input.phone !== undefined) {
    if (input.phone.replace(/\D/g, '').length > 10) throw new HttpError(400, 'Teacher mobile number cannot exceed 10 digits.');
    const phone = normalizeIndianPhone(input.phone);
    if (!isValidIndianPhone(phone)) throw new HttpError(400, 'Enter a valid 10-digit Indian mobile number.');
    if (phone !== existing.phone && await isPhoneTaken(env.DB, phone, existing.userId)) {
      throw new HttpError(409, `Phone number ${phone} is already registered to another account.`);
    }
    nextPhone = phone;
  }

  let nextRoleId = existing.roleLabelId;
  let nextRoleName = existing.roleLabelName;
  if (input.roleLabelId !== undefined && (input.roleLabelId || null) !== existing.roleLabelId) {
    await assertTeacherRoleLabelsEnabled(env.DB);
    if (!input.roleLabelId) {
      nextRoleId = null;
      nextRoleName = null;
    } else {
      const role = await env.DB.prepare('SELECT id, name FROM role_labels WHERE id = ?')
        .bind(input.roleLabelId)
        .first<{ id: string; name: string }>();
      if (!role) throw new HttpError(404, 'Selected role label not found.');
      nextRoleId = role.id;
      nextRoleName = role.name;
    }
  }

  let nextQualification: string | null = null;
  if (input.qualification !== undefined) {
    nextQualification = input.qualification.trim() || null;
    if (nextQualification && nextQualification.length > 160) {
      throw new HttpError(400, 'Qualification must be 160 characters or fewer.');
    }
  }

  let nextEmergencyContact: string | null = null;
  if (input.emergencyContact !== undefined) {
    const raw = (input.emergencyContact ?? '').trim();
    if (raw && raw.replace(/\D/g, '').length > 10) throw new HttpError(400, 'Emergency contact cannot exceed 10 digits.');
    nextEmergencyContact = raw ? normalizeIndianPhone(raw) : null;
    if (raw && !isValidIndianPhone(raw)) {
      throw new HttpError(400, 'Enter a valid 10-digit Indian emergency contact number.');
    }
  }

  const email = input.email === undefined ? existing.email : readTeacherEmail(input.email);
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET phone = ? WHERE id = ?').bind(nextPhone, existing.userId),
    env.DB.prepare(
      `UPDATE teachers SET name = ?, role_label_id = ?,
         qualification = CASE WHEN ? THEN ? ELSE qualification END,
         emergency_contact = CASE WHEN ? THEN ? ELSE emergency_contact END,
         email = CASE WHEN ? THEN ? ELSE email END,
         designation = CASE WHEN ? THEN ? ELSE designation END,
         joining_date = CASE WHEN ? THEN ? ELSE joining_date END,
         birthday = CASE WHEN ? THEN ? ELSE birthday END,
         updated_at = ? WHERE id = ?`
    ).bind(nextName, nextRoleId, Number(input.qualification !== undefined), nextQualification,
      Number(input.emergencyContact !== undefined), nextEmergencyContact, Number(input.email !== undefined), email,
      Number(employment.designation !== undefined), employment.designation ?? null,
      Number(employment.joiningDate !== undefined), employment.joiningDate ?? null,
      Number(input.birthday !== undefined), birthday, now, teacherId),
  ]);

  if (input.roleLabelId !== undefined && nextRoleId !== existing.roleLabelId) {
    await recordAdminAction(env.DB, adminId, 'ROLE_ASSIGNED', existing.userId, nextName, { roleLabel: nextRoleName });
  }
  await recordAdminAction(env.DB, adminId, 'TEACHER_UPDATED', existing.userId, nextName);
  return json(await getTeacherById(env.DB, teacherId));
}
