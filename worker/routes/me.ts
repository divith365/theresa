import { BIRTHDAY_FORMAT_ERROR, normalizeBirthday } from '../../shared/birthday';
import { isValidEmail } from '../../shared/email';
import { parseTeacherEmployment, type TeacherEmploymentPatch } from '../../shared/teacherEmployment';
import { hasStudentContactPatch, parseStudentContact, type StudentContactPatch } from '../../shared/studentContact';
import { isValidIndianPhone, json, normalizeIndianPhone, readJson, recordStudentActivity, requireAuth } from '../helpers';
import { prepareStudentContactSave } from '../studentContact';
import { type Env, HttpError } from '../types';
import { getAppModuleSettings } from '../settings';

export async function handleMeRoutes(
  path: string,
  method: string,
  request: Request,
  env: Env
): Promise<Response | null> {
  // Teacher photo serving (stored in D1 teacher_photos)
  const photoMatch = path.match(/^\/api\/v1\/photos\/([^/]+)$/);
  if (photoMatch && method === 'GET') {
    const teacherId = decodeURIComponent(photoMatch[1]);
    const row = await env.DB.prepare(
      'SELECT content_type, data_base64 FROM teacher_photos WHERE teacher_id = ?'
    )
      .bind(teacherId)
      .first<{ content_type: string; data_base64: string }>();
    if (!row) {
      return new Response('Not found', { status: 404 });
    }
    const bin = atob(row.data_base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Response(bytes, {
      status: 200,
      headers: {
        'Content-Type': row.content_type,
        'Cache-Control': 'public, max-age=300',
      },
    });
  }

  // Teacher self-service
  if (path === '/api/v1/me/teacher-profile' && method === 'GET') {
    const authed = await requireAuth(request, env, ['TEACHER']);
    const row = await env.DB.prepare(
      `SELECT t.id, t.user_id, t.name, u.phone, u.status, u.failed_attempts, u.is_active,
              t.role_label_id, r.name AS role_label_name, t.photo_url, t.qualification, t.emergency_contact,
              t.email, t.designation, t.joining_date, t.birthday, t.updated_at, t.created_at
       FROM teachers t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN role_labels r ON r.id = t.role_label_id
       WHERE t.user_id = ? AND u.is_active = 1`
    )
      .bind(authed.id)
      .first<{
        id: string;
        user_id: string;
        name: string;
        phone: string;
        status: string;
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
      }>();

    if (!row) throw new HttpError(404, 'Teacher profile not found.');

    return json({
      id: row.id,
      userId: row.user_id,
      name: row.name,
      phone: row.phone,
      status: row.status,
      failedAttempts: row.failed_attempts,
      isActive: row.is_active === 1,
      roleLabelId: row.role_label_id,
      roleLabelName: row.role_label_name,
      photoUrl: row.photo_url,
      qualification: row.qualification,
      designation: row.designation,
      joiningDate: row.joining_date,
      birthday: row.birthday,
      emergencyContact: row.emergency_contact,
      email: row.email,
      updatedAt: row.updated_at,
      createdAt: row.created_at,
    });
  }

  if (path === '/api/v1/me/teacher-profile' && method === 'PATCH') {
    const authed = await requireAuth(request, env, ['TEACHER']);
    const teacher = await env.DB.prepare('SELECT id FROM teachers WHERE user_id = ?')
      .bind(authed.id)
      .first<{ id: string }>();
    if (!teacher) throw new HttpError(404, 'Teacher profile not found.');

    const body = await readJson<{
      qualification?: string;
      birthday?: string | null;
      email?: string;
      emergencyContact?: string;
      photoUrl?: string | null;
    } & TeacherEmploymentPatch>(request);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Invalid teacher profile details.');
    const employment = parseTeacherEmployment(body);
    if (employment.error) throw new HttpError(400, employment.error);
    const birthday = normalizeBirthday(body.birthday);
    if (body.birthday != null && !birthday) throw new HttpError(400, BIRTHDAY_FORMAT_ERROR);
    if (body.qualification !== undefined && (typeof body.qualification !== 'string' || body.qualification.trim().length > 160)) {
      throw new HttpError(400, 'Qualification must be 160 characters or fewer.');
    }

    let emergencyContact: string | null | undefined;
    if (body.emergencyContact !== undefined) {
      const raw = body.emergencyContact;
      if (typeof raw !== 'string' || (raw.trim() && (!/^\d{10}$/.test(raw.trim()) || !isValidIndianPhone(raw)))) {
        throw new HttpError(400, 'Enter a valid 10-digit Indian emergency contact number.');
      }
      emergencyContact = raw.trim() ? normalizeIndianPhone(raw) : null;
    }

    let emailVal: string | null | undefined;
    if (body.email !== undefined) {
      if (typeof body.email !== 'string') throw new HttpError(400, 'Please enter a valid email address.');
      const trimmed = body.email.trim();
      if (trimmed && !isValidEmail(trimmed)) {
        throw new HttpError(400, 'Please enter a valid email address.');
      }
      emailVal = trimmed || null;
    }

    const now = new Date().toISOString();

    // Handle base64 data URL photo upload or removal
    let nextPhotoUrl: string | null | undefined;
    const statements: D1PreparedStatement[] = [];
    if (body.photoUrl === null) {
      statements.push(env.DB.prepare('DELETE FROM teacher_photos WHERE teacher_id = ?').bind(teacher.id));
      nextPhotoUrl = null;
    } else if (typeof body.photoUrl === 'string' && body.photoUrl.startsWith('data:image/')) {
      const match = body.photoUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,(.+)$/i);
      if (!match) {
        throw new HttpError(400, 'Invalid image format. Only JPG, PNG, and WebP are allowed.');
      }
      const contentType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
      const base64 = match[2];
      // Check decoded size <= 2 MB
      if (base64.length * 0.75 > 2 * 1024 * 1024) {
        throw new HttpError(400, 'Photo exceeds 2 MB limit.');
      }
      statements.push(env.DB.prepare(
        'INSERT INTO teacher_photos (teacher_id, content_type, data_base64, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(teacher_id) DO UPDATE SET content_type = excluded.content_type, data_base64 = excluded.data_base64, updated_at = excluded.updated_at'
      )
        .bind(teacher.id, contentType, base64, now));
      nextPhotoUrl = `/api/v1/photos/${teacher.id}?v=${Date.now()}`;
    }

    statements.push(env.DB.prepare(
      `UPDATE teachers SET
       qualification = CASE WHEN ? THEN ? ELSE qualification END,
       designation = CASE WHEN ? THEN ? ELSE designation END,
       joining_date = CASE WHEN ? THEN ? ELSE joining_date END,
       birthday = CASE WHEN ? THEN ? ELSE birthday END,
       email = CASE WHEN ? THEN ? ELSE email END,
       photo_url = CASE WHEN ? THEN ? ELSE photo_url END,
       emergency_contact = CASE WHEN ? THEN ? ELSE emergency_contact END,
       updated_at = ? WHERE id = ?`
    )
      .bind(
        Number(body.qualification !== undefined), body.qualification?.trim() || null,
        Number(employment.designation !== undefined), employment.designation ?? null,
        Number(employment.joiningDate !== undefined), employment.joiningDate ?? null,
        Number(body.birthday !== undefined), birthday,
        Number(emailVal !== undefined), emailVal ?? null,
        Number(nextPhotoUrl !== undefined), nextPhotoUrl ?? null,
        Number(emergencyContact !== undefined), emergencyContact ?? null,
        now,
        teacher.id
      ));
    await env.DB.batch(statements);

    // Return updated projection
    const res = await handleMeRoutes('/api/v1/me/teacher-profile', 'GET', request, env);
    return res;
  }

  // Student self-service (strictly scoped to authenticated userId)
  if (path === '/api/v1/me/student-profile' && method === 'GET') {
    const authed = await requireAuth(request, env, ['STUDENT']);
    const row = await env.DB.prepare(
      `SELECT s.id, s.user_id, s.roll_number, s.registration_number, s.name, u.phone,
              s.parent_phone, s.photo_url, sc.address, sc.emergency_contact, sc.email,
              s.program, s.year, s.semester, u.status, u.failed_attempts, u.is_active,
              s.created_at, s.created_by, s.birthday
       FROM students s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN student_contact_details sc ON sc.student_id = s.id
       WHERE s.user_id = ? AND u.is_active = 1`
    )
      .bind(authed.id)
      .first<{
        id: string;
        user_id: string;
        roll_number: string;
        registration_number: string | null;
        name: string;
        phone: string;
        parent_phone: string | null;
        photo_url: string | null;
        address: string | null;
        emergency_contact: string | null;
        email: string | null;
        program: string;
        year: number;
        semester: number;
        status: string;
        failed_attempts: number;
        is_active: number;
        created_at: string;
        created_by: string | null;
        birthday: string | null;
      }>();

    if (!row) throw new HttpError(404, 'Student profile not found.');

    return json({
      id: row.id,
      userId: row.user_id,
      rollNumber: row.roll_number,
      registrationNumber: row.registration_number,
      name: row.name,
      phone: row.phone,
      parentPhone: row.parent_phone,
      photoUrl: row.photo_url,
      address: row.address ?? null,
      emergencyContact: row.emergency_contact ?? null,
      email: row.email ?? null,
      program: row.program,
      year: row.year,
      semester: row.semester,
      status: row.status,
      failedAttempts: row.failed_attempts,
      isActive: row.is_active === 1,
      createdAt: row.created_at,
      createdBy: row.created_by,
      birthday: row.birthday,
    });
  }

  if (path === '/api/v1/me/student-profile' && method === 'PATCH') {
    const authed = await requireAuth(request, env, ['STUDENT']);
    const stu = await env.DB.prepare(
      'SELECT s.id FROM students s JOIN users u ON u.id = s.user_id WHERE s.user_id = ? AND u.is_active = 1'
    )
      .bind(authed.id)
      .first<{ id: string }>();
    if (!stu) throw new HttpError(404, 'Student profile not found.');

    const body = await readJson<StudentContactPatch>(request);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Invalid contact details.');
    const { contact, error } = parseStudentContact(body, normalizeIndianPhone);
    if (!contact) throw new HttpError(400, error);
    if (!hasStudentContactPatch(contact)) return handleMeRoutes(path, 'GET', request, env);
    const saved = await prepareStudentContactSave(env.DB, stu.id, contact)
      .first<{ address: string | null; emergency_contact: string | null; email: string | null }>();

    await recordStudentActivity(env.DB, {
      studentId: stu.id,
      studentUserId: authed.id,
      actorUserId: authed.id,
      actorName: authed.name,
      actorRole: 'STUDENT',
      category: 'PROFILE',
      action: 'PROFILE_UPDATED',
      summary: 'Updated profile contact details',
      details: {
        hasAddress: Boolean(saved?.address),
        hasEmergencyContact: Boolean(saved?.emergency_contact),
        hasEmail: Boolean(saved?.email),
      },
    }).catch(() => {});

    return handleMeRoutes('/api/v1/me/student-profile', 'GET', request, env);
  }

  if (path === '/api/v1/me/marks' && method === 'GET') {
    const authed = await requireAuth(request, env, ['STUDENT']);
    if (!(await getAppModuleSettings(env.DB)).marksEnabled) {
      throw new HttpError(403, 'Marks & Results are currently disabled by admin.');
    }
    const stuRow = await env.DB.prepare(
      `SELECT s.id, s.user_id, s.roll_number, s.registration_number, s.name, u.phone,
              s.parent_phone, s.photo_url, sc.address, sc.emergency_contact, sc.email,
              s.program, s.year, s.semester, u.status, u.failed_attempts, u.is_active,
              s.created_at, s.created_by
       FROM students s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN student_contact_details sc ON sc.student_id = s.id
       WHERE s.user_id = ? AND u.is_active = 1`
    )
      .bind(authed.id)
      .first<{
        id: string;
        user_id: string;
        roll_number: string;
        registration_number: string | null;
        name: string;
        phone: string;
        parent_phone: string | null;
        photo_url: string | null;
        address: string | null;
        emergency_contact: string | null;
        email: string | null;
        program: string;
        year: number;
        semester: number;
        status: string;
        failed_attempts: number;
        is_active: number;
        created_at: string;
        created_by: string | null;
      }>();

    if (!stuRow) throw new HttpError(404, 'Student profile not found.');

    const url = new URL(request.url);
    const requestedSemester = url.searchParams.has('semester') ? Number(url.searchParams.get('semester')) : stuRow.semester;
    if (!Number.isInteger(requestedSemester) || requestedSemester < 1 || requestedSemester > 8) {
      throw new HttpError(400, 'Choose a semester from 1 to 8.');
    }

    const [subjectsRes, examsRes, marksRes, historyRes] = await Promise.all([
      env.DB.prepare(
        'SELECT id, name, program, year, semester, max_marks, display_order FROM subjects WHERE semester = ? ORDER BY display_order, name'
      )
        .bind(requestedSemester)
        .all<{ id: string; name: string; program: string; year: number; semester: number; max_marks: number | null; display_order: number }>(),
      env.DB.prepare('SELECT id, name, max_marks, display_order FROM exams ORDER BY display_order ASC').all<{
        id: string;
        name: string;
        max_marks: number;
        display_order: number;
      }>(),
      env.DB.prepare(
        `SELECT m.subject_id, m.exam_id, m.marks_obtained, m.is_absent FROM marks m
         JOIN subjects s ON s.id = m.subject_id
         WHERE m.student_id = ? AND s.semester = ?`
      )
        .bind(stuRow.id, requestedSemester)
        .all<{ subject_id: string; exam_id: string; marks_obtained: number | null; is_absent: number }>(),
      env.DB.prepare(
        'SELECT DISTINCT s.semester FROM marks m JOIN subjects s ON s.id = m.subject_id WHERE m.student_id = ? ORDER BY s.semester'
      ).bind(stuRow.id).all<{ semester: number }>(),
    ]);

    return json({
      student: {
        id: stuRow.id,
        userId: stuRow.user_id,
        rollNumber: stuRow.roll_number,
        registrationNumber: stuRow.registration_number,
        name: stuRow.name,
        phone: stuRow.phone,
        parentPhone: stuRow.parent_phone,
        photoUrl: stuRow.photo_url,
        address: stuRow.address ?? null,
        emergencyContact: stuRow.emergency_contact ?? null,
        email: stuRow.email ?? null,
        program: stuRow.program,
        year: stuRow.year,
        semester: stuRow.semester,
        status: stuRow.status,
        failedAttempts: stuRow.failed_attempts,
        isActive: stuRow.is_active === 1,
        createdAt: stuRow.created_at,
        createdBy: stuRow.created_by,
      },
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
      resultSemester: requestedSemester,
      availableSemesters: [...new Set([stuRow.semester, ...historyRes.results.map((r) => r.semester)])].sort((a, b) => a - b),
    });
  }

  if (path === '/api/v1/me/marks-pdf-log' && method === 'POST') {
    const authed = await requireAuth(request, env, ['STUDENT']);
    if (!(await getAppModuleSettings(env.DB)).marksEnabled) {
      throw new HttpError(403, 'Marks & Results are currently disabled by admin.');
    }
    await recordStudentActivity(env.DB, {
      studentUserId: authed.id,
      actorUserId: authed.id,
      actorName: authed.name,
      actorRole: 'STUDENT',
      category: 'MARKS',
      action: 'MARKS_PDF_DOWNLOADED',
      summary: 'Downloaded official marks sheet PDF',
    }).catch(() => {});
    return json({ ok: true });
  }

  return null;
}
