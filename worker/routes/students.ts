import { BIRTHDAY_FORMAT_ERROR, normalizeBirthday } from '../../shared/birthday';
import { sortStudents } from '../../shared/rosterSort';
import { hasStudentContactPatch, parseStudentContact, type StudentContactPatch } from '../../shared/studentContact';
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
} from '../helpers';
import { getAppModuleSettings } from '../settings';
import { prepareStudentContactSave } from '../studentContact';
import { currentBillingMonthSql, dayScholarFor, parseStudentHostelStatus, prepareStudentHostelChange } from '../studentHostelStatus';
import { type AccountStatus, type Env, HttpError, uid } from '../types';
import { getStudentFeeSummariesMap } from './fees';
import { handleStudentBulkUpdate } from './studentBulkUpdate';

const rollOrder = new Intl.Collator(undefined, { numeric: true });

interface StudentRow {
  id: string;
  user_id: string;
  roll_number: string;
  registration_number: string | null;
  name: string;
  phone: string;
  parent_phone: string | null;
  photo_url?: string | null;
  address: string | null;
  emergency_contact: string | null;
  email: string | null;
  program: string;
  year: number;
  semester: number;
  status: AccountStatus;
  failed_attempts: number;
  is_active: number;
  created_at: string;
  created_by: string | null;
  day_scholar?: number;
  birthday?: string | null;
}

function mapStudent(r: StudentRow) {
  return {
    id: r.id,
    userId: r.user_id,
    rollNumber: r.roll_number,
    registrationNumber: r.registration_number,
    name: r.name,
    phone: r.phone,
    parentPhone: r.parent_phone,
    photoUrl: r.photo_url ?? null,
    address: r.address ?? null,
    emergencyContact: r.emergency_contact ?? null,
    email: r.email ?? null,
    program: r.program,
    year: r.year,
    semester: r.semester,
    status: r.status,
    failedAttempts: r.failed_attempts,
    isActive: r.is_active === 1,
    createdAt: r.created_at,
    createdBy: r.created_by,
    dayScholar: r.day_scholar === 1,
  };
}

async function withAdminFeeSummaries<T extends { id: string; year: number }>(
  db: D1Database,
  userType: string,
  items: T[],
  settings?: Awaited<ReturnType<typeof getAppModuleSettings>>
) {
  if (userType !== 'ADMIN' || items.length === 0 || !(settings ?? await getAppModuleSettings(db)).feeManagementEnabled) return items;
  const feeMap = await getStudentFeeSummariesMap(db, items);
  return items.map((item) => ({
    ...item,
    feeSummary: feeMap.get(item.id),
  }));
}

