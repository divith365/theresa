import { FEE_ACCOUNTS, FEE_ACCOUNT_COLOURS, FEE_ACCOUNT_LABELS, type PassbookReportScope, type StudentPassbook } from '../../shared/feePassbook';
import { summarizePassbooks } from '../../shared/passbookReport';
import { formatDateDMY, getISTDateKey } from './date';
import { addTrustworkFooters, COLLEGE_NAME, loadPdfImage, loadTrustworkMark } from './pdfBranding';

const number = (paise: number) => (paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const balance = (paise: number) => paise === 0 ? 'Settled' : `${number(Math.abs(paise))} ${paise > 0 ? 'due' : 'advance'}`;

export async function createPassbookReportPdf(passbooks: StudentPassbook[], scope: PassbookReportScope) {
  const [{ jsPDF }, trustworkMark, crest] = await Promise.all([
    import('jspdf'), loadTrustworkMark(), loadPdfImage('/images/college-logo.jpg'),
  ]);
  const doc = new jsPDF({ orientation: 'landscape', format: 'a4', compress: true });
  const report = summarizePassbooks(passbooks);
  const title = scope === 'ALL' ? 'All enabled semesters' : `Semester ${scope}`;
  const margin = 14;
  const right = 283;
  const bottom = 182;
  const ink = '#0f172a';
  const teal = '#115e59';
  const date = formatDateDMY(getISTDateKey(new Date().toISOString()));
  const text = (value: string, x: number, y: number, size = 9, colour = ink, bold = false, align: 'left' | 'right' = 'left') => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(colour);
    doc.text(value, x, y, { align });
  };
  const flowArrow = (x: number, y: number, inward: boolean) => {
    doc.setDrawColor('#ffffff');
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
  const summaryColumns = [20, 55, 129, 166, 201, 236, 277];
  const detailColumns = [20, 65, 174, 227, 277];

  function header(section: string, detail: boolean) {
    let collegeX = margin;
    if (crest) {
      try { doc.addImage(crest, 'JPEG', margin, 6, 12, 12); collegeX += 16; } catch { /* optional college logo */ }
    }
    text(COLLEGE_NAME.toUpperCase(), collegeX, 14, 9, teal, true);
    text(date, right, 14, 9, '#475569', false, 'right');
    text(`Fee Passbook Report | ${title}`, margin, 24, 17, ink, true);
    text(section, margin, 31, 10, '#475569');
    doc.setFillColor(teal);
    doc.rect(margin, 35, right - margin, 9, 'F');
    const labels = detail ? ['Roll No.', 'Student', 'College Fee', 'Accommodation', 'Food']
      : ['Semester', 'Account', 'Debits', 'Credits', 'Due', 'Advance', 'Net'];
    const xs = detail ? detailColumns : summaryColumns;
    labels.forEach((label, index) => text(label, xs[index], 41, 9, '#ffffff', true, index < 2 ? 'left' : 'right'));
    if (!detail) {
      flowArrow(130, 40.5, false);
      flowArrow(167, 40.5, true);
    }
    return 44;
  }

  function stripe(y: number, height: number, index: number) {
    if (index % 2 === 0) {
      doc.setFillColor('#f0fdfa');
      doc.rect(margin, y, right - margin, height, 'F');
    }
  }

  const groups = report.semesters.map(([semester, group]) => ({ label: String(semester), ...group }));
  if (scope === 'ALL') groups.push({ label: 'All', count: report.students.length, totals: report.totals });
  const subtitle = 'Current balances in INR | Active students grouped by current semester';
  let y = header(subtitle, false);
  if (!report.students.length) text('No active students in this selection.', 20, y + 7);
  let rowIndex = 0;
  for (const group of groups) {
    for (const account of FEE_ACCOUNTS) {
      if (y + 8 > bottom) {
        doc.addPage();
        y = header(subtitle, false);
      }
      stripe(y, 8, rowIndex++);
      const t = group.totals[account];
      text(`${group.label} (${group.count})`, summaryColumns[0], y + 5.5);
      text(FEE_ACCOUNT_LABELS[account], summaryColumns[1], y + 5.5, 9, FEE_ACCOUNT_COLOURS[account].accent, true);
      [t.debits, t.credits, t.due, t.advance, t.net].forEach((value, index) =>
        text(number(value), summaryColumns[index + 2], y + 5.5, 9, ink, false, 'right'));
      y += 8;
    }
  }

  for (const [semester, group] of report.semesters) {
    const heading = `Semester ${semester} | ${group.count} students | Balances in INR`;
    doc.addPage();
    y = header(heading, true);
    const students = report.students.filter(({ student }) => student.semester === semester);
    for (const [index, { student, accounts }] of students.entries()) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      const name = doc.splitTextToSize(student.name, 66) as string[];
      const roll = doc.splitTextToSize(student.rollNumber, 40) as string[];
      const height = Math.max(9, Math.max(name.length, roll.length) * 4 + 4);
      if (y + height > bottom) {
        doc.addPage();
        y = header(heading, true);
      }
      stripe(y, height, index);
      for (const [i, line] of roll.entries()) text(line, detailColumns[0], y + 5.5 + i * 4);
      for (const [i, line] of name.entries()) text(line, detailColumns[1], y + 5.5 + i * 4);
      FEE_ACCOUNTS.forEach((account, i) => text(balance(accounts[account].net), detailColumns[i + 2],
        y + 5.5, 9, FEE_ACCOUNT_COLOURS[account].accent, true, 'right'));
      y += height;
    }
  }
  addTrustworkFooters(doc, trustworkMark, margin, ['Positive net = due. Negative net = advance.']);
  return doc;
}

export async function downloadPassbookReportPdf(passbooks: StudentPassbook[], scope: PassbookReportScope) {
  const pdf = await createPassbookReportPdf(passbooks, scope);
  pdf.save(`Fee-Passbooks-${scope === 'ALL' ? 'All-Enabled-Semesters' : `Semester-${scope}`}.pdf`);
}
