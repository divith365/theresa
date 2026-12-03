import type { jsPDF } from 'jspdf';
import type { Exam, StudentRecord, Subject } from '../types';
import { formatIST, formatMarksValue } from './date';

export interface MarksPdfDownloaderInfo {
  name: string;
  id: string;
  role?: string;
}

export interface DownloadStudentMarksPdfParams {
  student: StudentRecord;
  subjects: Subject[];
  exams: Exam[];
  marks: Array<{
    subjectId: string;
    examId: string;
    marksObtained: number | null;
    isAbsent: boolean;
  }>;
  downloadedBy: MarksPdfDownloaderInfo;
}

const SHORT_EXAM_LABEL: Record<string, string> = {
  'Internal Assessment I': 'Internal I',
  'Internal Assessment II': 'Internal II',
  'Internal Assessment III': 'Internal III',
  'Model Exam': 'Model Exam',
};

function sanitizeFilenamePart(value: string): string {
  return value
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'Student';
}

async function loadCollegeLogoDataUrl(): Promise<string | null> {
  try {
    const res = await fetch('/images/college-logo.jpg');
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

function drawCollegeHeader(doc: jsPDF, logoDataUrl: string | null, pageWidth: number, margin: number): number {
  const contentWidth = pageWidth - margin * 2;

  // Top teal rule
  doc.setFillColor(15, 118, 110);
  doc.rect(margin, 12, contentWidth, 1.5, 'F');

  const headerTop = 17;
  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, 'JPEG', margin, headerTop, 17, 17);
    } catch {
      // Ignore image embedding failure and continue with text header
    }
  }

  const centerX = pageWidth / 2;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text("St. Theresa's College of Nursing", centerX, headerTop + 6, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Dr. Rajkumar Road, Bangalore-10', centerX, headerTop + 11.5, { align: 'center' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 118, 110);
  doc.text('OFFICIAL STATEMENT OF MARKS', centerX, headerTop + 18, { align: 'center' });

  const dividerY = headerTop + 21.5;
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.35);
  doc.line(margin, dividerY, pageWidth - margin, dividerY);

  return dividerY + 4;
}

function drawStudentMetaCard(
  doc: jsPDF,
  student: StudentRecord,
  downloadedAt: string,
  margin: number,
  topY: number,
  contentWidth: number
): number {
  const boxHeight = 23;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.3);
  doc.roundedRect(margin, topY, contentWidth, boxHeight, 2, 2, 'FD');

  const leftLabelX = margin + 4;
  const leftValX = margin + 35;
  const rightLabelX = margin + contentWidth * 0.52;
  const rightValX = rightLabelX + 34;

  const rows: Array<{
    leftLabel: string;
    leftValue: string;
    rightLabel: string;
    rightValue: string;
  }> = [
    {
      leftLabel: 'Student Name:',
      leftValue: student.name,
      rightLabel: 'Program & Year:',
      rightValue: `${student.program} (Year ${student.year})`,
    },
    {
      leftLabel: 'Roll Number:',
      leftValue: student.rollNumber,
      rightLabel: 'Date of Download:',
      rightValue: downloadedAt,
    },
    {
      leftLabel: 'Registration No.:',
      leftValue: student.registrationNumber || '—',
      rightLabel: 'Student Phone:',
      rightValue: student.phone || '—',
    },
  ];

  rows.forEach((row, idx) => {
    const y = topY + 6.5 + idx * 6.2;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(row.leftLabel, leftLabelX, y);
    doc.text(row.rightLabel, rightLabelX, y);

    doc.setFont('helvetica', idx === 0 ? 'bold' : 'normal');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text(doc.splitTextToSize(row.leftValue, rightLabelX - leftValX - 4)[0] ?? row.leftValue, leftValX, y);
    doc.text(
      doc.splitTextToSize(row.rightValue, margin + contentWidth - rightValX - 3)[0] ?? row.rightValue,
      rightValX,
      y
    );
  });

  return topY + boxHeight + 6;
}

