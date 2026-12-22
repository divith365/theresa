import type {
  AdminAttendanceExportResponse,
  AdminAttendanceResponse,
  AdminLeaveRecord,
  TeacherAttendanceRecord,
  TeacherLeaveAllocation,
  UploadRowError,
} from '../types';
import type { WorkSheet } from 'xlsx-js-style';
import { createOfficialWorksheet } from './workbookStyle';
import { STUDENT_BULK_FIELDS, STUDENT_UPDATE_COLUMNS, type StudentUpdateValues } from '../../shared/studentBulkUpdate';
import { TEACHER_BULK_FIELDS, TEACHER_ORIGINAL_COLUMNS } from '../../shared/teacherBulkUpdate';
import { formatDateDMY, formatIST } from './date';
import {
  allSemestersCurriculumTitle, MARKS_STUDENT_ID, marksOriginalColumn, marksUploadTemplateError, marksWorkbookValue,
  semesterTemplateLayout, semesterTemplateTitle, SUBJECT_MAXIMUM_ROW, type MarksUploadSelection,
} from '../../shared/semesterTemplates';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_UPLOAD_ROWS = 1000;
const CURRICULUM_COLLEGE_NAME = "St. Theresa's College of Nursing";
const CURRICULUM_EXTRA_ROWS = 8;

async function getXlsx() {
  const loaded = await import('xlsx-js-style');
  const runtime = loaded as unknown as { default?: typeof import('xlsx-js-style') };
  return runtime.default ?? loaded;
}

function styleCurriculumTemplate(sheet: WorkSheet, lastRow: number) {
  const border = {
    top: { style: 'thin', color: { rgb: 'CBD5E1' } },
    bottom: { style: 'thin', color: { rgb: 'CBD5E1' } },
    left: { style: 'thin', color: { rgb: 'CBD5E1' } },
    right: { style: 'thin', color: { rgb: 'CBD5E1' } },
  };
  const setCellStyle = (address: string, style: Record<string, unknown>) => {
    sheet[address] ??= { t: 's', v: '' };
    sheet[address].s = style;
  };

  for (let col = 0; col < 3; col++) {
    const letter = String.fromCharCode(65 + col);
    setCellStyle(`${letter}1`, {
      font: { name: 'Arial', sz: 16, bold: true, color: { rgb: 'FFFFFF' } },
      fill: { patternType: 'solid', fgColor: { rgb: '0F5B58' } },
      alignment: { horizontal: 'left', vertical: 'center' },
    });
    setCellStyle(`${letter}2`, {
      font: { name: 'Arial', sz: 11, bold: true, color: { rgb: '16324F' } },
      fill: { patternType: 'solid', fgColor: { rgb: 'E8F1F5' } },
      alignment: { horizontal: 'left', vertical: 'center' },
    });
    setCellStyle(`${letter}3`, {
      font: { name: 'Arial', sz: 8, color: { rgb: '64748B' } },
      fill: { patternType: 'solid', fgColor: { rgb: 'F8FAFC' } },
      alignment: { horizontal: 'right', vertical: 'center' },
    });
    setCellStyle(`${letter}4`, {
      font: { name: 'Arial', sz: 10, bold: true, color: { rgb: 'FFFFFF' } },
      fill: { patternType: 'solid', fgColor: { rgb: '164E63' } },
      alignment: { horizontal: col === 1 ? 'left' : 'center', vertical: 'center', wrapText: true },
      border,
    });
  }

  for (let row = 5; row <= lastRow; row++) {
    const bandedFill = row % 2 === 0 ? 'F1F7FA' : 'FFFFFF';
    for (let col = 0; col < 3; col++) {
      const letter = String.fromCharCode(65 + col);
      setCellStyle(`${letter}${row}`, {
        font: { name: 'Arial', sz: 10, color: { rgb: '1E293B' } },
        fill: { patternType: 'solid', fgColor: { rgb: bandedFill } },
        alignment: { horizontal: col === 1 ? 'left' : col === 2 ? 'right' : 'center', vertical: 'center' },
        border,
        ...(col === 2 ? { numFmt: '0.##' } : {}),
      });
    }
  }

  sheet['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 2 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 2 } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: 2 } },
  ];
  sheet['!rows'] = [
    { hpt: 30 }, { hpt: 22 }, { hpt: 16 }, { hpt: 25 },
    ...Array.from({ length: Math.max(0, lastRow - 4) }, () => ({ hpt: 23 })),
  ];
  sheet['!cols'] = [{ wch: 15 }, { wch: 38 }, { wch: 22 }];
  sheet['!autofilter'] = { ref: `A4:C${lastRow}` };
  sheet['A1'].v = CURRICULUM_COLLEGE_NAME;
  sheet['A3'].v = 'trustwork.co.in';
}

