import { json, readJson, recordAdminAction, requireAuth } from '../helpers';
import { assertLeaveEnabled, getAppModuleSettings } from '../settings';
import { type Env, HttpError, uid } from '../types';

const DEFAULT_ALLOCATED_DAYS = 12;
const MAX_LEAVE_DAYS_PER_REQUEST = 60;
const MAX_REASON_LEN = 400;

export type LeaveStatus = 'PENDING' | 'APPROVED' | 'DECLINED' | 'CANCELLED';

function getISTTodayDateKey(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function parseStrictDateYMD(raw: unknown, label: string): { ymd: string; utcMs: number } {
  const s = String(raw ?? '').trim();
  const match = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    throw new HttpError(400, `${label} must be a valid YYYY-MM-DD date.`);
  }
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const utcMs = Date.UTC(y, m - 1, d);
  const check = new Date(utcMs);
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== m - 1 ||
    check.getUTCDate() !== d
  ) {
    throw new HttpError(400, `${label} is not a valid calendar date.`);
  }
  return { ymd: s, utcMs };
}

function computeInclusiveDays(startRaw: unknown, endRaw: unknown): {
  startDate: string;
  endDate: string;
  daysCount: number;
} {
  const start = parseStrictDateYMD(startRaw, 'Start date');
  const end = parseStrictDateYMD(endRaw, 'End date');
  if (end.utcMs < start.utcMs) {
    throw new HttpError(400, 'End date cannot be earlier than start date.');
  }
  const daysCount = Math.floor((end.utcMs - start.utcMs) / 86_400_000) + 1;
  if (daysCount > MAX_LEAVE_DAYS_PER_REQUEST) {
    throw new HttpError(
      400,
      `A single leave request cannot exceed ${MAX_LEAVE_DAYS_PER_REQUEST} days.`
    );
  }
  return { startDate: start.ymd, endDate: end.ymd, daysCount };
}

