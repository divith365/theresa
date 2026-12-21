import type { WorkBook, WorkSheet } from 'xlsx-js-style';
import {
  FEE_ACCOUNTS, FEE_ACCOUNT_LABELS, passbookBalance, passbookEntryLabel, formatPassbookPeriod, passbookRows, type FeeAccount,
  type PassbookEntry, type PassbookOutstandingRow, type PassbookReportScope, type PassbookStudent, type StudentPassbook,
} from '../../shared/feePassbook';
import { SPREADSHEET_BANNER_ROWS } from '../../shared/spreadsheetBranding';
import { createOfficialWorksheet } from './workbookStyle';
import { summarizePassbooks, type AccountTotals } from '../../shared/passbookReport';
import { formatDateDMY, getISTDateKey } from './date';

const ledgerHeader = ['Date', 'Entry type', 'Description', 'Billing period', 'Official receipt no.',
  'Student note', 'Admin note', 'Debit (INR)', 'Credit (INR)', 'Running balance (INR)'];
const totalsHeader = ['Debits (INR)', 'Credits (INR)', 'Due (INR)', 'Advance (INR)', 'Net (INR)'];
type Cell = string | number | null;

async function getXlsx() {
  const loaded = await import('xlsx-js-style');
  const runtime = loaded as unknown as { default?: typeof import('xlsx-js-style') };
  return runtime.default ?? loaded;
}

function ledgerRows(entries: PassbookEntry[], account: FeeAccount): Cell[][] {
  return passbookRows(entries, account).map((entry) => [
    formatDateDMY(getISTDateKey(entry.date)), entry.historical ? 'Historical payment' : passbookEntryLabel(entry),
    entry.reason, formatPassbookPeriod(entry.account, entry.period) ?? null, entry.receiptNumber, entry.studentNote ?? null, entry.adminNote ?? null,
    entry.amountPaise > 0 ? entry.amountPaise / 100 : null,
    entry.amountPaise < 0 ? -entry.amountPaise / 100 : null,
    entry.balance === null ? null : entry.balance / 100,
  ]);
}

export async function createPassbookWorkbook(passbook: StudentPassbook): Promise<WorkBook> {
  const { utils } = await getXlsx();
  const workbook = utils.book_new();
  for (const account of FEE_ACCOUNTS) {
    const rows = ledgerRows(passbook.entries, account);
    const sheet = createOfficialWorksheet(utils, [
      [passbook.student.name, passbook.student.rollNumber, FEE_ACCOUNT_LABELS[account]],
      [`Semester ${passbook.student.semester}`, 'Positive balance = due; negative balance = advance'],
      ledgerHeader, ...rows,
    ], 2);
    sheet['!cols'] = [13, 23, 32, 16, 22, 40, 40, 16, 16, 26].map((wch) => ({ wch }));
    applyTable(utils, sheet, 2, rows.length, [7, 8, 9], ledgerHeader.length);
    utils.book_append_sheet(workbook, sheet, FEE_ACCOUNT_LABELS[account]);
  }
  return workbook;
}

function applyTable(utils: typeof import('xlsx-js-style').utils, sheet: WorkSheet, headerIndex: number, count: number, amounts: number[], columns: number) {
  const headerRow = headerIndex + SPREADSHEET_BANNER_ROWS;
  sheet['!autofilter'] = { ref: utils.encode_range({ s: { r: headerRow, c: 0 }, e: { r: headerRow + count, c: columns - 1 } }) };
  for (let row = headerRow + 1; row <= headerRow + count; row++) {
    for (const c of amounts) {
      const cell = sheet[utils.encode_cell({ r: row, c })];
      if (cell?.t === 'n') {
        cell.z = Number.isInteger(cell.v) ? '#,##0;[Red]-#,##0;0' : '#,##0.00;[Red]-#,##0.00;0';
      }
    }
  }
}