export interface ParsedSheet {
  headers: string[];
  rows: Array<{ rowNumber: number; values: Record<string, string> }>;
  templateSemester?: number;
  templateAllSemesters?: boolean;
}

/**
 * Parses an uploaded .xlsx or .csv file into normalized trimmed key/value rows.
 * Enforces 5 MB max file size and 1,000 max data rows per POC spec.
 */
export async function parseSpreadsheetFile(file: File, marksUpload?: MarksUploadSelection): Promise<ParsedSheet> {
  const lower = file.name.toLowerCase();
  if (!lower.endsWith('.xlsx') && !lower.endsWith('.csv') && !lower.endsWith('.xls')) {
    throw new Error('Unsupported file format. Please choose an .xlsx, .xls, or .csv file.');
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

  const layout = semesterTemplateLayout(matrix);
  if (marksUpload) {
    const error = marksUploadTemplateError(matrix, layout, marksUpload);
    if (error) throw new Error(error);
  }
  const { headerIndex, firstDataIndex, templateSemester, templateAllSemesters } = layout;
  const rawHeaders = (matrix[headerIndex] ?? []).map((h) => String(h ?? '').trim());
  const normalizedHeaders = rawHeaders.map((h) => h.toLowerCase().replace(/\*/g, '').trim());

  if (normalizedHeaders.every((h) => h === '')) {
    throw new Error('Header row is missing or empty.');
  }

  const rows: ParsedSheet['rows'] = [];
  for (let i = firstDataIndex; i < matrix.length; i++) {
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
    templateSemester,
    templateAllSemesters,
  };
}

export async function downloadTeacherTemplate() {
  const XLSX = await getXlsx();
  const data = [
    TEACHER_BULK_FIELDS.map(({ key, column }) => key === 'name' || key === 'phone' ? `${column}*` : column),
    ['Dr. Anitha Krishnan (SAMPLE - delete this row)', '9840011223', 'M.Sc. Nursing', 'Lecturer', '15-06-2024', '25-12', '', '', ''],
  ];
  const ws = createOfficialWorksheet(XLSX.utils, data, 0);
  ws['!cols'] = [42, 16, 26, 22, 18, 17, 28, 18, 20].map((wch) => ({ wch }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Teachers');
  XLSX.writeFile(wb, 'teacher_upload_template.xlsx', { bookType: 'xlsx' });
}

export async function downloadStudentTemplate(semester: number) {
  const XLSX = await getXlsx();
  const data = [
    [semesterTemplateTitle(semester, 'Student Upload')],
    ['Roll Number*', 'Registration Number', 'Name*', 'Student Phone*', 'Parent Phone'],
    ['BN26-001 (SAMPLE - delete)', 'TNNMC2026001', 'Divya Bharathi S', '9841000001', '9841000002'],
  ];
  const ws = createOfficialWorksheet(XLSX.utils, data, 1);
  ws['!cols'] = [{ wch: 28 }, { wch: 22 }, { wch: 26 }, { wch: 16 }, { wch: 16 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, `Semester ${semester} Students`);
  XLSX.writeFile(wb, `student_upload_semester${semester}.xlsx`, { bookType: 'xlsx' });
}

export async function downloadCurriculumTemplate(
  semester: number,
  subjects: Array<{ name: string; maxMarks?: number | null }>,
  defaultMaximum?: number
) {
  const XLSX = await getXlsx();
  const workbook = XLSX.utils.book_new();
  const rows = [
    ...subjects.map((subject) => [semester, subject.name, subject.maxMarks ?? defaultMaximum ?? '']),
    ...Array.from({ length: CURRICULUM_EXTRA_ROWS }, () => [semester, '', '']),
  ];
  const sheet = XLSX.utils.aoa_to_sheet([
    [CURRICULUM_COLLEGE_NAME],
    [semesterTemplateTitle(semester, 'Curriculum')],
    ['trustwork.co.in'],
    ['Semester', 'Subject', 'Maximum Marks'],
    ...rows,
  ]);
  styleCurriculumTemplate(sheet, rows.length + 4);
  XLSX.utils.book_append_sheet(workbook, sheet, `Semester ${semester} Subjects`);
  XLSX.writeFile(workbook, `bsc_nursing_curriculum_semester${semester}.xlsx`, { bookType: 'xlsx' });
}

export async function downloadAllCurriculumTemplate(
  subjects: Array<{ semester: number; name: string; maxMarks?: number | null }>
) {
  const XLSX = await getXlsx();
  const workbook = XLSX.utils.book_new();
  const rows = [...subjects]
    .sort((a, b) => a.semester - b.semester || a.name.localeCompare(b.name))
    .map((subject) => [subject.semester, subject.name, subject.maxMarks ?? '']);
  const sheet = XLSX.utils.aoa_to_sheet([
    [CURRICULUM_COLLEGE_NAME],
    [allSemestersCurriculumTitle()],
    ['trustwork.co.in'],
    ['Semester', 'Subject', 'Maximum Marks'],
    ...rows,
    ...Array.from({ length: CURRICULUM_EXTRA_ROWS }, () => ['', '', '']),
  ]);
  styleCurriculumTemplate(sheet, rows.length + CURRICULUM_EXTRA_ROWS + 4);
  XLSX.utils.book_append_sheet(workbook, sheet, 'All Semesters Subjects');
  XLSX.writeFile(workbook, 'bsc_nursing_curriculum_all_semesters.xlsx', { bookType: 'xlsx' });
}

export async function downloadMarksTemplate(
  students: Array<{ rollNumber: string; name: string }>,
  examName: string,
  year: number,
  subjects: Array<{ name: string; maxMarks: number }>
) {
  const XLSX = await getXlsx();
  const headers = ['Roll Number*', 'Name', ...subjects.map((subject) => subject.name)];
  const body = students.map((student) => [student.rollNumber, student.name]);

  const ws = createOfficialWorksheet(XLSX.utils, [
    [semesterTemplateTitle(year, 'Marks Upload', examName)],
    headers,
    [SUBJECT_MAXIMUM_ROW, '', ...subjects.map((subject) => subject.maxMarks)],
    ...body,
  ], 1);
  ws['!cols'] = [
    { wch: 24 },
    { wch: 26 },
    ...subjects.map(() => ({ wch: 18 })),
  ];

  // Add subtle helper sheet with instructions
  const notesWs = createOfficialWorksheet(XLSX.utils, [
    ['Instructions for Marks Upload'],
    ['Exam', examName],
    ['Semester', year],
    ['Valid Values', 'Enter a value up to the subject maximum, AB for absent, or leave blank.'],
    ['Subject', 'Maximum Marks'],
    ...subjects.map((subject) => [subject.name, subject.maxMarks]),
    ['Note', 'Do not edit Roll Number column. Name is for reference only.'],
  ], 4);
  notesWs['!cols'] = [{ wch: 16 }, { wch: 70 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, `Semester ${year} Marks`);
  XLSX.utils.book_append_sheet(wb, notesWs, 'Instructions');
  const safeExam = examName.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  XLSX.writeFile(wb, `marks_semester${year}_${safeExam}.xlsx`, { bookType: 'xlsx' });
}

export async function downloadErrorReport(errors: UploadRowError[], prefix = 'upload') {
  const XLSX = await getXlsx();
  const headers = ['Row Number', 'Field', 'Identifier', 'Reason'];
  const rows = errors.map((e) => [e.rowNumber, e.field, e.identifier ?? '', e.reason]);
  const ws = createOfficialWorksheet(XLSX.utils, [headers, ...rows], 0);
  ws['!cols'] = [{ wch: 12 }, { wch: 18 }, { wch: 22 }, { wch: 52 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Errors');
  XLSX.writeFile(wb, `${prefix}_error_report.xlsx`, { bookType: 'xlsx' });
}

export async function exportStudentsToExcel(
  students: Array<{
    id: string;
    rollNumber: string;
    registrationNumber: string | null;
    name: string;
    phone: string;
    parentPhone: string | null;
    email: string | null;
    emergencyContact: string | null;
    address: string | null;
    program: string;
    year: number;
    status: string;
  }>,
  year: number | 'ALL',
  includeUpdateColumns = false,
) {
  const XLSX = await getXlsx();
  const headers = [
    'Roll Number',
    'Registration Number',
    'Name',
    'Student Phone',
    'Parent Phone',
    'Email ID',
    'Emergency Contact',
    'Address',
    'Program',
    'Year',
    'Status',
    ...(includeUpdateColumns ? STUDENT_UPDATE_COLUMNS : []),
  ];
  const rows = students.map((s) => {
    const editable: StudentUpdateValues = {
      name: s.name, roll: s.rollNumber, registration: s.registrationNumber, phone: s.phone,
      parent: s.parentPhone, email: s.email, emergencyContact: s.emergencyContact, address: s.address,
    };
    return [
    s.rollNumber,
    s.registrationNumber ?? '',
    s.name,
    s.phone,
    s.parentPhone ?? '',
    s.email ?? '',
    s.emergencyContact ?? '',
    s.address ?? '',
    s.program,
    s.year,
    s.status,
      ...(includeUpdateColumns ? [s.id, ...STUDENT_BULK_FIELDS.map(({ key }) => editable[key] ?? '')] : []),
    ];
  });
  const ws = createOfficialWorksheet(XLSX.utils, [headers, ...rows], 0);
  ws['!cols'] = [
    { wch: 14 },
    { wch: 18 },
    { wch: 26 },
    { wch: 14 },
    { wch: 14 },
    { wch: 26 },
    { wch: 16 },
    { wch: 36 },
    { wch: 14 },
    { wch: 8 },
    { wch: 14 },
  ];
  if (includeUpdateColumns) {
    ws['!cols'].push(...STUDENT_UPDATE_COLUMNS.map(() => ({ hidden: true })));
  }
  const wb = XLSX.utils.book_new();
  const scope = year === 'ALL' ? 'All Semesters' : `Semester ${year}`;
  const filenameScope = year === 'ALL' ? 'all_semesters' : `semester${year}`;
  XLSX.utils.book_append_sheet(wb, ws, `Students ${scope}`);
  XLSX.writeFile(wb, `st_theresa_students_${filenameScope}.xlsx`, { bookType: 'xlsx', cellStyles: true });
}

export async function exportMarksGridToExcel(params: {
  year: number;
  examName: string;
  maxMarks: number;
  subjects: Array<{ id: string; name: string; maxMarks?: number | null }>;
  rows: Array<{
    studentId: string;
    rollNumber: string;
    name: string;
    cells: Record<string, { marksObtained: number | null; isAbsent: boolean }>;
  }>;
}) {
  const XLSX = await getXlsx();
  const headers = [
    'Roll Number',
    'Name',
    ...params.subjects.map((subject) => subject.name),
    MARKS_STUDENT_ID,
    ...params.subjects.map((subject) => marksOriginalColumn(subject.id)),
  ];
  const body = params.rows.map((row) => {
    const scores = params.subjects.map(({ id }) => {
      const cell = row.cells[id];
      return marksWorkbookValue(cell?.marksObtained ?? null, cell?.isAbsent ?? false);
    });
    return [row.rollNumber, row.name, ...scores, row.studentId, ...scores];
  });
  const ws = createOfficialWorksheet(XLSX.utils, [
    [semesterTemplateTitle(params.year, 'Marks Update', params.examName)],
    headers,
    [SUBJECT_MAXIMUM_ROW, '', ...params.subjects.map((subject) => subject.maxMarks ?? params.maxMarks)],
    ...body,
  ], 1);
  ws['!cols'] = [
    { wch: 17 }, { wch: 26 }, ...params.subjects.map(() => ({ wch: 19 })),
    { hidden: true }, ...params.subjects.map(() => ({ hidden: true })),
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Marks');
  const notes = createOfficialWorksheet(XLSX.utils, [
    ['Bulk Update Instructions', ''],
    ['1', 'Edit only existing scores. Use AB for absent. Blank cells leave a score unchanged.'],
    ['2', 'Keep the student and subject columns in the workbook.'],
    ['3', 'Open Bulk Update in Marks, select this semester and exam, then upload the edited workbook.'],
  ], 0);
  notes['!cols'] = [{ wch: 28 }, { wch: 100 }];
  XLSX.utils.book_append_sheet(wb, notes, 'Instructions');
  const safeExam = params.examName.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  XLSX.writeFile(wb, `st_theresa_marks_update_semester${params.year}_${safeExam}.xlsx`, { bookType: 'xlsx', cellStyles: true });
}

export async function exportStudentAllExamsToExcel(params: {
  student: { rollNumber: string; name: string; program: string; year: number; semester?: number };
  subjects: Array<{ id: string; name: string; maxMarks?: number | null }>;
  exams: Array<{ id: string; name: string; maxMarks: number }>;
  marks: Array<{ subjectId: string; examId: string; marksObtained: number | null; isAbsent: boolean }>;
}) {
  const XLSX = await getXlsx();
  const byKey = new Map(params.marks.map((m) => [`${m.subjectId}:${m.examId}`, m]));
  const headers = ['Subject', ...params.exams.map((e) => `${e.name}`)];
  const rows = params.subjects.map((sub) => [
    sub.name,
    ...params.exams.map((ex) => {
      const m = byKey.get(`${sub.id}:${ex.id}`);
      if (!m) return '';
      if (m.isAbsent) return 'AB';
      if (m.marksObtained === null) return '';
      return `${m.marksObtained}/${sub.maxMarks ?? ex.maxMarks}`;
    }),
  ]);
  const ws = createOfficialWorksheet(XLSX.utils, [
    [`${params.student.rollNumber} - ${params.student.name} (${params.student.program} Semester ${params.student.semester ?? 1})`],
    [],
    headers,
    ...rows,
  ], 2);
  ws['!cols'] = [{ wch: 18 }, ...params.exams.map(() => ({ wch: 22 }))];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Student Marks');
  XLSX.writeFile(wb, `marks_${params.student.rollNumber.toLowerCase()}.xlsx`, { bookType: 'xlsx' });
}

export async function exportTeachersToExcel(
  teachers: Array<{
    id: string;
    name: string;
    phone: string;
    roleLabelName: string | null;
    qualification: string | null;
    designation: string | null;
    joiningDate: string | null;
    birthday?: string | null;
    emergencyContact: string | null;
    email: string | null;
    status: string;
  }>
) {
  const XLSX = await getXlsx();
  const headers = [...TEACHER_BULK_FIELDS.map(({ column }) => column), 'Status', 'Teacher ID', ...TEACHER_ORIGINAL_COLUMNS];
  const rows = teachers.map((t) => [
    t.name,
    t.phone,
    t.qualification ?? '',
    t.designation ?? '',
    t.joiningDate ? formatDateDMY(t.joiningDate) : '',
    t.birthday ?? '',
    t.email ?? '',
    t.emergencyContact ?? '',
    t.roleLabelName ?? '',
    t.status,
    t.id, ...TEACHER_BULK_FIELDS.map(({ key }) => t[key] ?? ''),
  ]);
  const ws = createOfficialWorksheet(XLSX.utils, [headers, ...rows], 0);
  ws['!cols'] = [26, 14, 30, 26, 18, 17, 28, 18, 20, 14].map((wch) => ({ wch }));
  ws['!cols'].push({ hidden: true }, ...TEACHER_ORIGINAL_COLUMNS.map(() => ({ hidden: true })));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Teachers');
  XLSX.writeFile(wb, 'st_theresa_teachers.xlsx', { bookType: 'xlsx', cellStyles: true });
}

function formatDurationCell(inIso: string | null | undefined, outIso: string | null | undefined): string {
  if (!inIso || !outIso) return '';
  const mins = Math.max(0, Math.round((Date.parse(outIso) - Date.parse(inIso)) / 60000));
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return hrs === 0 ? `${rem}m` : `${hrs}h ${rem}m`;
}

export async function exportDailyAttendanceToExcel(data: AdminAttendanceResponse) {
  const XLSX = await getXlsx();
  const headers = [
    'Date',
    'Teacher Name',
    'Role',
    'Phone',
    'Status',
    'Mode',
    'Punch In (IST)',
    'Punch In Location',
    'In Distance (m)',
    'Punch Out (IST)',
    'Punch Out Location',
    'Out Distance (m)',
    'Duration',
    'WFH Note',
  ];
  const rows = data.items.map((row) => {
    const rec = row.record;
    const status = rec
      ? rec.mode === 'CAMPUS'
        ? 'Present (Campus)'
        : 'Present (WFH)'
      : row.onApprovedLeave
        ? 'Approved Leave'
        : 'Not Punched';
    return [
      data.date,
      row.name,
      row.roleLabelName ?? '',
      row.phone,
      status,
      rec?.mode ?? '',
      rec ? formatIST(rec.punchInAt) : '',
      rec?.punchInLocationName ?? '',
      rec?.punchInDistanceM ?? '',
      rec?.punchOutAt ? formatIST(rec.punchOutAt) : '',
      rec?.punchOutLocationName ?? '',
      rec?.punchOutDistanceM ?? '',
      rec ? formatDurationCell(rec.punchInAt, rec.punchOutAt) : '',
      rec?.wfhNote ?? '',
    ];
  });
  const ws = createOfficialWorksheet(XLSX.utils, [headers, ...rows], 0);
  ws['!cols'] = [
    { wch: 12 },
    { wch: 24 },
    { wch: 18 },
    { wch: 14 },
    { wch: 18 },
    { wch: 10 },
    { wch: 22 },
    { wch: 24 },
    { wch: 14 },
    { wch: 22 },
    { wch: 24 },
    { wch: 14 },
    { wch: 10 },
    { wch: 30 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, `Attendance ${data.date}`.slice(0, 31));
  XLSX.writeFile(wb, `st_theresa_attendance_${data.date}.xlsx`, { bookType: 'xlsx' });
}

export async function exportAttendanceRangeToExcel(data: AdminAttendanceExportResponse) {
  const XLSX = await getXlsx();
  const summaryHeaders = [
    'Teacher Name',
    'Role',
    'Phone',
    'Total Punched Days',
    'Campus Days',
    'WFH Days',
    'Missing Punch-Out',
    'Approved Leave Days (Range)',
  ];
  const summaryRows = data.teachers.map((t) => [
    t.name,
    t.roleLabelName ?? '',
    t.phone,
    t.totalPunchedDays,
    t.campusDays,
    t.wfhDays,
    t.missingPunchOutDays,
    t.approvedLeaveDaysInRange,
  ]);
  const summaryWs = createOfficialWorksheet(XLSX.utils, [
    [`Attendance Summary (${data.startDate} to ${data.endDate})`],
    [],
    summaryHeaders,
    ...summaryRows,
  ], 2);
  summaryWs['!cols'] = [
    { wch: 24 },
    { wch: 18 },
    { wch: 14 },
    { wch: 18 },
    { wch: 14 },
    { wch: 12 },
    { wch: 18 },
    { wch: 24 },
  ];

  const logHeaders = [
    'Date',
    'Teacher Name',
    'Role',
    'Phone',
    'Mode',
    'Punch In (IST)',
    'Punch In Location',
    'In Distance (m)',
    'Punch Out (IST)',
    'Punch Out Location',
    'Out Distance (m)',
    'Duration',
    'WFH Note',
  ];
  const logRows = data.logs.map((r) => [
    r.attendanceDate,
    r.teacherName,
    r.roleLabelName ?? '',
    r.teacherPhone,
    r.mode,
    formatIST(r.punchInAt),
    r.punchInLocationName ?? '',
    r.punchInDistanceM ?? '',
    r.punchOutAt ? formatIST(r.punchOutAt) : '',
    r.punchOutLocationName ?? '',
    r.punchOutDistanceM ?? '',
    formatDurationCell(r.punchInAt, r.punchOutAt),
    r.wfhNote ?? '',
  ]);
  const logWs = createOfficialWorksheet(XLSX.utils, [logHeaders, ...logRows], 0);
  logWs['!cols'] = [
    { wch: 12 },
    { wch: 24 },
    { wch: 18 },
    { wch: 14 },
    { wch: 10 },
    { wch: 22 },
    { wch: 24 },
    { wch: 14 },
    { wch: 22 },
    { wch: 24 },
    { wch: 14 },
    { wch: 10 },
    { wch: 30 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, summaryWs, 'Summary');
  XLSX.utils.book_append_sheet(wb, logWs, 'Punch Logs');
  XLSX.writeFile(
    wb,
    `st_theresa_attendance_${data.startDate}_to_${data.endDate}.xlsx`,
    { bookType: 'xlsx' }
  );
}

export async function exportMyAttendanceToExcel(
  teacherName: string,
  records: TeacherAttendanceRecord[]
) {
  const XLSX = await getXlsx();
  const headers = [
    'Date',
    'Mode',
    'Punch In (IST)',
    'Punch In Location',
    'In Distance (m)',
    'Punch Out (IST)',
    'Punch Out Location',
    'Out Distance (m)',
    'Duration',
    'WFH Note',
  ];
  const rows = records.map((r) => [
    r.attendanceDate,
    r.mode,
    formatIST(r.punchInAt),
    r.punchInLocationName ?? '',
    r.punchInDistanceM ?? '',
    r.punchOutAt ? formatIST(r.punchOutAt) : '',
    r.punchOutLocationName ?? '',
    r.punchOutDistanceM ?? '',
    formatDurationCell(r.punchInAt, r.punchOutAt),
    r.wfhNote ?? '',
  ]);
  const ws = createOfficialWorksheet(XLSX.utils, [
    [`Attendance History - ${teacherName}`],
    [],
    headers,
    ...rows,
  ], 2);
  ws['!cols'] = [
    { wch: 12 },
    { wch: 10 },
    { wch: 22 },
    { wch: 24 },
    { wch: 14 },
    { wch: 22 },
    { wch: 24 },
    { wch: 14 },
    { wch: 10 },
    { wch: 30 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'My Attendance');
  XLSX.writeFile(wb, 'my_attendance.xlsx', { bookType: 'xlsx' });
}

export async function exportAdminLeavesToExcel(
  requests: AdminLeaveRecord[],
  allocations: TeacherLeaveAllocation[]
) {
  const XLSX = await getXlsx();
  const reqHeaders = [
    'Teacher Name',
    'Role',
    'Phone',
    'Start Date',
    'End Date',
    'Days',
    'Status',
    'Teacher Reason',
    'Admin Note',
    'Applied At (IST)',
    'Reviewed At (IST)',
  ];
  const reqRows = requests.map((l) => [
    l.teacherName,
    l.roleLabelName ?? '',
    l.teacherPhone,
    l.startDate,
    l.endDate,
    l.daysCount,
    l.status,
    l.reason ?? '',
    l.adminReason ?? '',
    formatIST(l.createdAt),
    l.reviewedAt ? formatIST(l.reviewedAt) : '',
  ]);
  const reqWs = createOfficialWorksheet(XLSX.utils, [reqHeaders, ...reqRows], 0);
  reqWs['!cols'] = [
    { wch: 24 },
    { wch: 18 },
    { wch: 14 },
    { wch: 12 },
    { wch: 12 },
    { wch: 8 },
    { wch: 12 },
    { wch: 30 },
    { wch: 30 },
    { wch: 22 },
    { wch: 22 },
  ];

  const allocHeaders = [
    'Teacher Name',
    'Role',
    'Phone',
    'Allocated Days',
    'Approved Used',
    'Pending',
    'Available',
  ];
  const allocRows = allocations.map((a) => [
    a.name,
    a.roleLabelName ?? '',
    a.phone,
    a.allocatedDays,
    a.approvedUsedDays,
    a.pendingDays,
    a.availableDays,
  ]);
  const allocWs = createOfficialWorksheet(XLSX.utils, [allocHeaders, ...allocRows], 0);
  allocWs['!cols'] = [
    { wch: 24 },
    { wch: 18 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 10 },
    { wch: 12 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, reqWs, 'Leave Requests');
  XLSX.utils.book_append_sheet(wb, allocWs, 'Leave Balances');
  XLSX.writeFile(wb, 'st_theresa_teacher_leaves.xlsx', { bookType: 'xlsx' });
}

