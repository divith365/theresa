import { json, readJson, recordAdminAction, requireAuth } from '../helpers';
import {
  assertLeaveEnabled,
  getAppModuleSettings,
  getWeeklyOffDays,
  SETTING_KEYS,
  upsertAppSetting,
} from '../settings';
import { type Env, HttpError, uid } from '../types';

const DEFAULT_ALLOCATED_DAYS = 12;
const MAX_LEAVE_SPAN_DAYS = 90;
const MAX_REASON_LEN = 400;

export type LeaveStatus = 'PENDING' | 'APPROVED' | 'DECLINED' | 'CANCELLED';
export type HolidayCategory = 'GOVT' | 'COLLEGE';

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

async function computeChargeableLeaveDays(
  db: D1Database,
  startRaw: unknown,
  endRaw: unknown
): Promise<{
  startDate: string;
  endDate: string;
  daysCount: number;
}> {
  const start = parseStrictDateYMD(startRaw, 'Start date');
  const end = parseStrictDateYMD(endRaw, 'End date');
  if (end.utcMs < start.utcMs) {
    throw new HttpError(400, 'End date cannot be earlier than start date.');
  }
  const spanDays = Math.floor((end.utcMs - start.utcMs) / 86_400_000) + 1;
  if (spanDays > MAX_LEAVE_SPAN_DAYS) {
    throw new HttpError(
      400,
      `A single leave request cannot span more than ${MAX_LEAVE_SPAN_DAYS} calendar days.`
    );
  }

  const [weeklyOffDays, holidaysRes] = await Promise.all([
    getWeeklyOffDays(db),
    db
      .prepare(
        'SELECT holiday_date FROM college_holidays WHERE holiday_date >= ? AND holiday_date <= ?'
      )
      .bind(start.ymd, end.ymd)
      .all<{ holiday_date: string }>(),
  ]);

  const weeklyOffSet = new Set(weeklyOffDays);
  const holidaySet = new Set(holidaysRes.results.map((h) => h.holiday_date));

  let chargeableDays = 0;
  for (let ms = start.utcMs; ms <= end.utcMs; ms += 86_400_000) {
    const dt = new Date(ms);
    const ymd = dt.toISOString().slice(0, 10);
    if (weeklyOffSet.has(dt.getUTCDay()) || holidaySet.has(ymd)) {
      continue;
    }
    chargeableDays += 1;
  }

  if (chargeableDays <= 0) {
    throw new HttpError(
      400,
      'Selected dates fall entirely on weekly off or published holidays (0 working days).'
    );
  }

  return { startDate: start.ymd, endDate: end.ymd, daysCount: chargeableDays };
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
  if (path.startsWith('/api/v1/admin/leaves') || path === '/api/v1/admin/holidays' || path.startsWith('/api/v1/admin/holidays/')) {
    await requireAuth(request, env, ['ADMIN']);
    assertLeaveEnabled(await getAppModuleSettings(env.DB));
  }
  // Teachers on approved leave today (Teacher & Admin only; students receive 403)
  if (path === '/api/v1/leaves/today' && method === 'GET') {
    await requireAuth(request, env, ['TEACHER', 'ADMIN']);
    assertLeaveEnabled(await getAppModuleSettings(env.DB));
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

    const { startDate, endDate, daysCount } = await computeChargeableLeaveDays(
      env.DB,
      body.startDate,
      body.endDate
    );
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

  // Teacher & Admin: get yearly holiday list & weekly off days
  if (path === '/api/v1/leaves/holidays' && method === 'GET') {
    await requireAuth(request, env, ['TEACHER', 'ADMIN']);
    assertLeaveEnabled(await getAppModuleSettings(env.DB));
    const url = new URL(request.url);
    const currentYear = Number(getISTTodayDateKey().slice(0, 4));
    const yearParam = url.searchParams.get('year');
    const year = yearParam && /^\d{4}$/.test(yearParam) ? Number(yearParam) : currentYear;

    const [weeklyOffDays, rows] = await Promise.all([
      getWeeklyOffDays(env.DB),
      env.DB.prepare(
        `SELECT id, holiday_date, name, category, year, created_at, updated_at
         FROM college_holidays
         WHERE year = ?
         ORDER BY holiday_date ASC`
      )
        .bind(year)
        .all<{
          id: string;
          holiday_date: string;
          name: string;
          category: HolidayCategory;
          year: number;
          created_at: string;
          updated_at: string;
        }>(),
    ]);

    return json({
      year,
      weeklyOffDays,
      items: rows.results.map((r) => ({
        id: r.id,
        holidayDate: r.holiday_date,
        name: r.name,
        category: r.category,
        year: r.year,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      })),
    });
  }

  // Admin: configure weekly off / weekend days (0=Sun..6=Sat)
  if (path === '/api/v1/admin/holidays/weekly-off' && method === 'PATCH') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    const body = await readJson<{ weeklyOffDays?: number[] }>(request);
    if (!Array.isArray(body.weeklyOffDays)) {
      throw new HttpError(400, 'weeklyOffDays array is required.');
    }
    const clean = Array.from(
      new Set(
        body.weeklyOffDays
          .map(Number)
          .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6)
      )
    ).sort((a, b) => a - b);

    if (clean.length >= 7) {
      throw new HttpError(400, 'At least one working day per week must remain.');
    }

    await upsertAppSetting(env.DB, SETTING_KEYS.WEEKLY_OFF_DAYS, clean.join(','), admin.id);
    await recordAdminAction(env.DB, admin.id, 'WEEKLY_OFF_UPDATED', null, 'Weekly Off Days', {
      weeklyOffDays: clean,
    });
    return json({ weeklyOffDays: clean });
  }

  // Admin: publish a new yearly holiday
  if (path === '/api/v1/admin/holidays' && method === 'POST') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    const body = await readJson<{
      holidayDate?: string;
      name?: string;
      category?: string;
    }>(request);

    const { ymd } = parseStrictDateYMD(body.holidayDate, 'Holiday date');
    const name = (body.name ?? '').trim();
    if (!name || name.length > 100) {
      throw new HttpError(400, 'Holiday name is required (max 100 characters).');
    }
    const category: HolidayCategory = body.category === 'GOVT' ? 'GOVT' : 'COLLEGE';
    const year = Number(ymd.slice(0, 4));

    const dup = await env.DB.prepare('SELECT id FROM college_holidays WHERE holiday_date = ?')
      .bind(ymd)
      .first<{ id: string }>();
    if (dup) {
      throw new HttpError(409, `A holiday is already published on ${ymd}.`);
    }

    const id = uid('hol');
    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO college_holidays (id, holiday_date, name, category, year, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(id, ymd, name, category, year, admin.id, now, now)
      .run();

    await recordAdminAction(env.DB, admin.id, 'HOLIDAY_PUBLISHED', null, name, {
      holidayDate: ymd,
      category,
    });

    return json(
      {
        id,
        holidayDate: ymd,
        name,
        category,
        year,
        createdAt: now,
        updatedAt: now,
      },
      201
    );
  }

  // Admin: edit or delete a published holiday
  const holidayMatch = path.match(/^\/api\/v1\/admin\/holidays\/([^/]+)$/);
  if (holidayMatch) {
    const holidayId = decodeURIComponent(holidayMatch[1]);
    if (method === 'PATCH') {
      const admin = await requireAuth(request, env, ['ADMIN']);
      const existing = await env.DB.prepare('SELECT * FROM college_holidays WHERE id = ?')
        .bind(holidayId)
        .first<{
          id: string;
          holiday_date: string;
          name: string;
          category: HolidayCategory;
          year: number;
          created_at: string;
        }>();
      if (!existing) throw new HttpError(404, 'Holiday not found.');

      const body = await readJson<{
        holidayDate?: string;
        name?: string;
        category?: string;
      }>(request);

      const ymd =
        body.holidayDate !== undefined
          ? parseStrictDateYMD(body.holidayDate, 'Holiday date').ymd
          : existing.holiday_date;
      const name = body.name !== undefined ? body.name.trim() : existing.name;
      if (!name || name.length > 100) {
        throw new HttpError(400, 'Holiday name is required (max 100 characters).');
      }
      const category: HolidayCategory =
        body.category === 'GOVT'
          ? 'GOVT'
          : body.category === 'COLLEGE'
            ? 'COLLEGE'
            : existing.category;
      const year = Number(ymd.slice(0, 4));

      if (ymd !== existing.holiday_date) {
        const dup = await env.DB.prepare(
          'SELECT id FROM college_holidays WHERE holiday_date = ? AND id != ?'
        )
          .bind(ymd, holidayId)
          .first<{ id: string }>();
        if (dup) {
          throw new HttpError(409, `Another holiday is already published on ${ymd}.`);
        }
      }

      const now = new Date().toISOString();
      await env.DB.prepare(
        `UPDATE college_holidays
         SET holiday_date = ?, name = ?, category = ?, year = ?, updated_at = ?
         WHERE id = ?`
      )
        .bind(ymd, name, category, year, now, holidayId)
        .run();

      await recordAdminAction(env.DB, admin.id, 'HOLIDAY_UPDATED', null, name, {
        holidayId,
        holidayDate: ymd,
        category,
      });

      return json({
        id: holidayId,
        holidayDate: ymd,
        name,
        category,
        year,
        createdAt: existing.created_at,
        updatedAt: now,
      });
    }

    if (method === 'DELETE') {
      const admin = await requireAuth(request, env, ['ADMIN']);
      const existing = await env.DB.prepare(
        'SELECT id, holiday_date, name FROM college_holidays WHERE id = ?'
      )
        .bind(holidayId)
        .first<{ id: string; holiday_date: string; name: string }>();
      if (!existing) throw new HttpError(404, 'Holiday not found.');

      await env.DB.prepare('DELETE FROM college_holidays WHERE id = ?').bind(holidayId).run();
      await recordAdminAction(env.DB, admin.id, 'HOLIDAY_DELETED', null, existing.name, {
        holidayId,
        holidayDate: existing.holiday_date,
      });
      return json({ ok: true });
    }
  }

  return null;
}
