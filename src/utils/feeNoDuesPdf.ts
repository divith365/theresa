import { FEE_ACCOUNTS, FEE_ACCOUNT_LABELS, passbookBalance, type FeeAccount, type PassbookReportScope, type StudentPassbook } from '../../shared/feePassbook';
import { formatDateDMY, getISTDateKey } from './date';
import { addTrustworkFooters, COLLEGE_NAME, loadPdfImage, loadTrustworkMark } from './pdfBranding';

export async function createPassbookNoDuesPdf(
  passbooks: StudentPassbook[], scope: PassbookReportScope, account: FeeAccount | 'ALL',
) {
  const [{ jsPDF }, mark, crest] = await Promise.all([
    import('jspdf'), loadTrustworkMark(), loadPdfImage('/images/college-logo.jpg'),
  ]);
  const doc = new jsPDF({ orientation: 'landscape', format: 'a4', compress: true });
  const margin = 14;
  const right = 283;
  const bottom = 181;
  const muted = '#475569';
  const ink = '#0f172a';
  const accounts = account === 'ALL' ? FEE_ACCOUNTS : [account];
  const accountLabel = account === 'ALL' ? 'All three accounts' : FEE_ACCOUNT_LABELS[account];
  const semesterLabel = scope === 'ALL' ? 'All enabled semesters' : `Semester ${scope}`;
  const text = (value: string, x: number, y: number, size = 9, colour = ink, bold = false, align: 'left' | 'right' = 'left') => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(colour);
    doc.text(value, x, y, { align });
  };
  const statusFor = (entries: StudentPassbook['entries'], selected: FeeAccount) => {
    const balance = passbookBalance(entries, selected);
    return balance < 0
      ? `${FEE_ACCOUNT_LABELS[selected]}: Advance INR ${(Math.abs(balance) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
      : `${FEE_ACCOUNT_LABELS[selected]}: Cleared`;
  };

  function header(continued: boolean) {
    let collegeX = margin;
    if (crest) {
      try { doc.addImage(crest, 'JPEG', margin, 6, 12, 12); collegeX += 16; } catch { /* optional college logo */ }
    }
    text(COLLEGE_NAME.toUpperCase(), collegeX, 14, 9, '#115e59', true);
    text(formatDateDMY(getISTDateKey(new Date().toISOString())), right, 14, 9, muted, false, 'right');
    text('Students With No Dues', margin, 25, 17, ink, true);
    text(`${semesterLabel} - ${accountLabel}${continued ? ' - Continued' : ''}`, margin, 32, 10, muted);
    text(`${passbooks.length} students with no positive balance due in the selected account(s).`, margin, 38, 8, muted);
    doc.setFillColor('#115e59');
    doc.rect(margin, 42, right - margin, 9, 'F');
    text('Semester', 17, 48, 8, '#ffffff', true);
    text('Reg No.', 34, 48, 8, '#ffffff', true);
    text('Roll No.', 67, 48, 8, '#ffffff', true);
    text('Student', 98, 48, 8, '#ffffff', true);
    text('Account balances', 165, 48, 8, '#ffffff', true);
    return 51;
  }

  let y = header(false);
  let index = 0;
  for (const { student, entries } of passbooks) {
    const nameLines = doc.splitTextToSize(student.name, 63) as string[];
    const statusLines = accounts.map((selected) => statusFor(entries, selected));
    const wrappedStatus = statusLines.flatMap((line) => doc.splitTextToSize(line, 112) as string[]);
    const height = Math.max(10, Math.max(nameLines.length, wrappedStatus.length) * 4 + 4);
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
    text(String(student.semester), 17, y + 6, 8.5, muted);
    text(student.registrationNumber || '-', 34, y + 6, 8.5, muted);
    text(student.rollNumber || '-', 67, y + 6, 8.5, muted);
    nameLines.forEach((line, lineIndex) => text(line, 98, y + 6 + lineIndex * 4, 8.7, ink, true));
    wrappedStatus.forEach((line, lineIndex) => text(line, 165, y + 6 + lineIndex * 4, 8, '#166534'));
    y += height;
    index++;
  }
  if (!passbooks.length) text('No students match the selected semester and account filters.', margin, y + 9, 10, muted);
  addTrustworkFooters(doc, mark, margin, [`${passbooks.length} students with no amount due in ${accountLabel}.`]);
  return doc;
}

export async function downloadPassbookNoDuesPdf(
  passbooks: StudentPassbook[], scope: PassbookReportScope, account: FeeAccount | 'ALL',
) {
  const pdf = await createPassbookNoDuesPdf(passbooks, scope, account);
  const accountLabel = account === 'ALL' ? 'All-Accounts' : FEE_ACCOUNT_LABELS[account].replace(/\s+/g, '-');
  const semesterLabel = scope === 'ALL' ? 'All-Enabled-Semesters' : `Semester-${scope}`;
  pdf.save(`No-Dues-Students-${semesterLabel}-${accountLabel}.pdf`);
}
