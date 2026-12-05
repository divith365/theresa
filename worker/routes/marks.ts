import { parseUploadedSpreadsheet } from '../excel';
import { json, readJson, requireAuth } from '../helpers';
import { type Env, HttpError, uid } from '../types';
import { getAppModuleSettings } from '../settings';

type CurriculumSubject = {
  id: string;
  name: string;
  program: string;
  semester: number;
  display_order: number;
  max_marks: number | null;
};

function adminSubject(row: CurriculumSubject & { can_delete: number }) {
  return {
    id: row.id,
    name: row.name,
    program: row.program,
    year: Math.ceil(row.semester / 2),
    semester: row.semester,
    maxMarks: row.max_marks,
    displayOrder: row.display_order,
    canDelete: row.can_delete === 1,
  };
}

export async function handleMarksRoutes(
  path: string,
  method: string,
  request: Request,
  env: Env
): Promise<Response | null> {
  if (path === '/api/v1/marks' || path.startsWith('/api/v1/marks/')) {
    await requireAuth(request, env, ['ADMIN', 'TEACHER']);
    if (!(await getAppModuleSettings(env.DB)).marksEnabled) {
      throw new HttpError(403, 'Marks & Results are currently disabled by admin.');
    }
  }

  if (path === '/api/v1/curriculum' && method === 'PUT') {
    await requireAuth(request, env, ['ADMIN']);
    const rows = await readJson<Array<{ semester: number; subject: string; maxMarks: number }>>(request);
    if (!Array.isArray(rows) || rows.length === 0 || rows.length > 1000) {
      throw new HttpError(400, 'Upload between 1 and 1,000 subjects.');
    }
    const activeSemesters = (await getAppModuleSettings(env.DB)).activeSemesters;
    const seen = new Set<string>();
    const statements = rows.map((row, index) => {
      const name = typeof row?.subject === 'string' ? row.subject.trim() : '';
      if (!name || !Number.isInteger(row.semester) || row.semester < 1 || row.semester > 8 ||
          !Number.isFinite(row.maxMarks) || row.maxMarks <= 0) {
        throw new HttpError(400, `Invalid curriculum row ${index + 2}.`);
      }
      if (!activeSemesters.includes(row.semester)) throw new HttpError(400, `Semester ${row.semester} is disabled for curriculum changes.`);
      const key = `${row.semester}:${name.toLowerCase()}`;
      if (seen.has(key)) throw new HttpError(400, `Duplicate subject "${name}" in Semester ${row.semester}.`);
      seen.add(key);
      return env.DB.prepare(
        `INSERT INTO subjects (id, name, program, year, semester, display_order, max_marks)
         VALUES (?, ?, 'BSc Nursing', ?, ?, ?, ?)
         ON CONFLICT(program, semester, name COLLATE NOCASE) DO UPDATE SET max_marks = excluded.max_marks
         RETURNING id, name, program, semester, display_order, max_marks,
                   NOT EXISTS (SELECT 1 FROM marks WHERE subject_id = subjects.id)
                   AND NOT EXISTS (SELECT 1 FROM marks_change_log WHERE subject_id = subjects.id) AS can_delete`
      ).bind(uid('sub'), name, Math.ceil(row.semester / 2), row.semester, index + 100, row.maxMarks);
    });
    try {
      const results = await env.DB.batch<CurriculumSubject & { can_delete: number }>(statements);
      return json({ saved: rows.length, subjects: results.flatMap((result) => result.results.map(adminSubject)) });
    } catch (error) {
      if (String(error).includes('Configured maximum is below existing marks')) {
        throw new HttpError(409, 'A subject maximum is below an existing score. Correct that score before lowering the maximum.');
      }
      throw error;
    }
  }

  const subjectRoute = path.match(/^\/api\/v1\/curriculum\/([^/]+)$/);
  if (subjectRoute && method === 'PATCH') {
    await requireAuth(request, env, ['ADMIN']);
    const subjectId = decodeURIComponent(subjectRoute[1]);
    const body = await readJson<{ subject?: string; maxMarks?: number }>(request);
    const name = typeof body?.subject === 'string' ? body.subject.trim() : '';
    if (!name) throw new HttpError(400, 'Enter a subject name.');
    if (body.maxMarks !== undefined && (!Number.isFinite(body.maxMarks) || body.maxMarks <= 0)) {
      throw new HttpError(400, 'Maximum marks must be greater than zero.');
    }

    const existing = await env.DB.prepare("SELECT semester FROM subjects WHERE id = ? AND program = 'BSc Nursing'")
      .bind(subjectId).first<{ semester: number }>();
    if (!existing) throw new HttpError(404, 'Subject not found.');
    const { activeSemesters } = await getAppModuleSettings(env.DB);
    if (!activeSemesters.includes(existing.semester)) {
      throw new HttpError(400, `Semester ${existing.semester} is disabled for curriculum changes.`);
    }

    try {
      const updated = await env.DB.prepare(
        `UPDATE subjects SET name = ?, max_marks = COALESCE(?, max_marks)
         WHERE id = ? AND program = 'BSc Nursing'
         RETURNING id, name, program, semester, display_order, max_marks,
                   NOT EXISTS (SELECT 1 FROM marks WHERE subject_id = subjects.id)
                   AND NOT EXISTS (SELECT 1 FROM marks_change_log WHERE subject_id = subjects.id) AS can_delete`
      ).bind(name, body.maxMarks ?? null, subjectId).first<CurriculumSubject & { can_delete: number }>();
      if (!updated) throw new HttpError(404, 'Subject not found.');
      return json(adminSubject(updated));
    } catch (error) {
      if (String(error).includes('Configured maximum is below existing marks')) {
        throw new HttpError(409, 'The maximum is below an existing score. Correct that score before lowering the maximum.');
      }
      if (String(error).includes('UNIQUE constraint failed: subjects.')) {
        throw new HttpError(409, 'A subject with this name already exists in the semester.');
      }
      throw error;
    }
  }

  if (subjectRoute && method === 'DELETE') {
    await requireAuth(request, env, ['ADMIN']);
    const subjectId = decodeURIComponent(subjectRoute[1]);
    const removed = await env.DB.prepare(
      `DELETE FROM subjects
       WHERE id = ? AND program = 'BSc Nursing'
         AND NOT EXISTS (SELECT 1 FROM marks WHERE subject_id = subjects.id)
         AND NOT EXISTS (SELECT 1 FROM marks_change_log WHERE subject_id = subjects.id)
       RETURNING id`
    ).bind(subjectId).first<{ id: string }>();
    if (removed) return json({ deleted: true });

    const existing = await env.DB.prepare("SELECT id FROM subjects WHERE id = ? AND program = 'BSc Nursing'")
      .bind(subjectId).first<{ id: string }>();
    if (!existing) throw new HttpError(404, 'Subject not found.');
    throw new HttpError(409, 'This subject has marks or mark history and cannot be deleted.');
  }

  if (path === '/api/v1/meta' && method === 'GET') {
    const actor = await requireAuth(request, env);
    const isAdmin = actor.userType === 'ADMIN';
    const url = new URL(request.url);
    const year = Number(url.searchParams.get('year') ?? 1) || 1;
    const [examsRes, subjectsRes] = await Promise.all([
      env.DB.prepare('SELECT id, name, max_marks, display_order FROM exams ORDER BY display_order ASC').all<{
        id: string;
        name: string;
        max_marks: number;
        display_order: number;
      }>(),
      env.DB.prepare(
        `SELECT id, name, program, semester, display_order, max_marks,
                CASE WHEN ? AND program = 'BSc Nursing'
                  AND NOT EXISTS (SELECT 1 FROM marks WHERE subject_id = subjects.id)
                  AND NOT EXISTS (SELECT 1 FROM marks_change_log WHERE subject_id = subjects.id)
                THEN 1 ELSE 0 END AS can_delete
         FROM subjects WHERE semester = ? ORDER BY display_order, name`
      )
        .bind(isAdmin ? 1 : 0, year)
        .all<CurriculumSubject & { can_delete: number }>(),
    ]);

    return json({
      exams: examsRes.results.map((e) => ({
        id: e.id,
        name: e.name,
        maxMarks: e.max_marks,
        displayOrder: e.display_order,
      })),
      subjects: subjectsRes.results.map((s) => ({
        id: s.id,
        name: s.name,
        program: s.program,
        year: Math.ceil(s.semester / 2),
        semester: s.semester,
        maxMarks: s.max_marks,
        displayOrder: s.display_order,
        ...(isAdmin ? { canDelete: s.can_delete === 1 } : {}),
      })),
    });
  }

  if (path === '/api/v1/marks' && method === 'GET') {
    await requireAuth(request, env, ['ADMIN', 'TEACHER']);
    const url = new URL(request.url);
    const year = Number(url.searchParams.get('year') ?? 1) || 1;
    const examId = url.searchParams.get('exam') ?? 'exam-ia1';

    const exam = await env.DB.prepare(
      'SELECT id, name, max_marks, display_order FROM exams WHERE id = ?'
    )
      .bind(examId)
      .first<{ id: string; name: string; max_marks: number; display_order: number }>();
    if (!exam) throw new HttpError(404, 'Exam not found.');

    const [subjectsRes, studentsRes, marksRes] = await Promise.all([
      env.DB.prepare(
        'SELECT id, name, program, semester, display_order, max_marks FROM subjects WHERE semester = ? ORDER BY display_order, name'
      )
        .bind(year)
        .all<CurriculumSubject>(),
      env.DB.prepare(
        'SELECT s.id, s.roll_number, s.name FROM students s JOIN users u ON u.id = s.user_id WHERE u.is_active = 1 AND s.semester = ?'
      )
        .bind(year)
        .all<{ id: string; roll_number: string; name: string }>(),
      env.DB.prepare(
        'SELECT student_id, subject_id, marks_obtained, is_absent, updated_at FROM marks WHERE exam_id = ?'
      )
        .bind(examId)
        .all<{
          student_id: string;
          subject_id: string;
          marks_obtained: number | null;
          is_absent: number;
          updated_at: string;
        }>(),
    ]);

    const marksByKey = new Map(marksRes.results.map((m) => [`${m.student_id}:${m.subject_id}`, m]));
    const studentsSorted = [...studentsRes.results].sort((a, b) =>
      a.roll_number.localeCompare(b.roll_number, undefined, { numeric: true })
    );

    const rows = studentsSorted.map((stu) => {
      const cells: Record<string, { marksObtained: number | null; isAbsent: boolean; updatedAt: string | null }> = {};
      for (const sub of subjectsRes.results) {
        const m = marksByKey.get(`${stu.id}:${sub.id}`);
        cells[sub.id] = {
          marksObtained: m?.marks_obtained ?? null,
          isAbsent: m ? m.is_absent === 1 : false,
          updatedAt: m?.updated_at ?? null,
        };
      }
      return {
        studentId: stu.id,
        rollNumber: stu.roll_number,
        name: stu.name,
        cells,
      };
    });

    return json({
      year,
      exam: {
        id: exam.id,
        name: exam.name,
        maxMarks: exam.max_marks,
        displayOrder: exam.display_order,
      },
      subjects: subjectsRes.results.map((s) => ({
        id: s.id,
        name: s.name,
        program: s.program,
        year: Math.ceil(s.semester / 2),
        semester: s.semester,
        maxMarks: s.max_marks,
        displayOrder: s.display_order,
      })),
      rows,
    });
  }

  if (path === '/api/v1/marks' && method === 'PATCH') {
    const actor = await requireAuth(request, env, ['ADMIN', 'TEACHER']);
    const body = await readJson<{
      examId?: string;
      edits?: Array<{
        studentId: string;
        subjectId: string;
        marksObtained: number | null;
        isAbsent: boolean;
      }>;
    }>(request);

    if (!body.examId || !Array.isArray(body.edits)) {
      throw new HttpError(400, 'examId and edits array are required.');
    }

    const exam = await env.DB.prepare('SELECT id, name, max_marks FROM exams WHERE id = ?')
      .bind(body.examId)
      .first<{ id: string; name: string; max_marks: number }>();
    if (!exam) throw new HttpError(404, 'Exam not found.');

    const studentIds = [...new Set(body.edits.map((e) => e.studentId))];
    const subjectIds = [...new Set(body.edits.map((e) => e.subjectId))];
    const studentMap = new Map<
      string,
      { id: string; user_id: string; roll_number: string; name: string; year: number; semester: number }
    >();
    const subjectMap = new Map<string, Pick<CurriculumSubject, 'name' | 'semester' | 'max_marks'>>();

    if (studentIds.length > 0 && subjectIds.length > 0) {
      const [stuRes, subRes] = await Promise.all([
        env.DB.prepare(
          `SELECT id, user_id, roll_number, name, year, semester FROM students WHERE id IN (${studentIds.map(() => '?').join(', ')})`
        )
          .bind(...studentIds)
          .all<{ id: string; user_id: string; roll_number: string; name: string; year: number; semester: number }>(),
        env.DB.prepare(
          `SELECT id, name, semester, max_marks FROM subjects WHERE id IN (${subjectIds.map(() => '?').join(', ')})`
        )
          .bind(...subjectIds)
          .all<Pick<CurriculumSubject, 'id' | 'name' | 'semester' | 'max_marks'>>(),
      ]);
      for (const s of stuRes.results) studentMap.set(s.id, s);
      for (const sub of subRes.results) subjectMap.set(sub.id, sub);
    }

    const fmtMark = (val: number | null, abs: boolean) =>
      abs ? 'AB' : val === null ? '—' : String(val);

    const activeSemesters = (await getAppModuleSettings(env.DB)).activeSemesters;
    const now = new Date().toISOString();
    const stmts: D1PreparedStatement[] = [];
    let updatedCount = 0;

    for (const edit of body.edits) {
      const subject = subjectMap.get(edit.subjectId);
      if (!subject || subject.semester !== studentMap.get(edit.studentId)?.semester) {
        throw new HttpError(400, 'The subject must belong to the student’s semester.');
      }
      if (!activeSemesters.includes(subject.semester)) {
        throw new HttpError(403, `Semester ${subject.semester} is disabled for marks entry.`);
      }
      validateMarkInput(edit.marksObtained, edit.isAbsent, subject.max_marks ?? exam.max_marks);

      const existing = await env.DB.prepare(
        'SELECT id, marks_obtained, is_absent FROM marks WHERE student_id = ? AND subject_id = ? AND exam_id = ?'
      )
        .bind(edit.studentId, edit.subjectId, body.examId)
        .first<{ id: string; marks_obtained: number | null; is_absent: number }>();

      const oldVal = existing?.marks_obtained ?? null;
      const oldAbs = existing ? existing.is_absent === 1 : false;
      const newVal = edit.isAbsent ? null : edit.marksObtained;
      const newAbs = edit.isAbsent;

      if (oldVal === newVal && oldAbs === newAbs) continue;

      const marksId = existing?.id ?? uid('mrk');
      if (existing) {
        stmts.push(
          env.DB.prepare(
            'UPDATE marks SET marks_obtained = ?, is_absent = ?, updated_by = ?, updated_at = ? WHERE id = ?'
          ).bind(newVal, newAbs ? 1 : 0, actor.id, now, marksId)
        );
      } else {
        stmts.push(
          env.DB.prepare(
            'INSERT INTO marks (id, student_id, subject_id, exam_id, marks_obtained, is_absent, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
          ).bind(marksId, edit.studentId, edit.subjectId, body.examId, newVal, newAbs ? 1 : 0, actor.id, now)
        );
      }

      stmts.push(
        env.DB.prepare(
          "INSERT INTO marks_change_log (id, marks_id, student_id, subject_id, exam_id, old_value, new_value, old_absent, new_absent, changed_by, changed_at, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'MANUAL')"
        ).bind(
          uid('mcl'),
          marksId,
          edit.studentId,
          edit.subjectId,
          body.examId,
          oldVal,
          newVal,
          oldAbs ? 1 : 0,
          newAbs ? 1 : 0,
          actor.id,
          now
        )
      );

      const stu = studentMap.get(edit.studentId);
      const subjectName = subjectMap.get(edit.subjectId)?.name ?? 'Subject';
      if (stu) {
        stmts.push(
          env.DB.prepare(
            `INSERT INTO student_activity_logs (
              id, student_id, student_user_id, roll_number, student_name, student_year,
              actor_user_id, actor_name, actor_role, category, action, summary, details, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'MARKS', 'MARKS_UPDATED', ?, ?, ?)`
          ).bind(
            uid('sal'),
            stu.id,
            stu.user_id,
            stu.roll_number,
            stu.name,
            stu.year,
            actor.id,
            actor.name,
            actor.userType,
            `Updated ${subjectName} (${exam.name}) marks: ${fmtMark(oldVal, oldAbs)} → ${fmtMark(newVal, newAbs)}`,
            JSON.stringify({
              examId: body.examId,
              examName: exam.name,
              subjectId: edit.subjectId,
              subjectName,
              oldValue: oldVal,
              oldAbsent: oldAbs,
              newValue: newVal,
              newAbsent: newAbs,
            }),
            now
          )
        );
      }

      updatedCount += 1;
    }

    for (let i = 0; i < stmts.length; i += 80) {
      await env.DB.batch(stmts.slice(i, i + 80));
    }

    return json({ updatedCount });
  }

  if (path === '/api/v1/marks/bulk/preview' && method === 'POST') {
    const actor = await requireAuth(request, env, ['ADMIN', 'TEACHER']);
    const form = await request.formData();
    const file = form.get('file');
    const year = Number(form.get('year') ?? 1) || 1;
    if (!(await getAppModuleSettings(env.DB)).activeSemesters.includes(year)) throw new HttpError(400, `Semester ${year} is disabled for marks uploads.`);
    const examId = String(form.get('examId') ?? '');

    if (!(file instanceof File)) throw new HttpError(400, 'Excel or CSV file is required.');
    const exam = await env.DB.prepare('SELECT id, name, max_marks FROM exams WHERE id = ?')
      .bind(examId)
      .first<{ id: string; name: string; max_marks: number }>();
    if (!exam) throw new HttpError(404, 'Selected exam not found.');

    const parsed = await parseUploadedSpreadsheet(file);
    if (parsed.templateSemester !== undefined && parsed.templateSemester !== year) {
      throw new HttpError(400, `This template is for Semester ${parsed.templateSemester}. Select that semester before uploading.`);
    }

    const [subjectsRes, studentsRes, existingMarksRes] = await Promise.all([
      env.DB.prepare('SELECT id, name, semester, max_marks FROM subjects WHERE semester = ? ORDER BY display_order, name')
        .bind(year)
        .all<Pick<CurriculumSubject, 'id' | 'name' | 'semester' | 'max_marks'>>(),
      env.DB.prepare(
        'SELECT s.id, s.roll_number, s.name FROM students s JOIN users u ON u.id = s.user_id WHERE u.is_active = 1 AND s.semester = ?'
      )
        .bind(year)
        .all<{ id: string; roll_number: string; name: string }>(),
      env.DB.prepare(
        'SELECT id, student_id, subject_id, marks_obtained, is_absent FROM marks WHERE exam_id = ?'
      )
        .bind(examId)
        .all<{
          id: string;
          student_id: string;
          subject_id: string;
          marks_obtained: number | null;
          is_absent: number;
        }>(),
    ]);

    const studentsByRoll = new Map(
      studentsRes.results.map((s) => [s.roll_number.toLowerCase(), s])
    );
    const existingByKey = new Map(
      existingMarksRes.results.map((m) => [`${m.student_id}:${m.subject_id}`, m])
    );

    const newEntries: Array<Record<string, unknown>> = [];
    const updates: Array<Record<string, unknown>> = [];
    const errors: Array<{ rowNumber: number; field: string; identifier?: string; reason: string }> = [];
    let unchangedCount = 0;

    for (const row of parsed.rows) {
      const rollRaw = row.values['roll number'] ?? '';
      if (!rollRaw) {
        errors.push({ rowNumber: row.rowNumber, field: 'Roll Number', reason: 'Roll Number is required.' });
        continue;
      }
      const student = studentsByRoll.get(rollRaw.toLowerCase());
      if (!student) {
        errors.push({
          rowNumber: row.rowNumber,
          field: 'Roll Number',
          identifier: rollRaw,
          reason: `Unknown Roll Number "${rollRaw}" for Semester ${year}.`,
        });
        continue;
      }

      for (const sub of subjectsRes.results) {
        const cellRaw = row.values[sub.name.toLowerCase()] ?? '';
        if (cellRaw.trim() === '') {
          unchangedCount += 1;
          continue;
        }
        const parsedCell = parseMarksCell(cellRaw, sub.max_marks ?? exam.max_marks);
        if (!parsedCell.valid) {
          errors.push({
            rowNumber: row.rowNumber,
            field: sub.name,
            identifier: student.roll_number,
            reason: parsedCell.reason,
          });
          continue;
        }

        const existing = existingByKey.get(`${student.id}:${sub.id}`);
        const hasExisting = Boolean(existing && (existing.is_absent === 1 || existing.marks_obtained !== null));
        const oldValue = existing?.marks_obtained ?? null;
        const oldAbsent = existing ? existing.is_absent === 1 : false;

        if (hasExisting && oldValue === parsedCell.value && oldAbsent === parsedCell.isAbsent) {
          unchangedCount += 1;
          continue;
        }

        const change = {
          rowNumber: row.rowNumber,
          studentId: student.id,
          rollNumber: student.roll_number,
          studentName: student.name,
          subjectId: sub.id,
          subjectName: sub.name,
          oldValue,
          oldAbsent,
          newValue: parsedCell.value,
          newAbsent: parsedCell.isAbsent,
          kind: hasExisting ? 'UPDATE' : 'NEW',
        };
        if (change.kind === 'NEW') newEntries.push(change);
        else updates.push(change);
      }
    }

    const preview = {
      previewId: uid('prev-mrk'),
      fileName: file.name,
      year,
      examId: exam.id,
      examName: exam.name,
      totalRows: parsed.rows.length,
      newEntries,
      updates,
      unchangedCount,
      errors,
    };

    const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    await env.DB.prepare('DELETE FROM bulk_previews WHERE expires_at < ?').bind(new Date().toISOString()).run();
    await env.DB.prepare(
      "INSERT INTO bulk_previews (id, kind, created_by, payload, expires_at) VALUES (?, 'MARKS', ?, ?, ?)"
    )
      .bind(preview.previewId, actor.id, JSON.stringify(preview), expiresAt)
      .run();

    return json(preview);
  }

  if (path === '/api/v1/marks/bulk/confirm' && method === 'POST') {
    const actor = await requireAuth(request, env, ['ADMIN', 'TEACHER']);
    const body = await readJson<{ previewId?: string }>(request);
    if (!body.previewId) throw new HttpError(400, 'previewId is required.');

    const stored = await env.DB.prepare(
      "SELECT payload, expires_at FROM bulk_previews WHERE id = ? AND kind = 'MARKS'"
    )
      .bind(body.previewId)
      .first<{ payload: string; expires_at: string }>();

    if (!stored || stored.expires_at < new Date().toISOString()) {
      throw new HttpError(404, 'Marks preview expired or invalid. Please upload the file again.');
    }

    const preview = JSON.parse(stored.payload) as {
      fileName: string;
      year: number;
      examId: string;
      examName?: string;
      totalRows: number;
      newEntries: Array<{
        studentId: string;
        subjectId: string;
        subjectName?: string;
        oldValue: number | null;
        oldAbsent: boolean;
        newValue: number | null;
        newAbsent: boolean;
      }>;
      updates: Array<{
        studentId: string;
        subjectId: string;
        subjectName?: string;
        oldValue: number | null;
        oldAbsent: boolean;
        newValue: number | null;
        newAbsent: boolean;
      }>;
      errors: Array<{ rowNumber: number; field: string; identifier?: string; reason: string }>;
    };
    if (!(await getAppModuleSettings(env.DB)).activeSemesters.includes(preview.year)) {
      throw new HttpError(409, `Semester ${preview.year} was disabled after this preview. Enable it and retry.`);
    }

    const [existingMarksRes, studentsRes, subjectsRes, currentExam] = await Promise.all([
      env.DB.prepare('SELECT id, student_id, subject_id FROM marks WHERE exam_id = ?')
        .bind(preview.examId)
        .all<{ id: string; student_id: string; subject_id: string }>(),
      env.DB.prepare('SELECT id, user_id, roll_number, name, year, semester FROM students WHERE semester = ?')
        .bind(preview.year)
         .all<{ id: string; user_id: string; roll_number: string; name: string; year: number; semester: number }>(),
      env.DB.prepare('SELECT id, max_marks FROM subjects WHERE semester = ?').bind(preview.year)
        .all<{ id: string; max_marks: number | null }>(),
      env.DB.prepare('SELECT max_marks FROM exams WHERE id = ?').bind(preview.examId)
        .first<{ max_marks: number }>(),
    ]);
    if (!currentExam) throw new HttpError(404, 'Exam not found.');
    const currentSubjects = new Map(subjectsRes.results.map((subject) => [subject.id, subject]));
    const existingIdByKey = new Map(
      existingMarksRes.results.map((m) => [`${m.student_id}:${m.subject_id}`, m.id])
    );
    const studentById = new Map(studentsRes.results.map((s) => [s.id, s]));

    const now = new Date().toISOString();
    const stmts: D1PreparedStatement[] = [];
    let added = 0;
    let updated = 0;
    const subjectsByStudent = new Map<string, string[]>();

    for (const ch of [...preview.newEntries, ...preview.updates]) {
      const subject = currentSubjects.get(ch.subjectId);
      if (!subject || !studentById.has(ch.studentId)) {
        throw new HttpError(409, 'The student or subject semester changed. Create a new upload preview.');
      }
      validateMarkInput(ch.newValue, ch.newAbsent, subject.max_marks ?? currentExam.max_marks);
      const existingId = existingIdByKey.get(`${ch.studentId}:${ch.subjectId}`);
      const marksId = existingId ?? uid('mrk');

      if (existingId) {
        stmts.push(
          env.DB.prepare(
            'UPDATE marks SET marks_obtained = ?, is_absent = ?, updated_by = ?, updated_at = ? WHERE id = ?'
          ).bind(ch.newValue, ch.newAbsent ? 1 : 0, actor.id, now, marksId)
        );
        updated += 1;
      } else {
        stmts.push(
          env.DB.prepare(
            'INSERT INTO marks (id, student_id, subject_id, exam_id, marks_obtained, is_absent, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
          ).bind(
            marksId,
            ch.studentId,
            ch.subjectId,
            preview.examId,
            ch.newValue,
            ch.newAbsent ? 1 : 0,
            actor.id,
            now
          )
        );
        added += 1;
      }

      stmts.push(
        env.DB.prepare(
          "INSERT INTO marks_change_log (id, marks_id, student_id, subject_id, exam_id, old_value, new_value, old_absent, new_absent, changed_by, changed_at, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'UPLOAD')"
        ).bind(
          uid('mcl'),
          marksId,
          ch.studentId,
          ch.subjectId,
          preview.examId,
          ch.oldValue,
          ch.newValue,
          ch.oldAbsent ? 1 : 0,
          ch.newAbsent ? 1 : 0,
          actor.id,
          now
        )
      );

      const subList = subjectsByStudent.get(ch.studentId) ?? [];
      subList.push(ch.subjectName ?? ch.subjectId);
      subjectsByStudent.set(ch.studentId, subList);
    }

    const uploadLogId = uid('upl');
    for (const [studentId, subjects] of subjectsByStudent.entries()) {
      const stu = studentById.get(studentId);
      if (!stu) continue;
      stmts.push(
        env.DB.prepare(
          `INSERT INTO student_activity_logs (
            id, student_id, student_user_id, roll_number, student_name, student_year,
            actor_user_id, actor_name, actor_role, category, action, summary, details, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'MARKS', 'MARKS_BULK_UPDATED', ?, ?, ?)`
        ).bind(
          uid('sal'),
          stu.id,
          stu.user_id,
          stu.roll_number,
          stu.name,
          stu.year,
          actor.id,
          actor.name,
          actor.userType,
          `Updated ${subjects.length} subject mark${subjects.length === 1 ? '' : 's'} in ${preview.examName ?? 'exam'} via Excel upload`,
          JSON.stringify({
            examId: preview.examId,
            examName: preview.examName ?? null,
            fileName: preview.fileName,
            uploadLogId,
            subjects,
          }),
          now
        )
      );
    }

    stmts.push(
      env.DB.prepare(
        "INSERT INTO upload_logs (id, upload_type, uploaded_by, uploaded_at, file_name, year, exam_id, rows_total, rows_added, rows_updated, rows_failed, result_summary) VALUES (?, 'MARKS', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(
        uploadLogId,
        actor.id,
        now,
        preview.fileName,
        preview.year,
        preview.examId,
        preview.totalRows,
        added,
        updated,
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
      rowsUpdated: updated,
      rowsFailed: preview.errors.length,
      errors: preview.errors,
    });
  }

  return null;
}

