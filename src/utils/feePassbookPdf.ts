import {
  FEE_ACCOUNTS, FEE_ACCOUNT_COLOURS, FEE_ACCOUNT_LABELS, FEE_ENTRY_COLOURS,
  PASSBOOK_ENTRY_LABELS, formatPassbookPeriod, passbookBalance, passbookRows, type StudentPassbook,
} from '../../shared/feePassbook';
import { formatDateDMY, getISTDateKey } from './date';
import { addTrustworkFooters, COLLEGE_ADDRESS, COLLEGE_NAME, loadPdfImage, loadTrustworkMark } from './pdfBranding';

function money(paise: number) {
  return (Math.abs(paise) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

function balanceLabel(paise: number) {
  if (!paise) return 'Settled';
  return `${money(paise)} ${paise > 0 ? 'due' : 'advance'}`;
}

export async function createFeePassbookPdf({ student, entries }: StudentPassbook) {
  const [{ jsPDF }, crest, trustworkMark] = await Promise.all([
    import('jspdf'), loadPdfImage('/images/college-logo.jpg'), loadTrustworkMark(),
  ]);
  const doc = new jsPDF({ format: 'a4', compress: true });
  doc.setProperties({ title: 'Student Fee Passbook', author: COLLEGE_NAME });
  const margin = 14;
  const width = 182;
  const bottom = 275;
  const ink = '#0f172a';
  const muted = '#475569';
  const line = '#e2e8f0';
  const text = (value: string, x: number, y: number, size: number, colour = ink, bold = false, align: 'left' | 'right' = 'left') => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(colour);
    doc.text(value, x, y, { align });
  };
  const flowArrow = (x: number, y: number, inward: boolean, colour: string) => {
    doc.setDrawColor(colour);
    doc.setLineWidth(0.45);
    if (inward) {
      doc.line(x + 3, y - 2, x, y + 1);
      doc.line(x, y + 1, x + 1.3, y + 1);
      doc.line(x, y + 1, x, y - 0.3);
    } else {
      doc.line(x, y + 1, x + 3, y - 2);
      doc.line(x + 3, y - 2, x + 1.7, y - 2);
      doc.line(x + 3, y - 2, x + 3, y - 0.7);
    }
  };

  for (const [index, account] of FEE_ACCOUNTS.entries()) {
    if (index > 0) doc.addPage();
    const colour = FEE_ACCOUNT_COLOURS[account];
    const rows = passbookRows(entries, account);
    const closing = passbookBalance(entries, account);
    const title = FEE_ACCOUNT_LABELS[account];

    function header(continued: boolean) {
      doc.setFillColor(colour.accent);
      doc.rect(0, 0, doc.internal.pageSize.getWidth(), 6, 'F');
      let collegeX = margin;
      if (crest) {
        try {
          doc.addImage(crest, 'JPEG', margin, 10, 14, 14);
          collegeX += 18;
        } catch {
          // The college name and address remain visible without the crest.
        }
      }
      text(COLLEGE_NAME, collegeX, 16, 13, ink, true);
      text(COLLEGE_ADDRESS, collegeX, 22, 8.5, muted);
      text('STUDENT FEE PASSBOOK', margin + width, 16, 8, muted, true, 'right');
      doc.setFillColor(colour.tint);
      doc.roundedRect(margin, 29, width, 25, 2, 2, 'F');
      text(title, margin + 5, 40, 19, colour.accent, true);
      text(continued ? 'Continued' : 'Account statement', margin + 5, 48, 9, muted);
      text('CURRENT BALANCE', margin + width - 5, 38, 8, colour.accent, true, 'right');
      text(closing ? `INR ${balanceLabel(closing)}` : balanceLabel(closing), margin + width - 5, 47, 12, ink, true, 'right');
      text('STUDENT', margin, 62, 8, muted, true);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      const studentLines = doc.splitTextToSize(student.name, 103) as string[];
      for (const [i, nameLine] of studentLines.entries()) text(nameLine, margin, 68 + i * 4.5, 11, ink, true);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      const studentMeta = [
        `Reg No. ${student.registrationNumber || 'Not recorded'}`,
        `Roll No. ${student.rollNumber}`,
        `BSc Nursing | Semester ${student.semester}`,
      ].flatMap((field) => doc.splitTextToSize(field, 72) as string[]);
      for (const [i, field] of studentMeta.entries()) text(field, margin + width, 62 + i * 4.5, 9, muted, false, 'right');
      const top = Math.max(68 + studentLines.length * 4.5, 62 + studentMeta.length * 4.5) + 2;
      doc.setFillColor(colour.accent);
      doc.rect(margin, top, width, 9, 'F');
      text('Date', 17, top + 5.7, 8.5, '#ffffff', true);
      text('Description', 42, top + 5.7, 8.5, '#ffffff', true);
      text('Debit (INR)', 132, top + 5.7, 8.5, '#ffffff', true, 'right');
      text('Credit (INR)', 158, top + 5.7, 8.5, '#ffffff', true, 'right');
      flowArrow(133, top + 5.2, false, '#ffffff');
      flowArrow(159, top + 5.2, true, '#ffffff');
      text('Balance (INR)', 193, top + 5.7, 8.5, '#ffffff', true, 'right');
      return top + 9;
    }

    let y = header(false);
    if (!rows.length) text('No entries in this account.', 17, y + 8, 10, muted);
    for (const [rowIndex, row] of rows.entries()) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      const description = doc.splitTextToSize(row.reason, 62) as string[];
      const reference = [row.historical ? 'Historical payment' : PASSBOOK_ENTRY_LABELS[row.kind],
        formatPassbookPeriod(row.account, row.period), row.receiptNumber ? `Receipt #${row.receiptNumber}` : null].filter(Boolean).join(' / ');
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      const metadata = [reference,
        row.studentNote ? `Student note: ${row.studentNote}` : null,
        row.adminNote && row.adminNote !== row.reason ? `Admin note: ${row.adminNote}` : null,
      ].flatMap((line) => line ? doc.splitTextToSize(line.replace(/\s+/g, ' '), 62) as string[] : []);
      const height = Math.max(15, 4 + description.length * 4.1 + metadata.length * 3.5);
      if (y + height > bottom) {
        doc.addPage();
        y = header(true);
      }
      if (rowIndex % 2 === 0) {
        doc.setFillColor(colour.tint);
        doc.rect(margin, y, width, height, 'F');
      }
      doc.setDrawColor(line);
      doc.line(margin, y + height, margin + width, y + height);
      text(formatDateDMY(getISTDateKey(row.date)), 17, y + 5.7, 8, muted);
      for (const [i, segment] of description.entries()) text(segment, 42, y + 5.7 + i * 4.1, 9, ink, true);
      for (const [i, segment] of metadata.entries()) text(segment, 42, y + 5.7 + description.length * 4.1 + i * 3.5, 7.5, muted);
      if (row.amountPaise > 0) {
        flowArrow(133, y + 5.2, false, FEE_ENTRY_COLOURS.debit);
        text(money(row.amountPaise), 132, y + 5.7, 9, FEE_ENTRY_COLOURS.debit, true, 'right');
      }
      if (row.amountPaise < 0) {
        flowArrow(159, y + 5.2, true, FEE_ENTRY_COLOURS.credit);
        text(money(row.amountPaise), 158, y + 5.7, 9, FEE_ENTRY_COLOURS.credit, true, 'right');
      }
      if (row.balance !== null) text(balanceLabel(row.balance), 193, y + 5.7, 8, ink, false, 'right');
      y += height;
    }
  }

  addTrustworkFooters(doc, trustworkMark, margin);
  return doc;
}

export async function downloadFeePassbookPdf(passbook: StudentPassbook) {
  const document = await createFeePassbookPdf(passbook);
  document.save(`Fee-Passbook-${passbook.student.rollNumber.replace(/[^a-zA-Z0-9-]/g, '-')}.pdf`);
}