export async function createPaymentIndexExcel(student: PassbookStudent, rows: Cell[][]): Promise<Uint8Array> {
  const { utils, write } = await getXlsx();
  const headers = [
    'Payment date', 'Submitted', 'Status', 'Fee account', 'Amount submitted (INR)', 'Amount approved (INR)',
    'Received date', 'Reviewed', 'Semester at submission', 'Official receipt no.',
    'Student note', 'Admin note', 'Official receipt file', 'Original proof file',
  ];
  const dateColumns = [0, 1, 6, 7];
  const sheet = createOfficialWorksheet(utils, [
    ['Student Payment Record'],
    [student.name, `Roll No. ${student.rollNumber}`, student.registrationNumber ? `Reg No. ${student.registrationNumber}` : ''],
    headers,
    ...rows.map((row) => row.map((value, index) => {
      if (!dateColumns.includes(index) || typeof value !== 'string' || !value) return value;
      const timestamp = Date.parse(`${value}T00:00:00Z`);
      return Number.isFinite(timestamp) ? timestamp / 86_400_000 + 25_569 : value;
    })),
  ], 2);
  sheet['!cols'] = [15, 15, 14, 27, 19, 19, 15, 15, 20, 19, 36, 36, 31, 33].map((wch) => ({ wch }));
  applyTable(utils, sheet, 2, rows.length, [4, 5], headers.length);
  for (let row = SPREADSHEET_BANNER_ROWS + 3; row < SPREADSHEET_BANNER_ROWS + 3 + rows.length; row++) {
    for (const column of dateColumns) {
      const cell = sheet[utils.encode_cell({ r: row, c: column })];
      if (cell?.t === 'n') cell.z = 'dd-mm-yyyy';
    }
  }
  const book = utils.book_new();
  utils.book_append_sheet(book, sheet, 'Payments');
  return new Uint8Array(write(book, { bookType: 'xlsx', type: 'array', compression: true }));
}

function amounts(totals: AccountTotals): number[] {
  return [totals.debits, totals.credits, totals.due, totals.advance, totals.net].map((paise) => paise / 100);
}

export async function createPassbookReportWorkbook(passbooks: StudentPassbook[], scope: PassbookReportScope): Promise<WorkBook> {
  const { utils } = await getXlsx();
  const book = utils.book_new();
  const report = summarizePassbooks(passbooks);
  const label = scope === 'ALL' ? 'All enabled semesters' : `Semester ${scope}`;
  const summaryRows = report.semesters.flatMap(([semester, group]) => FEE_ACCOUNTS.map((account) =>
    [`Semester ${semester}`, group.count, FEE_ACCOUNT_LABELS[account], ...amounts(group.totals[account])]));
  if (scope === 'ALL') summaryRows.push(...FEE_ACCOUNTS.map((account) =>
    [label, report.students.length, FEE_ACCOUNT_LABELS[account], ...amounts(report.totals[account])]));
  const summary = createOfficialWorksheet(utils, [
    ['Fee Passbook Report', label, formatDateDMY(getISTDateKey(new Date().toISOString()))],
    ['Active students grouped by current semester. Positive net = due; negative net = advance.'],
    ['Semester', 'Students', 'Account', ...totalsHeader], ...summaryRows,
  ], 2);
  summary['!cols'] = [20, 12, 25, 18, 18, 18, 18, 18].map((wch) => ({ wch }));
  applyTable(utils, summary, 2, summaryRows.length, [3, 4, 5, 6, 7], 8);
  utils.book_append_sheet(book, summary, 'Summary');
  for (const [semester] of report.semesters) {
    const rows = report.students.filter(({ student }) => student.semester === semester).flatMap(({ student, accounts }) =>
      FEE_ACCOUNTS.map((account) => [student.rollNumber, student.name, FEE_ACCOUNT_LABELS[account], ...amounts(accounts[account])]));
    const sheet = createOfficialWorksheet(utils, [['Roll No.', 'Student', 'Account', ...totalsHeader], ...rows], 0);
    sheet['!cols'] = [16, 28, 25, 18, 18, 18, 18, 18].map((wch) => ({ wch }));
    applyTable(utils, sheet, 0, rows.length, [3, 4, 5, 6, 7], 8);
    utils.book_append_sheet(book, sheet, `Semester ${semester}`);
  }
  const movements = passbooks.flatMap(({ student, entries }) => FEE_ACCOUNTS.flatMap((account) =>
    ledgerRows(entries, account).map((entry) => [student.semester, student.rollNumber, student.name, FEE_ACCOUNT_LABELS[account], ...entry])));
  const ledger = createOfficialWorksheet(utils, [['Semester', 'Roll No.', 'Student', 'Account', ...ledgerHeader], ...movements], 0);
  ledger['!cols'] = [11, 15, 25, 24, 13, 23, 32, 15, 22, 40, 40, 16, 16, 26].map((wch) => ({ wch }));
  applyTable(utils, ledger, 0, movements.length, [11, 12, 13], 14);
  utils.book_append_sheet(book, ledger, 'Transactions');
  return book;
}

export async function downloadPassbookExcel(passbook: StudentPassbook) {
  const { writeFile } = await getXlsx();
  writeFile(await createPassbookWorkbook(passbook), `Fee-Passbook-${passbook.student.rollNumber.replace(/[^\w-]/g, '-')}.xlsx`);
}

export async function downloadPassbookReportExcel(passbooks: StudentPassbook[], scope: PassbookReportScope) {
  const { writeFile } = await getXlsx();
  writeFile(await createPassbookReportWorkbook(passbooks, scope), `Fee-Passbooks-${scope === 'ALL' ? 'All-Enabled-Semesters' : `Semester-${scope}`}.xlsx`);
}

