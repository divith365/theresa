
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { read, utils } from 'xlsx-js-style';
import { parseFeeAmount } from '../shared/feeAmounts.ts';
import { formatPassbookPeriod, passbookBalance, passbookRows } from '../shared/feePassbook.ts';
import { normalizeBillingPeriod } from '../shared/studentHostelStatus.ts';
import { noDuePassbookStudents, outstandingPassbookRows, summarizePassbooks } from '../shared/passbookReport.ts';
import { createPassbookReportWorkbook, createPassbookOutstandingWorkbook, createPassbookNoDuesWorkbook, createPaymentIndexExcel } from '../src/utils/feePassbookExcel.ts';
import { signSessionJwt } from '../worker/crypto.ts';
import { handleAdminRoutes } from '../worker/routes/admin.ts';
import { handleAccountRoutes } from '../worker/routes/accounts.ts';
import { handleFeeRoutes } from '../worker/routes/fees.ts';
import { handleStudentRoutes } from '../worker/routes/students.ts';

const DATE = '2026-11-15';
const TIME = `${DATE}T10:00:00.000Z`;
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jAZkAAAAASUVORK5CYII=';
const PASSBOOKS = '/api/v1/admin/passbooks';

async function fixture(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec('PRAGMA foreign_keys = ON');
  for (const migration of readdirSync('migrations').filter((name) => name.endsWith('.sql')).sort()) {
    sql.exec(readFileSync(`migrations/${migration}`, 'utf8'));
  }

  // D1 statement wrapper so the actual Worker routes run on the real SQLite schema.
  const prepare = (statement, values = []) => ({
    bind: (...parameters) => prepare(statement, parameters),
    async all() { return { results: sql.prepare(statement).all(...values) }; },
    async first() { return sql.prepare(statement).get(...values) ?? null; },
    async run() { return { meta: { changes: sql.prepare(statement).run(...values).changes } }; },
    execute() {
      const results = sql.prepare(statement).all(...values);
      return { results, meta: sql.prepare('SELECT changes() AS changes').get() };
    },
  });
  const db = {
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
  const env = { DB: db, JWT_SECRET: 'local-fee-test-fixture' };
  const tokens = new Map();
  for (const [id, role, semester, active] of [
    ['admin', 'ADMIN', null, 1],
    ['superadmin', 'ADMIN', null, 1],
    ['teacher', 'TEACHER', null, 1],
    ['alice', 'STUDENT', 1, 1],
    ['bala', 'STUDENT', 1, 1],
    ['chitra', 'STUDENT', 2, 1],
    ['inactive', 'STUDENT', 1, 0],
  ]) {
    const phone = String(9100000000 + tokens.size);
    sql.prepare("INSERT INTO users (id, phone, user_type, status, is_active, created_at, is_super_admin) VALUES (?, ?, ?, 'ACTIVE', ?, ?, ?)")
      .run(id, phone, role, active, TIME, Number(id === 'superadmin'));
    if (semester) {
      sql.prepare('INSERT INTO students (id, user_id, roll_number, registration_number, name, year, semester, created_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)')
        .run(`student-${id}`, id, id, `reg-${id}`, id, semester, TIME);
    }
    const { token } = await signSessionJwt({ id, userType: role, phone }, env.JWT_SECRET);
    tokens.set(id, token);
  }

  async function call(path, { actor = 'admin', method = 'GET', body } = {}) {
    const request = new Request(`https://fee-test.invalid${path}`, {
      method, headers: { Authorization: `Bearer ${tokens.get(actor)}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const handler = path.startsWith('/api/v1/admin/logs/') ? handleAdminRoutes
      : path.startsWith('/api/v1/admin/roster-accounts') ? handleAccountRoutes
      : path.startsWith('/api/v1/students') ? handleStudentRoutes : handleFeeRoutes;
    const response = await handler(new URL(request.url).pathname, method, request, env);
    assert.ok(response, `Unmatched fee route: ${path}`);
    assert.equal(response.ok, true);
    return response.json();
  }

  const post = (patch) => call(PASSBOOKS, {
    method: 'POST', body: {
      operationId: crypto.randomUUID(), account: 'COLLEGE', kind: 'CHARGE',
      amount: 100, studentIds: ['student-alice'], semester: 1, reason: 'Fee test', ...patch,
    },
  });
  const passbook = (studentId) => call(`${PASSBOOKS}?studentId=${studentId}`);
  const submit = (actor, patch = {}) => call('/api/v1/me/fees', {
    actor, method: 'POST', body: {
      submissionId: crypto.randomUUID(), account: 'COLLEGE', paidAmount: 1000, paymentDate: DATE,
      studentComment: 'Bank transfer proof', fileName: 'proof.png', fileBase64: PNG, ...patch,
    },
  });
  const review = (receipt, patch = {}) => call(`/api/v1/admin/fees/${receipt.id}/review`, {
    method: 'POST', body: {
      status: 'RECEIVED', receivedAmount: receipt.paidAmount, receivedDate: DATE,
      adminComment: 'Verified against bank statement', expectedUpdatedAt: receipt.updatedAt, ...patch,
    },
  });
  function setSetting(key, value) {
    sql.prepare('INSERT INTO app_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value, TIME, 'admin');
  }
  return { sql, call, post, passbook, submit, review, setSetting };
}

test('fee inputs accept exact paise amounts and reject malformed or rounded input', () => {
  for (const [input, expected] of [['1234.05', 1234.05], ['.25', 0.25], [999.99, 999.99], ['0', 0]]) {
    assert.equal(parseFeeAmount(input), expected);
  }
  for (const input of ['1,000', '100abc', '1e3', '-1', '10.001', 10.001, Infinity, null]) {
    assert.ok(Number.isNaN(parseFeeAmount(input)), String(input));
  }
});

test('posted charges, credits, transfers, and refunds reconcile in paise', async (t) => {
  const { post, passbook } = await fixture(t);
  const operationId = crypto.randomUUID();
  assert.deepEqual(await post({ amount: 1250.25, operationId }), { posted: 1, selected: 1 });
  assert.equal((await post({ amount: 1250.25, operationId })).posted, 0);
  await post({ kind: 'CREDIT', amount: 1500.50 });
  const transfer = {
    kind: 'TRANSFER', targetAccount: 'ACCOMMODATION', amount: 80.10, operationId: crypto.randomUUID(),
  };
  assert.equal((await post(transfer)).posted, 1);
  assert.equal((await post(transfer)).posted, 0);
  await post({ kind: 'REFUND', amount: 20.05 });
  await assert.rejects(() => post({ kind: 'REFUND', amount: 150.11 }), { status: 409 });
  await assert.rejects(() => post({
    kind: 'TRANSFER', targetAccount: 'FOOD', amount: 1, studentIds: ['student-alice', 'student-bala'],
  }), { status: 409 });

  const { entries } = await passbook('student-alice');
  assert.equal(passbookBalance(entries, 'COLLEGE'), -15010);
  assert.equal(passbookBalance(entries, 'ACCOMMODATION'), -8010);
  assert.equal(passbookBalance(entries, 'FOOD'), 0);
  assert.equal(passbookRows(entries, 'COLLEGE').at(-1).balance, -15010);
  const transferEntries = entries.filter(({ kind }) => kind.startsWith('TRANSFER_'));
  assert.deepEqual(transferEntries.map(({ amountPaise }) => amountPaise).sort((a, b) => a - b), [-8010, 8010]);
  assert.deepEqual((await passbook('student-bala')).entries, []);
});

test('monthly food bills are independent and duplicate billing periods are skipped', async (t) => {
  const { post, passbook } = await fixture(t);
  const bill = { account: 'FOOD', kind: 'BILL', amount: 4000, studentIds: ['student-alice', 'student-bala'] };
  assert.equal((await post({ ...bill, period: '2026-11' })).posted, 2);
  assert.equal((await post({ ...bill, period: '2026-11' })).posted, 0);
  assert.equal((await post({ ...bill, period: '2026-12', amount: 4500 })).posted, 2);
  await assert.rejects(() => post({ ...bill, period: '2026-13' }), { status: 400 });
  await assert.rejects(() => post({ ...bill, period: '2027-01', studentIds: ['student-alice', 'student-inactive'] }), { status: 409 });
  const { entries } = await passbook('student-alice');
  assert.equal(passbookBalance(entries, 'FOOD'), 850000);
  assert.deepEqual(entries.map(({ period }) => period).sort(), ['2026-11', '2026-12']);
});

test('monthly hostel periods display as short dates and convert back to their stored billing month', () => {
  assert.equal(formatPassbookPeriod('FOOD', '2026-12'), 'Dec-2026');
  assert.equal(formatPassbookPeriod('ACCOMMODATION', '2027-01'), 'Jan-2027');
  assert.equal(formatPassbookPeriod('ACCOMMODATION', '2026-27'), '2026-27');
  assert.equal(normalizeBillingPeriod('dec-2026'), '2026-12');
  assert.equal(normalizeBillingPeriod('2026-27'), '2026-27');
});

test('hostel bills use the status effective in the billed month and keep earlier charges', async (t) => {
  const { call, post, passbook } = await fixture(t);
  const roster = '/api/v1/admin/roster-accounts';
  const update = (ids, dayScholar, effectiveMonth, actor = 'admin') => call(roster, {
    method: 'POST', actor, body: { userType: 'STUDENT', action: 'HOSTEL_STATUS', ids, hostelStatus: { dayScholar, effectiveMonth } },
  });
  assert.equal((await update(['alice', 'bala'], true, '2027-02')).changed, 2);
  assert.equal((await update(['alice'], false, '2027-04')).changed, 1);
  assert.equal((await update(['alice'], false, '2027-04')).changed, 0);
  await assert.rejects(update(['alice'], true, '2027-13'), { status: 400 });
  await assert.rejects(update(['alice'], true, '2027-06', 'teacher'), { status: 403 });
  await assert.rejects(update(['alice', 'inactive'], true, '2027-01'), { status: 409 });
  const rosterFor = (billingMonth) => call(`${PASSBOOKS}?semester=1&billingMonth=${billingMonth}`);
  assert.deepEqual((await rosterFor('2027-02')).map(({ dayScholar }) => dayScholar), [true, true]);
  assert.deepEqual((await rosterFor('2027-04')).map(({ dayScholar }) => dayScholar), [false, true]);

  const targets = { studentIds: ['student-alice', 'student-bala'] };
  const food = (period) => post({ ...targets, account: 'FOOD', kind: 'BILL', period });
  assert.deepEqual(await food('2027-02'), { posted: 0, selected: 2, dayScholarSkipped: 2 });
  // A January bill posted after the February status change still applies.
  assert.deepEqual(await food('2027-01'), { posted: 2, selected: 2 });
  assert.deepEqual(await food('2027-04'), { posted: 1, selected: 2, dayScholarSkipped: 1 });
  assert.deepEqual(await post({ ...targets, account: 'ACCOMMODATION', kind: 'BILL', period: '2027-28', billingMonth: '2027-04' }),
    { posted: 1, selected: 2, dayScholarSkipped: 1 });
  assert.deepEqual(await post({ ...targets, account: 'ACCOMMODATION', kind: 'CHARGE', billingMonth: '2027-04' }),
    { posted: 1, selected: 2, dayScholarSkipped: 1 });
  assert.deepEqual(await post(targets), { posted: 2, selected: 2 });
  assert.equal((await post({ studentIds: ['student-bala'], account: 'FOOD', kind: 'CHARGE', reason: 'January correction' })).posted, 1);
  assert.equal(passbookBalance((await passbook('student-bala')).entries, 'FOOD'), 20000);
  assert.equal((await call('/api/v1/admin/logs/actions')).filter(({ action }) => action === 'STUDENT_HOSTEL_STATUS_CHANGED').length, 3);
});

test('student forms and Manage Students use the current Day Scholar status', async (t) => {
  const { call } = await fixture(t);
  const create = '/api/v1/students';
  const roster = '/api/v1/admin/roster-accounts?userType=STUDENT&semester=1&hostelStatus=DAY_SCHOLAR';
  const student = await call(create, { method: 'POST', body: {
    name: 'Sample Commuter', rollNumber: 'DS-1', phone: '9000000099', semester: 1,
    hostelStatus: { dayScholar: true, effectiveMonth: '2026-01' },
  } });
  assert.equal(student.dayScholar, true);
  assert.deepEqual((await call(roster)).items.map(({ id }) => id), [student.userId]);
  await assert.rejects(call(`${create}/${student.id}`, { method: 'PATCH', actor: 'teacher', body: {
    hostelStatus: { dayScholar: false, effectiveMonth: '2026-02' },
  } }), { status: 403 });
  const edited = await call(`${create}/${student.id}`, { method: 'PATCH', body: {
    hostelStatus: { dayScholar: false, effectiveMonth: '2026-02' },
  } });
  assert.equal(edited.dayScholar, false);
  assert.equal((await call(roster)).total, 0);
});

test('the default payment queue shows new submissions to both admins, including disabled semesters', async (t) => {
  const { call, submit, review, setSetting } = await fixture(t);
  const payments = `${PASSBOOKS}/payments`;
  setSetting('active_semesters', '[1]');
  assert.deepEqual(await call(payments), []);

  const alice = await submit('alice');
  const chitra = await submit('chitra');
  const ids = (rows) => rows.map(({ id }) => id).sort();
  assert.deepEqual(ids(await call(payments)), [alice.id, chitra.id].sort());
  const superQueue = await call(`${payments}?semester=ALL`, { actor: 'superadmin' });
  assert.deepEqual(ids(superQueue), [alice.id, chitra.id].sort());
  assert.equal(superQueue.find(({ id }) => id === chitra.id).semester, 2);
  assert.deepEqual(ids(await call(`${payments}?semester=1`)), [alice.id]);
  await assert.rejects(call(`${payments}?semester=2`), { status: 400 });
  await assert.rejects(call(payments, { actor: 'teacher' }), { status: 403 });

  await review(chitra);
  assert.deepEqual(ids(await call(payments)), [alice.id]);
});

test('the payment record includes approved, pending, and declined submissions for only the selected student', async (t) => {
  const { call, submit, review, setSetting } = await fixture(t);
  const record = `${PASSBOOKS}/payment-record?studentId=student-alice`;
  const approved = await submit('alice', { paymentDate: '2026-11-11' });
  await review(approved);
  const pending = await submit('alice', { paymentDate: '2026-11-12' });
  const declined = await submit('alice', { paymentDate: '2026-11-13' });
  await review(declined, { status: 'REJECTED', adminComment: 'Proof does not match the payment' });
  await submit('bala', { paymentDate: '2026-11-12' });
  setSetting('active_semesters', '[2]');

  const { items, student, entries } = await call(record, { actor: 'superadmin' });
  assert.equal(student.id, 'student-alice');
  assert.deepEqual(items.map(({ id, status }) => [id, status]), [
    [approved.id, 'RECEIVED'], [pending.id, 'PENDING'], [declined.id, 'REJECTED'],
  ]);
  assert.ok(items[0].officialReceiptNumber);
  assert.equal(items[2].adminComment, 'Proof does not match the payment');
  assert.equal(entries.filter(({ kind }) => kind === 'PAYMENT').length, 1);
  const audit = (await call('/api/v1/admin/logs/actions')).find(({ action }) => action === 'FEE_PAYMENT_RECORD_REQUESTED');
  assert.equal(audit.adminName, 'Super Admin');
  assert.deepEqual(audit.details, { from: null, to: null, count: 3 });
  assert.deepEqual((await call(record + '&from=2026-11-12&to=2026-11-13')).items.map(({ id }) => id), [pending.id, declined.id]);
  await assert.rejects(call(record, { actor: 'alice' }), { status: 403 });
  await assert.rejects(call(record, { actor: 'teacher' }), { status: 403 });
  await assert.rejects(call(record + '&from=2026-02-30&to=2026-11-13'), { status: 400 });
  await assert.rejects(call(record + '&from=2026-11-12'), { status: 400 });
});

test('payment history filters statuses, preserves submission semesters, and searches receipt numbers', async (t) => {
  const { sql, call, submit, review, setSetting } = await fixture(t);
  const history = `${PASSBOOKS}/payment-history`;
  const approved = await review(await submit('alice'));
  const pending = await submit('bala');
  const declined = await review(await submit('alice'), { status: 'REJECTED', adminComment: 'Proof does not match' });
  sql.exec("UPDATE students SET semester = 2 WHERE id = 'student-alice'");
  const rows = await call(history, { actor: 'superadmin' });
  assert.equal(rows.total, 3);
  assert.deepEqual(new Set(rows.items.map(({ status }) => status)), new Set(['RECEIVED', 'PENDING', 'REJECTED']));
  const rejected = (await call(history + '?status=REJECTED')).items[0];
  assert.equal(rejected.id, declined.id);
  assert.equal(rejected.adminComment, 'Proof does not match');
  assert.equal(rejected.reviewedByName, 'College Admin');
  assert.ok(rejected.receiptUrl);
  assert.deepEqual((await call(history + '?status=PENDING')).items.map(({ id }) => id), [pending.id]);
  const found = await call(history + '?semester=1&status=RECEIVED&q=' + encodeURIComponent(`Receipt #${approved.officialReceiptNumber}`));
  assert.deepEqual(found.items.map(({ id }) => id), [approved.id]);
  assert.equal(found.items[0].semesterAtSubmission, 1);
  assert.equal(found.items[0].semester, 2);
  assert.equal((await call(history + '?semester=2')).total, 0);
  setSetting('active_semesters', '[2]');
  assert.equal((await call(history + '?semester=ALL')).total, 3);
  await assert.rejects(call(history + '?semester=1'), { status: 400 });
  await assert.rejects(call(history + '?status=INVALID'), { status: 400 });
  await assert.rejects(call(history, { actor: 'teacher' }), { status: 403 });
  await assert.rejects(call(history, { actor: 'alice' }), { status: 403 });
});

test('payment history uses bounded pages and keeps the legacy approved endpoint compatible', async (t) => {
  const { call, submit, review } = await fixture(t);
  const approved = await review(await submit('alice'));
  for (let index = 0; index < 26; index++) await submit('alice');
  const history = `${PASSBOOKS}/payment-history`;
  const [first, second] = await Promise.all([call(history), call(history + '?page=999')]);
  assert.equal(first.total, 27);
  assert.equal(first.items.length, 25);
  assert.equal(second.page, 2);
  assert.equal(second.items.length, 2);
  assert.equal(new Set([...first.items, ...second.items].map(({ id }) => id)).size, 27);
  assert.deepEqual((await call(`${PASSBOOKS}/receipt-history`)).map(({ id }) => id), [approved.id]);
});

test('payment record Excel keeps sortable dates, numeric amounts, and literal notes', async () => {
  const bytes = await createPaymentIndexExcel({
    id: 'student-alice', name: 'Alice', rollNumber: '001', registrationNumber: 'REG-1', semester: 1,
  }, [[
    '2026-11-12', '2026-11-12', 'Approved', 'College Fee', 4200.5, 4100, '2026-11-13', '2026-11-13',
    1, 7, '=1+1', 'Verified', 'Approved/001-Receipt-7.pdf', 'Approved/001-Original-Proof.pdf',
  ]]);
  const sheet = read(bytes, { type: 'array', cellNF: true }).Sheets.Payments;
  assert.equal(sheet['!autofilter'].ref, 'A5:N6');
  assert.equal(sheet.A6.t, 'n');
  assert.equal(sheet.A6.w, '12-11-2026');
  assert.equal(sheet.E6.v, 4200.5);
  assert.equal(sheet.K6.t, 's');
  assert.equal(sheet.K6.v, '=1+1');
  assert.equal(sheet.K6.f, undefined);
  assert.equal(sheet.N6.v, 'Approved/001-Original-Proof.pdf');
});

test('fee audit logs record the actual posting count, reason, and transfer accounts once per operation', async (t) => {
  const { call, post, setSetting } = await fixture(t);
  const actions = '/api/v1/admin/logs/actions';
  const bill = { account: 'FOOD', kind: 'BILL', amount: 4250.50, period: '2026-11', reason: 'November food bill' };
  await post(bill);
  const operationId = crypto.randomUUID();
  const bulk = { ...bill, operationId, studentIds: ['student-alice', 'student-bala'] };
  assert.deepEqual(await post(bulk), { posted: 1, selected: 2 });
  assert.deepEqual(await post(bulk), { posted: 0, selected: 2 });
  const bulkAudit = (await call(actions)).filter((row) => row.details.operationId === operationId);
  assert.equal(bulkAudit.length, 1);
  assert.equal(bulkAudit[0].adminName, 'College Admin');
  assert.deepEqual(bulkAudit[0].details, {
    operationId, kind: 'BILL', account: 'FOOD', amountPaise: 425050,
    reason: 'November food bill', semester: 1, period: '2026-11', studentCount: 1,
  });
  const next = { ...bulk, period: '2026-12', operationId: crypto.randomUUID() };
  assert.equal((await post(next)).posted, 2);
  assert.equal((await call(actions)).find((row) => row.details.operationId === next.operationId).details.studentCount, 2);

  await post({ kind: 'CREDIT', amount: 1000 });
  const transfer = { kind: 'TRANSFER', targetAccount: 'ACCOMMODATION', amount: 80, operationId: crypto.randomUUID() };
  assert.equal((await post(transfer)).posted, 1);
  assert.equal((await post(transfer)).posted, 0);
  const transfers = (await call(actions)).filter((row) => row.details.operationId === transfer.operationId);
  assert.equal(transfers.length, 1);
  assert.equal(transfers[0].details.account, 'COLLEGE');
  assert.equal(transfers[0].details.targetAccount, 'ACCOMMODATION');
  assert.equal(transfers[0].details.studentCount, 1);

  const refused = { kind: 'REFUND', amount: 2000, operationId: crypto.randomUUID() };
  await assert.rejects(post(refused), { status: 409 });
  assert.ok(!(await call(actions)).some((row) => row.details.operationId === refused.operationId));
  setSetting('fee_management_enabled', 'false');
  assert.ok(!(await call(actions)).some((row) => row.action === 'FEE_PASSBOOK_POSTED'));
});

test('a failed fee audit write rolls back both postings and transfers and permits retry', async (t) => {
  const { sql, post, passbook } = await fixture(t);
  await post({ kind: 'CREDIT', amount: 1000 });
  const posting = { operationId: crypto.randomUUID(), amount: 100 };
  const transfer = {
    operationId: crypto.randomUUID(), kind: 'TRANSFER', targetAccount: 'ACCOMMODATION', amount: 100,
  };
  sql.exec(`CREATE TRIGGER fixture_fee_audit_failure BEFORE INSERT ON admin_action_logs
    WHEN NEW.action = 'FEE_PASSBOOK_POSTED'
    BEGIN SELECT RAISE(ABORT, 'fixture fee audit failure'); END`);
  await assert.rejects(post(posting), /fixture fee audit failure/);
  await assert.rejects(post(transfer), /fixture fee audit failure/);
  const { entries } = await passbook('student-alice');
  assert.equal(entries.length, 1);
  assert.equal(passbookBalance(entries, 'COLLEGE'), -100000);
  assert.equal(passbookBalance(entries, 'ACCOMMODATION'), 0);
  sql.exec('DROP TRIGGER fixture_fee_audit_failure');
  assert.equal((await post(posting)).posted, 1);
  assert.equal((await post(transfer)).posted, 1);
});

test('only approved payments credit the correct account, with unique sequential receipts', async (t) => {
  const { call, post, submit, review, sql } = await fixture(t);
  await call('/api/v1/admin/fees/receipt-number', { method: 'PUT', body: { start: 2122 } });
  await post({ amount: 1500.20 });
  const submissionId = crypto.randomUUID();
  const pending = await submit('alice', { submissionId, paidAmount: 1000.25 });
  assert.equal((await submit('alice', { submissionId, paidAmount: 1000.25 })).id, pending.id);
  assert.equal((await call('/api/v1/me/fees', { actor: 'alice' })).items.length, 1);
  assert.equal(passbookBalance((await call('/api/v1/me/fees', { actor: 'alice' })).entries, 'COLLEGE'), 150020);
  await assert.rejects(() => call(`/api/v1/fees/receipts/${pending.id}/official`, { actor: 'alice' }), { status: 404 });
  await assert.rejects(() => review(pending, { expectedUpdatedAt: 'stale' }), { status: 409 });
  const approved = await review(pending, { receivedAmount: 999.75 });
  assert.equal(approved.officialReceiptNumber, 2122);
  await assert.rejects(() => review(pending), { status: 409 });
  const official = await call(`/api/v1/fees/receipts/${pending.id}/official`, { actor: 'alice' });
  await assert.rejects(() => call(`/api/v1/fees/receipts/${pending.id}/official`, { actor: 'bala' }), { status: 404 });
  assert.equal(official.receipt.receivedAmount, 999.75);
  assert.equal(official.student.semesterAtSubmission, 1);
  assert.equal(passbookBalance(official.entries, 'COLLEGE'), 50045);
  assert.equal(official.entries.find(({ kind }) => kind === 'PAYMENT').studentNote, 'Bank transfer proof');
  assert.equal(official.entries.find(({ kind }) => kind === 'PAYMENT').adminNote, 'Verified against bank statement');

  const food = await submit('alice', { account: 'FOOD', paidAmount: 400.25 });
  await assert.rejects(() => review(food, { officialReceiptNumber: 2122 }), { status: 409 });
  assert.equal((await review(food, { officialReceiptNumber: 2200 })).officialReceiptNumber, 2200);
  const accommodation = await submit('bala', { account: 'ACCOMMODATION', paidAmount: 10.10 });
  assert.equal((await review(accommodation)).officialReceiptNumber, 2201);
  const rejected = await submit('alice', { account: 'ACCOMMODATION' });
  const rejection = await review(rejected, { status: 'REJECTED' });
  assert.equal(rejection.officialReceiptNumber, null);
  const student = await call('/api/v1/me/fees', { actor: 'alice' });
  assert.equal(passbookBalance(student.entries, 'FOOD'), -40025);
  assert.equal(passbookBalance(student.entries, 'ACCOMMODATION'), 0);
  assert.equal(passbookBalance((await call('/api/v1/me/fees', { actor: 'bala' })).entries, 'ACCOMMODATION'), -1010);
  assert.equal((await call('/api/v1/admin/fees/receipt-number')).next, 2202);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM admin_action_logs WHERE action = 'FEE_RECEIPT_RECEIVED'").get().n, 3);
});

test('historical receipts count as collected and exports keep dues separate from advances', async (t) => {
  const { call, post, sql, setSetting, submit, review } = await fixture(t);
  await post({ amount: 500.25 });
  await post({ kind: 'CREDIT', amount: 600.75, studentIds: ['student-bala'] });
  await post({ account: 'FOOD', amount: 200, studentIds: ['student-chitra'], semester: 2 });
  const receipt = await submit('alice', { paidAmount: 1000 });
  await review(receipt);
  sql.prepare('UPDATE student_fee_receipts SET passbook_historical = 1 WHERE id = ?').run(receipt.id);
  const overview = await call(`${PASSBOOKS}/overview`);
  assert.deepEqual(overview.semesters[0].accounts.COLLEGE, { due: 500.25, received: 1000 });
  setSetting('active_semesters', '[1]');
  const report = await call(`${PASSBOOKS}/report?semester=ALL`);
  assert.deepEqual(report.map(({ student }) => student.id), ['student-alice', 'student-bala']);
  await assert.rejects(() => call(`${PASSBOOKS}/report?semester=2`), { status: 400 });
  const { students, totals } = summarizePassbooks(report);
  assert.deepEqual(totals.COLLEGE, { debits: 50025, credits: 60075, due: 50025, advance: 60075, net: -10050 });
  const historyRow = passbookRows(report[0].entries, 'COLLEGE').find((entry) => entry.historical);
  assert.equal(historyRow.balance, null);

  const workbook = await createPassbookReportWorkbook(report, 'ALL');
  assert.deepEqual(workbook.SheetNames, ['Summary', 'Semester 1', 'Transactions']);
  const worksheetRows = (sheet) => utils.sheet_to_json(sheet, { header: 1 });
  const summary = worksheetRows(workbook.Sheets.Summary).find((row) => row[0] === 'Semester 1' && row[2] === 'College Fee');
  assert.deepEqual(summary, ['Semester 1', 2, 'College Fee', 500.25, 600.75, 500.25, 600.75, -100.5]);
  const dues = outstandingPassbookRows(students, 'COLLEGE');
  assert.deepEqual(dues.map(({ student, duePaise }) => [student.id, duePaise]), [['student-alice', 50025]]);
  assert.deepEqual(outstandingPassbookRows(students, 'ACCOMMODATION'), []);
  const noDueIds = noDuePassbookStudents(students, 'ALL').map(({ student }) => student.id);
  assert.deepEqual(noDueIds, ['student-bala']);
  assert.deepEqual(noDuePassbookStudents(students, 'FOOD').map(({ student }) => student.id), ['student-alice', 'student-bala']);
  const outstanding = await createPassbookOutstandingWorkbook(dues, 1, 'COLLEGE');
  assert.deepEqual(worksheetRows(outstanding.Sheets['Outstanding Dues']).at(-1),
    [1, 'reg-alice', 'alice', 'alice', 'College Fee', 500.25]);
  const clear = await createPassbookNoDuesWorkbook(report.filter(({ student }) => noDueIds.includes(student.id)), 1, 'ALL');
  assert.deepEqual(worksheetRows(clear.Sheets['No Dues']).at(-1),
    [1, 'reg-bala', 'bala', 'bala', 'Advance INR 600.75', 'Cleared', 'Cleared']);
});

test('teachers cannot read fees and disabled modules are enforced on the Worker', async (t) => {
  const { call, setSetting } = await fixture(t);
  await assert.rejects(() => call(PASSBOOKS, { actor: 'teacher' }), { status: 403 });
  await assert.rejects(() => call('/api/v1/me/fees', { actor: 'teacher' }), { status: 403 });
  setSetting('student_fee_enabled', 'false');
  await assert.rejects(() => call('/api/v1/me/fees', { actor: 'alice' }), { status: 403 });
  assert.ok(Array.isArray(await call(PASSBOOKS)));
  setSetting('fee_management_enabled', 'false');
  await assert.rejects(() => call(PASSBOOKS), { status: 403 });
});
