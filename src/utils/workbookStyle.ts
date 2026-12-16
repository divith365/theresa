import type { utils as worksheetUtils } from 'xlsx-js-style';
import { SPREADSHEET_BANNER_ROWS, SPREADSHEET_BRAND, SPREADSHEET_COLLEGE_NAME } from '../../shared/spreadsheetBranding';

const line = { style: 'thin', color: { rgb: 'CBD5E1' } };
const border = { top: line, bottom: line, left: line, right: line };

export function createOfficialWorksheet(
  utils: typeof worksheetUtils,
  rows: (string | number | boolean | null | undefined)[][],
  headerIndex: number,
) {
  const sheet = utils.aoa_to_sheet([[SPREADSHEET_COLLEGE_NAME], [SPREADSHEET_BRAND], ...rows]);
  const width = rows[headerIndex].length;
  const header = headerIndex + SPREADSHEET_BANNER_ROWS;
  const rowCount = rows.length + SPREADSHEET_BANNER_ROWS;
  sheet['!merges'] = [];
  sheet['!rows'] = Array.from({ length: rowCount }, (_, row) => ({
    hpt: row === 0 ? 30 : row === 1 ? 16 : row === header ? 34 : 23,
  }));

  for (let row = 0; row < rowCount; row++) {
    const original = rows[row - SPREADSHEET_BANNER_ROWS];
    const singleTitle = row < header && original?.[0] && original.slice(1).every((value) => value == null || value === '');
    if ((row < SPREADSHEET_BANNER_ROWS || singleTitle) && width > 1) {
      sheet['!merges'].push({ s: { r: row, c: 0 }, e: { r: row, c: width - 1 } });
    }

    const fill = row === 0 ? '0F5B58' : row === header ? '164E63' :
      row < header ? 'F1F5F9' : row % 2 === 0 ? 'FFFFFF' : 'F1F7FA';
    const whiteText = row === 0 || row === header;
    for (let column = 0; column < width; column++) {
      const address = utils.encode_cell({ r: row, c: column });
      const cell = sheet[address] ??= { t: 's', v: '' };
      cell.s = {
        font: { name: 'Arial', sz: row === 0 ? 15 : row === 1 ? 8 : 10,
          bold: whiteText, color: { rgb: whiteText ? 'FFFFFF' : row === 1 ? '64748B' : '1E293B' } },
        fill: { patternType: 'solid', fgColor: { rgb: fill } },
        alignment: { vertical: 'center', wrapText: row === header },
        ...(row >= header ? { border } : {}),
      };
    }
  }
  return sheet;
}
