import type { AdminStudentFeeBalanceRow } from '../types';
import { formatMonthYYYYMM } from './date';

type Balance = AdminStudentFeeBalanceRow;
type ExportRow = { college: Balance; hostel?: Balance };
type Cell = string | number | null;
type Column = { label: string; value: (row: ExportRow) => Cell };

const collegeAmounts: Column[] = [
  { label: 'College Expected (Annual)', value: ({ college }) => college.totalFee },
  { label: 'College Received', value: ({ college }) => college.paidTotal },
  { label: 'College Pending Balance', value: ({ college }) => college.balanceAmount },
];
const collegeReceiptCount: Column = {
  label: 'College Receipts Awaiting Verification', value: ({ college }) => college.pendingReceiptCount,
};

const components = [
  { key: 'FOOD', label: 'Food' },
  { key: 'ACCOMMODATION', label: 'Accommodation' },
] as const;

function hostelAmounts(includeMissingRates: boolean): Column[] {
  return components.flatMap(({ key, label }) => [
    { label: `${label} Expected (Month)`, value: ({ hostel }: ExportRow) => hostel?.hostelComponentBalances?.[key].expected ?? null },
    { label: `${label} Received (Month)`, value: ({ hostel }: ExportRow) => hostel?.hostelComponentBalances?.[key].received ?? null },
    { label: `${label} Pending`, value: ({ hostel }: ExportRow) => hostel?.hostelComponentBalances?.[key].pending ?? null },
    ...(includeMissingRates ? [{
      label: `Students Without ${label} Rate`, value: ({ hostel }: ExportRow) => Number(hostel?.hostelRates?.[key] == null),
    }] : []),
  ]);
}

const hostelTotals: Column[] = [
  {
    label: 'Hostel Received Without Component',
    value: ({ hostel }) => {
      if (!hostel) return null;
      const allocated = components.reduce((sum, { key }) => sum + (hostel.hostelComponentBalances?.[key].received ?? 0), 0);
      return Math.round((hostel.paidTotal - allocated) * 100) / 100;
    },
  },
  { label: 'Hostel Total Received (Month)', value: ({ hostel }) => hostel?.paidTotal ?? null },
  { label: 'Hostel Receipts Awaiting Verification', value: ({ hostel }) => hostel?.pendingReceiptCount ?? null },
];

export async function downloadFeeBalancesExcel(
  collegeBalances: Balance[],
  semesters: number[],
  hostelPeriod?: { balances: Balance[]; month: string }
) {
  if (semesters.length === 0) throw new Error('No active semesters to export.');

  const XLSX = await import('xlsx');
  const workbook = XLSX.utils.book_new();
  const hostelByStudent = new Map(hostelPeriod?.balances.map((row) => [row.studentId, row]));
  const rowsBySemester = new Map<number, ExportRow[]>(semesters.map((semester) => [semester, []]));
  for (const college of collegeBalances) {
    rowsBySemester.get(college.semester)?.push({ college, hostel: hostelByStudent.get(college.studentId) });
  }

  const summaryColumns: Column[] = [
    { label: 'Students', value: () => 1 },
    ...collegeAmounts,
    { label: 'Students Without College Fee', value: ({ college }) => Number(college.totalFee === null) },
    collegeReceiptCount,
    ...(hostelPeriod ? [...hostelAmounts(true), ...hostelTotals] : []),
  ];
  const detailColumns: Column[] = [
    { label: 'Roll Number', value: ({ college }) => college.rollNumber },
    { label: 'Student Name', value: ({ college }) => college.name },
    { label: 'Year', value: ({ college }) => college.year },
    { label: 'Semester', value: ({ college }) => college.semester },
    ...collegeAmounts,
    collegeReceiptCount,
    { label: 'College Verified Receipts', value: ({ college }) => college.receivedReceiptCount },
    ...(hostelPeriod ? [
      ...hostelAmounts(false), ...hostelTotals,
      { label: 'Hostel Verified Receipts', value: ({ hostel }: ExportRow) => hostel?.receivedReceiptCount ?? null },
    ] : []),
    {
      label: 'Latest Received Date',
      value: ({ college, hostel }) =>
        [college.latestReceivedDate, hostel?.latestReceivedDate].filter(Boolean).sort().at(-1) ?? null,
    },
  ];

  function sum(rows: ExportRow[]) {
    return summaryColumns.map(({ value }) => rows.reduce((total, row) => {
      const amount = value(row);
      return total + (typeof amount === 'number' ? Math.round(amount * 100) : 0);
    }, 0) / 100);
  }

  function appendSheet(name: string, header: string[], rows: Cell[][], intro: Cell[][] = []) {
    const sheet = XLSX.utils.aoa_to_sheet([...intro, header, ...rows]);
    sheet['!cols'] = header.map((label) => ({ wch: Math.max(label.length + 2, 16) }));
    XLSX.utils.book_append_sheet(workbook, sheet, name);
  }

  const semesterGroups = [...rowsBySemester.entries()];
  appendSheet('Summary', ['Semester', ...summaryColumns.map(({ label }) => label)], [
    ...semesterGroups.map(([semester, rows]) => [semester, ...sum(rows)]),
    ['TOTAL', ...sum(semesterGroups.flatMap(([, rows]) => rows))],
  ], hostelPeriod ? [['Hostel month', formatMonthYYYYMM(hostelPeriod.month)], []] : []);

  for (const [semester, rows] of semesterGroups) {
    appendSheet(`Semester ${semester}`, detailColumns.map(({ label }) => label),
      rows.map((row) => detailColumns.map(({ value }) => value(row))));
  }

  const semesterSlug = semesters.length === 1 ? `semester-${semesters[0]}` : 'active-semesters';
  const periodSlug = hostelPeriod ? `-${hostelPeriod.month}` : '-college-only';
  XLSX.writeFile(workbook, `fee-summary-${semesterSlug}${periodSlug}.xlsx`, { bookType: 'xlsx' });
}