export async function handleStudentRoutes(
  path: string,
  method: string,
  request: Request,
  env: Env
): Promise<Response | null> {
  if (path.startsWith('/api/v1/students/bulk-update/')) {
    return handleStudentBulkUpdate(path, method, request, env);
  }
  // Global Search
  if (path === '/api/v1/search' && method === 'GET') {
    const actor = await requireAuth(request, env, ['ADMIN', 'TEACHER']);
    const url = new URL(request.url);
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const page = Math.max(1, Number(url.searchParams.get('page') ?? 1) || 1);
    const pageSize = 20;

    if (!q) {
      return json({ items: [], total: 0, page: 1, pageSize, totalPages: 1 });
    }

    const rows = await env.DB.prepare(
      `SELECT s.id, s.user_id, s.roll_number, s.registration_number, s.name, u.phone,
              s.parent_phone, sc.address, sc.emergency_contact, sc.email,
              s.program, s.year, s.semester, u.status, u.failed_attempts, u.is_active,
              s.created_at, s.created_by
       FROM students s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN student_contact_details sc ON sc.student_id = s.id
       WHERE u.is_active = 1
         AND (
           LOWER(s.name) LIKE ?
           OR LOWER(s.roll_number) LIKE ?
           OR LOWER(COALESCE(s.registration_number, '')) LIKE ?
           OR u.phone LIKE ?
           OR COALESCE(s.parent_phone, '') LIKE ?
         )
       ORDER BY s.roll_number ASC`
    )
      .bind(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`)
      .all<StudentRow>();

    const all = rows.results.map(mapStudent).sort((a, b) =>
      rollOrder.compare(a.rollNumber, b.rollNumber)
    );
    const total = all.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const pageItems = await withAdminFeeSummaries(
      env.DB,
      actor.userType,
      all.slice((safePage - 1) * pageSize, safePage * pageSize)
    );
    return json({
      items: pageItems,
      total,
      page: safePage,
      pageSize,
      totalPages,
    });
  }

  // List & Create Students
  if (path === '/api/v1/students' && method === 'GET') {
    const actor = await requireAuth(request, env, ['ADMIN', 'TEACHER']);
    const url = new URL(request.url);
    const semesterParam = url.searchParams.get('year');
    const semesterFilter = semesterParam ? Number(semesterParam) : null;
    if (semesterParam && (!Number.isInteger(semesterFilter) || semesterFilter! < 1 || semesterFilter! > 8)) {
      throw new HttpError(400, 'Choose a valid semester.');
    }
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const sort = url.searchParams.get('sort') ?? 'roll_asc';
    const page = Math.max(1, Number(url.searchParams.get('page') ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get('pageSize') ?? 25) || 25));

    const rows = await env.DB.prepare(
      `SELECT s.id, s.user_id, s.roll_number, s.registration_number, s.name, u.phone,
              s.parent_phone, sc.address, sc.emergency_contact, sc.email,
              s.program, s.year, s.semester, u.status, u.failed_attempts, u.is_active,
              s.created_at, s.created_by, ${dayScholarFor('s.id')} AS day_scholar
       FROM students s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN student_contact_details sc ON sc.student_id = s.id
       WHERE u.is_active = 1${semesterFilter === null ? '' : ' AND s.semester = ?'}`
    ).bind(...(semesterFilter === null ? [] : [semesterFilter])).all<StudentRow>();

    let list = rows.results.map(mapStudent);
    if (q) {
      list = list.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          s.rollNumber.toLowerCase().includes(q) ||
          (s.registrationNumber?.toLowerCase().includes(q) ?? false) ||
          s.phone.includes(q) ||
          (s.parentPhone?.includes(q) ?? false)
      );
    }

    sortStudents(list, sort);

    const total = list.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const pageItems = await withAdminFeeSummaries(
      env.DB,
      actor.userType,
      list.slice((safePage - 1) * pageSize, safePage * pageSize)
    );
    return json({
      items: pageItems,
      total,
      page: safePage,
      pageSize,
      totalPages,
    });
  }

  if (path === '/api/v1/students' && method === 'POST') {
    const actor = await requireAuth(request, env, ['ADMIN']);
    const body = await readJson<{
      rollNumber?: string;
      registrationNumber?: string;
      name?: string;
      phone?: string;
      parentPhone?: string;
      year?: number;
      semester?: number;
      hostelStatus?: unknown;
      birthday?: string | null;
    }>(request);
    const birthday = normalizeBirthday(body.birthday);
    if (body.birthday != null && !birthday) throw new HttpError(400, BIRTHDAY_FORMAT_ERROR);
    if (body.hostelStatus !== undefined && actor.userType !== 'ADMIN') {
      throw new HttpError(403, 'Only an administrator can change hostel status.');
    }
    const hostelStatus = body.hostelStatus === undefined ? null : parseStudentHostelStatus(body.hostelStatus);

    const semester = body.semester ?? body.year ?? 1;
    validateSemester(semester);
    if (!(await getAppModuleSettings(env.DB)).activeSemesters.includes(semester)) {
      throw new HttpError(400, `Semester ${semester} is disabled for new students.`);
    }
    const year = Math.ceil(semester / 2);

    const rollNumber = (body.rollNumber ?? '').trim();
    const name = (body.name ?? '').trim();
    const rawPhone = body.phone ?? '';
    const rawParentPhone = body.parentPhone?.trim() ?? '';
    const phone = normalizeIndianPhone(rawPhone);
    const parentPhone = rawParentPhone ? normalizeIndianPhone(rawParentPhone) : null;
    const registrationNumber = body.registrationNumber?.trim() || null;

    if (!rollNumber) throw new HttpError(400, 'Roll number is required.');
    if (!name) throw new HttpError(400, 'Student name is required.');
    if (name.length > 100) throw new HttpError(400, 'Student name must be 100 characters or fewer.');
    if (rawPhone.replace(/\D/g, '').length > 10) throw new HttpError(400, 'Student phone cannot exceed 10 digits.');
    if (!isValidIndianPhone(phone)) throw new HttpError(400, 'Enter a valid 10-digit student mobile number.');
    if (rawParentPhone && rawParentPhone.replace(/\D/g, '').length > 10) {
      throw new HttpError(400, 'Parent phone cannot exceed 10 digits.');
    }
    if (parentPhone && !isValidIndianPhone(parentPhone)) {
      throw new HttpError(400, 'Parent phone must be a valid 10-digit Indian mobile number.');
    }
    const [phoneTaken, dupRoll] = await Promise.all([
      isPhoneTaken(env.DB, phone),
      env.DB.prepare(
        'SELECT s.id FROM students s JOIN users u ON u.id = s.user_id WHERE u.is_active = 1 AND s.semester = ? AND LOWER(s.roll_number) = LOWER(?)'
      ).bind(semester, rollNumber).first(),
    ]);
    if (phoneTaken) {
      throw new HttpError(409, `Phone number ${phone} is already registered to another account.`);
    }
    if (dupRoll) {
      throw new HttpError(409, `Roll number ${rollNumber} already exists in Semester ${semester}.`);
    }

    const now = new Date().toISOString();
    const userId = uid('usr-stu');
    const studentId = uid('stu');

    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO users (id, phone, user_type, pin_hash, status, failed_attempts, is_active, created_at, created_by) VALUES (?, ?, 'STUDENT', NULL, 'PENDING_PIN', 0, 1, ?, ?)"
      ).bind(userId, phone, now, actor.id),
      env.DB.prepare(
        "INSERT INTO students (id, user_id, roll_number, registration_number, name, parent_phone, program, year, semester, created_at, created_by, birthday) VALUES (?, ?, ?, ?, ?, ?, 'BSc Nursing', ?, ?, ?, ?, ?)"
      ).bind(studentId, userId, rollNumber, registrationNumber, name, parentPhone, year, semester, now, actor.id, birthday),
      ...(hostelStatus ? prepareStudentHostelChange(env.DB, [userId], hostelStatus, actor.id, now) : []),
    ]);

    await recordStudentActivity(env.DB, {
      studentId,
      studentUserId: userId,
      rollNumber,
      studentName: name,
      studentYear: year,
      actorUserId: actor.id,
      actorName: actor.name,
      actorRole: actor.userType,
      category: 'ACCOUNT',
      action: 'STUDENT_CREATED',
      summary: `Created student account (${rollNumber}, Semester ${semester})`,
      details: { phone, parentPhone, registrationNumber },
    }).catch(() => {});

    return json(
      {
        id: studentId,
        userId,
        rollNumber,
        registrationNumber,
        name,
        phone,
        parentPhone,
        birthday,
        address: null,
        emergencyContact: null,
        email: null,
        program: 'BSc Nursing',
        year,
        semester,
        status: 'PENDING_PIN',
        failedAttempts: 0,
        isActive: true,
        createdAt: now,
        createdBy: actor.id,
        dayScholar: hostelStatus?.dayScholar === true &&
          hostelStatus.effectiveMonth <= new Date(Date.parse(now) + 330 * 60_000).toISOString().slice(0, 7),
      },
      201
    );
  }

  // Bulk Upload Preview & Confirm
  if (path === '/api/v1/students/bulk/preview' && method === 'POST') {
    const actor = await requireAuth(request, env, ['ADMIN']);
    const form = await request.formData();
    const file = form.get('file');
    const year = Number(form.get('year') ?? 1) || 1;
    validateSemester(year);
    if (!(await getAppModuleSettings(env.DB)).activeSemesters.includes(year)) {
      throw new HttpError(400, `Semester ${year} is disabled for student uploads.`);
    }
    if (!(file instanceof File)) throw new HttpError(400, 'Excel or CSV file is required.');

    const parsed = await parseUploadedSpreadsheet(file);
    if (parsed.headers.some((header) => ['student id', 'status', 'new roll number', 'new student phone', 'new parent phone'].includes(header))) {
      throw new HttpError(400, 'This is a student export. Use Bulk Update to edit existing students, or download the Add Students template.');
    }
    if (parsed.templateSemester !== undefined && parsed.templateSemester !== year) {
      throw new HttpError(400, `This template is for Semester ${parsed.templateSemester}. Select that semester before uploading.`);
    }

    const phones = [...new Set(parsed.rows.map((row) =>
      normalizeIndianPhone(row.values['student phone'] ?? '')).filter(isValidIndianPhone))];
    const [existingRollsRes, existingPhonesRes] = await env.DB.batch<Record<string, string>>([
      env.DB.prepare(
        'SELECT LOWER(s.roll_number) AS roll FROM students s JOIN users u ON u.id = s.user_id WHERE u.is_active = 1 AND s.semester = ?'
      ).bind(year),
      env.DB.prepare('SELECT phone FROM users WHERE phone IN (SELECT value FROM json_each(?))')
        .bind(JSON.stringify(phones)),
    ]);
    const existingRolls = new Set(existingRollsRes.results.map((row) => row.roll));
    const existingPhones = new Set(existingPhonesRes.results.map((row) => row.phone));

    const validRows: Array<{
      rowNumber: number;
      rollNumber: string;
      registrationNumber: string | null;
      name: string;
      phone: string;
      parentPhone: string | null;
    }> = [];
    const errors: Array<{ rowNumber: number; field: string; identifier?: string; reason: string }> = [];
    const seenPhones = new Set<string>();
    const seenRolls = new Set<string>();

    for (const row of parsed.rows) {
      const rollNumber = row.values['roll number'] ?? '';
      const registrationNumber = row.values['registration number'] || null;
      const name = row.values['name'] ?? '';
      const rawPhone = row.values['student phone'] ?? '';
      const rawParentPhone = row.values['parent phone'] ?? '';
      const phone = normalizeIndianPhone(rawPhone);
      const parentPhone = rawParentPhone ? normalizeIndianPhone(rawParentPhone) : null;

      if (!rollNumber) {
        errors.push({ rowNumber: row.rowNumber, field: 'Roll Number', identifier: name, reason: 'Roll Number is required.' });
        continue;
      }
      if (!name) {
        errors.push({ rowNumber: row.rowNumber, field: 'Name', identifier: rollNumber, reason: 'Name is required.' });
        continue;
      }
      if (!rawPhone || !isValidIndianPhone(phone)) {
        errors.push({
          rowNumber: row.rowNumber,
          field: 'Student Phone',
          identifier: rollNumber,
          reason: 'Student Phone must be a valid 10-digit Indian mobile number.',
        });
        continue;
      }
      if (parentPhone && !isValidIndianPhone(parentPhone)) {
        errors.push({
          rowNumber: row.rowNumber,
          field: 'Parent Phone',
          identifier: rollNumber,
          reason: 'Parent Phone must be a valid 10-digit Indian mobile number if provided.',
        });
        continue;
      }
      if (seenPhones.has(phone)) {
        errors.push({
          rowNumber: row.rowNumber,
          field: 'Student Phone',
          identifier: phone,
          reason: 'Duplicate student phone within this file.',
        });
        continue;
      }
      if (existingPhones.has(phone)) {
        errors.push({
          rowNumber: row.rowNumber,
          field: 'Student Phone',
          identifier: phone,
          reason: 'Phone number already exists in the system (Admin/Teacher/Student).',
        });
        continue;
      }

      const rollKey = rollNumber.toLowerCase();
      if (seenRolls.has(rollKey)) {
        errors.push({
          rowNumber: row.rowNumber,
          field: 'Roll Number',
          identifier: rollNumber,
          reason: 'Duplicate roll number within this file.',
        });
        continue;
      }
      if (existingRolls.has(rollKey)) {
        errors.push({
          rowNumber: row.rowNumber,
          field: 'Roll Number',
          identifier: rollNumber,
          reason: `Roll number ${rollNumber} already exists in Semester ${year}.`,
        });
        continue;
      }

      seenPhones.add(phone);
      seenRolls.add(rollKey);
      validRows.push({ rowNumber: row.rowNumber, rollNumber, registrationNumber, name, phone, parentPhone });
    }

    const preview = {
      previewId: uid('prev-stu'),
      fileName: file.name,
      year,
      totalRows: parsed.rows.length,
      validRows,
      errors,
    };

    const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM bulk_previews WHERE expires_at < ?').bind(new Date().toISOString()),
      env.DB.prepare(
        "INSERT INTO bulk_previews (id, kind, created_by, payload, expires_at) VALUES (?, 'STUDENTS', ?, ?, ?)"
      ).bind(preview.previewId, actor.id, JSON.stringify(preview), expiresAt),
    ]);

    return json(preview);
  }

  if (path === '/api/v1/students/bulk/confirm' && method === 'POST') {
    const actor = await requireAuth(request, env, ['ADMIN']);
    const body = await readJson<{ previewId?: string }>(request);
    if (!body.previewId) throw new HttpError(400, 'previewId is required.');

    const stored = await env.DB.prepare(
      "SELECT payload, expires_at FROM bulk_previews WHERE id = ? AND kind = 'STUDENTS' AND created_by = ? AND json_extract(payload, '$.workflow') IS NULL"
    )
      .bind(body.previewId, actor.id)
      .first<{ payload: string; expires_at: string }>();

    if (!stored || stored.expires_at < new Date().toISOString()) {
      throw new HttpError(404, 'Upload preview expired or invalid. Please upload the file again.');
    }

    const preview = JSON.parse(stored.payload) as {
      fileName: string;
      year: number;
      totalRows: number;
      validRows: Array<{
        rollNumber: string;
        registrationNumber: string | null;
        name: string;
        phone: string;
        parentPhone: string | null;
      }>;
      errors: Array<{ rowNumber: number; field: string; identifier?: string; reason: string }>;
    };
    if (!(await getAppModuleSettings(env.DB)).activeSemesters.includes(preview.year)) {
      throw new HttpError(409, `Semester ${preview.year} was disabled after this preview. Enable it and retry.`);
    }

    if (preview.validRows.length === 0) throw new HttpError(400, 'There are no valid student rows to apply.');
    const now = new Date().toISOString();
    const year = Math.ceil(preview.year / 2);
    const rows = preview.validRows.map((row) => ({
      ...row, userId: uid('usr-stu'), studentId: uid('stu'), activityId: uid('sal'),
    }));
    const payload = JSON.stringify(rows);
    const uploadLogId = uid('upl');
    const candidates = `WITH candidates AS (
      SELECT json_extract(value, '$.userId') AS user_id,
             json_extract(value, '$.studentId') AS student_id,
             json_extract(value, '$.activityId') AS activity_id,
             json_extract(value, '$.phone') AS phone,
             json_extract(value, '$.rollNumber') AS roll_number,
             json_extract(value, '$.registrationNumber') AS registration_number,
             json_extract(value, '$.name') AS name,
             json_extract(value, '$.parentPhone') AS parent_phone
      FROM json_each(?)
    )`;
    // Check for conflicts and claim the preview within the same transaction as the inserts.
    // The generated IDs identify rows from this request without matching any existing accounts.
    const inserted = 'EXISTS (SELECT 1 FROM users WHERE id = ?)';
    const [addedUsers] = await env.DB.batch([
      env.DB.prepare(
        `${candidates}
         INSERT INTO users (id, phone, user_type, pin_hash, status, failed_attempts, is_active, created_at, created_by)
         SELECT user_id, phone, 'STUDENT', NULL, 'PENDING_PIN', 0, 1, ?, ? FROM candidates
         WHERE EXISTS (
           SELECT 1 FROM bulk_previews WHERE id = ? AND kind = 'STUDENTS' AND created_by = ? AND expires_at >= ?
         )
         AND NOT EXISTS (
           SELECT 1 FROM candidates c JOIN users u ON u.phone = c.phone
         )
         AND NOT EXISTS (
           SELECT 1 FROM candidates c JOIN students s ON LOWER(s.roll_number) = LOWER(c.roll_number)
           JOIN users u ON u.id = s.user_id WHERE u.is_active = 1 AND s.semester = ?
         )`
      ).bind(payload, now, actor.id, body.previewId, actor.id, now, preview.year),
      env.DB.prepare(
        `${candidates}
         INSERT INTO students (id, user_id, roll_number, registration_number, name, parent_phone, program, year, semester, created_at, created_by)
         SELECT c.student_id, c.user_id, c.roll_number, c.registration_number, c.name, c.parent_phone,
                'BSc Nursing', ?, ?, ?, ?
         FROM candidates c JOIN users u ON u.id = c.user_id`
      ).bind(payload, year, preview.year, now, actor.id),
      env.DB.prepare(
        `${candidates}
         INSERT INTO student_activity_logs (id, student_id, student_user_id, roll_number, student_name, student_year,
           actor_user_id, actor_name, actor_role, category, action, summary, details, created_at)
         SELECT c.activity_id, c.student_id, c.user_id, c.roll_number, c.name, ?,
           ?, ?, ?, 'ACCOUNT', 'STUDENT_CREATED',
           'Created student account via bulk upload (' || c.roll_number || ', Semester ' || ? || ')',
           json_object('fileName', ?, 'phone', c.phone), ?
         FROM candidates c JOIN students s ON s.id = c.student_id`
      ).bind(payload, year, actor.id, actor.name, actor.userType, preview.year, preview.fileName, now),
      env.DB.prepare(
        `INSERT INTO upload_logs (id, upload_type, uploaded_by, uploaded_at, file_name, year, exam_id,
                                  rows_total, rows_added, rows_updated, rows_failed, result_summary)
         SELECT ?, 'STUDENTS', ?, ?, ?, ?, NULL, ?, ?, 0, ?, ? WHERE ${inserted}`
      ).bind(uploadLogId, actor.id, now, preview.fileName, preview.year, preview.totalRows, rows.length,
        preview.errors.length, JSON.stringify(preview.errors), rows[0].userId),
      env.DB.prepare(`DELETE FROM bulk_previews WHERE id = ? AND ${inserted}`).bind(body.previewId, rows[0].userId),
    ]);
    const added = addedUsers.meta.changes;
    if (added !== rows.length) {
      throw new HttpError(409, 'This preview was already applied, expired, or a phone or roll number is now in use. Please upload the file again.');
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

  // Student Detail, Update, Delete
  const purgeMarksMatch = path.match(/^\/api\/v1\/students\/([^/]+)\/marks\/semester\/(\d+)$/);
  if (purgeMarksMatch && method === 'DELETE') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    if (!(await getAppModuleSettings(env.DB)).marksEnabled) throw new HttpError(403, 'Marks & Results are currently disabled by admin.');
    const studentId = decodeURIComponent(purgeMarksMatch[1]);
    const semester = Number(purgeMarksMatch[2]);
    validateSemester(semester);
    const student = await env.DB.prepare('SELECT id, user_id, name, year, semester FROM students WHERE id = ?')
      .bind(studentId).first<{ id: string; user_id: string; name: string; year: number; semester: number }>();
    if (!student) throw new HttpError(404, 'Student not found.');
    if (semester >= student.semester) throw new HttpError(400, 'Only results from a past semester can be deleted.');
    // Recheck the student's current semester before deleting live and versioned results.
    const filter = `student_id = ?
      AND subject_id IN (SELECT id FROM subjects WHERE semester = ?)
      AND EXISTS (SELECT 1 FROM students s WHERE s.id = marks.student_id AND s.semester > ?)`;
    const [, removed] = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO admin_action_logs (id, admin_id, action, target_user_id, target_name, created_at, details)
         SELECT ?, ?, 'PAST_SEMESTER_RESULTS_DELETED', ?, ?, ?,
                json_object('studentId', ?, 'semester', ?, 'deletedCount', COUNT(*), 'auditHistoryRetained', json('true'))
         FROM marks WHERE ${filter}
         HAVING COUNT(*) > 0`
      ).bind(uid('aal'), admin.id, student.user_id, `${student.name} · Semester ${semester}`,
        new Date().toISOString(), studentId, semester, studentId, semester, semester),
      env.DB.prepare(`DELETE FROM marks WHERE ${filter}`).bind(studentId, semester, semester),
      env.DB.prepare(`DELETE FROM marks_version_cells WHERE student_id = ?
        AND version_id IN (SELECT id FROM marks_versions WHERE semester = ?)
        AND changes() > 0
        AND EXISTS (SELECT 1 FROM students WHERE id = ? AND semester > ?)`)
        .bind(studentId, semester, studentId, semester),
    ]);
    const deletedCount = removed.meta.changes;
    if (!deletedCount) {
      throw new HttpError(409, 'These past results are no longer available to delete. Refresh the student record.');
    }
    await recordStudentActivity(env.DB, {
      studentId, studentUserId: student.user_id, studentName: student.name, studentYear: student.year,
      actorUserId: admin.id, actorName: admin.name, actorRole: admin.userType, category: 'MARKS',
      action: 'PAST_SEMESTER_RESULTS_DELETED', summary: `Deleted ${deletedCount} marks entries from Semester ${semester}`,
      details: { semester, deletedCount },
    }).catch(() => {});
    return json({ deletedCount, semester });
  }

  const stuMatch = path.match(/^\/api\/v1\/students\/([^/]+)$/);
  if (stuMatch && method === 'GET') {
    const actor = await requireAuth(request, env, ['ADMIN', 'TEACHER']);
    const stuId = decodeURIComponent(stuMatch[1]);
    const [settings, row] = await Promise.all([
      getAppModuleSettings(env.DB),
      env.DB.prepare(
        `SELECT s.id, s.user_id, s.roll_number, s.registration_number, s.name, u.phone,
                s.parent_phone, s.photo_url, sc.address, sc.emergency_contact, sc.email,
                s.program, s.year, s.semester, u.status, u.failed_attempts, u.is_active,
                s.created_at, s.created_by, s.birthday, ${dayScholarFor('s.id')} AS day_scholar
         FROM students s
         JOIN users u ON u.id = s.user_id
         LEFT JOIN student_contact_details sc ON sc.student_id = s.id
         WHERE s.id = ? AND u.is_active = 1`
      )
        .bind(stuId)
        .first<StudentRow>(),
    ]);

    if (!row) throw new HttpError(404, 'Student not found.');

    const student = { ...mapStudent(row), birthday: actor.userType === 'ADMIN' ? row.birthday : undefined };
    const feeSummary = withAdminFeeSummaries(env.DB, actor.userType, [student], settings);
    if (!settings.marksEnabled) {
      const [enrichedStudent] = await feeSummary;
      return json({ student: enrichedStudent, subjects: [], exams: [], marks: [] });
    }

    const [subjectsRes, examsRes, marksRes, enrichedStudents] = await Promise.all([
      env.DB.prepare(
        `SELECT id, name, program, year, semester, max_marks, display_order FROM subjects
         WHERE semester = ? OR EXISTS (SELECT 1 FROM marks m WHERE m.student_id = ? AND m.subject_id = subjects.id)
         ORDER BY semester, display_order, name`
      )
        .bind(row.semester, row.id)
        .all<{ id: string; name: string; program: string; year: number; semester: number; max_marks: number | null; display_order: number }>(),
      env.DB.prepare('SELECT id, name, max_marks, display_order FROM exams ORDER BY display_order ASC').all<{
        id: string;
        name: string;
        max_marks: number;
        display_order: number;
      }>(),
      env.DB.prepare(
        'SELECT subject_id, exam_id, marks_obtained, is_absent FROM marks WHERE student_id = ?'
      )
        .bind(row.id).all<{ subject_id: string; exam_id: string; marks_obtained: number | null; is_absent: number }>(),
      feeSummary,
    ]);

    return json({
      student: enrichedStudents[0],
      subjects: subjectsRes.results.map((s) => ({
        id: s.id,
        name: s.name,
        program: s.program,
        year: s.year,
        semester: s.semester,
        maxMarks: s.max_marks,
        displayOrder: s.display_order,
      })),
      exams: examsRes.results.map((e) => ({
        id: e.id,
        name: e.name,
        maxMarks: e.max_marks,
        displayOrder: e.display_order,
      })),
      marks: marksRes.results.map((m) => ({
        subjectId: m.subject_id,
        examId: m.exam_id,
        marksObtained: m.marks_obtained,
        isAbsent: m.is_absent === 1,
      })),
    });
  }

  if (stuMatch && method === 'PATCH') {
    const actor = await requireAuth(request, env, ['ADMIN', 'TEACHER']);
    const stuId = decodeURIComponent(stuMatch[1]);
    const existing = await env.DB.prepare(
      `SELECT s.id, s.user_id, s.roll_number, s.registration_number, s.name, u.phone,
              s.parent_phone, sc.address, sc.emergency_contact, sc.email,
              s.program, s.year, s.semester, u.status, u.failed_attempts, u.is_active,
              s.created_at, s.created_by, s.birthday
       FROM students s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN student_contact_details sc ON sc.student_id = s.id
       WHERE s.id = ? AND u.is_active = 1`
    )
      .bind(stuId)
      .first<StudentRow>();
    if (!existing) throw new HttpError(404, 'Student not found.');

    const body = await readJson<{
      rollNumber?: string;
      registrationNumber?: string | null;
      name?: string;
      phone?: string;
      parentPhone?: string | null;
      semester?: number;
      hostelStatus?: unknown;
      birthday?: string | null;
    } & StudentContactPatch>(request);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Invalid student details.');
    if (body.birthday !== undefined && actor.userType !== 'ADMIN') {
      throw new HttpError(403, 'Only an administrator can edit student birthdays.');
    }
    const birthday = normalizeBirthday(body.birthday);
    if (body.birthday != null && !birthday) throw new HttpError(400, BIRTHDAY_FORMAT_ERROR);
    if (hasStudentContactPatch(body) && actor.userType !== 'ADMIN') {
      throw new HttpError(403, 'Only an administrator can edit student contact details.');
    }
    if (body.hostelStatus !== undefined && actor.userType !== 'ADMIN') {
      throw new HttpError(403, 'Only an administrator can change hostel status.');
    }
    const hostelStatus = body.hostelStatus === undefined ? null : parseStudentHostelStatus(body.hostelStatus);
    const { contact, error: contactError } = parseStudentContact(body, normalizeIndianPhone);
    if (!contact) throw new HttpError(400, contactError);

    const nextSemester = body.semester ?? existing.semester;
    validateSemester(nextSemester);
    if (nextSemester !== existing.semester && actor.userType !== 'ADMIN') {
      throw new HttpError(403, 'Only an administrator can move a student to another semester.');
    }
    if (nextSemester !== existing.semester && !(await getAppModuleSettings(env.DB)).activeSemesters.includes(nextSemester)) {
      throw new HttpError(400, `Semester ${nextSemester} is disabled. Enable it before moving students into it.`);
    }
    let nextRoll = existing.roll_number;
    if ((body.rollNumber !== undefined && body.rollNumber.trim() !== existing.roll_number) || nextSemester !== existing.semester) {
      const r = body.rollNumber?.trim() ?? existing.roll_number;
      if (!r) throw new HttpError(400, 'Roll number is required.');
      const dup = await env.DB.prepare(
        'SELECT s.id FROM students s JOIN users u ON u.id = s.user_id WHERE s.id != ? AND u.is_active = 1 AND s.semester = ? AND LOWER(s.roll_number) = LOWER(?)'
      )
        .bind(stuId, nextSemester, r)
        .first();
      if (dup) throw new HttpError(409, `Roll number ${r} already exists in Semester ${nextSemester}.`);
      nextRoll = r;
    }

    let nextName = existing.name;
    if (body.name !== undefined) {
      const trimmed = body.name.trim();
      if (!trimmed) throw new HttpError(400, 'Student name is required.');
      if (trimmed.length > 100) throw new HttpError(400, 'Student name must be 100 characters or fewer.');
      nextName = trimmed;
    }

    let nextPhone = existing.phone;
    if (body.phone !== undefined) {
      if (body.phone.replace(/\D/g, '').length > 10) throw new HttpError(400, 'Student phone cannot exceed 10 digits.');
      const phone = normalizeIndianPhone(body.phone);
      if (!isValidIndianPhone(phone)) throw new HttpError(400, 'Enter a valid 10-digit student mobile number.');
      if (phone !== existing.phone && await isPhoneTaken(env.DB, phone, existing.user_id)) {
        throw new HttpError(409, `Phone number ${phone} is already registered to another account.`);
      }
      nextPhone = phone;
    }

    let nextParent = existing.parent_phone;
    if (body.parentPhone !== undefined) {
      const rawParentPhone = body.parentPhone?.trim() ?? '';
      if (rawParentPhone && rawParentPhone.replace(/\D/g, '').length > 10) throw new HttpError(400, 'Parent phone cannot exceed 10 digits.');
      const pp = rawParentPhone ? normalizeIndianPhone(rawParentPhone) : null;
      if (pp && !isValidIndianPhone(pp)) {
        throw new HttpError(400, 'Parent phone must be a valid 10-digit Indian mobile number.');
      }
      nextParent = pp;
    }

    const nextReg =
      body.registrationNumber !== undefined
        ? body.registrationNumber?.trim() || null
        : existing.registration_number;

    await env.DB.batch([
      env.DB.prepare('UPDATE users SET phone = ? WHERE id = ?').bind(nextPhone, existing.user_id),
      env.DB.prepare(
        `UPDATE students SET roll_number = ?, registration_number = ?, name = ?, parent_phone = ?, semester = ?, year = ?,
          birthday = CASE WHEN ? THEN ? ELSE birthday END WHERE id = ?`
      ).bind(nextRoll, nextReg, nextName, nextParent, nextSemester, Math.ceil(nextSemester / 2),
        Number(body.birthday !== undefined), birthday, stuId),
      ...(hasStudentContactPatch(contact) ? [prepareStudentContactSave(env.DB, stuId, contact)] : []),
      ...(hostelStatus ? prepareStudentHostelChange(env.DB, [existing.user_id], hostelStatus, actor.id, new Date().toISOString()) : []),
    ]);

    const changedFields: string[] = [];
    if (nextRoll !== existing.roll_number) changedFields.push('roll number');
    if (nextName !== existing.name) changedFields.push('name');
    if (nextPhone !== existing.phone) changedFields.push('phone');
    if (nextParent !== existing.parent_phone) changedFields.push('parent phone');
    if (nextReg !== existing.registration_number) changedFields.push('registration number');
    if (body.birthday !== undefined && birthday !== existing.birthday) changedFields.push('birthday');
    if (nextSemester !== existing.semester) changedFields.push('semester');
    if (contact.email !== undefined && contact.email !== existing.email) changedFields.push('email ID');
    if (contact.emergencyContact !== undefined && contact.emergencyContact !== existing.emergency_contact) changedFields.push('emergency contact');
    if (contact.address !== undefined && contact.address !== existing.address) changedFields.push('address');

    if (changedFields.length > 0) {
      await recordStudentActivity(env.DB, {
        studentId: stuId,
        studentUserId: existing.user_id,
        rollNumber: nextRoll,
        studentName: nextName,
        studentYear: existing.year,
        actorUserId: actor.id,
        actorName: actor.name,
        actorRole: actor.userType,
        category: 'ACCOUNT',
        action: 'STUDENT_UPDATED',
        summary: `Updated student ${changedFields.join(', ')}`,
        details: { changedFields },
      }).catch(() => {});
    }
    if (nextSemester !== existing.semester) {
      await recordAdminAction(env.DB, actor.id, 'STUDENT_SEMESTER_CHANGED', existing.user_id, nextName, {
        studentId: stuId, fromSemester: existing.semester, toSemester: nextSemester,
      });
    }

    const updated = await env.DB.prepare(
      `SELECT s.id, s.user_id, s.roll_number, s.registration_number, s.name, u.phone,
              s.parent_phone, sc.address, sc.emergency_contact, sc.email,
              s.program, s.year, s.semester, u.status, u.failed_attempts, u.is_active,
              s.created_at, s.created_by, s.birthday, ${dayScholarFor('s.id', currentBillingMonthSql)} AS day_scholar
       FROM students s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN student_contact_details sc ON sc.student_id = s.id
       WHERE s.id = ?`
    )
      .bind(stuId)
      .first<StudentRow>();

    return json(updated ? { ...mapStudent(updated), birthday: actor.userType === 'ADMIN' ? updated.birthday : undefined } : null);
  }

  if (stuMatch && method === 'DELETE') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    const stuId = decodeURIComponent(stuMatch[1]);
    const existing = await env.DB.prepare(
      'SELECT s.user_id, s.name, s.roll_number, s.year FROM students s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND u.is_active = 1'
    )
      .bind(stuId)
      .first<{ user_id: string; name: string; roll_number: string; year: number }>();

    if (!existing) throw new HttpError(404, 'Student not found.');
    await env.DB.prepare('UPDATE users SET is_active = 0 WHERE id = ?').bind(existing.user_id).run();
    await recordAdminAction(env.DB, admin.id, 'STUDENT_DELETED', existing.user_id, existing.name, {
      rollNumber: existing.roll_number,
    });
    await recordStudentActivity(env.DB, {
      studentId: stuId,
      studentUserId: existing.user_id,
      rollNumber: existing.roll_number,
      studentName: existing.name,
      studentYear: existing.year,
      actorUserId: admin.id,
      actorName: admin.name,
      actorRole: 'ADMIN',
      category: 'ACCOUNT',
      action: 'STUDENT_DELETED',
      summary: `Removed student account (${existing.roll_number})`,
      details: { rollNumber: existing.roll_number },
    }).catch(() => {});
    return json({ ok: true });
  }

  return null;
}

function validateSemester(value: number) {
  if (!Number.isInteger(value) || value < 1 || value > 8) {
    throw new HttpError(400, 'Semester must be between 1 and 8.');
  }
}
