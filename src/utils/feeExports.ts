import type { AdminStudentFeeBalanceRow } from '../types';
import { formatMonthYYYYMM } from './date';

type Balance = AdminStudentFeeBalanceRow;
type ExportRow = { college: Balance; hostel?: Balance };
type Cell = string | number | null;
type Column = { label: string; value: (row: ExportRow) => Cell };

function formatExcelDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : value;
}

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
  hostelPeriods?: Array<{ balances: Balance[]; month: string }>,
  hostelMonthlyTabs = false,
) {
  if (semesters.length === 0) throw new Error('No active semesters to export.');

  const XLSX = await import('xlsx');
  const workbook = XLSX.utils.book_new();
  const hostelPeriod = !hostelMonthlyTabs ? hostelPeriods?.[0] : undefined;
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
        formatExcelDate([college.latestReceivedDate, hostel?.latestReceivedDate].filter(Boolean).sort().at(-1)),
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

  const semesterSlug = semesters.length === 1 ? `Semester-${semesters[0]}` : 'All-Semesters';
  if (hostelMonthlyTabs && hostelPeriods?.length) {
    const summaryHeader = ['Month', 'Semester', 'Students', 'Accommodation Expected', 'Accommodation Received', 'Accommodation Pending',
      'Food Expected', 'Food Received', 'Food Pending', 'Hostel Total Received', 'Receipts Awaiting Verification'];
    const summaryRows: Cell[][] = [];
    const detailHeader = ['Roll Number', 'Student Name', 'Year', 'Semester',
      'Accommodation Expected', 'Accommodation Received', 'Accommodation Pending',
      'Food Expected', 'Food Received', 'Food Pending', 'Hostel Total Received', 'Receipts Awaiting Verification'];
    for (const period of hostelPeriods) {
      const hostelMap = new Map(period.balances.map((row) => [row.studentId, row]));
      const monthRows = collegeBalances.map((college) => ({ college, hostel: hostelMap.get(college.studentId) }));
      const detailRows = monthRows.map(({ college, hostel }) => [
        college.rollNumber, college.name, college.year, college.semester,
        hostel?.hostelComponentBalances?.ACCOMMODATION.expected ?? null,
        hostel?.hostelComponentBalances?.ACCOMMODATION.received ?? null,
        hostel?.hostelComponentBalances?.ACCOMMODATION.pending ?? null,
        hostel?.hostelComponentBalances?.FOOD.expected ?? null,
        hostel?.hostelComponentBalances?.FOOD.received ?? null,
        hostel?.hostelComponentBalances?.FOOD.pending ?? null,
        hostel?.paidTotal ?? null,
        hostel?.pendingReceiptCount ?? null,
      ] as Cell[]);
      appendSheet(formatMonthYYYYMM(period.month).replace(/[^A-Za-z0-9]/g, '-').slice(0, 31), detailHeader, detailRows,
        [['Hostel Fee Month', formatMonthYYYYMM(period.month)], []]);
      for (const semester of semesters) {
        const rows = monthRows.filter(({ college }) => college.semester === semester);
        const totals = (selector: (row: ExportRow) => Cell) => rows.reduce((total, row) => total + (typeof selector(row) === 'number' ? selector(row) as number : 0), 0);
        summaryRows.push([formatMonthYYYYMM(period.month), semester, rows.length,
          totals(({ hostel }) => hostel?.hostelComponentBalances?.ACCOMMODATION.expected ?? null),
          totals(({ hostel }) => hostel?.hostelComponentBalances?.ACCOMMODATION.received ?? null),
          totals(({ hostel }) => hostel?.hostelComponentBalances?.ACCOMMODATION.pending ?? null),
          totals(({ hostel }) => hostel?.hostelComponentBalances?.FOOD.expected ?? null),
          totals(({ hostel }) => hostel?.hostelComponentBalances?.FOOD.received ?? null),
          totals(({ hostel }) => hostel?.hostelComponentBalances?.FOOD.pending ?? null),
          totals(({ hostel }) => hostel?.paidTotal ?? null),
          totals(({ hostel }) => hostel?.pendingReceiptCount ?? null),
        ]);
      }
      const total = (selector: (row: ExportRow) => Cell) => monthRows.reduce((sum, row) => sum + (typeof selector(row) === 'number' ? selector(row) as number : 0), 0);
      summaryRows.push([formatMonthYYYYMM(period.month), 'ALL', monthRows.length,
        total(({ hostel }) => hostel?.hostelComponentBalances?.ACCOMMODATION.expected ?? null),
        total(({ hostel }) => hostel?.hostelComponentBalances?.ACCOMMODATION.received ?? null),
        total(({ hostel }) => hostel?.hostelComponentBalances?.ACCOMMODATION.pending ?? null),
        total(({ hostel }) => hostel?.hostelComponentBalances?.FOOD.expected ?? null),
        total(({ hostel }) => hostel?.hostelComponentBalances?.FOOD.received ?? null),
        total(({ hostel }) => hostel?.hostelComponentBalances?.FOOD.pending ?? null),
        total(({ hostel }) => hostel?.paidTotal ?? null),
        total(({ hostel }) => hostel?.pendingReceiptCount ?? null),
      ]);
    }
    appendSheet('Hostel Summary', summaryHeader, summaryRows);
  }

  const feeSlug = hostelPeriods?.length ? 'College-and-Hostel-Fee' : 'College-Fee';
  const periodSlug = hostelMonthlyTabs && hostelPeriods?.length
    ? '-All-Months'
    : hostelPeriod ? `-${formatMonthYYYYMM(hostelPeriod.month).replace(/[^A-Za-z0-9]+/g, '-')}` : '';
  XLSX.writeFile(workbook, `${feeSlug}-${semesterSlug}${periodSlug}.xlsx`, { bookType: 'xlsx' });
}
