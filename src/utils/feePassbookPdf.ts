import {
  FEE_ACCOUNTS, FEE_ACCOUNT_COLOURS, FEE_ACCOUNT_LABELS, FEE_ENTRY_COLOURS,
  PASSBOOK_ENTRY_LABELS, passbookBalance, passbookRows, type PassbookEntry,
} from '../../shared/feePassbook';
import { formatDateDMY, getISTDateKey } from './date';

function money(paise: number) {
  return (Math.abs(paise) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

function balanceLabel(paise: number) {
  if (!paise) return 'Settled';
  return `${money(paise)} ${paise > 0 ? 'due' : 'advance'}`;
}

export async function createFeePassbookPdf(entries: PassbookEntry[], name: string, rollNumber: string) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ format: 'a4', compress: true });
  doc.setProperties({ title: 'Student Fee Passbook', author: "St. Theresa's College of Nursing" });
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

  for (const [index, account] of FEE_ACCOUNTS.entries()) {
    if (index > 0) doc.addPage();
    const colour = FEE_ACCOUNT_COLOURS[account];
    const rows = passbookRows(entries, account);
    const closing = passbookBalance(entries, account);
    const title = FEE_ACCOUNT_LABELS[account];

    function header(continued: boolean) {
      doc.setFillColor(colour.accent);
      doc.rect(0, 0, doc.internal.pageSize.getWidth(), 6, 'F');
      text("ST. THERESA'S COLLEGE OF NURSING", margin, 17, 10, muted, true);
      text('STUDENT FEE PASSBOOK', margin + width, 17, 9, muted, true, 'right');
      doc.setFillColor(colour.tint);
      doc.roundedRect(margin, 23, width, 25, 2, 2, 'F');
      text(title, margin + 5, 34, 19, colour.accent, true);
      text(continued ? 'Continued' : 'Account statement', margin + 5, 42, 9, muted);
      text('CURRENT BALANCE', margin + width - 5, 32, 8, colour.accent, true, 'right');
      text(closing ? `INR ${balanceLabel(closing)}` : balanceLabel(closing), margin + width - 5, 41, 12, ink, true, 'right');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      const studentLines = doc.splitTextToSize(name, 107) as string[];
      for (const [i, nameLine] of studentLines.entries()) text(nameLine, margin, 56 + i * 4.5, 10, ink, true);
      text(`Roll No. ${rollNumber}`, margin + width, 56, 9, muted, false, 'right');
      const top = 59 + studentLines.length * 4.5;
      doc.setFillColor(colour.accent);
      doc.rect(margin, top, width, 9, 'F');
      text('Date', 17, top + 5.7, 8.5, '#ffffff', true);
      text('Description', 42, top + 5.7, 8.5, '#ffffff', true);
      text('Debit (INR)', 132, top + 5.7, 8.5, '#ffffff', true, 'right');
      text('Credit (INR)', 158, top + 5.7, 8.5, '#ffffff', true, 'right');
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
        row.period, row.receiptNumber ? `Receipt #${row.receiptNumber}` : null].filter(Boolean).join(' / ');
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
      if (row.amountPaise > 0) text(money(row.amountPaise), 132, y + 5.7, 9, FEE_ENTRY_COLOURS.debit, true, 'right');
      if (row.amountPaise < 0) text(money(row.amountPaise), 158, y + 5.7, 9, FEE_ENTRY_COLOURS.credit, true, 'right');
      if (row.balance !== null) text(balanceLabel(row.balance), 193, y + 5.7, 8, ink, false, 'right');
      y += height;
    }
  }

  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page++) {
    doc.setPage(page);
    doc.setDrawColor(line);
    doc.line(margin, 281, margin + width, 281);
    text('Student Fee Passbook', margin, 287, 8, muted);
    text(`Page ${page} of ${pageCount}`, margin + width, 287, 8, muted, false, 'right');
  }
  return doc;
}

export async function downloadFeePassbookPdf(entries: PassbookEntry[], name: string, rollNumber: string) {
  const document = await createFeePassbookPdf(entries, name, rollNumber);
  document.save(`Fee-Passbook-${rollNumber.replace(/[^a-zA-Z0-9-]/g, '-')}.pdf`);
}
