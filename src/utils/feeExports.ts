import type { AdminFeeFilterParams, AdminStudentFeeBalanceRow } from '../types';

function csvCell(value: string | number | null) {
  const text = typeof value === 'string' && /^[\s\uFEFF]*[=+\-@]/.test(value) ? `'${value}` : String(value ?? '');
  return `"${text.replace(/"/g, '""')}"`;
}

export function downloadFeeBalancesCsv(balances: AdminStudentFeeBalanceRow[], filters: AdminFeeFilterParams) {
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
  const csv = [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  const semester = typeof filters.semester === 'number' ? `semester-${filters.semester}` : 'all-semesters';
  link.href = url;
  link.download = `${filters.feeType.toLowerCase()}-fee-balances-${semester}${hostelMonth ? `-${hostelMonth}` : ''}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