async function getTeacherBalance(db: D1Database, teacherId: string) {
  const [allocRow, aggRow] = await Promise.all([
    db
      .prepare('SELECT allocated_days FROM teacher_leave_allocations WHERE teacher_id = ?')
      .bind(teacherId)
      .first<{ allocated_days: number }>(),
    db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN status = 'APPROVED' THEN days_count ELSE 0 END), 0) AS approved_used,
           COALESCE(SUM(CASE WHEN status = 'PENDING' THEN days_count ELSE 0 END), 0) AS pending_days
         FROM teacher_leaves
         WHERE teacher_id = ?`
      )
      .bind(teacherId)
      .first<{ approved_used: number; pending_days: number }>(),
  ]);

  const allocatedDays = allocRow?.allocated_days ?? DEFAULT_ALLOCATED_DAYS;
  const approvedUsedDays = aggRow?.approved_used ?? 0;
  const pendingDays = aggRow?.pending_days ?? 0;
  const availableDays = Math.max(0, allocatedDays - approvedUsedDays);

  return {
    allocatedDays,
    approvedUsedDays,
    pendingDays,
    availableDays,
  };
}

export async function handleLeaveRoutes(
  path: string,
  method: string,
  request: Request,
  env: Env
): Promise<Response | null> {
  // Teachers on approved leave today (Teacher & Admin only; students receive 403)
  if (path === '/api/v1/leaves/today' && method === 'GET') {
    const user = await requireAuth(request, env, ['TEACHER', 'ADMIN']);
    if (user.userType === 'TEACHER') {
      assertLeaveEnabled(await getAppModuleSettings(env.DB));
    }
    const today = getISTTodayDateKey();

    const rows = await env.DB.prepare(
      `SELECT l.id AS leave_id, l.teacher_id, l.user_id, t.name AS teacher_name,
              r.name AS role_label_name, l.start_date, l.end_date, l.days_count
       FROM teacher_leaves l
       JOIN teachers t ON t.id = l.teacher_id
       JOIN users u ON u.id = t.user_id
       LEFT JOIN role_labels r ON r.id = t.role_label_id
       WHERE u.is_active = 1
         AND l.status = 'APPROVED'
         AND l.start_date <= ?
         AND l.end_date >= ?
       ORDER BY t.name ASC`
    )
      .bind(today, today)
      .all<{
        leave_id: string;
        teacher_id: string;
        user_id: string;
        teacher_name: string;
        role_label_name: string | null;
        start_date: string;
        end_date: string;
        days_count: number;
      }>();

    return json({
      today,
      items: rows.results.map((r) => ({
        leaveId: r.leave_id,
        teacherId: r.teacher_id,
        userId: r.user_id,
        teacherName: r.teacher_name,
        roleLabelName: r.role_label_name,
        startDate: r.start_date,
        endDate: r.end_date,
        daysCount: r.days_count,
      })),
    });
  }

  // Teacher: get own leave balance & requests
  if (path === '/api/v1/me/leaves' && method === 'GET') {
    const user = await requireAuth(request, env, ['TEACHER']);
    assertLeaveEnabled(await getAppModuleSettings(env.DB));
    const teacher = await env.DB.prepare('SELECT id FROM teachers WHERE user_id = ?')
      .bind(user.id)
      .first<{ id: string }>();
    if (!teacher) throw new HttpError(404, 'Teacher profile not found.');

    const [balance, rows] = await Promise.all([
      getTeacherBalance(env.DB, teacher.id),
      env.DB.prepare(
        `SELECT id, start_date, end_date, days_count, reason, status,
                admin_reason, reviewed_at, created_at, updated_at
         FROM teacher_leaves
         WHERE teacher_id = ?
         ORDER BY created_at DESC`
      )
        .bind(teacher.id)
        .all<{
          id: string;
          start_date: string;
          end_date: string;
          days_count: number;
          reason: string | null;
          status: LeaveStatus;
          admin_reason: string | null;
          reviewed_at: string | null;
          created_at: string;
          updated_at: string;
        }>(),
    ]);

    return json({
      balance,
      items: rows.results.map((r) => ({
        id: r.id,
        startDate: r.start_date,
        endDate: r.end_date,
        daysCount: r.days_count,
        reason: r.reason,
        status: r.status,
        adminReason: r.admin_reason,
        reviewedAt: r.reviewed_at,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      })),
    });
  }

  // Teacher: apply for leave (reason is optional)
  if (path === '/api/v1/me/leaves' && method === 'POST') {
    const user = await requireAuth(request, env, ['TEACHER']);
    assertLeaveEnabled(await getAppModuleSettings(env.DB));
    const teacher = await env.DB.prepare('SELECT id, name FROM teachers WHERE user_id = ?')
      .bind(user.id)
      .first<{ id: string; name: string }>();
    if (!teacher) throw new HttpError(404, 'Teacher profile not found.');

    const body = await readJson<{
      startDate?: string;
      endDate?: string;
      reason?: string | null;
    }>(request);

    const { startDate, endDate, daysCount } = computeInclusiveDays(body.startDate, body.endDate);
    const reason = (body.reason ?? '').trim() || null;
    if (reason && reason.length > MAX_REASON_LEN) {
      throw new HttpError(400, `Reason must be ${MAX_REASON_LEN} characters or fewer.`);
    }

    const balance = await getTeacherBalance(env.DB, teacher.id);
    if (daysCount > balance.availableDays) {
      throw new HttpError(
        400,
        `Insufficient leave balance (${balance.availableDays} day(s) available, ${daysCount} requested).`
      );
    }

    // Prevent overlapping PENDING or APPROVED leave dates
    const overlap = await env.DB.prepare(
      `SELECT id, start_date, end_date
       FROM teacher_leaves
       WHERE teacher_id = ?
         AND status IN ('PENDING', 'APPROVED')
         AND NOT (end_date < ? OR start_date > ?)
       LIMIT 1`
    )
      .bind(teacher.id, startDate, endDate)
      .first<{ id: string; start_date: string; end_date: string }>();

    if (overlap) {
      throw new HttpError(
        409,
        `You already have a pending or approved leave covering ${overlap.start_date} to ${overlap.end_date}.`
      );
    }

    const id = uid('tlv');
    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO teacher_leaves (
        id, teacher_id, user_id, start_date, end_date, days_count,
        reason, status, admin_reason, reviewed_by, reviewed_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', NULL, NULL, NULL, ?, ?)`
    )
      .bind(id, teacher.id, user.id, startDate, endDate, daysCount, reason, now, now)
      .run();

    return json(
      {
        id,
        startDate,
        endDate,
        daysCount,
        reason,
        status: 'PENDING',
        adminReason: null,
        reviewedAt: null,
        createdAt: now,
        updatedAt: now,
      },
      201
    );
  }

  // Teacher: cancel own PENDING leave
  const cancelMatch = path.match(/^\/api\/v1\/me\/leaves\/([^/]+)\/cancel$/);
  if (cancelMatch && method === 'POST') {
    const user = await requireAuth(request, env, ['TEACHER']);
    assertLeaveEnabled(await getAppModuleSettings(env.DB));
    const leaveId = decodeURIComponent(cancelMatch[1]);
    const teacher = await env.DB.prepare('SELECT id FROM teachers WHERE user_id = ?')
      .bind(user.id)
      .first<{ id: string }>();
    if (!teacher) throw new HttpError(404, 'Teacher profile not found.');

    const existing = await env.DB.prepare(
      'SELECT id, teacher_id, status FROM teacher_leaves WHERE id = ?'
    )
      .bind(leaveId)
      .first<{ id: string; teacher_id: string; status: LeaveStatus }>();

    if (!existing || existing.teacher_id !== teacher.id) {
      throw new HttpError(404, 'Leave request not found.');
    }
    if (existing.status !== 'PENDING') {
      throw new HttpError(400, 'Only pending leave requests can be cancelled.');
    }

    const now = new Date().toISOString();
    await env.DB.prepare("UPDATE teacher_leaves SET status = 'CANCELLED', updated_at = ? WHERE id = ?")
      .bind(now, leaveId)
      .run();

    return json({ ok: true });
  }

  // Admin: list all teacher leave requests
  if (path === '/api/v1/admin/leaves' && method === 'GET') {
    await requireAuth(request, env, ['ADMIN']);
    const url = new URL(request.url);
    const statusFilter = (url.searchParams.get('status') ?? 'ALL').toUpperCase();

    const rows = await env.DB.prepare(
      `SELECT l.id, l.teacher_id, l.user_id, t.name AS teacher_name, u.phone AS teacher_phone,
              r.name AS role_label_name, l.start_date, l.end_date, l.days_count,
              l.reason, l.status, l.admin_reason, l.reviewed_at, l.created_at, l.updated_at,
              COALESCE(a.allocated_days, ?) AS allocated_days,
              (
                SELECT COALESCE(SUM(l2.days_count), 0)
                FROM teacher_leaves l2
                WHERE l2.teacher_id = l.teacher_id AND l2.status = 'APPROVED'
              ) AS approved_used_days
       FROM teacher_leaves l
       JOIN teachers t ON t.id = l.teacher_id
       JOIN users u ON u.id = t.user_id
       LEFT JOIN role_labels r ON r.id = t.role_label_id
       LEFT JOIN teacher_leave_allocations a ON a.teacher_id = l.teacher_id
       WHERE u.is_active = 1
       ORDER BY CASE l.status WHEN 'PENDING' THEN 0 ELSE 1 END, l.created_at DESC
       LIMIT 300`
    )
      .bind(DEFAULT_ALLOCATED_DAYS)
      .all<{
        id: string;
        teacher_id: string;
        user_id: string;
        teacher_name: string;
        teacher_phone: string;
        role_label_name: string | null;
        start_date: string;
        end_date: string;
        days_count: number;
        reason: string | null;
        status: LeaveStatus;
        admin_reason: string | null;
        reviewed_at: string | null;
        created_at: string;
        updated_at: string;
        allocated_days: number;
        approved_used_days: number;
      }>();

    let items = rows.results.map((r) => ({
      id: r.id,
      teacherId: r.teacher_id,
      userId: r.user_id,
      teacherName: r.teacher_name,
      teacherPhone: r.teacher_phone,
      roleLabelName: r.role_label_name,
      startDate: r.start_date,
      endDate: r.end_date,
      daysCount: r.days_count,
      reason: r.reason,
      status: r.status,
      adminReason: r.admin_reason,
      reviewedAt: r.reviewed_at,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      allocatedDays: r.allocated_days,
      approvedUsedDays: r.approved_used_days,
      availableDays: Math.max(0, r.allocated_days - r.approved_used_days),
    }));

    if (statusFilter !== 'ALL') {
      items = items.filter((item) => item.status === statusFilter);
    }

    return json(items);
  }

  // Admin: list teacher leave allocations
  if (path === '/api/v1/admin/leave-allocations' && method === 'GET') {
    await requireAuth(request, env, ['ADMIN']);
    const rows = await env.DB.prepare(
      `SELECT t.id AS teacher_id, t.user_id, t.name, u.phone, r.name AS role_label_name,
              COALESCE(a.allocated_days, ?) AS allocated_days,
              COALESCE((SELECT SUM(l.days_count) FROM teacher_leaves l WHERE l.teacher_id = t.id AND l.status = 'APPROVED'), 0) AS approved_used_days,
              COALESCE((SELECT SUM(l.days_count) FROM teacher_leaves l WHERE l.teacher_id = t.id AND l.status = 'PENDING'), 0) AS pending_days
       FROM teachers t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN role_labels r ON r.id = t.role_label_id
       LEFT JOIN teacher_leave_allocations a ON a.teacher_id = t.id
       WHERE u.is_active = 1
       ORDER BY t.name ASC`
    )
      .bind(DEFAULT_ALLOCATED_DAYS)
      .all<{
        teacher_id: string;
        user_id: string;
        name: string;
        phone: string;
        role_label_name: string | null;
        allocated_days: number;
        approved_used_days: number;
        pending_days: number;
      }>();

    return json(
      rows.results.map((r) => ({
        teacherId: r.teacher_id,
        userId: r.user_id,
        name: r.name,
        phone: r.phone,
        roleLabelName: r.role_label_name,
        allocatedDays: r.allocated_days,
        approvedUsedDays: r.approved_used_days,
        pendingDays: r.pending_days,
        availableDays: Math.max(0, r.allocated_days - r.approved_used_days),
      }))
    );
  }

  // Admin: allocate number of leave days for a teacher
  const allocMatch = path.match(/^\/api\/v1\/admin\/leave-allocations\/([^/]+)$/);
  if (allocMatch && method === 'PATCH') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    const teacherId = decodeURIComponent(allocMatch[1]);
    const teacher = await env.DB.prepare(
      'SELECT t.id, t.user_id, t.name FROM teachers t JOIN users u ON u.id = t.user_id WHERE t.id = ? AND u.is_active = 1'
    )
      .bind(teacherId)
      .first<{ id: string; user_id: string; name: string }>();

    if (!teacher) throw new HttpError(404, 'Teacher not found.');

    const body = await readJson<{ allocatedDays?: number }>(request);
    const allocatedDays = Number(body.allocatedDays);
    if (!Number.isInteger(allocatedDays) || allocatedDays < 0 || allocatedDays > 365) {
      throw new HttpError(400, 'Allocated leave days must be a whole number between 0 and 365.');
    }

    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO teacher_leave_allocations (teacher_id, allocated_days, updated_at, updated_by)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(teacher_id) DO UPDATE SET
         allocated_days = excluded.allocated_days,
         updated_at = excluded.updated_at,
         updated_by = excluded.updated_by`
    )
      .bind(teacher.id, allocatedDays, now, admin.id)
      .run();

    await recordAdminAction(env.DB, admin.id, 'LEAVE_ALLOCATED', teacher.user_id, teacher.name, {
      allocatedDays,
    });

    const balance = await getTeacherBalance(env.DB, teacher.id);
    return json({ teacherId: teacher.id, ...balance });
  }

  // Admin: approve leave (optional reason)
  const approveMatch = path.match(/^\/api\/v1\/admin\/leaves\/([^/]+)\/approve$/);
  if (approveMatch && method === 'POST') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    const leaveId = decodeURIComponent(approveMatch[1]);
    const body = await readJson<{ reason?: string | null }>(request).catch(() => ({
      reason: null,
    }));
    const adminReason = (body.reason ?? '').trim() || null;
    if (adminReason && adminReason.length > MAX_REASON_LEN) {
      throw new HttpError(400, `Reason must be ${MAX_REASON_LEN} characters or fewer.`);
    }

    const existing = await env.DB.prepare(
      `SELECT l.id, l.teacher_id, l.user_id, l.start_date, l.end_date, l.days_count, l.status, t.name AS teacher_name
       FROM teacher_leaves l
       JOIN teachers t ON t.id = l.teacher_id
       WHERE l.id = ?`
    )
      .bind(leaveId)
      .first<{
        id: string;
        teacher_id: string;
        user_id: string;
        start_date: string;
        end_date: string;
        days_count: number;
        status: LeaveStatus;
        teacher_name: string;
      }>();

    if (!existing) throw new HttpError(404, 'Leave request not found.');
    if (existing.status !== 'PENDING') {
      throw new HttpError(400, 'Only pending leave requests can be approved.');
    }

    const balance = await getTeacherBalance(env.DB, existing.teacher_id);
    if (existing.days_count > balance.availableDays) {
      throw new HttpError(
        409,
        `Insufficient leave balance (${balance.availableDays} available, ${existing.days_count} requested). Increase ${existing.teacher_name}'s allocation first.`
      );
    }

    const now = new Date().toISOString();
    await env.DB.prepare(
      `UPDATE teacher_leaves
       SET status = 'APPROVED', admin_reason = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(adminReason, admin.id, now, now, leaveId)
      .run();

    await recordAdminAction(
      env.DB,
      admin.id,
      'LEAVE_APPROVED',
      existing.user_id,
      existing.teacher_name,
      {
        leaveId,
        startDate: existing.start_date,
        endDate: existing.end_date,
        daysCount: existing.days_count,
      }
    );

    return json({ ok: true });
  }

  // Admin: decline leave (optional reason)
  const declineMatch = path.match(/^\/api\/v1\/admin\/leaves\/([^/]+)\/decline$/);
  if (declineMatch && method === 'POST') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    const leaveId = decodeURIComponent(declineMatch[1]);
    const body = await readJson<{ reason?: string | null }>(request).catch(() => ({
      reason: null,
    }));
    const adminReason = (body.reason ?? '').trim() || null;
    if (adminReason && adminReason.length > MAX_REASON_LEN) {
      throw new HttpError(400, `Reason must be ${MAX_REASON_LEN} characters or fewer.`);
    }

    const existing = await env.DB.prepare(
      `SELECT l.id, l.teacher_id, l.user_id, l.start_date, l.end_date, l.days_count, l.status, t.name AS teacher_name
       FROM teacher_leaves l
       JOIN teachers t ON t.id = l.teacher_id
       WHERE l.id = ?`
    )
      .bind(leaveId)
      .first<{
        id: string;
        teacher_id: string;
        user_id: string;
        start_date: string;
        end_date: string;
        days_count: number;
        status: LeaveStatus;
        teacher_name: string;
      }>();

    if (!existing) throw new HttpError(404, 'Leave request not found.');
    if (existing.status !== 'PENDING') {
      throw new HttpError(400, 'Only pending leave requests can be declined.');
    }

    const now = new Date().toISOString();
    await env.DB.prepare(
      `UPDATE teacher_leaves
       SET status = 'DECLINED', admin_reason = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(adminReason, admin.id, now, now, leaveId)
      .run();

    await recordAdminAction(
      env.DB,
      admin.id,
      'LEAVE_DECLINED',
      existing.user_id,
      existing.teacher_name,
      {
        leaveId,
        startDate: existing.start_date,
        endDate: existing.end_date,
        daysCount: existing.days_count,
      }
    );

    return json({ ok: true });
  }

  // Admin: cancel an APPROVED (or PENDING) leave (restores leave balance if approved)
  const adminCancelMatch = path.match(/^\/api\/v1\/admin\/leaves\/([^/]+)\/cancel$/);
  if (adminCancelMatch && method === 'POST') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    const leaveId = decodeURIComponent(adminCancelMatch[1]);
    const body = await readJson<{ reason?: string | null }>(request).catch(() => ({
      reason: null,
    }));
    const adminReason = (body.reason ?? '').trim() || null;
    if (adminReason && adminReason.length > MAX_REASON_LEN) {
      throw new HttpError(400, `Reason must be ${MAX_REASON_LEN} characters or fewer.`);
    }

    const existing = await env.DB.prepare(
      `SELECT l.id, l.teacher_id, l.user_id, l.start_date, l.end_date, l.days_count, l.status, t.name AS teacher_name
       FROM teacher_leaves l
       JOIN teachers t ON t.id = l.teacher_id
       WHERE l.id = ?`
    )
      .bind(leaveId)
      .first<{
        id: string;
        teacher_id: string;
        user_id: string;
        start_date: string;
        end_date: string;
        days_count: number;
        status: LeaveStatus;
        teacher_name: string;
      }>();

    if (!existing) throw new HttpError(404, 'Leave request not found.');
    if (existing.status !== 'APPROVED' && existing.status !== 'PENDING') {
      throw new HttpError(400, 'Only approved or pending leave requests can be cancelled.');
    }

    const now = new Date().toISOString();
    await env.DB.prepare(
      `UPDATE teacher_leaves
       SET status = 'CANCELLED', admin_reason = COALESCE(?, admin_reason),
           reviewed_by = ?, reviewed_at = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(adminReason, admin.id, now, now, leaveId)
      .run();

    await recordAdminAction(
      env.DB,
      admin.id,
      'LEAVE_CANCELLED',
      existing.user_id,
      existing.teacher_name,
      {
        leaveId,
        previousStatus: existing.status,
        startDate: existing.start_date,
        endDate: existing.end_date,
        daysCount: existing.days_count,
      }
    );

    return json({ ok: true });
  }

  return null;
}
