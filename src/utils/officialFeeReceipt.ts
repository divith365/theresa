import { HOSTEL_LABELS } from '../../shared/hostelFees';
import { FEE_ACCOUNTS, FEE_ACCOUNT_LABELS, passbookBalance } from '../../shared/feePassbook';
import { api } from '../api/client';
import { formatDateDMY, formatMonthYYYYMM, getISTDateKey } from './date';
import { addTrustworkFooters, COLLEGE_NAME, getPdfGenerationLabel, loadPdfImage, loadTrustworkMark } from './pdfBranding';

export async function createOfficialFeeReceiptPdf({ receipt, student, entries }: Awaited<ReturnType<typeof api.getOfficialFeeReceipt>>) {
  if (receipt.status !== 'RECEIVED' || !receipt.officialReceiptNumber || !receipt.receivedDate) {
    throw new Error('This payment has no official receipt.');
  }
  const [{ jsPDF }, crest, trustworkMark] = await Promise.all([
    import('jspdf'), loadPdfImage('/images/college-logo.jpg'), loadTrustworkMark(),
  ]);
  const doc = new jsPDF();
  const margin = 20;
  const width = 170;
  const money = (amount: number) => `INR ${Math.abs(amount).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  // A light diagonal mark distinguishes the college-issued PDF when printed or copied.
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(34);
  doc.setTextColor(232, 238, 238);
  doc.text('OFFICIAL RECEIPT', 105, 155, { align: 'center', angle: -32 });
  // Reset after the watermark so all receipt content stays high contrast.
  doc.setTextColor(15, 23, 42);
  try {
    if (crest) doc.addImage(crest, 'JPEG', margin, 10, 17, 17);
  } catch {
    // The receipt remains downloadable if the optional logo is unavailable.
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(COLLEGE_NAME, margin + 21, 17);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text('BSc Nursing', margin + 21, 24);
  if (trustworkMark) {
    try { doc.addImage(trustworkMark, 'PNG', margin + width - 27, 10, 27, 8.2); } catch { /* optional branding */ }
  }
  doc.setDrawColor(15, 118, 110);
  doc.line(margin, 34, margin + width, 34);
  doc.setFontSize(15);
  doc.setFont('helvetica', 'bold');
  doc.text('OFFICIAL FEE RECEIPT', margin, 44);
  doc.setFontSize(10);
  doc.text(`Receipt No. ${receipt.officialReceiptNumber}`, margin + width, 44, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.text(`Student: ${student.name}`, margin, 55, { maxWidth: 114 });
  doc.text(`Roll No. ${student.rollNumber}`, margin, 63);
  if (student.semesterAtSubmission != null) doc.text(`Semester ${student.semesterAtSubmission}`, margin, 70);
  doc.text(`Payment received: ${formatDateDMY(receipt.receivedDate)}`, margin + width, 55, { align: 'right' });
  if (receipt.issuedAt) doc.text(`Issued: ${formatDateDMY(getISTDateKey(receipt.issuedAt))}`, margin + width, 63, { align: 'right' });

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
  doc.rect(margin, 78, width, 8, 'F');
  doc.setFont('helvetica', 'bold');
  doc.text('Fee', margin + 4, 83.5);
  if (rows.some((row) => row.months)) doc.text('Period covered', margin + 64, 83.5);
  doc.text('Amount received', margin + width - 4, 83.5, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  let y = 94;
  for (const row of rows) {
    doc.text(row.name, margin + 4, y);
    doc.text(row.months, margin + 64, y);
    doc.text(money(row.amount), margin + width - 4, y, { align: 'right' });
    y += 8;
  }
  doc.line(margin, y - 3, margin + width, y - 3);
  doc.setFont('helvetica', 'bold');
  doc.text(`Total received: ${money(receipt.receivedAmount ?? 0)}`, margin + width - 4, y + 3, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.text('Verified and issued by the college through the student portal.', margin, y + 15);
  const balanceTop = y + 23;
  doc.setFillColor(239, 246, 255);
  doc.roundedRect(margin, balanceTop, width, 8, 1.5, 1.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(30, 64, 175);
  doc.text('ACCOUNT BALANCES AS OF TODAY', margin + 4, balanceTop + 5.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  let balanceY = balanceTop + 14;
  for (const account of FEE_ACCOUNTS) {
    const balance = passbookBalance(entries, account);
    const status = balance > 0 ? `Due: ${money(balance / 100)}`
      : balance < 0 ? `Advance: ${money(balance / 100)}` : 'Cleared';
    doc.setTextColor(15, 23, 42);
    doc.text(FEE_ACCOUNT_LABELS[account], margin + 4, balanceY);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(balance > 0 ? 159 : balance < 0 ? 22 : 71, balance > 0 ? 18 : balance < 0 ? 101 : 85,
      balance > 0 ? 57 : balance < 0 ? 52 : 105);
    doc.text(status, margin + width - 4, balanceY, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    balanceY += 6;
  }
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`Statement date: ${formatDateDMY(getISTDateKey(new Date().toISOString()))}`, margin + 4, balanceY + 1);
  addTrustworkFooters(doc, trustworkMark, margin, [`Account balances shown as of ${formatDateDMY(getISTDateKey(new Date().toISOString()))}.`]);
  return doc;
}

export async function downloadOfficialFeeReceipt(id: string) {
  const payment = await api.getOfficialFeeReceipt(id);
  const doc = await createOfficialFeeReceiptPdf(payment);
  doc.save(`Fee-Receipt-${payment.receipt.officialReceiptNumber}.pdf`);
  await api.logPdfDownload({ document: 'OFFICIAL_RECEIPT', studentId: payment.receipt.studentId }).catch(() => undefined);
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
  const verifiedDate = formatDateDMY(getISTDateKey(payment.receipt.reviewedAt ?? payment.receipt.issuedAt ?? payment.receipt.receivedDate ?? ''));
  const submittedDate = formatDateDMY(getISTDateKey(payment.receipt.createdAt));
  const feeKinds = payment.receipt.hostelAllocations?.length
    ? [...new Set(payment.receipt.hostelAllocations.map((item) => HOSTEL_LABELS[item.component]))]
    : [FEE_ACCOUNT_LABELS[payment.receipt.account ?? (payment.receipt.feeType === 'COLLEGE' ? 'COLLEGE' : 'ACCOMMODATION')]];
  const proofLines = [
    `STUDENT SUBMITTED BY ${payment.student.name.toUpperCase()} ON ${submittedDate}`,
    `VERIFIED BY COLLEGE ON ${verifiedDate}`,
    `FEE ACCOUNT: ${feeKinds.join(' + ')} | RECEIPT #${payment.receipt.officialReceiptNumber}`,
  ];
  const drawProofMark = (page: import('pdf-lib').PDFPage) => {
    const { width, height } = page.getSize();
    page.drawRectangle({ x: 18, y: height - 59, width: width - 36, height: 48,
      color: rgb(1, 1, 1), opacity: 0.9, borderColor: rgb(0.55, 0.12, 0.16), borderWidth: 0.8 });
    proofLines.forEach((line, index) => page.drawText(line, {
      x: 26, y: height - 25 - index * 12, size: index === 0 ? 8 : 8.2, font: bold,
      color: rgb(0.38, 0.08, 0.12), maxWidth: width - 125,
    }));
    page.drawRectangle({ x: width - 86, y: height - 51, width: 58, height: 27,
      borderColor: rgb(0.62, 0.12, 0.16), borderWidth: 1.2 });
    page.drawText('VERIFIED', { x: width - 80, y: height - 35, size: 8.5, font: bold, color: rgb(0.62, 0.12, 0.16) });
    page.drawText(verifiedDate, { x: width - 80, y: height - 45, size: 6.5, font: bold, color: rgb(0.38, 0.08, 0.12) });
    page.drawText('COLLEGE VERIFIED COPY', { x: width * 0.19, y: height * 0.48, size: 20, font: bold,
      color: rgb(0.7, 0.12, 0.16), opacity: 0.16, rotate: degrees(-28) });
    page.drawText(getPdfGenerationLabel(), { x: 18, y: 18, size: 5.5, font: bold,
      color: rgb(0.38, 0.42, 0.48), maxWidth: width - 36 });
  };

  if (proof.type === 'application/pdf' || payment.receipt.receiptType === 'PDF') {
    const proofPdf = await PDFDocument.load(await proof.arrayBuffer());
    const pages = await combined.copyPages(proofPdf, proofPdf.getPageIndices());
    for (const page of pages) {
      combined.addPage(page);
      drawProofMark(page);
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
    drawProofMark(page);
    const scale = Math.min(535 / image.width, 690 / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    page.drawImage(image, { x: (595.28 - width) / 2, y: 35 + (690 - height) / 2, width, height });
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
  await api.logPdfDownload({ document: 'RECEIPT_WITH_PROOF', studentId: payment.receipt.studentId }).catch(() => undefined);
}