function drawTableHeader(
  doc: jsPDF,
  exams: Exam[],
  margin: number,
  y: number,
  slColW: number,
  subjectColW: number,
  examColW: number
): number {
  const rowH = 12;
  const totalW = slColW + subjectColW + examColW * exams.length;

  doc.setFillColor(15, 118, 110);
  doc.rect(margin, y, totalW, rowH, 'F');

  doc.setDrawColor(13, 148, 136);
  doc.setLineWidth(0.2);
  doc.rect(margin, y, totalW, rowH, 'S');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('Sl.', margin + slColW / 2, y + 7.2, { align: 'center' });
  doc.text('Subject', margin + slColW + 3, y + 7.2);

  exams.forEach((ex, idx) => {
    const colX = margin + slColW + subjectColW + idx * examColW;
    doc.line(colX, y, colX, y + rowH);

    const shortLabel = SHORT_EXAM_LABEL[ex.name] ?? ex.name;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text(shortLabel, colX + examColW / 2, y + 5.2, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.text(`(Max ${ex.maxMarks})`, colX + examColW / 2, y + 9.6, { align: 'center' });
  });

  return y + rowH;
}

function drawFooters(
  doc: jsPDF,
  downloadedBy: MarksPdfDownloaderInfo,
  downloadedAt: string,
  margin: number
) {
  const totalPages = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const footerLineY = pageHeight - 17;

  const idSuffix = downloadedBy.id ? ` · ${downloadedBy.id}` : '';
  const roleSuffix = downloadedBy.role ? ` (${downloadedBy.role})` : '';
  const downloadedByText = `Downloaded by: ${downloadedBy.name}${idSuffix}${roleSuffix}`;

  for (let page = 1; page <= totalPages; page++) {
    doc.setPage(page);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.line(margin, footerLineY, pageWidth - margin, footerLineY);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(30, 41, 59);
    doc.text(downloadedByText, margin, footerLineY + 5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`Date of Download: ${downloadedAt}`, margin, footerLineY + 9.5);
    doc.text(`Page ${page} of ${totalPages}`, pageWidth - margin, footerLineY + 5, { align: 'right' });
  }
}

export async function downloadStudentMarksPdf({
  student,
  subjects,
  exams,
  marks,
  downloadedBy,
}: DownloadStudentMarksPdfParams): Promise<void> {
  const [{ jsPDF: JsPDFCtor }, logoDataUrl] = await Promise.all([
    import('jspdf'),
    loadCollegeLogoDataUrl(),
  ]);

  const doc = new JsPDFCtor({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  const footerReserveY = pageHeight - 24;
  const downloadedAt = formatIST(new Date().toISOString());

  let y = drawCollegeHeader(doc, logoDataUrl, pageWidth, margin);
  y = drawStudentMetaCard(doc, student, downloadedAt, margin, y, contentWidth);

  const byKey = new Map(marks.map((m) => [`${m.subjectId}:${m.examId}`, m]));
  const slColW = 10;
  const examCount = Math.max(exams.length, 1);
  const examColW = Math.min(28, Math.max(20, (contentWidth * 0.56) / examCount));
  const subjectColW = contentWidth - slColW - examColW * exams.length;

  y = drawTableHeader(doc, exams, margin, y, slColW, subjectColW, examColW);

  subjects.forEach((sub, rowIdx) => {
    const subjectLines = doc.splitTextToSize(sub.name, subjectColW - 6) as string[];
    const rowH = Math.max(9.5, subjectLines.length * 4.5 + 4);

    if (y + rowH > footerReserveY) {
      doc.addPage();
      y = drawCollegeHeader(doc, logoDataUrl, pageWidth, margin);
      y = drawTableHeader(doc, exams, margin, y, slColW, subjectColW, examColW);
    }

    if (rowIdx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, y, contentWidth, rowH, 'F');
    }

    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.rect(margin, y, contentWidth, rowH, 'S');
    doc.line(margin + slColW, y, margin + slColW, y + rowH);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(String(rowIdx + 1), margin + slColW / 2, y + 5.8, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(15, 23, 42);
    subjectLines.forEach((line, lIdx) => {
      doc.text(line, margin + slColW + 3, y + 5.5 + lIdx * 4.5);
    });

    exams.forEach((ex, colIdx) => {
      const colX = margin + slColW + subjectColW + colIdx * examColW;
      doc.setDrawColor(226, 232, 240);
      doc.line(colX, y, colX, y + rowH);

      const entry = byKey.get(`${sub.id}:${ex.id}`);
      const val = entry ? formatMarksValue(entry.marksObtained, entry.isAbsent) : '–';
      const cellCenterX = colX + examColW / 2;
      const cellY = y + rowH / 2 + 1.3;

      if (val === 'AB') {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.8);
        doc.setTextColor(190, 18, 60);
        doc.text('AB', cellCenterX, cellY, { align: 'center' });
      } else if (val === '–') {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        doc.setTextColor(148, 163, 184);
        doc.text('–', cellCenterX, cellY, { align: 'center' });
      } else {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9);
        doc.setTextColor(15, 23, 42);
        doc.text(`${val} / ${ex.maxMarks}`, cellCenterX, cellY, { align: 'center' });
      }
    });

    y += rowH;
  });

  // Exam totals summary row
  if (subjects.length > 0 && exams.length > 0) {
    const totalRowH = 10;
    if (y + totalRowH > footerReserveY) {
      doc.addPage();
      y = drawCollegeHeader(doc, logoDataUrl, pageWidth, margin);
      y = drawTableHeader(doc, exams, margin, y, slColW, subjectColW, examColW);
    }

    doc.setFillColor(241, 245, 249);
    doc.rect(margin, y, contentWidth, totalRowH, 'FD');
    doc.setDrawColor(203, 213, 225);
    doc.rect(margin, y, contentWidth, totalRowH, 'S');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 118, 110);
    doc.text('Total Scored (Entered Subjects)', margin + slColW + 3, y + 6.3);

    exams.forEach((ex, colIdx) => {
      const colX = margin + slColW + subjectColW + colIdx * examColW;
      doc.line(colX, y, colX, y + totalRowH);

      let obtainedSum = 0;
      let possibleSum = 0;
      let hasAnyNumeric = false;
      for (const sub of subjects) {
        const entry = byKey.get(`${sub.id}:${ex.id}`);
        if (entry && !entry.isAbsent && entry.marksObtained !== null) {
          obtainedSum += entry.marksObtained;
          possibleSum += ex.maxMarks;
          hasAnyNumeric = true;
        }
      }

      const display = hasAnyNumeric
        ? `${Number.isInteger(obtainedSum) ? obtainedSum : obtainedSum.toFixed(1)} / ${possibleSum}`
        : '–';

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(hasAnyNumeric ? 15 : 148, hasAnyNumeric ? 23 : 163, hasAnyNumeric ? 42 : 184);
      doc.text(display, colX + examColW / 2, y + 6.3, { align: 'center' });
    });

    y += totalRowH;
  }

  // Note below table
  y += 6;
  if (y < footerReserveY) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Note: AB indicates Absent. – indicates marks not yet entered. System-generated statement.',
      margin,
      y
    );
  }

  drawFooters(doc, downloadedBy, downloadedAt, margin);

  const safeRoll = sanitizeFilenamePart(student.rollNumber);
  const safeName = sanitizeFilenamePart(student.name);
  doc.save(`${safeRoll}-${safeName}-BSc${student.year}-Marks.pdf`);
}
