/**
 * Core types for the Excel → D1 gas report pipeline
 */

export interface GasReportRow {
  reportDate: string; // ISO-8601: "2026-06-01"
  nominationVolumeMmscfd: number | null;
  nominationEnergyMmbtuPerDay: number | null;
  supplierAvailabilityMmbtuPerDay: number | null;
  deliveryVolumeMmscfd: number | null;
  deliveryEnergyMmbtuPerDay: number | null;
  ghvBtuPerScf: number | null;
  linepackEnergyBbtu: number | null;
}

export interface ParsedExcelResult {
  buyerName: string;
  reportMonth: string; // e.g. "June 2026"
  reportYear: number; // e.g. 2026
  rows: GasReportRow[];
  sourceFile: string;
}

export interface ProcessOptions {
  buyerName?: string;
  reportMonth?: string; // Override auto-detected month
  overwrite?: boolean; // true = delete existing month data & insert all rows
  emailSubject?: string;
  emailReceivedAt?: string;
}

export interface ProcessResult {
  success: boolean;
  buyerName: string;
  reportMonth: string;
  totalRowsInFile: number;
  rowsInserted: number;
  rowsSkipped: number;
  lastDateProcessed: string | null;
  mode: 'incremental' | 'overwrite';
  errors: string[];
  /** Present when a weekly nominasi workbook yields multiple buyers. */
  format?: 'single' | 'weekly';
  buyersProcessed?: number;
  buyerResults?: ProcessResult[];
}

export interface Env {
  DB: D1Database;
  TRACKER_KV: KVNamespace;
}
