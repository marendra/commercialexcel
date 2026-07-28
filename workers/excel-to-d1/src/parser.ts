import * as XLSX from 'xlsx';
import type { GasReportRow, ParsedExcelResult, ProcessOptions } from './types';
import {
  isWeeklyNominasiFilename,
  parseWeeklyNominasiWorkbook,
  worksheetLooksLikeWeeklyNominasi,
} from './weekly-nominasi-parser';

/**
 * Parse a gas report Excel file (both .xls and .xlsx).
 *
 * Supports two formats:
 *   1. PLN Duri monthly summary (sheet "PLN DURI-frm")
 *   2. PLN EPI daily nomination form (sheet "Nomination")
 */

const MONTH_MAP: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

// ── Date parsing ───────────────────────────────────────────────

function parseReportDate(raw: string | number | undefined): string | null {
  if (raw === undefined || raw === null || raw === '') return null;

  if (typeof raw === 'number') {
    const d = XLSX.SSF.parse_date_code(raw);
    if (!d) return null;
    const year = d.y < 50 ? 2000 + d.y : d.y;
    return `${year}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
  }

  const s = String(raw).trim();
  if (!s) return null;

  // Pattern: "1-Jun-26" or "01-Jun-2026" or "1/Jun/26"
  const match = s.match(/^(\d{1,2})[-\/\s]([A-Za-z]{3})[-\/\s](\d{2,4})$/);
  if (match) {
    const day = parseInt(match[1], 10);
    const monAbbr = match[2].toLowerCase();
    let year = parseInt(match[3], 10);
    if (year < 50) year += 2000;
    else if (year < 100) year += 1900;

    const month = MONTH_MAP[monAbbr];
    if (!month || day < 1 || day > 31) return null;

    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  const d = new Date(s);
  if (!isNaN(d.getTime())) {
    return d.toISOString().split('T')[0];
  }

  return null;
}

// ── Number parsing ─────────────────────────────────────────────

function parseNumber(raw: string | number | undefined): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw === 'number') {
    if (isNaN(raw)) return null;
    return raw;
  }

  const cleaned = String(raw)
    .replace(/,/g, '')
    .trim();

  if (cleaned === '' || cleaned === '-') return null;

  const n = parseFloat(cleaned);
  return isNaN(n) ? null : n;
}

// ── Buyer / Month derivation ───────────────────────────────────

function deriveBuyerName(filename: string, override?: string): string {
  if (override) return override;
  const lower = filename.toLowerCase();
  if (lower.includes('pln duri')) return 'PLN Duri';
  if (lower.includes('pln epi')) return 'PLN Epi';
  if (lower.includes('mepg')) return 'PLN Duri';
  return 'Unknown';
}

function deriveReportMonth(filename: string): { reportMonth: string; reportYear: number } | null {
  const match = filename.match(/([A-Za-z]+)\s+(?:\d{1,2},?\s+)?(\d{4})/);
  if (match) {
    const monthName = match[1];
    const year = parseInt(match[2], 10);
    return { reportMonth: `${monthName} ${year}`, reportYear: year };
  }
  return null;
}

// ── Format detection ───────────────────────────────────────────

function detectFormat(worksheet: XLSX.WorkSheet): 'pln-duri' | 'pln-epi' | 'unknown' {
  const range = XLSX.utils.decode_range(worksheet['!ref'] || 'A1');

  // Scan first ~15 rows for identifying text
  for (let r = 0; r <= Math.min(range.e.r, 15); r++) {
    for (let c = 0; c <= Math.min(range.e.c, 15); c++) {
      const cell = worksheet[XLSX.utils.encode_cell({ r, c })];
      const val = String(cell?.v || '').toLowerCase();
      if (val.includes('daily gas request form pln epi') || val.includes('pln epi daily nomination')) {
        return 'pln-epi';
      }
      if (val.includes('pln duri') && val.includes('daily gas transportation report')) {
        return 'pln-duri';
      }
    }
  }

  // Fallback: sheet name hints (only reliable for .xlsx where we have sheet names)
  // The caller already has sheetName, but we keep this for robustness.
  return 'unknown';
}

// ── PLN Duri parser ────────────────────────────────────────────

function parsePlnDuri(
  worksheet: XLSX.WorkSheet,
  filename: string,
  options: ProcessOptions
): ParsedExcelResult {
  const range = XLSX.utils.decode_range(worksheet['!ref'] || 'A1');
  const rows: GasReportRow[] = [];
  const START_ROW = 9;

  for (let r = START_ROW; r <= range.e.r; r++) {
    const cellA = worksheet[XLSX.utils.encode_cell({ r, c: 0 })];
    const cellB = worksheet[XLSX.utils.encode_cell({ r, c: 1 })];
    const cellC = worksheet[XLSX.utils.encode_cell({ r, c: 2 })];
    const cellD = worksheet[XLSX.utils.encode_cell({ r, c: 3 })];
    const cellE = worksheet[XLSX.utils.encode_cell({ r, c: 4 })];
    const cellF = worksheet[XLSX.utils.encode_cell({ r, c: 5 })];
    const cellG = worksheet[XLSX.utils.encode_cell({ r, c: 6 })];

    const rawDate = cellA?.v;
    if (rawDate === undefined || rawDate === null || rawDate === '') {
      if (!cellB?.v && !cellC?.v && !cellD?.v) {
        continue;
      }
    }

    const reportDate = parseReportDate(rawDate);
    if (!reportDate) {
      continue;
    }

    const nominationEnergy = parseNumber(cellB?.v);
    const supplierAvailability = parseNumber(cellC?.v);
    const deliveryVolume = parseNumber(cellD?.v);
    const deliveryEnergy = parseNumber(cellE?.v);
    const ghv = parseNumber(cellF?.v);
    const linepack = parseNumber(cellG?.v);

    const hasData =
      nominationEnergy !== null ||
      supplierAvailability !== null ||
      deliveryVolume !== null ||
      deliveryEnergy !== null ||
      ghv !== null ||
      linepack !== null;

    if (!hasData) {
      continue;
    }

    let nominationVolume: number | null = null;
    if (nominationEnergy !== null && ghv !== null && ghv > 0) {
      nominationVolume = nominationEnergy / ghv;
    }

    rows.push({
      reportDate,
      nominationVolumeMmscfd: nominationVolume,
      nominationEnergyMmbtuPerDay: nominationEnergy,
      supplierAvailabilityMmbtuPerDay: supplierAvailability,
      deliveryVolumeMmscfd: deliveryVolume,
      deliveryEnergyMmbtuPerDay: deliveryEnergy,
      ghvBtuPerScf: ghv,
      linepackEnergyBbtu: linepack,
    });
  }

  const buyerName = deriveBuyerName(filename, options.buyerName);

  let reportMonth: string;
  let reportYear: number;

  if (options.reportMonth) {
    const parts = options.reportMonth.split(' ');
    reportMonth = options.reportMonth;
    reportYear = parseInt(parts[parts.length - 1], 10) || new Date().getFullYear();
  } else {
    const derived = deriveReportMonth(filename);
    if (derived) {
      reportMonth = derived.reportMonth;
      reportYear = derived.reportYear;
    } else {
      const now = new Date();
      reportMonth = `${now.toLocaleString('en-US', { month: 'long' })} ${now.getFullYear()}`;
      reportYear = now.getFullYear();
    }
  }

  return {
    buyerName,
    reportMonth,
    reportYear,
    rows,
    sourceFile: filename,
  };
}

// ── PLN EPI parser ─────────────────────────────────────────────

function parsePlnEpi(
  worksheet: XLSX.WorkSheet,
  filename: string,
  options: ProcessOptions
): ParsedExcelResult {
  const range = XLSX.utils.decode_range(worksheet['!ref'] || 'A1');

  let gasDay: string | null = null;
  let nominationEnergy: number | null = null;
  let supplierAvailability: number | null = null;

  // 1. Find the gas day date.
  //    The form usually has "Gas Day :" text in one cell and the date nearby.
  //    We first try to find a row that mentions "gas day" and read the date
  //    from any cell in that row. Fallback: first date in the header area.
  for (let r = 0; r <= Math.min(range.e.r, 10); r++) {
    let rowHasGasDayLabel = false;
    for (let c = 0; c <= Math.min(range.e.c, 15); c++) {
      const cell = worksheet[XLSX.utils.encode_cell({ r, c })];
      const val = String(cell?.v || '').toLowerCase();
      if (val.includes('gas day')) {
        rowHasGasDayLabel = true;
        break;
      }
    }
    if (rowHasGasDayLabel) {
      for (let c = 0; c <= Math.min(range.e.c, 15); c++) {
        const cell = worksheet[XLSX.utils.encode_cell({ r, c })];
        const parsed = parseReportDate(cell?.v);
        if (parsed) {
          gasDay = parsed;
          break;
        }
      }
    }
    if (gasDay) break;
  }

  // Fallback: first valid date in the first 10 rows
  if (!gasDay) {
    for (let r = 0; r <= Math.min(range.e.r, 10); r++) {
      for (let c = 0; c <= Math.min(range.e.c, 15); c++) {
        const cell = worksheet[XLSX.utils.encode_cell({ r, c })];
        const parsed = parseReportDate(cell?.v);
        if (parsed) {
          gasDay = parsed;
          break;
        }
      }
      if (gasDay) break;
    }
  }

  // 2. Find the Firm / TOTAL row and read nominated quantity & availability
  for (let r = 0; r <= range.e.r; r++) {
    const nameCell = worksheet[XLSX.utils.encode_cell({ r, c: 1 })]; // column B
    const name = String(nameCell?.v || '').trim().toLowerCase();

    if (name === 'firm' || name === 'total') {
      // Column D = PLN EPI Nominated Quantity (MMBTU/d)
      // Column E = MEPG Gas Availability (MMBTU/d)
      const nomCell = worksheet[XLSX.utils.encode_cell({ r, c: 3 })];
      const availCell = worksheet[XLSX.utils.encode_cell({ r, c: 4 })];

      const nom = parseNumber(nomCell?.v);
      const avail = parseNumber(availCell?.v);

      if (nom !== null) {
        nominationEnergy = nom;
      }
      if (avail !== null) {
        supplierAvailability = avail;
      }

      // Prefer "Firm" row, but if we hit "TOTAL" and already have data, keep it
      if (name === 'firm') {
        break;
      }
    }
  }

  const rows: GasReportRow[] = [];

  if (gasDay && nominationEnergy !== null) {
    rows.push({
      reportDate: gasDay,
      nominationVolumeMmscfd: null, // no GHV provided in EPI form
      nominationEnergyMmbtuPerDay: nominationEnergy,
      supplierAvailabilityMmbtuPerDay: supplierAvailability,
      deliveryVolumeMmscfd: null,
      deliveryEnergyMmbtuPerDay: null,
      ghvBtuPerScf: null,
      linepackEnergyBbtu: null,
    });
  }

  const buyerName = options.buyerName || deriveBuyerName(filename);

  // Derive month from the gas day or filename
  let reportMonth: string;
  let reportYear: number;

  if (options.reportMonth) {
    const parts = options.reportMonth.split(' ');
    reportMonth = options.reportMonth;
    reportYear = parseInt(parts[parts.length - 1], 10) || new Date().getFullYear();
  } else if (gasDay) {
    const d = new Date(gasDay + 'T00:00:00');
    reportMonth = `${d.toLocaleString('en-US', { month: 'long' })} ${d.getFullYear()}`;
    reportYear = d.getFullYear();
  } else {
    const derived = deriveReportMonth(filename);
    if (derived) {
      reportMonth = derived.reportMonth;
      reportYear = derived.reportYear;
    } else {
      const now = new Date();
      reportMonth = `${now.toLocaleString('en-US', { month: 'long' })} ${now.getFullYear()}`;
      reportYear = now.getFullYear();
    }
  }

  return {
    buyerName,
    reportMonth,
    reportYear,
    rows,
    sourceFile: filename,
  };
}

// ── Main entry ─────────────────────────────────────────────────

export function parseGasReportExcel(
  buffer: ArrayBuffer,
  filename: string,
  options: ProcessOptions = {}
): ParsedExcelResult[] {
  const workbook = XLSX.read(new Uint8Array(buffer), { type: 'array' });

  const weeklySheet = workbook.SheetNames.find((name) =>
    worksheetLooksLikeWeeklyNominasi(workbook.Sheets[name])
  );
  if (isWeeklyNominasiFilename(filename) || weeklySheet) {
    return parseWeeklyNominasiWorkbook(workbook, filename, options);
  }

  const sheetName = workbook.SheetNames[0];
  const worksheet = workbook.Sheets[sheetName];

  const format = detectFormat(worksheet);

  if (format === 'pln-epi') {
    return [parsePlnEpi(worksheet, filename, options)];
  }

  // Default to PLN Duri parser for 'pln-duri' and unknown formats
  return [parsePlnDuri(worksheet, filename, options)];
}