function validateMarkInput(marksObtained: number | null, isAbsent: boolean, maxMarks: number) {
  if (isAbsent) {
    if (marksObtained !== null) {
      throw new HttpError(400, 'Absent entry cannot have numeric marks.');
    }
    return;
  }
  if (marksObtained === null) return;
  if (!Number.isFinite(marksObtained) || marksObtained < 0 || marksObtained > maxMarks) {
    throw new HttpError(400, `Marks must be between 0 and ${maxMarks}.`);
  }
  if (Math.round(marksObtained * 10) !== marksObtained * 10) {
    throw new HttpError(400, 'Marks can have at most 1 decimal place.');
  }
}

function parseMarksCell(
  raw: string,
  maxMarks: number
): { valid: true; value: number | null; isAbsent: boolean } | { valid: false; reason: string } {
  const trimmed = raw.trim();
  if (trimmed === '') return { valid: true, value: null, isAbsent: false };
  if (trimmed.toUpperCase() === 'AB') return { valid: true, value: null, isAbsent: true };
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) {
    return { valid: false, reason: `"${trimmed}" is not a valid number or AB.` };
  }
  const num = Number(trimmed);
  if (num < 0 || num > maxMarks) {
    return { valid: false, reason: `Value ${num} is out of range (0–${maxMarks}).` };
  }
  if (Math.round(num * 10) !== num * 10) {
    return { valid: false, reason: `Value ${num} has more than 1 decimal place.` };
  }
  return { valid: true, value: num, isAbsent: false };
}
