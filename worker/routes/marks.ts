import { parseUploadedSpreadsheet } from '../excel';
import { json, readJson, requireAuth } from '../helpers';
import { type Env, HttpError, uid } from '../types';
import { getAppModuleSettings } from '../settings';
import { MARKS_STUDENT_ID, marksImportDecision, marksOriginalColumn, marksUpdateHeadersMatch, marksWorkbookValue } from '../../shared/semesterTemplates';
import { handleMarksUploadAudit } from './marksUploadUndo';
import { captureMarksVersion, handleMarksVersions, pruneMarksVersions } from './marksVersions';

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
  if (path === '/api/v1/marks/versions' || path.startsWith('/api/v1/marks/versions/')) {
    try {
      return await handleMarksVersions(path, method, request, env);
    } catch (error) {
      if (error instanceof Error && /no such table:\s*(?:main\.)?marks_(?:versions|scope_revisions|version_cells)\b/i.test(error.message)) {
        throw new HttpError(503, 'Marks version history is waiting for a database update. Try again after the update.');
      }
      throw error;
    }
  }
  const uploadAudit = path.match(/^\/api\/v1\/marks\/bulk\/audit\/([a-z0-9-]+)(\/undo)?$/);
  if (uploadAudit) return handleMarksUploadAudit(uploadAudit[1], Boolean(uploadAudit[2]), method, request, env);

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
    const mode = form.get('mode') === 'update' ? 'update' : 'add';

    if (!(file instanceof File)) throw new HttpError(400, 'Excel or CSV file is required.');
    const exam = await env.DB.prepare('SELECT id, name, max_marks FROM exams WHERE id = ?')
      .bind(examId)
      .first<{ id: string; name: string; max_marks: number }>();
    if (!exam) throw new HttpError(404, 'Selected exam not found.');

    const parsed = await parseUploadedSpreadsheet(file, { semester: year, assessment: exam.name, mode });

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
        `SELECT m.id, m.student_id, m.subject_id, m.marks_obtained, m.is_absent
         FROM marks m JOIN subjects sb ON sb.id = m.subject_id
         JOIN students s ON s.id = m.student_id JOIN users u ON u.id = s.user_id
         WHERE m.exam_id = ? AND sb.semester = ? AND s.semester = ? AND u.is_active = 1`
      )
        .bind(examId, year, year)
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
    const studentsById = new Map(studentsRes.results.map((student) => [student.id, student]));
    if (mode === 'update' && !marksUpdateHeadersMatch(parsed.headers, subjectsRes.results)) {
      throw new HttpError(400, 'The export columns no longer match the selected semester. Export a fresh workbook.');
    }
    const existingByKey = new Map(
      existingMarksRes.results.map((m) => [`${m.student_id}:${m.subject_id}`, m])
    );

    const newEntries: Array<Record<string, unknown>> = [];
    const updates: Array<Record<string, unknown>> = [];
    const errors: Array<{ rowNumber: number; field: string; identifier?: string; reason: string }> = [];
    let unchangedCount = 0;
    const seenStudents = new Set<string>();

    for (const row of parsed.rows) {
      const rollRaw = row.values['roll number'] ?? '';
      if (!rollRaw) {
        errors.push({ rowNumber: row.rowNumber, field: 'Roll Number', reason: 'Roll Number is required.' });
        continue;
      }
      const student = mode === 'update' ? studentsById.get(row.values[MARKS_STUDENT_ID]) : studentsByRoll.get(rollRaw.toLowerCase());
      if (!student) {
        errors.push({
          rowNumber: row.rowNumber,
          field: 'Roll Number',
          identifier: rollRaw,
          reason: mode === 'update' ? 'This student is no longer in the selected semester, or the workbook is missing their ID.'
            : `Unknown Roll Number "${rollRaw}" for Semester ${year}.`,
        });
        continue;
      }

      if (seenStudents.has(student.id)) {
        errors.push({ rowNumber: row.rowNumber, field: 'Roll Number', identifier: rollRaw,
          reason: 'Duplicate roll number within this file. Use one row per student.' });
        continue;
      }
      seenStudents.add(student.id);

      for (const sub of subjectsRes.results) {
        const cellRaw = row.values[sub.name.toLowerCase()] ?? '';
        const original = row.values[marksOriginalColumn(sub.id)] ?? '';
        if (cellRaw.trim() === '' || (mode === 'update' && cellRaw === original)) {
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

        const decision = marksImportDecision(mode, original,
          String(marksWorkbookValue(oldValue, oldAbsent)), String(marksWorkbookValue(parsedCell.value, parsedCell.isAbsent)));
        if (decision === 'unchanged') {
          unchangedCount += 1;
          continue;
        }
        if (decision !== 'change') {
          errors.push({ rowNumber: row.rowNumber, field: sub.name, identifier: student.roll_number, reason: decision });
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
      mode,
    };

    const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM bulk_previews WHERE expires_at < ?').bind(new Date().toISOString()),
      env.DB.prepare(
        "INSERT INTO bulk_previews (id, kind, created_by, payload, expires_at) VALUES (?, 'MARKS', ?, ?, ?)"
      ).bind(preview.previewId, actor.id, JSON.stringify(preview), expiresAt),
    ]);

    return json(preview);
  }

  if (path === '/api/v1/marks/bulk/confirm' && method === 'POST') {
    const actor = await requireAuth(request, env, ['ADMIN', 'TEACHER']);
    const body = await readJson<{ previewId?: string }>(request);
    if (!body.previewId) throw new HttpError(400, 'previewId is required.');

    const stored = await env.DB.prepare(
      "SELECT payload, expires_at FROM bulk_previews WHERE id = ? AND kind = 'MARKS' AND created_by = ?"
    )
      .bind(body.previewId, actor.id)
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
      mode?: 'add' | 'update';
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

    const changes = [...preview.newEntries, ...preview.updates];
    if (preview.mode === 'update' && preview.errors.length > 0) {
      throw new HttpError(400, 'Resolve the workbook errors before applying marks updates.');
    }
    if (preview.mode === 'update' ? preview.newEntries.length > 0 : preview.updates.length > 0) {
      throw new HttpError(409, 'This preview uses the wrong marks workflow. Open Add in Bulk or Bulk Update and preview the file again.');
    }
    if (!changes.length) throw new HttpError(400, 'There are no valid mark changes to apply.');

    const uploadLogId = uid('upl');
    const now = new Date().toISOString();
    const payload = JSON.stringify(changes.map((change) => ({
      markId: uid('mrk'), auditId: uid('mcl'), studentId: change.studentId, subjectId: change.subjectId,
      oldValue: change.oldValue, oldAbsent: Number(change.oldAbsent),
      newValue: change.newValue, newAbsent: Number(change.newAbsent),
    })));
    const candidates = `WITH candidates AS (
      SELECT json_extract(value, '$.markId') AS mark_id,
             json_extract(value, '$.auditId') AS audit_id,
             json_extract(value, '$.studentId') AS student_id,
             json_extract(value, '$.subjectId') AS subject_id,
             json_extract(value, '$.oldValue') AS old_value,
             json_extract(value, '$.oldAbsent') AS old_absent,
             json_extract(value, '$.newValue') AS new_value,
             json_extract(value, '$.newAbsent') AS new_absent
      FROM json_each(?)
    )`;
    // The audit upload row is inserted only if every mark still matches the preview.
    // Its unique ID gates every write in this transaction, including preview consumption.
    const approved = 'EXISTS (SELECT 1 FROM upload_logs WHERE id = ?)';
    const sheet = { semester: preview.year, examId: preview.examId };
    const claim = { sql: approved, args: [uploadLogId] };
    const [applied] = await env.DB.batch<{ rows_added: number; rows_updated: number }>([
      env.DB.prepare(
        `${candidates}, checked AS (
           SELECT m.id AS existing_id FROM candidates c
           JOIN students st ON st.id = c.student_id AND st.semester = ?
           JOIN users u ON u.id = st.user_id AND u.is_active = 1
           JOIN subjects sb ON sb.id = c.subject_id AND sb.semester = ?
           JOIN exams ex ON ex.id = ?
           LEFT JOIN marks m ON m.student_id = c.student_id AND m.subject_id = c.subject_id AND m.exam_id = ex.id
           WHERE m.marks_obtained IS c.old_value AND COALESCE(m.is_absent, 0) = c.old_absent
             AND c.new_absent IN (0, 1)
             AND (c.new_value IS NULL OR (
               c.new_absent = 0 AND typeof(c.new_value) IN ('integer', 'real')
               AND c.new_value BETWEEN 0 AND COALESCE(sb.max_marks, ex.max_marks)
               AND round(c.new_value * 10) = c.new_value * 10
             ))
         )
         INSERT INTO upload_logs (id, upload_type, uploaded_by, uploaded_at, file_name, year, exam_id,
                                  rows_total, rows_added, rows_updated, rows_failed, result_summary, marks_undo_count)
         SELECT ?, 'MARKS', ?, ?, ?, ?, ?, ?, COUNT(*) - COUNT(existing_id), COUNT(existing_id), ?, ?, COUNT(*)
         FROM checked
         WHERE EXISTS (
           SELECT 1 FROM bulk_previews WHERE id = ? AND kind = 'MARKS' AND created_by = ? AND expires_at >= ?
         )
         AND NOT EXISTS (
           SELECT 1 FROM candidates GROUP BY student_id, subject_id HAVING COUNT(*) > 1
         )
         HAVING COUNT(*) = ?
         RETURNING rows_added, rows_updated`
      ).bind(payload, preview.year, preview.year, preview.examId, uploadLogId, actor.id, now,
        preview.fileName, preview.year, preview.examId, preview.totalRows, preview.errors.length, JSON.stringify(preview.errors),
        body.previewId, actor.id, now, changes.length),
      captureMarksVersion(env.DB, sheet, 'BASELINE', actor.id, now, claim),
      env.DB.prepare(
        `${candidates}
         INSERT INTO marks_change_log (id, marks_id, student_id, subject_id, exam_id, old_value, new_value,
           old_absent, new_absent, changed_by, changed_at, source, upload_log_id, previous_row_exists)
         SELECT c.audit_id, COALESCE(m.id, c.mark_id), c.student_id, c.subject_id, ?, c.old_value, c.new_value,
           c.old_absent, c.new_absent, ?, ?, 'UPLOAD', ?, m.id IS NOT NULL
         FROM candidates c LEFT JOIN marks m ON m.student_id = c.student_id AND m.subject_id = c.subject_id AND m.exam_id = ?
         WHERE ${approved}`
      ).bind(payload, preview.examId, actor.id, now, uploadLogId, preview.examId, uploadLogId),
      env.DB.prepare(
        `${candidates}
         INSERT INTO marks (id, student_id, subject_id, exam_id, marks_obtained, is_absent, updated_by, updated_at)
         SELECT mark_id, student_id, subject_id, ?, new_value, new_absent, ?, ? FROM candidates WHERE ${approved}
         ON CONFLICT (student_id, subject_id, exam_id) DO UPDATE SET marks_obtained = excluded.marks_obtained,
           is_absent = excluded.is_absent, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
      ).bind(payload, preview.examId, actor.id, now, uploadLogId),
      env.DB.prepare(
        `${candidates}
         INSERT INTO student_activity_logs (id, student_id, student_user_id, roll_number, student_name, student_year,
           actor_user_id, actor_name, actor_role, category, action, summary, details, created_at)
         SELECT 'sal-' || lower(hex(randomblob(16))), st.id, st.user_id, st.roll_number, st.name, st.year,
           ?, ?, ?, 'MARKS', 'MARKS_BULK_UPDATED',
           'Updated ' || COUNT(*) || ' subject mark(s) in ' || ex.name || ' via Excel upload',
           json_object('examId', ex.id, 'examName', ex.name, 'fileName', ?, 'uploadLogId', ?, 'subjects', json_group_array(sb.name)),
           ?
         FROM candidates c JOIN students st ON st.id = c.student_id JOIN subjects sb ON sb.id = c.subject_id
         JOIN exams ex ON ex.id = ? WHERE ${approved} GROUP BY st.id`
      ).bind(payload, actor.id, actor.name, actor.userType, preview.fileName, uploadLogId, now, preview.examId, uploadLogId),
      env.DB.prepare(`DELETE FROM bulk_previews WHERE id = ? AND ${approved}`).bind(body.previewId, uploadLogId),
      captureMarksVersion(env.DB, sheet, 'UPLOAD', actor.id, now, claim),
      pruneMarksVersions(env.DB, sheet, claim),
    ]);
    const totals = applied.results[0];
    if (!totals) {
      throw new HttpError(409, 'Marks, enrollment, or subject limits changed after preview, or the preview is no longer valid. Upload the file again.');
    }

    return json({
      uploadLogId,
      rowsTotal: preview.totalRows,
      rowsAdded: totals.rows_added,
      rowsUpdated: totals.rows_updated,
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
