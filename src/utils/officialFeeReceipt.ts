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
  // A light diagonal mark distinguishes the college-issued PDF when printed or copied.
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(34);
  doc.setTextColor(232, 238, 238);
  doc.text('OFFICIAL RECEIPT', 105, 166, { align: 'center', angle: -32 });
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
  if (trustworkMark) {
    try { doc.addImage(trustworkMark, 'PNG', margin + width - 27, 18, 27, 8.2); } catch { /* optional branding */ }
  }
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

export async function downloadOfficialReceiptWithProof(id: string) {
  const payment = await api.getOfficialFeeReceipt(id);
  const receiptDoc = await createOfficialFeeReceiptPdf(payment);
  const proof = await api.getFeeReceiptProof(id);
  const [{ PDFDocument, StandardFonts, rgb, degrees }, receiptBytes] = await Promise.all([
    import('pdf-lib'), Promise.resolve(receiptDoc.output('arraybuffer')),
  ]);
  const combined = await PDFDocument.load(receiptBytes);
  const bold = await combined.embedFont(StandardFonts.HelveticaBold);
  const issuedDate = formatDateDMY(getISTDateKey(payment.receipt.issuedAt ?? payment.receipt.receivedDate ?? ''));
  const stamp = `STUDENT SUBMITTED PROOF · VERIFIED BY COLLEGE · ${issuedDate} · RECEIPT #${payment.receipt.officialReceiptNumber}`;

  if (proof.type === 'application/pdf' || payment.receipt.receiptType === 'PDF') {
    const proofPdf = await PDFDocument.load(await proof.arrayBuffer());
    const pages = await combined.copyPages(proofPdf, proofPdf.getPageIndices());
    for (const page of pages) {
      combined.addPage(page);
      const { width, height } = page.getSize();
      page.drawText(stamp, { x: 28, y: height - 28, size: 8, font: bold, color: rgb(0.55, 0.12, 0.16),
        maxWidth: width - 56 });
      page.drawText('VERIFIED', { x: width - 122, y: height * 0.48, size: 22, font: bold,
        color: rgb(0.7, 0.12, 0.16), opacity: 0.22, rotate: degrees(-28) });
    }
  } else {
    const bitmap = await createImageBitmap(proof);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not prepare the uploaded proof for PDF.');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const jpeg = await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) =>
      blob ? resolve(blob) : reject(new Error('Could not prepare the uploaded proof for PDF.')), 'image/jpeg', 0.92));
    const image = await combined.embedJpg(await jpeg.arrayBuffer());
    const page = combined.addPage([595.28, 841.89]);
    page.drawText(stamp, { x: 30, y: 810, size: 9, font: bold, color: rgb(0.55, 0.12, 0.16), maxWidth: 535 });
    const scale = Math.min(535 / image.width, 740 / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    page.drawImage(image, { x: (595.28 - width) / 2, y: 35 + (740 - height) / 2, width, height });
    page.drawText('VERIFIED', { x: 190, y: 410, size: 32, font: bold, color: rgb(0.7, 0.12, 0.16),
      opacity: 0.2, rotate: degrees(-28) });
  }

  const saved = await combined.save();
  const blob = new Blob([saved.buffer.slice(saved.byteOffset, saved.byteOffset + saved.byteLength) as ArrayBuffer],
    { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `Fee-Receipt-${payment.receipt.officialReceiptNumber}-with-proof.pdf`;
  link.click();
  URL.revokeObjectURL(url);
}
