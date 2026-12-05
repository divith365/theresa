import { HOSTEL_LABELS } from '../../shared/hostelFees';
import { FEE_ACCOUNT_LABELS } from '../../shared/feePassbook';
import { api } from '../api/client';
import { formatDateDMY, formatMonthYYYYMM, getISTDateKey } from './date';
import { addTrustworkFooters, COLLEGE_NAME, loadPdfImage, loadTrustworkMark } from './pdfBranding';

export async function createOfficialFeeReceiptPdf({ receipt, student }: Awaited<ReturnType<typeof api.getOfficialFeeReceipt>>) {
  if (receipt.status !== 'RECEIVED' || !receipt.officialReceiptNumber || !receipt.receivedDate) {
    throw new Error('This payment has no official receipt.');
  }
  const [{ jsPDF }, crest, trustworkMark] = await Promise.all([
    import('jspdf'), loadPdfImage('/images/college-logo.jpg'), loadTrustworkMark(),
  ]);
  const doc = new jsPDF();
  const margin = 20;
  const width = 170;
  const money = (amount: number) => `INR ${amount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  try {
    if (crest) doc.addImage(crest, 'JPEG', margin, 19, 19, 19);
  } catch {
    // The receipt remains downloadable if the optional logo is unavailable.
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(COLLEGE_NAME, margin + 24, 26);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text('BSc Nursing', margin + 24, 33);
  doc.setDrawColor(15, 118, 110);
  doc.line(margin, 44, margin + width, 44);
  doc.setFontSize(15);
  doc.setFont('helvetica', 'bold');
  doc.text('OFFICIAL FEE RECEIPT', margin, 55);
  doc.setFontSize(10);
  doc.text(`Receipt No. ${receipt.officialReceiptNumber}`, margin + width, 55, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.text(`Student: ${student.name}`, margin, 68, { maxWidth: 114 });
  doc.text(`Roll No. ${student.rollNumber}`, margin, 80);
  if (student.semesterAtSubmission != null) doc.text(`Semester ${student.semesterAtSubmission}`, margin, 87);
  doc.text(`Payment received: ${formatDateDMY(receipt.receivedDate)}`, margin + width, 68, { align: 'right' });
  if (receipt.issuedAt) doc.text(`Issued: ${formatDateDMY(getISTDateKey(receipt.issuedAt))}`, margin + width, 80, { align: 'right' });

  const rows = receipt.hostelAllocations?.length
    ? receipt.hostelAllocations.map((item) => ({
      name: HOSTEL_LABELS[item.component],
      months: item.from === item.to ? formatMonthYYYYMM(item.from) : `${formatMonthYYYYMM(item.from)} - ${formatMonthYYYYMM(item.to)}`,
      amount: item.amount,
    }))
    : [{
      name: receipt.account ? FEE_ACCOUNT_LABELS[receipt.account] : receipt.feeType === 'COLLEGE' ? 'College fee' : 'Hostel fee',
      months: receipt.hostelMonth ? formatMonthYYYYMM(receipt.hostelMonth) : '',
      amount: receipt.receivedAmount ?? 0,
    }];
  doc.setFillColor(236, 253, 245);
  doc.rect(margin, 95, width, 10, 'F');
  doc.setFont('helvetica', 'bold');
  doc.text('Fee', margin + 4, 101);
  if (rows.some((row) => row.months)) doc.text('Period covered', margin + 64, 101);
  doc.text('Amount received', margin + width - 4, 101, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  let y = 113;
  for (const row of rows) {
    doc.text(row.name, margin + 4, y);
    doc.text(row.months, margin + 64, y);
    doc.text(money(row.amount), margin + width - 4, y, { align: 'right' });
    y += 10;
  }
  doc.line(margin, y - 4, margin + width, y - 4);
  doc.setFont('helvetica', 'bold');
  doc.text(`Total received: ${money(receipt.receivedAmount ?? 0)}`, margin + width - 4, y + 4, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.text('Verified and issued by the college through the student portal.', margin, y + 20);
  addTrustworkFooters(doc, trustworkMark, margin);
  return doc;
}

export async function downloadOfficialFeeReceipt(id: string) {
  const payment = await api.getOfficialFeeReceipt(id);
  const doc = await createOfficialFeeReceiptPdf(payment);
  doc.save(`Fee-Receipt-${payment.receipt.officialReceiptNumber}.pdf`);
}
