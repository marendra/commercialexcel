import * as XLSX from 'xlsx';
import type { GasReportRow, ParsedExcelResult, ProcessOptions } from './types';

/**
 * Weekly "Data Nominasi dan Realisasi" workbook parser.
 *
 * Structure (2026 format):
 * - Filename often starts with "Weekly Data Nominasi"
 * - Sheet name: "Juli (2026)" (Indonesian month + year in parentheses)
 * - Row 2: headers — repeating buyer blocks starting with "Usulan Nominasi …"
 * - Column A: day of month (1–31); summary rows (Average/TOTAL) are skipped
 */

const ID_MONTH_TO_EN: Record<string, string> = {
  januari: 'January',
  februari: 'February',
  maret: 'March',
  april: 'April',
  mei: 'May',
  juni: 'June',
  juli: 'July',
  agustus: 'August',
  september: 'September',
  oktober: 'October',
  november: 'November',
  desember: 'December',
};

type ColumnKind = 'usulan' | 'revisi' | 'kesanggupan' | 'volume' | 'ghv' | 'energy';

interface BuyerColumns {
  buyerName: string;
  usulanCol?: number;
  revisiCol?: number;
  kesanggupanCols: number[];
  volumeCols: number[];
  ghvCols: number[];
  energyCols: number[];
}

function normalizeHeader(raw: string | number | undefined): string {
  return String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseNumber(raw: string | number | undefined): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw === 'number') {
    return isNaN(raw) ? null : raw;
  }
  const cleaned = String(raw).replace(/,/g, '').trim();
  if (cleaned === '' || cleaned === '-' || cleaned.startsWith('#')) return null;
  const n = parseFloat(cleaned);
  return isNaN(n) ? null : n;
}

function cellValue(worksheet: XLSX.WorkSheet, r: number, c: number): string | number | undefined {
  return worksheet[XLSX.utils.encode_cell({ r, c })]?.v as string | number | undefined;
}

function isSegmentStart(header: string): boolean {
  const l = header.toLowerCase();
  if (l.startsWith('usulan nominasi ')) return true;
  if (l.includes('nominasi') && l.includes('(mmbtu)') && !l.startsWith('revisi') && !l.startsWith('kesanggupan')) {
    return true;
  }
  return false;
}

function buyerNameFromSegmentStart(header: string): string {
  const usulan = header.match(/^Usulan Nominasi\s+(.+?)\s*\(MMBTU\)$/i);
  if (usulan) return usulan[1].trim();

  const glued = header.match(/^(.+?)Nominasi\s*\(MMBTU\)$/i);
  if (glued) return glued[1].trim();

  const spaced = header.match(/^(.+?)\s+Nominasi\s*\(MMBTU\)$/i);
  if (spaced) return spaced[1].trim();

  return header;
}

function classifyColumn(header: string): ColumnKind | null {
  const l = header.toLowerCase();
  if (l.startsWith('revisi nominasi')) return 'revisi';
  if (l.startsWith('kesanggupan nominasi')) return 'kesanggupan';
  if (l.includes('(mmscf)')) return 'volume';
  if (l.includes('actual ghv')) return 'ghv';
  if (l.includes('actual') && l.includes('(mmbtu)')) return 'energy';
  if (l.startsWith('usulan nominasi')) return 'usulan';
  if (l.includes('nominasi') && l.includes('(mmbtu)')) return 'usulan';
  return null;
}

function buildBuyerColumnGroups(headers: string[]): BuyerColumns[] {
  const groups: BuyerColumns[] = [];
  let current: BuyerColumns | null = null;

  for (let c = 0; c < headers.length; c++) {
    const header = headers[c];
    if (!header || header.toLowerCase() === 'date') continue;

    if (isSegmentStart(header)) {
      current = {
        buyerName: buyerNameFromSegmentStart(header),
        kesanggupanCols: [],
        volumeCols: [],
        ghvCols: [],
        energyCols: [],
      };
      groups.push(current);
    }

    if (!current) continue;

    const kind = classifyColumn(header);
    switch (kind) {
      case 'usulan':
        current.usulanCol = c;
        break;
      case 'revisi':
        current.revisiCol = c;
        break;
      case 'kesanggupan':
        current.kesanggupanCols.push(c);
        break;
      case 'volume':
        current.volumeCols.push(c);
        break;
      case 'ghv':
        current.ghvCols.push(c);
        break;
      case 'energy':
        current.energyCols.push(c);
        break;
      default:
        break;
    }
  }

  return groups;
}

