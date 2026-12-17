import type { jsPDF } from 'jspdf';
import type { Exam, StudentRecord, Subject } from '../types';
import { formatIST, formatMarksValue } from './date';
import { addTrustworkFooters, COLLEGE_ADDRESS, COLLEGE_NAME, loadPdfImage, loadTrustworkMark } from './pdfBranding';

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
  'Model Exam': 'Model Exam',
};

function sanitizeFilenamePart(value: string): string {
  return value
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'Student';
}

function drawCollegeHeader(
  doc: jsPDF,
  logo: Uint8Array | null,
  studentPhoto: Uint8Array | null,
  pageWidth: number,
  margin: number,
): number {
  const contentWidth = pageWidth - margin * 2;

  // Top teal rule
  doc.setFillColor(15, 118, 110);
  doc.rect(margin, 12, contentWidth, 1.5, 'F');

  const headerTop = 17;
  if (logo) {
    try {
      doc.addImage(logo, 'JPEG', margin, headerTop, 17, 17);
    } catch {
      // Ignore image embedding failure and continue with text header
    }
  }

  if (studentPhoto) {
    try {
      const { width, height, fileType } = doc.getImageProperties(studentPhoto);
      if (width > 0 && height > 0) {
        const size = 17;
        const scale = size / Math.max(width, height);
        const photoWidth = width * scale;
        const photoHeight = height * scale;
        doc.addImage(studentPhoto, fileType, pageWidth - margin - (size + photoWidth) / 2,
          headerTop + (size - photoHeight) / 2, photoWidth, photoHeight);
      }
    } catch {
      // A missing or unreadable image should not prevent the statement from downloading.
    }
  }

  const centerX = pageWidth / 2;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(COLLEGE_NAME, centerX, headerTop + 6, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text(COLLEGE_ADDRESS, centerX, headerTop + 11.5, { align: 'center' });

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

function drawCollegeWatermark(
  doc: jsPDF,
  logo: Uint8Array | null,
  pageWidth: number,
  tableTop: number,
  footerTop: number,
) {
  const centerX = pageWidth / 2;
  const centerY = Math.min(tableTop + 60, (tableTop + footerTop) / 2);
  const crestSize = 52;
  doc.saveGraphicsState();
  try {
    if (logo) {
      try {
        doc.setGState(doc.GState({ opacity: 0.065 }));
        doc.addImage(logo, 'JPEG', centerX - crestSize / 2, centerY - crestSize / 2, crestSize, crestSize);
      } catch {
        // Keep the college name watermark when the crest cannot be embedded.
      }
    }
    doc.setGState(doc.GState({ opacity: 0.09 }));
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(18);
    doc.setTextColor(15, 118, 110);
    doc.text(COLLEGE_NAME, centerX, centerY + crestSize / 2 + 9, { align: 'center' });
  } finally {
    doc.restoreGraphicsState();
  }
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
      rightValue: `${student.program} (Semester ${student.semester ?? 1})`,
    },
    {
      leftLabel: 'Roll Number:',
      leftValue: student.rollNumber,
      rightLabel: 'Date of Download:',
      rightValue: downloadedAt,
    },
    {
      leftLabel: 'Reg No.:',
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
    doc.text(shortLabel, colX + examColW / 2, y + 7.2, { align: 'center' });
  });

  return y + rowH;
}

export async function createStudentMarksPdf({
  student,
  subjects,
  exams,
  marks,
  downloadedBy,
}: DownloadStudentMarksPdfParams) {
  const [{ jsPDF: JsPDFCtor }, logo, trustworkMark, studentPhoto] = await Promise.all([
    import('jspdf'), loadPdfImage('/images/college-logo.jpg'), loadTrustworkMark(),
    student.photoUrl ? loadPdfImage(student.photoUrl) : null,
  ]);

  const doc = new JsPDFCtor({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  const footerReserveY = pageHeight - 34;
  const downloadedAt = formatIST(new Date().toISOString());

  let y = drawCollegeHeader(doc, logo, studentPhoto, pageWidth, margin);
  y = drawStudentMetaCard(doc, student, downloadedAt, margin, y, contentWidth);

  const byKey = new Map(marks.map((m) => [`${m.subjectId}:${m.examId}`, m]));
  const slColW = 10;
  const examCount = Math.max(exams.length, 1);
  const examColW = Math.min(28, Math.max(20, (contentWidth * 0.56) / examCount));
  const subjectColW = contentWidth - slColW - examColW * exams.length;

  drawCollegeWatermark(doc, logo, pageWidth, y, footerReserveY);
  y = drawTableHeader(doc, exams, margin, y, slColW, subjectColW, examColW);

  const stripeOpacity = doc.GState({ opacity: 0.42 });
  subjects.forEach((sub, rowIdx) => {
    const subjectLines = doc.splitTextToSize(sub.name, subjectColW - 6) as string[];
    const rowH = Math.max(9.5, subjectLines.length * 4.5 + 4);

    if (y + rowH > footerReserveY) {
      doc.addPage();
      y = drawCollegeHeader(doc, logo, studentPhoto, pageWidth, margin);
      drawCollegeWatermark(doc, logo, pageWidth, y, footerReserveY);
      y = drawTableHeader(doc, exams, margin, y, slColW, subjectColW, examColW);
    }

    if (rowIdx % 2 === 1) {
      doc.saveGraphicsState();
      doc.setGState(stripeOpacity);
      doc.setFillColor(241, 245, 249);
      doc.rect(margin, y, contentWidth, rowH, 'F');
      doc.restoreGraphicsState();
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
      const val = entry ? formatMarksValue(entry.marksObtained, entry.isAbsent) : '-';
      const cellCenterX = colX + examColW / 2;
      const cellY = y + rowH / 2 + 1.3;

      if (val === 'AB') {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.8);
        doc.setTextColor(190, 18, 60);
        doc.text('AB', cellCenterX, cellY, { align: 'center' });
      } else if (val === '-') {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        doc.setTextColor(148, 163, 184);
        doc.text('-', cellCenterX, cellY, { align: 'center' });
      } else {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9);
        doc.setTextColor(15, 23, 42);
        doc.text(`${val} / ${sub.maxMarks ?? ex.maxMarks}`, cellCenterX, cellY, { align: 'center' });
      }
    });

    y += rowH;
  });

  // Note below table
  y += 6;
  if (y < footerReserveY) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'System-generated statement.',
      margin,
      y
    );
  }

  const idSuffix = downloadedBy.id ? ` | ${downloadedBy.id}` : '';
  const roleSuffix = downloadedBy.role ? ` (${downloadedBy.role})` : '';
  addTrustworkFooters(doc, trustworkMark, margin, [
    `Downloaded by: ${downloadedBy.name}${idSuffix}${roleSuffix}`,
  ], { includeGeneratedLabel: false });
  return doc;
}

export async function downloadStudentMarksPdf(params: DownloadStudentMarksPdfParams): Promise<void> {
  const doc = await createStudentMarksPdf(params);
  const { student } = params;

  const safeRoll = sanitizeFilenamePart(student.rollNumber);
  const safeName = sanitizeFilenamePart(student.name);
  doc.save(`${safeRoll}-${safeName}-BSc-Semester${student.semester ?? 1}-Marks.pdf`);
}
