import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { utils, write } from 'xlsx-js-style';
import { MARKS_STUDENT_ID, marksOriginalColumn, semesterTemplateTitle, SUBJECT_MAXIMUM_ROW } from '../shared/semesterTemplates.ts';
import { signSessionJwt } from '../worker/crypto.ts';
import { handleAdminRoutes } from '../worker/routes/admin.ts';
import { handleMarksRoutes } from '../worker/routes/marks.ts';

const marks = '/api/v1/marks';
const logs = '/api/v1/admin/logs';
const exam = 'fixture-exam';
const examName = 'Fixture Exam';
const time = '2026-12-21T10:00:00.000Z';

async function fixture(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec('PRAGMA foreign_keys = ON');
  for (const migration of readdirSync('migrations').filter((name) => name.endsWith('.sql')).sort()) {
    sql.exec(readFileSync(`migrations/${migration}`, 'utf8'));
  }
  // Execute D1 batches atomically on the migrated schema, including RETURNING rows.
  const prepare = (statement, args = []) => ({
    bind: (...values) => prepare(statement, values),
    async first() { return sql.prepare(statement).get(...args) ?? null; },
    async all() { return { results: sql.prepare(statement).all(...args) }; },
    async run() { return { meta: { changes: sql.prepare(statement).run(...args).changes } }; },
    execute() {
      const results = sql.prepare(statement).all(...args);
      return { results, meta: sql.prepare('SELECT changes() AS changes').get() };
    },
  });
  const DB = {
    prepare,
    async batch(statements) {
      sql.exec('BEGIN');
      try {
        const results = statements.map((statement) => statement.execute());
        sql.exec('COMMIT');
        return results;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const env = { DB, JWT_SECRET: 'local-marks-test-fixture' };
  const tokens = new Map();
  for (const [id, userType] of [['admin', 'ADMIN'], ['super', 'ADMIN'], ['teacher', 'TEACHER'], ['student', 'STUDENT']]) {
    const phone = String(9100000000 + tokens.size);
    sql.prepare("INSERT INTO users (id, phone, user_type, status, created_at, is_super_admin) VALUES (?, ?, ?, 'ACTIVE', ?, ?)")
      .run(id, phone, userType, time, Number(id === 'super'));
    const { token } = await signSessionJwt({ id, userType, phone }, env.JWT_SECRET);
    tokens.set(id, token);
  }
  sql.exec(`
    INSERT INTO teachers (id, user_id, name, updated_at, created_at) VALUES ('t1', 'teacher', 'Teacher One', '${time}', '${time}');
    INSERT INTO students (id, user_id, roll_number, registration_number, name, year, semester, created_at)
      VALUES ('stu', 'student', '12', 'RGN-12', 'Arun', 1, 1, '${time}');
    INSERT INTO exams (id, name, max_marks, display_order) VALUES ('${exam}', '${examName}', 50, 99);
    INSERT INTO subjects (id, name, year, semester, display_order, max_marks) VALUES
      ('nursing', 'Nursing', 1, 1, 1, 50), ('health', 'Health', 1, 1, 2, 50), ('care', 'Care', 1, 1, 3, 50);
    INSERT INTO marks (id, student_id, subject_id, exam_id, marks_obtained, is_absent, updated_by, updated_at) VALUES
      ('m1', 'stu', 'nursing', '${exam}', 32, 0, 'admin', '${time}'),
      ('m2', 'stu', 'health', '${exam}', NULL, 1, 'admin', '${time}');
  `);

  async function call(path, method = 'GET', data, actor = 'admin') {
    const headers = { Authorization: `Bearer ${tokens.get(actor)}` };
    if (data && !(data instanceof FormData)) headers['Content-Type'] = 'application/json';
    const request = new Request(`https://marks-test.invalid${path}`, {
      method, headers, body: data instanceof FormData ? data : JSON.stringify(data),
    });
    const handler = path.startsWith(logs) ? handleAdminRoutes : handleMarksRoutes;
    const response = await handler(new URL(request.url).pathname, method, request, env);
    assert.ok(response?.ok, `Expected a successful response for ${method} ${path}`);
    return response.json();
  }

  async function upload(mode, scores, originals = [], actor = 'teacher', assessment = { id: exam, name: examName }) {
    const update = mode === 'update';
    const headers = ['Roll Number', 'Name', 'Nursing', 'Health', 'Care'];
    if (update) headers.push(MARKS_STUDENT_ID, ...['nursing', 'health', 'care'].map(marksOriginalColumn));
    const row = ['12', 'Arun', ...scores];
    if (update) row.push('stu', ...originals);
    const workbook = utils.book_new();
    utils.book_append_sheet(workbook, utils.aoa_to_sheet([
      [semesterTemplateTitle(1, update ? 'Marks Update' : 'Marks Upload', assessment.name)],
      headers, [SUBJECT_MAXIMUM_ROW, '', 50, 50, 50], row,
    ]), 'Marks');
    const form = new FormData();
    form.append('file', new File([write(workbook, { type: 'buffer', bookType: 'xlsx' })], 'marks.xlsx'));
    form.set('year', '1');
    form.set('examId', assessment.id);
    form.set('mode', mode);
    const preview = await call(`${marks}/bulk/preview`, 'POST', form, actor);
    assert.deepEqual(preview.errors, []);
    const result = await call(`${marks}/bulk/confirm`, 'POST', { previewId: preview.previewId }, actor);
    return `${marks}/bulk/audit/${result.uploadLogId}`;
  }

  const edit = (subjectId, marksObtained) => call(marks, 'PATCH',
    { examId: exam, edits: [{ studentId: 'stu', subjectId, marksObtained, isAbsent: false }] }, 'teacher');
  const undo = (audit, actor) => call(`${audit}/undo`, 'POST', { confirm: true }, actor);
  const read = (subject) => sql.prepare('SELECT marks_obtained AS score, is_absent AS absent FROM marks WHERE subject_id = ?').get(subject);
  const mark = (subject) => {
    const value = read(subject);
    return value ? [value.score, value.absent] : null;
  };
  const setSetting = (key, value) => sql.prepare(
    'INSERT INTO app_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, value, time, 'admin');
  return { sql, call, upload, edit, undo, mark, setSetting };
}

test('teacher upload is auditable and Admin Undo restores a score and AB while preserving unrelated marks', async (t) => {
  const { call, upload, edit, undo, mark } = await fixture(t);
  const audit = await upload('update', [38, 27, ''], [32, 'AB', '']);
  const { changes } = await call(audit);
  assert.deepEqual(changes.map((m) => [m.registrationNumber, m.subjectName, m.oldValue, m.oldAbsent, m.newValue]),
    [['RGN-12', 'Nursing', 32, 0, 38], ['RGN-12', 'Health', null, 1, 27]]);
  assert.equal((await call(`${logs}/uploads`))[0].marksUndoCount, 2);
  assert.equal((await call(`${logs}/uploads`))[0].uploadedByName, 'Teacher One');
  await edit('care', 45);
  const result = await undo(audit);
  assert.equal(result.restored, 2);
  assert.deepEqual(mark('nursing'), [32, 0]);
  assert.deepEqual(mark('health'), [null, 1]);
  assert.deepEqual(mark('care'), [45, 0]);
  assert.equal((await call(audit)).undoneAt, result.undoneAt);
  assert.equal((await call(`${logs}/marks-changes?source=UNDO`)).length, 2);
  assert.equal((await call(`${logs}/actions`))[0].action, 'MARKS_UPLOAD_UNDONE');
  await assert.rejects(undo(audit), /already been undone/);
});

test('Super Admin can undo a new score to a missing row or an existing empty row', async (t) => {
  const { sql, upload, undo, mark } = await fixture(t);
  const fresh = await upload('add', ['', '', 41]);
  assert.deepEqual(mark('care'), [41, 0]);
  await undo(fresh, 'super');
  assert.equal(mark('care'), null);

  sql.exec(`INSERT INTO marks (id, student_id, subject_id, exam_id, marks_obtained, is_absent, updated_by, updated_at)
    VALUES ('empty-care', 'stu', 'care', '${exam}', NULL, 0, 'admin', '${time}')`);
  const existingEmpty = await upload('add', ['', '', 'AB']);
  assert.deepEqual(mark('care'), [null, 1]);
  await undo(existingEmpty, 'super');
  assert.deepEqual(mark('care'), [null, 0]);
  assert.equal(sql.prepare("SELECT id FROM marks WHERE subject_id = 'care'").get().id, 'empty-care');
});

test('a later edit blocks the whole upload even if the mark was edited back to the uploaded value', async (t) => {
  const { sql, call, upload, edit, undo, mark } = await fixture(t);
  const audit = await upload('update', [38, 27, ''], [32, 'AB', '']);
  await edit('health', 26);
  await assert.rejects(undo(audit), /Arun · Health: the mark changed/);
  assert.deepEqual(mark('nursing'), [38, 0]);
  await edit('health', 27);
  // Simulate edits recorded within the same timestamp as the upload.
  sql.exec(`UPDATE marks SET updated_at = (
    SELECT changed_at FROM marks_change_log WHERE marks_id = 'm2' AND source = 'UPLOAD'
  ) WHERE id = 'm2'`);
  await assert.rejects(undo(audit), /Arun · Health: the mark changed/);
  assert.deepEqual(mark('nursing'), [38, 0]);
  assert.deepEqual(mark('health'), [27, 0]);
  assert.equal((await call(audit)).undoneAt, null);
});

test('a reduced subject maximum blocks the full reversal and leaves no Undo audit', async (t) => {
  const { call, upload, undo, mark } = await fixture(t);
  const audit = await upload('update', [20, 27, ''], [32, 'AB', '']);
  await call('/api/v1/curriculum/nursing', 'PATCH', { subject: 'Nursing', maxMarks: 25 });
  await assert.rejects(undo(audit), /Arun · Nursing: the previous mark exceeds the current maximum/);
  assert.deepEqual(mark('nursing'), [20, 0]);
  assert.deepEqual(mark('health'), [27, 0]);
  assert.deepEqual(await call(`${logs}/marks-changes?source=UNDO`), []);
});

test('Undo requires Admin permission and confirmation, honors disabled Marks, and rejects older uploads', async (t) => {
  const { sql, call, upload, undo, mark, setSetting } = await fixture(t);
  const audit = await upload('add', ['', '', 41]);
  await assert.rejects(call(audit, 'GET', undefined, 'teacher'), { status: 403 });
  await assert.rejects(undo(audit, 'teacher'), { status: 403 });
  await assert.rejects(undo(audit, 'student'), { status: 403 });
  await assert.rejects(call(`${audit}/undo`, 'POST', {}), { status: 400 });
  setSetting('entitlement_marks_enabled', 'false');
  await assert.rejects(call(audit), { status: 403 });
  await assert.rejects(undo(audit), { status: 403 });
  setSetting('entitlement_marks_enabled', 'true');
  sql.exec(`INSERT INTO upload_logs (id, upload_type, uploaded_by, uploaded_at, file_name, rows_total, rows_added,
    rows_updated, rows_failed, result_summary) VALUES ('legacy', 'MARKS', 'admin', '${time}', 'old.xlsx', 1, 1, 0, 0, '[]')`);
  await assert.rejects(undo(`${marks}/bulk/audit/legacy`), { status: 404 });
  assert.deepEqual(mark('care'), [41, 0]);
});

test('concurrent Undo attempts restore once and clearing marks history removes Undo eligibility', async (t) => {
  const { call, upload, undo, mark } = await fixture(t);
  const audit = await upload('add', ['', '', 41]);
  const results = await Promise.allSettled([undo(audit), undo(audit, 'super')]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.find((result) => result.status === 'rejected').reason.status, 409);
  assert.equal(mark('care'), null);
  const next = await upload('add', ['', '', 40]);
  await call(`${logs}/clear`, 'POST', { scope: 'marks' });
  await assert.rejects(undo(next), { status: 404 });
  assert.deepEqual(mark('care'), [40, 0]);
});

test('a write failure rolls back the Undo claim and audit rows so the upload can be retried', async (t) => {
  const { sql, call, upload, undo, mark } = await fixture(t);
  const audit = await upload('update', [38, 27, ''], [32, 'AB', '']);
  sql.exec(`CREATE TRIGGER fixture_undo_failure BEFORE INSERT ON admin_action_logs
    WHEN NEW.action = 'MARKS_UPLOAD_UNDONE'
    BEGIN SELECT RAISE(ABORT, 'fixture audit failure'); END`);
  await assert.rejects(undo(audit), /fixture audit failure/);
  assert.deepEqual(mark('nursing'), [38, 0]);
  assert.deepEqual(mark('health'), [27, 0]);
  assert.equal((await call(audit)).undoneAt, null);
  assert.deepEqual(await call(`${logs}/marks-changes?source=UNDO`), []);
  sql.exec('DROP TRIGGER fixture_undo_failure');
  assert.equal((await undo(audit)).restored, 2);
});

test('clearing admin actions keeps only the latest clear record and is restricted to Super Admin', async (t) => {
  const { sql, call } = await fixture(t);
  sql.exec(`
    INSERT INTO admin_action_logs (id, admin_id, action, target_name, created_at, details) VALUES
      ('old-clear', 'super', 'LOGS_CLEARED', 'uploads logs', '2026-01-01', '{}'),
      ('latest-clear', 'admin', 'LOGS_CLEARED', 'marks logs', '2026-01-02', '{}');
  `);
  const clear = (actor) => call(`${logs}/clear`, 'POST', { scope: 'actions' }, actor);
  const actionIds = () => sql.prepare('SELECT id FROM admin_action_logs ORDER BY id').all().map(({ id }) => id);
  await assert.rejects(clear('admin'), { status: 403 });
  assert.deepEqual(actionIds(), ['latest-clear', 'old-clear']);
  assert.equal((await clear('super')).deletedCount, 1);
  assert.deepEqual(actionIds(), ['latest-clear']);

  sql.exec(`INSERT INTO admin_action_logs (id, admin_id, action, created_at, details)
    VALUES ('ordinary-action', 'admin', 'STUDENT_UPDATED', '2026-01-03', '{}')`);
  assert.equal((await clear('super')).deletedCount, 2);
  const [event] = await call(`${logs}/actions`);
  assert.equal(event.action, 'LOGS_CLEARED');
  assert.equal(event.targetName, 'actions logs');
  assert.equal(event.adminName, 'Super Admin');
  assert.deepEqual(actionIds(), [event.id]);
  assert.equal((await clear('super')).deletedCount, 0);
  assert.deepEqual(actionIds(), [event.id]);
});

const versionRoute = `${marks}/versions`;
const versionList = (examId = exam) => `${versionRoute}?semester=1&exam=${examId}`;
const versionUrl = (id) => `${versionRoute}/${id}`;

test('an unapplied version migration reports maintenance instead of an internal error', async (t) => {
  const { sql, call } = await fixture(t);
  sql.exec('DROP TABLE marks_versions');
  await assert.rejects(call(versionList()), { status: 503, message: /waiting for a database update/ });
});

test('bulk saves capture history and restoring the baseline creates a new version with scores, AB, and blanks', async (t) => {
  const { call, upload, mark } = await fixture(t);
  assert.deepEqual(await call(versionList()), []);
  await upload('update', [38, 27, ''], [32, 'AB', '']);
  await upload('add', ['', '', 41]);
  const versions = await call(versionList());
  assert.deepEqual(versions.map(({ version, kind }) => [version, kind]), [[3, 'UPLOAD'], [2, 'UPLOAD'], [1, 'BASELINE']]);
  const baseline = versionUrl(versions.at(-1).id);
  const preview = await call(baseline);
  assert.deepEqual(preview.changes.map(({ subjectName, newValue, newAbsent }) => [subjectName, newValue, newAbsent]),
    [['Care', null, 0], ['Health', null, 1], ['Nursing', 32, 0]]);
  assert.equal((await call(`${baseline}/restore`, 'POST', { revision: preview.revision, confirm: true })).restored, 3);
  assert.deepEqual(mark('nursing'), [32, 0]);
  assert.deepEqual(mark('health'), [null, 1]);
  assert.equal(mark('care'), null);
  assert.equal((await call(versionList()))[0].kind, 'RESTORE');
  assert.equal((await call(`${logs}/marks-changes?source=RESTORE`)).length, 3);
  assert.equal((await call(`${logs}/actions`))[0].action, 'MARKS_VERSION_RESTORED');
  assert.deepEqual((await call(baseline)).changes, []);
});

test('manual edits make an open version preview stale and are checkpointed before a later confirmed restore', async (t) => {
  const { call, upload, edit, mark } = await fixture(t);
  await upload('add', ['', '', 41]);
  const [, baseline] = await call(versionList());
  const path = versionUrl(baseline.id);
  const stale = await call(path);
  await edit('nursing', 40);
  assert.equal((await call(versionList())).length, 2);
  await assert.rejects(call(`${path}/restore`, 'POST', { revision: stale.revision, confirm: true }), { status: 409 });
  assert.deepEqual(mark('care'), [41, 0]);
  assert.deepEqual(mark('nursing'), [40, 0]);

  const fresh = await call(path);
  assert.equal((await call(`${path}/restore`, 'POST', { revision: fresh.revision, confirm: true })).restored, 2);
  const [restored, checkpoint] = await call(versionList());
  assert.equal(restored.kind, 'RESTORE');
  assert.equal(checkpoint.kind, 'CHECKPOINT');
  assert.deepEqual((await call(versionUrl(checkpoint.id))).changes.map(({ subjectName, newValue }) => [subjectName, newValue]),
    [['Care', 41], ['Nursing', 40]]);
});

test('history keeps the latest ten per exam and Undo records another version', async (t) => {
  const { sql, call, upload, undo } = await fixture(t);
  await upload('add', ['', '', 30]);
  const first = (await call(versionList())).at(-1);
  let recent;
  for (let score = 31; score <= 40; score++) {
    recent = await upload('update', ['', '', score], [32, 'AB', score - 1]);
  }
  assert.deepEqual((await call(versionList())).map(({ version }) => version), [12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
  await assert.rejects(call(versionUrl(first.id)), { status: 404 });
  await undo(recent);
  assert.equal((await call(versionList()))[0].kind, 'UNDO');
  assert.equal((await call(versionList())).length, 10);
  assert.equal(sql.prepare('SELECT COUNT(*) AS count FROM marks_version_cells WHERE version_id = ?').get(first.id).count, 0);
  sql.exec("INSERT INTO exams (id, name, max_marks, display_order) VALUES ('another-exam', 'Another Exam', 50, 100)");
  await upload('add', [15, '', ''], [], 'teacher', { id: 'another-exam', name: 'Another Exam' });
  assert.deepEqual((await call(versionList('another-exam'))).map(({ version }) => version), [2, 1]);
  assert.equal((await call(versionList()))[0].version, 13);
});

test('restore rejects changed rosters, scores above a lowered maximum, and unauthorized users', async (t) => {
  const { sql, call, upload, mark } = await fixture(t);
  await upload('update', [20, '', ''], [32, 'AB', '']);
  const [, baseline] = await call(versionList());
  const path = versionUrl(baseline.id);
  await assert.rejects(call(versionList(), 'GET', undefined, 'teacher'), { status: 403 });
  const preview = await call(path);
  await assert.rejects(call(`${path}/restore`, 'POST', { revision: preview.revision, confirm: true }, 'teacher'), { status: 403 });
  sql.exec("UPDATE students SET semester = 2 WHERE id = 'stu'");
  await assert.rejects(call(path), /roster or subjects have changed/);
  sql.exec("UPDATE students SET semester = 1 WHERE id = 'stu'");
  await call('/api/v1/curriculum/nursing', 'PATCH', { subject: 'Nursing', maxMarks: 25 });
  const limited = await call(path);
  assert.equal(limited.changes[0].exceedsMaximum, 1);
  await assert.rejects(call(`${path}/restore`, 'POST', { revision: limited.revision, confirm: true }), { status: 409 });
  assert.deepEqual(mark('nursing'), [20, 0]);
});

test('a failed version write rolls back the restore and preserves the saved marks', async (t) => {
  const { sql, call, upload, mark } = await fixture(t);
  await upload('update', [38, 27, ''], [32, 'AB', '']);
  const [, baseline] = await call(versionList());
  const path = versionUrl(baseline.id);
  const preview = await call(path);
  sql.exec(`CREATE TRIGGER fixture_version_failure BEFORE INSERT ON marks_versions WHEN NEW.kind = 'RESTORE'
    BEGIN SELECT RAISE(ABORT, 'fixture version failure'); END`);
  await assert.rejects(call(`${path}/restore`, 'POST', { revision: preview.revision, confirm: true }), /fixture version failure/);
  assert.deepEqual(mark('nursing'), [38, 0]);
  assert.deepEqual(mark('health'), [27, 0]);
  assert.deepEqual(await call(`${logs}/marks-changes?source=RESTORE`), []);
  assert.equal((await call(versionList())).length, 2);
});

test('an unsuccessful bulk save leaves both live marks and version history untouched', async (t) => {
  const { sql, call, upload, mark } = await fixture(t);
  sql.exec(`CREATE TRIGGER fixture_upload_version_failure BEFORE INSERT ON marks_versions WHEN NEW.kind = 'UPLOAD'
    BEGIN SELECT RAISE(ABORT, 'fixture upload version failure'); END`);
  await assert.rejects(upload('update', [38, 27, ''], [32, 'AB', '']), /fixture upload version failure/);
  assert.deepEqual(mark('nursing'), [32, 0]);
  assert.deepEqual(mark('health'), [null, 1]);
  assert.deepEqual(await call(versionList()), []);
  assert.deepEqual(await call(`${logs}/uploads`), []);
});