function sumColumns(worksheet: XLSX.WorkSheet, row: number, cols: number[]): number | null {
  let total = 0;
  let any = false;
  for (const c of cols) {
    const n = parseNumber(cellValue(worksheet, row, c));
    if (n !== null) {
      total += n;
      any = true;
    }
  }
  return any ? total : null;
}

function weightedGhv(
  worksheet: XLSX.WorkSheet,
  row: number,
  ghvCols: number[],
  volumeCols: number[]
): number | null {
  if (ghvCols.length === 1 && volumeCols.length <= 1) {
    return parseNumber(cellValue(worksheet, row, ghvCols[0]));
  }

  let weighted = 0;
  let weightSum = 0;
  const pairs = Math.min(ghvCols.length, volumeCols.length);

  for (let i = 0; i < pairs; i++) {
    const ghv = parseNumber(cellValue(worksheet, row, ghvCols[i]));
    const vol = parseNumber(cellValue(worksheet, row, volumeCols[i]));
    if (ghv !== null && vol !== null && vol > 0) {
      weighted += ghv * vol;
      weightSum += vol;
    }
  }

  if (weightSum > 0) return weighted / weightSum;

  if (ghvCols.length > 0) {
    const values = ghvCols
      .map((c) => parseNumber(cellValue(worksheet, row, c)))
      .filter((n): n is number => n !== null);
    if (values.length > 0) {
      return values.reduce((a, b) => a + b, 0) / values.length;
    }
  }

  return null;
}

export function isWeeklyNominasiFilename(filename: string): boolean {
  return filename.toLowerCase().includes('weekly data nominasi');
}

export function worksheetLooksLikeWeeklyNominasi(worksheet: XLSX.WorkSheet): boolean {
  const range = XLSX.utils.decode_range(worksheet['!ref'] || 'A1');
  for (let c = 0; c <= Math.min(range.e.c, 120); c++) {
    const val = normalizeHeader(cellValue(worksheet, 1, c));
    if (val.toLowerCase().startsWith('usulan nominasi ')) {
      return true;
    }
  }
  return false;
}

export function parseMonthYearFromSheetName(sheetName: string): { reportMonth: string; reportYear: number } | null {
  const match = sheetName.match(/^(.+?)\s*\(\s*(\d{4})\s*\)\s*$/);
  if (!match) return null;

  const idMonth = match[1].trim().toLowerCase();
  const year = parseInt(match[2], 10);
  const enMonth = ID_MONTH_TO_EN[idMonth];
  if (!enMonth || isNaN(year)) return null;

  return { reportMonth: `${enMonth} ${year}`, reportYear: year };
}

export function parseMonthYearFromWeeklyFilename(filename: string): { reportMonth: string; reportYear: number } | null {
  const lower = filename.toLowerCase();
  for (const [id, en] of Object.entries(ID_MONTH_TO_EN)) {
    const re = new RegExp(`\\b${id}\\b[^\\d]*(\\d{4})`, 'i');
    const m = lower.match(re);
    if (m) {
      const year = parseInt(m[1], 10);
      if (!isNaN(year)) return { reportMonth: `${en} ${year}`, reportYear: year };
    }
  }
  return null;
}

function pickWeeklySheet(workbook: XLSX.WorkBook): { sheetName: string; worksheet: XLSX.WorkSheet } {
  for (const sheetName of workbook.SheetNames) {
    const worksheet = workbook.Sheets[sheetName];
    if (worksheetLooksLikeWeeklyNominasi(worksheet)) {
      return { sheetName, worksheet };
    }
  }
  const sheetName = workbook.SheetNames[0];
  return { sheetName, worksheet: workbook.Sheets[sheetName] };
}

