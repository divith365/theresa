import type { AdminFeeFilterParams, AdminStudentFeeBalanceRow } from '../types';

export async function downloadFeeBalancesExcel(balances: AdminStudentFeeBalanceRow[], filters: AdminFeeFilterParams) {
  const XLSX = await import('xlsx');
  const isHostel = filters.feeType === 'HOSTEL';
  const hostelMonth = isHostel ? filters.hostelMonth : undefined;
  const header = [
    'Roll Number', 'Student Name', 'Semester',
    ...(isHostel ? ['Hostel Month', 'Monthly Accommodation Fee', 'Monthly Food Fee'] : ['Annual College Fee']),
    'Collected', 'Pending Balance', 'Payment Status', 'Receipts Awaiting Verification',
    'Verified Receipts', 'Last Received Date',
  ];
  const rows = balances.map((row) => [
    row.rollNumber, row.name, row.semester,
    ...(isHostel ? [hostelMonth ?? '', row.hostelRates?.ACCOMMODATION ?? null, row.hostelRates?.FOOD ?? null] : [row.totalFee]),
    row.paidTotal, row.balanceAmount,
    row.balanceAmount === null ? 'Balance not set' : row.balanceAmount === 0 ? 'Paid' : row.paidTotal > 0 ? 'Part paid' : 'Pending',
    row.pendingReceiptCount, row.receivedReceiptCount, row.latestReceivedDate,
  ]);
  const sheet = XLSX.utils.aoa_to_sheet([header, ...rows]);
  sheet['!cols'] = header.map((label) => ({ wch: Math.max(label.length + 2, 16) }));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, isHostel ? 'Hostel Balances' : 'College Balances');
  const semester = typeof filters.semester === 'number' ? `semester-${filters.semester}` : 'all-semesters';
  XLSX.writeFile(workbook, `${filters.feeType.toLowerCase()}-fee-balances-${semester}${hostelMonth ? `-${hostelMonth}` : ''}.xlsx`, { bookType: 'xlsx' });
}
