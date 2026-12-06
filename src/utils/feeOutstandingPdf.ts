import { FEE_ACCOUNT_COLOURS, FEE_ACCOUNT_LABELS, type FeeAccount, type PassbookOutstandingRow, type PassbookReportScope } from '../../shared/feePassbook';
import { formatDateDMY, getISTDateKey } from './date';
import { addTrustworkFooters, COLLEGE_NAME, loadPdfImage, loadTrustworkMark } from './pdfBranding';

export async function createPassbookOutstandingPdf(
  rows: PassbookOutstandingRow[], scope: PassbookReportScope, account: FeeAccount | 'ALL',
) {
  const [{ jsPDF }, mark, crest] = await Promise.all([
    import('jspdf'), loadTrustworkMark(), loadPdfImage('/images/college-logo.jpg'),
  ]);
  const doc = new jsPDF({ orientation: 'landscape', format: 'a4', compress: true });
  const margin = 14;
  const right = 283;
  const bottom = 182;
  const ink = '#0f172a';
  const muted = '#475569';
  const teal = '#115e59';
  const accountLabel = account === 'ALL' ? 'All fee accounts' : FEE_ACCOUNT_LABELS[account];
  const semesterLabel = scope === 'ALL' ? 'All enabled semesters' : `Semester ${scope}`;
  const totalDue = rows.reduce((sum, row) => sum + row.duePaise, 0) / 100;
  const text = (value: string, x: number, y: number, size = 9, colour = ink, bold = false, align: 'left' | 'right' = 'left') => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(colour);
    doc.text(value, x, y, { align });
  };

  function header(continued: boolean) {
    let collegeX = margin;
    if (crest) {
      try { doc.addImage(crest, 'JPEG', margin, 6, 12, 12); collegeX += 16; } catch { /* optional college logo */ }
    }
    text(COLLEGE_NAME.toUpperCase(), collegeX, 14, 9, teal, true);
    text(formatDateDMY(getISTDateKey(new Date().toISOString())), right, 14, 9, muted, false, 'right');
    text('Outstanding Fee Dues', margin, 25, 17, ink, true);
    text(`${semesterLabel} · ${accountLabel}${continued ? ' · Continued' : ''}`, margin, 32, 10, muted);
    text(`Total outstanding: INR ${totalDue.toLocaleString('en-IN', { maximumFractionDigits: 2 })} · Positive balances only.`, margin, 38, 8, muted);
    doc.setFillColor(teal);
    doc.rect(margin, 42, right - margin, 9, 'F');
    text('Semester', 18, 48, 8.5, '#ffffff', true);
    text('Reg No.', 43, 48, 8.5, '#ffffff', true);
    text('Roll No.', 80, 48, 8.5, '#ffffff', true);
    text('Student', 115, 48, 8.5, '#ffffff', true);
    text('Fee Account', 213, 48, 8.5, '#ffffff', true);
    text('Due (INR)', right, 48, 8.5, '#ffffff', true, 'right');
    return 51;
  }

  let y = header(false);
  if (!rows.length) text('No students have an outstanding balance for these filters.', margin, y + 9, 10, muted);
  let index = 0;
  for (const row of rows) {
    const nameLines = doc.splitTextToSize(row.student.name, 82) as string[];
    const regLines = doc.splitTextToSize(row.student.registrationNumber || '—', 32) as string[];
    const rollLines = doc.splitTextToSize(row.student.rollNumber || '—', 30) as string[];
    const height = Math.max(9, Math.max(nameLines.length, regLines.length, rollLines.length) * 4 + 3);
    if (y + height > bottom) {
      doc.addPage();
      y = header(true);
    }
    if (index % 2 === 0) {
      doc.setFillColor('#f0fdfa');
      doc.rect(margin, y, right - margin, height, 'F');
    }
    doc.setDrawColor('#e2e8f0');
    doc.setLineWidth(0.2);
    doc.line(margin, y + height, right, y + height);
    nameLines.forEach((line, i) => text(line, 115, y + 5 + i * 4, 9, ink, true));
    regLines.forEach((line, i) => text(line, 43, y + 5 + i * 4, 8.5, muted));
    rollLines.forEach((line, i) => text(line, 80, y + 5 + i * 4, 8.5, muted));
    text(String(row.student.semester), 18, y + 5, 8.5, muted);
    text(FEE_ACCOUNT_LABELS[row.account], 213, y + 5, 8.5, FEE_ACCOUNT_COLOURS[row.account].accent, true);
    text((row.duePaise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 }), right, y + 5, 9, '#9f1239', true, 'right');
    y += height;
    index++;
  }
  addTrustworkFooters(doc, mark, margin, [`${rows.length} outstanding student-account balance${rows.length === 1 ? '' : 's'}.`]);
  return doc;
}

export async function downloadPassbookOutstandingPdf(
  rows: PassbookOutstandingRow[], scope: PassbookReportScope, account: FeeAccount | 'ALL',
) {
  const pdf = await createPassbookOutstandingPdf(rows, scope, account);
  const accountLabel = account === 'ALL' ? 'All-Accounts' : FEE_ACCOUNT_LABELS[account].replace(/\s+/g, '-');
  const semesterLabel = scope === 'ALL' ? 'All-Enabled-Semesters' : `Semester-${scope}`;
  pdf.save(`Outstanding-Fees-${semesterLabel}-${accountLabel}.pdf`);
}