function dayToIsoDate(day: number, reportYear: number, reportMonth: string): string | null {
  const monthName = reportMonth.split(' ')[0];
  const monthIndex = new Date(`${monthName} 1, ${reportYear}`).getMonth();
  if (isNaN(monthIndex) || day < 1 || day > 31) return null;

  const iso = `${reportYear}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const check = new Date(`${iso}T12:00:00Z`);
  if (check.getUTCDate() !== day) return null;
  return iso;
}

function parseDayOfMonth(raw: string | number | undefined): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw < 1 || raw > 31) return null;
    return raw;
  }
  const s = String(raw).trim().toLowerCase();
  if (s === 'average' || s === 'total') return null;
  const n = parseInt(s, 10);
  if (isNaN(n) || n < 1 || n > 31) return null;
  return n;
}

export function parseWeeklyNominasiWorkbook(
  workbook: XLSX.WorkBook,
  filename: string,
  options: ProcessOptions = {}
): ParsedExcelResult[] {
  const { sheetName, worksheet } = pickWeeklySheet(workbook);
  const range = XLSX.utils.decode_range(worksheet['!ref'] || 'A1');

  const headers: string[] = [];
  for (let c = 0; c <= range.e.c; c++) {
    headers.push(normalizeHeader(cellValue(worksheet, 1, c)));
  }

  const buyerGroups = buildBuyerColumnGroups(headers);
  if (buyerGroups.length === 0) {
    return [];
  }

  let reportMonth: string;
  let reportYear: number;

  if (options.reportMonth) {
    const parts = options.reportMonth.split(' ');
    reportMonth = options.reportMonth;
    reportYear = parseInt(parts[parts.length - 1], 10) || new Date().getFullYear();
  } else {
    const fromSheet = parseMonthYearFromSheetName(sheetName);
    const fromFile = parseMonthYearFromWeeklyFilename(filename);
    const derived = fromSheet ?? fromFile;
    if (derived) {
      reportMonth = derived.reportMonth;
      reportYear = derived.reportYear;
    } else {
      const now = new Date();
      reportMonth = `${now.toLocaleString('en-US', { month: 'long' })} ${now.getFullYear()}`;
      reportYear = now.getFullYear();
    }
  }

  const resultsByBuyer = new Map<string, GasReportRow[]>();

  for (let r = 2; r <= range.e.r; r++) {
    const day = parseDayOfMonth(cellValue(worksheet, r, 0));
    if (day === null) continue;

    const reportDate = dayToIsoDate(day, reportYear, reportMonth);
    if (!reportDate) continue;

    for (const group of buyerGroups) {
      const usulan = group.usulanCol !== undefined ? parseNumber(cellValue(worksheet, r, group.usulanCol)) : null;
      const revisi = group.revisiCol !== undefined ? parseNumber(cellValue(worksheet, r, group.revisiCol)) : null;
      const nominationEnergy = usulan ?? revisi;

      const supplierAvailability = sumColumns(worksheet, r, group.kesanggupanCols);
      const deliveryVolume = sumColumns(worksheet, r, group.volumeCols);
      const deliveryEnergy = sumColumns(worksheet, r, group.energyCols);
      const ghv = weightedGhv(worksheet, r, group.ghvCols, group.volumeCols);

      const hasData =
        nominationEnergy !== null ||
        supplierAvailability !== null ||
        deliveryVolume !== null ||
        deliveryEnergy !== null ||
        ghv !== null;

      if (!hasData) continue;

      let nominationVolume: number | null = null;
      if (nominationEnergy !== null && ghv !== null && ghv > 0) {
        nominationVolume = nominationEnergy / ghv;
      }

      const row: GasReportRow = {
        reportDate,
        nominationVolumeMmscfd: nominationVolume,
        nominationEnergyMmbtuPerDay: nominationEnergy,
        supplierAvailabilityMmbtuPerDay: supplierAvailability,
        deliveryVolumeMmscfd: deliveryVolume,
        deliveryEnergyMmbtuPerDay: deliveryEnergy,
        ghvBtuPerScf: ghv,
        linepackEnergyBbtu: null,
      };

      const existing = resultsByBuyer.get(group.buyerName) ?? [];
      existing.push(row);
      resultsByBuyer.set(group.buyerName, existing);
    }
  }

  const parsed: ParsedExcelResult[] = [];
  for (const [buyerName, rows] of resultsByBuyer) {
    rows.sort((a, b) => a.reportDate.localeCompare(b.reportDate));
    parsed.push({
      buyerName,
      reportMonth,
      reportYear,
      rows,
      sourceFile: filename,
    });
  }

  parsed.sort((a, b) => a.buyerName.localeCompare(b.buyerName));
  return parsed;
}