export async function createPassbookOutstandingWorkbook(
  rows: PassbookOutstandingRow[], scope: PassbookReportScope, account: FeeAccount | 'ALL',
): Promise<WorkBook> {
  const { utils } = await getXlsx();
  const accountLabel = account === 'ALL' ? 'All fee accounts' : FEE_ACCOUNT_LABELS[account];
  const semesterLabel = scope === 'ALL' ? 'All enabled semesters' : `Semester ${scope}`;
  const totalDue = rows.reduce((sum, row) => sum + row.duePaise, 0) / 100;
  const sheet = createOfficialWorksheet(utils, [
    ['Outstanding Fee Dues', accountLabel, semesterLabel, formatDateDMY(getISTDateKey(new Date().toISOString()))],
    ['Total outstanding (INR)', totalDue, 'Positive balances only. Cleared and advance balances are excluded.'],
    ['Semester', 'Reg No.', 'Roll No.', 'Student', 'Fee Account', 'Due (INR)'],
    ...rows.map(({ student, account: feeAccount, duePaise }) => [
      student.semester, student.registrationNumber ?? '', student.rollNumber, student.name,
      FEE_ACCOUNT_LABELS[feeAccount], duePaise / 100,
    ]),
  ], 2);
  sheet['!cols'] = [12, 18, 16, 30, 26, 18].map((wch) => ({ wch }));
  applyTable(utils, sheet, 2, rows.length, [5], 6);
  const book = utils.book_new();
  utils.book_append_sheet(book, sheet, 'Outstanding Dues');
  return book;
}

export async function downloadPassbookOutstandingExcel(
  rows: PassbookOutstandingRow[], scope: PassbookReportScope, account: FeeAccount | 'ALL',
) {
  const { writeFile } = await getXlsx();
  const accountLabel = account === 'ALL' ? 'All-Accounts' : FEE_ACCOUNT_LABELS[account].replace(/\s+/g, '-');
  const semesterLabel = scope === 'ALL' ? 'All-Enabled-Semesters' : `Semester-${scope}`;
  writeFile(await createPassbookOutstandingWorkbook(rows, scope, account), `Outstanding-Fees-${semesterLabel}-${accountLabel}.xlsx`);
}

export async function createPassbookNoDuesWorkbook(
  passbooks: StudentPassbook[], scope: PassbookReportScope, account: FeeAccount | 'ALL',
): Promise<WorkBook> {
  const { utils } = await getXlsx();
  const selectedAccounts = account === 'ALL' ? FEE_ACCOUNTS : [account];
  const accountLabel = account === 'ALL' ? 'All three accounts' : FEE_ACCOUNT_LABELS[account];
  const semesterLabel = scope === 'ALL' ? 'All enabled semesters' : `Semester ${scope}`;
  const accountStatus = (entries: PassbookEntry[], selected: FeeAccount) => {
    const balance = passbookBalance(entries, selected);
    return balance < 0 ? `Advance INR ${(Math.abs(balance) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : 'Cleared';
  };
  const headers = ['Semester', 'Reg No.', 'Roll No.', 'Student', ...selectedAccounts.map((value) => FEE_ACCOUNT_LABELS[value])];
  const sheet = createOfficialWorksheet(utils, [
    ['Students With No Dues', accountLabel, semesterLabel, formatDateDMY(getISTDateKey(new Date().toISOString()))],
    [`${passbooks.length} students with no positive balance due in the selected account(s).`],
    headers,
    ...passbooks.map(({ student, entries }) => [student.semester, student.registrationNumber ?? '', student.rollNumber,
      student.name, ...selectedAccounts.map((selected) => accountStatus(entries, selected))]),
  ], 2);
  sheet['!cols'] = [12, 18, 16, 30, ...selectedAccounts.map(() => 26)].map((wch) => ({ wch }));
  applyTable(utils, sheet, 2, passbooks.length, [], headers.length);
  const book = utils.book_new();
  utils.book_append_sheet(book, sheet, 'No Dues');
  return book;
}

export async function downloadPassbookNoDuesExcel(
  passbooks: StudentPassbook[], scope: PassbookReportScope, account: FeeAccount | 'ALL',
) {
  const { writeFile } = await getXlsx();
  const accountLabel = account === 'ALL' ? 'All-Accounts' : FEE_ACCOUNT_LABELS[account].replace(/\s+/g, '-');
  const semesterLabel = scope === 'ALL' ? 'All-Enabled-Semesters' : `Semester-${scope}`;
  writeFile(await createPassbookNoDuesWorkbook(passbooks, scope, account), `No-Dues-Students-${semesterLabel}-${accountLabel}.xlsx`);
}
