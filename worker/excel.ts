import * as XLSX from 'xlsx-js-style';
import { HttpError } from './types';
import { marksUploadTemplateError, semesterTemplateLayout, type MarksUploadSelection } from '../shared/semesterTemplates';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_UPLOAD_ROWS = 1000;

export interface ParsedSpreadsheet {
  headers: string[];
  rows: Array<{ rowNumber: number; values: Record<string, string> }>;
  templateSemester?: number;
}

export async function parseUploadedSpreadsheet(file: File, marksUpload?: MarksUploadSelection, dateColumns?: Readonly<Record<string, string>>): Promise<ParsedSpreadsheet> {
  const lower = file.name.toLowerCase();
  if (!lower.endsWith('.xlsx') && !lower.endsWith('.csv') && !lower.endsWith('.xls')) {
    throw new HttpError(400, 'Unsupported file format. Please choose an .xlsx, .xls, or .csv file.');
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new HttpError(400, 'File exceeds the 5 MB maximum limit.');
  }

  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array', cellNF: Boolean(dateColumns) });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new HttpError(400, 'The uploaded file has no sheets.');
  }

  const sheet = workbook.Sheets[firstSheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: false,
    defval: '',
  });

  if (matrix.length === 0) {
    throw new HttpError(400, 'The uploaded file is empty.');
  }

  const layout = semesterTemplateLayout(matrix);
  if (marksUpload) {
    const error = marksUploadTemplateError(matrix, layout, marksUpload);
    if (error) throw new HttpError(400, error);
  }
  const { headerIndex, firstDataIndex, templateSemester } = layout;
  const rawHeaders = (matrix[headerIndex] ?? []).map((h) => String(h ?? '').trim());
  const normalizedHeaders = rawHeaders.map((h) => h.toLowerCase().replace(/\*/g, '').trim());
  if (normalizedHeaders.every((h) => h === '')) {
    throw new HttpError(400, 'Header row is missing or empty.');
  }

  const start = XLSX.utils.decode_range(sheet['!ref'] ?? 'A1').s;

  const rows: ParsedSpreadsheet['rows'] = [];
  for (let i = firstDataIndex; i < matrix.length; i++) {
    const rawRow = matrix[i] ?? [];
    const values: Record<string, string> = {};
    let hasAnyValue = false;

    for (let c = 0; c < normalizedHeaders.length; c++) {
      const key = normalizedHeaders[c];
      if (!key) continue;
      let cellStr = String(rawRow[c] ?? '').trim();
      const dateFormat = dateColumns && Object.hasOwn(dateColumns, key) ? dateColumns[key] : undefined;
      if (dateFormat) {
        const cell = sheet[XLSX.utils.encode_cell({ r: start.r + i, c: start.c + c })];
        if (typeof cell?.v === 'number' && cell.z && XLSX.SSF.is_date(cell.z)) {
          cellStr = XLSX.SSF.format(dateFormat, cell.v, { date1904: workbook.Workbook?.WBProps?.date1904 });
        }
      }
      if (cellStr !== '') hasAnyValue = true;
      values[key] = cellStr;
    }

    if (!hasAnyValue) continue;
    rows.push({ rowNumber: i + 1, values });
  }

  if (rows.length === 0) {
    throw new HttpError(400, 'No data rows found below the header row.');
  }
  if (rows.length > MAX_UPLOAD_ROWS) {
    throw new HttpError(400, `Maximum ${MAX_UPLOAD_ROWS} data rows allowed per upload.`);
  }

  return { headers: normalizedHeaders, rows, templateSemester };
}
