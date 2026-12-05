import type { AdminStudentFeeBalanceRow } from '../types';
import { formatMonthYYYYMM } from './date';

export async function downloadFeeBalancesExcel(
  collegeBalances: AdminStudentFeeBalanceRow[],
  hostelBalances: AdminStudentFeeBalanceRow[],
  semesterFilter: 'ALL' | number,
  hostelMonth: string
) {
  const XLSX = await import('xlsx');
  const workbook = XLSX.utils.book_new();
  const hostelByStudent = new Map(hostelBalances.map((row) => [row.studentId, row]));
  const semesters = semesterFilter === 'ALL' ? [1, 2, 3, 4, 5, 6, 7, 8] : [semesterFilter];
  const detailHeader = [
    'Roll Number', 'Student Name', 'Year', 'Semester',
    'College Expected (Annual)', 'College Received', 'College Pending Balance',
    'College Receipts Awaiting Verification', 'College Verified Receipts',
    'Food Expected (Month)', 'Food Received (Month)', 'Food Pending',
    'Accommodation Expected (Month)', 'Accommodation Received (Month)', 'Accommodation Pending',
    'Hostel Receipts Awaiting Verification', 'Hostel Verified Receipts', 'Latest Received Date',
  ];
  const rowsBySemester = new Map<number, Array<(string | number | null)[]>>();

  for (const college of collegeBalances) {
    const hostel = hostelByStudent.get(college.studentId);
    const food = hostel?.hostelComponentBalances?.FOOD;
    const accommodation = hostel?.hostelComponentBalances?.ACCOMMODATION;
    const rows = rowsBySemester.get(college.semester) ?? [];
    rows.push([
      college.rollNumber, college.name, college.year, college.semester,
      college.totalFee, college.paidTotal, college.balanceAmount,
      college.pendingReceiptCount, college.receivedReceiptCount,
      food?.expected ?? null, food?.received ?? null, food?.pending ?? null,
      accommodation?.expected ?? null, accommodation?.received ?? null, accommodation?.pending ?? null,
      hostel?.pendingReceiptCount ?? 0, hostel?.receivedReceiptCount ?? 0,
      [college.latestReceivedDate, hostel?.latestReceivedDate].filter(Boolean).sort().at(-1) ?? null,
    ]);
    rowsBySemester.set(college.semester, rows);
  }

  const summaryHeader = [
    'Semester', 'Students', 'College Expected (Annual)', 'College Received', 'College Pending Balance',
    'Students Without College Fee', 'College Receipts Awaiting Verification',
    'Food Expected (Month)', 'Food Received (Month)', 'Food Pending', 'Students Without Food Rate',
    'Accommodation Expected (Month)', 'Accommodation Received (Month)', 'Accommodation Pending',
    'Students Without Accommodation Rate', 'Hostel Receipts Awaiting Verification',
  ];
  const summaryRows: Array<(string | number | null)[]> = [
    ['Hostel month', formatMonthYYYYMM(hostelMonth)],
    [],
    summaryHeader,
  ];
  const totals = Array(15).fill(0) as number[];

  for (const semester of semesters) {
    const rows = rowsBySemester.get(semester) ?? [];
    const studentIds = new Set(collegeBalances.filter((row) => row.semester === semester).map((row) => row.studentId));
    const hostelRows = hostelBalances.filter((row) => studentIds.has(row.studentId));
    const values = [
      semester,
      rows.length,
      sumNullable(rows, 4), sumNullable(rows, 5), sumNullable(rows, 6),
      rows.filter((row) => row[4] === null).length,
      sumNullable(rows, 7),
      sumNullable(rows, 9), sumNullable(rows, 10), sumNullable(rows, 11),
      hostelRows.filter((row) => row.hostelRates?.FOOD == null).length,
      sumNullable(rows, 12), sumNullable(rows, 13), sumNullable(rows, 14),
      hostelRows.filter((row) => row.hostelRates?.ACCOMMODATION == null).length,
      sumNullable(rows, 15),
    ];
    summaryRows.push(values);
    values.slice(1).forEach((value, index) => { totals[index] += Number(value ?? 0); });
    const sheet = XLSX.utils.aoa_to_sheet([detailHeader, ...rows]);
    sheet['!cols'] = detailHeader.map((label) => ({ wch: Math.max(label.length + 2, 16) }));
    XLSX.utils.book_append_sheet(workbook, sheet, `Semester ${semester}`);
  }

  summaryRows.push(['TOTAL', ...totals]);
  const summarySheet = XLSX.utils.aoa_to_sheet(summaryRows);
  summarySheet['!cols'] = summaryHeader.map((label) => ({ wch: Math.max(label.length + 2, 18) }));
  XLSX.utils.book_append_sheet(workbook, summarySheet, 'Summary');
  workbook.SheetNames.unshift(workbook.SheetNames.pop()!);
  const semesterSlug = semesterFilter === 'ALL' ? 'all-semesters' : `semester-${semesterFilter}`;
  XLSX.writeFile(workbook, `fee-summary-${semesterSlug}-${hostelMonth}.xlsx`, { bookType: 'xlsx' });
}

function sumNullable(rows: Array<(string | number | null)[]>, column: number) {
  return rows.reduce((sum, row) => sum + (typeof row[column] === 'number' ? row[column] as number : 0), 0);
}
