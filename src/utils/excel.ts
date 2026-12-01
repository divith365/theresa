import type { UploadRowError } from '../types';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_UPLOAD_ROWS = 1000;

async function getXlsx() {
  return import('xlsx');
}

export interface ParsedSheet {
  headers: string[];
  rows: Array<{ rowNumber: number; values: Record<string, string> }>;
}

/**
 * Parses an uploaded .xlsx or .csv file into normalized trimmed key/value rows.
 * Enforces 5 MB max file size and 1,000 max data rows per POC spec.
 */
export async function parseSpreadsheetFile(file: File): Promise<ParsedSheet> {
  const lower = file.name.toLowerCase();
  if (!lower.endsWith('.xlsx') && !lower.endsWith('.csv') && !lower.endsWith('.xls')) {
    throw new Error('Unsupported file format. Please upload an .xlsx or .csv file.');
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('File exceeds the 5 MB maximum limit.');
  }

  const XLSX = await getXlsx();
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('The uploaded file has no sheets.');
  }

  const sheet = workbook.Sheets[firstSheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: false,
    defval: '',
  });

  if (matrix.length === 0) {
    throw new Error('The uploaded file is empty.');
  }

  const rawHeaders = (matrix[0] ?? []).map((h) => String(h ?? '').trim());
  const normalizedHeaders = rawHeaders.map((h) => h.toLowerCase().replace(/\*/g, '').trim());

  if (normalizedHeaders.every((h) => h === '')) {
    throw new Error('Header row is missing or empty.');
  }

  const rows: ParsedSheet['rows'] = [];
  for (let i = 1; i < matrix.length; i++) {
    const rawRow = matrix[i] ?? [];
    const values: Record<string, string> = {};
    let hasAnyValue = false;

    for (let c = 0; c < normalizedHeaders.length; c++) {
      const key = normalizedHeaders[c];
      if (!key) continue;
      const cellStr = String(rawRow[c] ?? '').trim();
      if (cellStr !== '') {
        hasAnyValue = true;
      }
      values[key] = cellStr;
    }

    if (!hasAnyValue) continue; // ignore blank rows

    rows.push({
      rowNumber: i + 1, // 1-indexed Excel row number
      values,
    });
  }

  if (rows.length === 0) {
    throw new Error('No data rows found below the header row.');
  }
  if (rows.length > MAX_UPLOAD_ROWS) {
    throw new Error(`Maximum ${MAX_UPLOAD_ROWS} data rows allowed per upload (found ${rows.length}).`);
  }

  return {
    headers: normalizedHeaders,
    rows,
  };
}

export async function downloadTeacherTemplate() {
  const XLSX = await getXlsx();
  const data = [
    ['Name*', 'Phone*'],
    ['Dr. Anitha Krishnan (SAMPLE - delete this row)', '9840011223'],
  ];
  const ws = XLSX.utils.aoa_to_sheet(data);
  ws['!cols'] = [{ wch: 42 }, { wch: 16 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Teachers');
  XLSX.writeFile(wb, 'teacher_upload_template.xlsx', { bookType: 'xlsx' });
}

export async function downloadStudentTemplate(yearLabel = 'BSc Nursing 1st Year') {
  const XLSX = await getXlsx();
  const data = [
    ['Roll Number*', 'Registration Number', 'Name*', 'Student Phone*', 'Parent Phone'],
    ['BN26-001 (SAMPLE - delete)', 'TNNMC2026001', 'Divya Bharathi S', '9841000001', '9841000002'],
  ];
  const ws = XLSX.utils.aoa_to_sheet(data);
  ws['!cols'] = [{ wch: 28 }, { wch: 22 }, { wch: 26 }, { wch: 16 }, { wch: 16 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, yearLabel.slice(0, 31));
  XLSX.writeFile(wb, 'student_upload_template.xlsx', { bookType: 'xlsx' });
}

export async function downloadMarksTemplate(
  students: Array<{ rollNumber: string; name: string }>,
  examName: string,
  year: number,
  existingMarksByRoll?: Record<string, Record<string, string>>
) {
  const XLSX = await getXlsx();
  const headers = ['Roll Number*', 'Name', 'Anatomy', 'Physiology', 'Psychology', 'Sociology'];
  const body = students.map((s) => {
    const existing = existingMarksByRoll?.[s.rollNumber] ?? {};
    return [
      s.rollNumber,
      s.name,
      existing['Anatomy'] ?? '',
      existing['Physiology'] ?? '',
      existing['Psychology'] ?? '',
      existing['Sociology'] ?? '',
    ];
  });

  const ws = XLSX.utils.aoa_to_sheet([headers, ...body]);
  ws['!cols'] = [
    { wch: 16 },
    { wch: 26 },
    { wch: 12 },
    { wch: 12 },
    { wch: 12 },
    { wch: 12 },
  ];

  // Add subtle helper sheet with instructions
  const notesWs = XLSX.utils.aoa_to_sheet([
    ['Instructions for Marks Upload'],
    ['Exam', examName],
    ['Year', `BSc Nursing - Year ${year}`],
    ['Valid Values', '0 to 75 (up to 1 decimal place), AB for Absent, or leave blank to keep existing value unchanged.'],
    ['Note', 'Do not edit Roll Number column. Name is for reference only.'],
  ]);
  notesWs['!cols'] = [{ wch: 16 }, { wch: 70 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Marks');
  XLSX.utils.book_append_sheet(wb, notesWs, 'Instructions');
  const safeExam = examName.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  XLSX.writeFile(wb, `marks_year${year}_${safeExam}.xlsx`, { bookType: 'xlsx' });
}

export async function downloadErrorReport(errors: UploadRowError[], prefix = 'upload') {
  const XLSX = await getXlsx();
  const headers = ['Row Number', 'Field', 'Identifier', 'Reason'];
  const rows = errors.map((e) => [e.rowNumber, e.field, e.identifier ?? '', e.reason]);
  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  ws['!cols'] = [{ wch: 12 }, { wch: 18 }, { wch: 22 }, { wch: 52 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Errors');
  XLSX.writeFile(wb, `${prefix}_error_report.xlsx`, { bookType: 'xlsx' });
}
