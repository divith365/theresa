import { parseUploadedSpreadsheet } from '../excel';
import { json, readJson, requireAuth } from '../helpers';
import { type Env, HttpError, uid } from '../types';

export async function handleMarksRoutes(
  path: string,
  method: string,
  request: Request,
  env: Env
): Promise<Response | null> {
  if (path === '/api/v1/meta' && method === 'GET') {
    await requireAuth(request, env);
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
        'SELECT id, name, program, year, display_order FROM subjects WHERE year = ? ORDER BY display_order ASC'
      )
        .bind(year)
        .all<{ id: string; name: string; program: string; year: number; display_order: number }>(),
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
        year: s.year,
        displayOrder: s.display_order,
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
        'SELECT id, name, program, year, display_order FROM subjects WHERE year = ? ORDER BY display_order ASC'
      )
        .bind(year)
        .all<{ id: string; name: string; program: string; year: number; display_order: number }>(),
      env.DB.prepare(
        'SELECT s.id, s.roll_number, s.name FROM students s JOIN users u ON u.id = s.user_id WHERE u.is_active = 1 AND s.year = ?'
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
        year: s.year,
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

    const exam = await env.DB.prepare('SELECT id, max_marks FROM exams WHERE id = ?')
      .bind(body.examId)
      .first<{ id: string; max_marks: number }>();
    if (!exam) throw new HttpError(404, 'Exam not found.');

    const now = new Date().toISOString();
    const stmts: D1PreparedStatement[] = [];
    let updatedCount = 0;

    for (const edit of body.edits) {
      validateMarkInput(edit.marksObtained, edit.isAbsent, exam.max_marks);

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
    const examId = String(form.get('examId') ?? '');

    if (!(file instanceof File)) throw new HttpError(400, 'Excel or CSV file is required.');
    const exam = await env.DB.prepare('SELECT id, name, max_marks FROM exams WHERE id = ?')
      .bind(examId)
      .first<{ id: string; name: string; max_marks: number }>();
    if (!exam) throw new HttpError(404, 'Selected exam not found.');

    const parsed = await parseUploadedSpreadsheet(file);

    const [subjectsRes, studentsRes, existingMarksRes] = await Promise.all([
      env.DB.prepare('SELECT id, name FROM subjects WHERE year = ? ORDER BY display_order ASC')
        .bind(year)
        .all<{ id: string; name: string }>(),
      env.DB.prepare(
        'SELECT s.id, s.roll_number, s.name FROM students s JOIN users u ON u.id = s.user_id WHERE u.is_active = 1 AND s.year = ?'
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
          reason: `Unknown Roll Number "${rollRaw}" for Year ${year}.`,
        });
        continue;
      }

      for (const sub of subjectsRes.results) {
        const cellRaw = row.values[sub.name.toLowerCase()] ?? '';
        if (cellRaw.trim() === '') {
          unchangedCount += 1;
          continue;
        }
        const parsedCell = parseMarksCell(cellRaw, exam.max_marks);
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
      totalRows: number;
      newEntries: Array<{
        studentId: string;
        subjectId: string;
        oldValue: number | null;
        oldAbsent: boolean;
        newValue: number | null;
        newAbsent: boolean;
      }>;
      updates: Array<{
        studentId: string;
        subjectId: string;
        oldValue: number | null;
        oldAbsent: boolean;
        newValue: number | null;
        newAbsent: boolean;
      }>;
      errors: Array<{ rowNumber: number; field: string; identifier?: string; reason: string }>;
    };

    const existingMarksRes = await env.DB.prepare(
      'SELECT id, student_id, subject_id FROM marks WHERE exam_id = ?'
    )
      .bind(preview.examId)
      .all<{ id: string; student_id: string; subject_id: string }>();
    const existingIdByKey = new Map(
      existingMarksRes.results.map((m) => [`${m.student_id}:${m.subject_id}`, m.id])
    );

    const now = new Date().toISOString();
    const stmts: D1PreparedStatement[] = [];
    let added = 0;
    let updated = 0;

    for (const ch of [...preview.newEntries, ...preview.updates]) {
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
    }

    const uploadLogId = uid('upl');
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
  if (Number.isNaN(marksObtained) || marksObtained < 0 || marksObtained > maxMarks) {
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
