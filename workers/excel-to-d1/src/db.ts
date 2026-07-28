import type { D1Database } from '@cloudflare/workers-types';
import type { GasReportRow, ParsedExcelResult, ProcessResult } from './types';

/**
 * D1 database operations for gas report ingestion.
 */

const KV_KEY_PREFIX = 'last_processed';

function kvKey(buyerName: string, reportMonth: string): string {
  return `${KV_KEY_PREFIX}:${buyerName}:${reportMonth}`;
}

/**
 * Fetch the last processed date from KV for a given buyer+month.
 */
export async function getLastProcessedDate(
  kv: KVNamespace,
  buyerName: string,
  reportMonth: string
): Promise<string | null> {
  const val = await kv.get(kvKey(buyerName, reportMonth));
  return val;
}

/**
 * Update the last processed date in KV.
 */
export async function setLastProcessedDate(
  kv: KVNamespace,
  buyerName: string,
  reportMonth: string,
  date: string
): Promise<void> {
  await kv.put(kvKey(buyerName, reportMonth), date);
}

/**
 * Delete all existing rows for a buyer+month (used in overwrite mode).
 */
export async function deleteMonthData(
  db: D1Database,
  buyerName: string,
  reportMonth: string
): Promise<void> {
  await db
    .prepare('DELETE FROM daily_gas_reports WHERE buyer_name = ? AND report_month = ?')
    .bind(buyerName, reportMonth)
    .run();
}

/**
 * Batch-insert rows into D1.
 * D1 has a ~100 variable limit per statement, so we chunk at 8 rows
 * (11 columns × 8 rows = 88 vars, well under the limit).
 */
async function insertBatch(
  db: D1Database,
  buyerName: string,
  reportMonth: string,
  reportYear: number,
  sourceFile: string,
  emailSubject: string | undefined,
  emailReceivedAt: string | undefined,
  rows: GasReportRow[]
): Promise<number> {
  const BATCH_SIZE = 5;
  let inserted = 0;

  const columns = [
    'buyer_name',
    'report_date',
    'nomination_volume_mmscfd',
    'nomination_energy_mmbtu_per_day',
    'supplier_availability_mmbtu_per_day',
    'delivery_volume_mmscfd',
    'delivery_energy_mmbtu_per_day',
    'ghv_btu_per_scf',
    'linepack_energy_bbtu',
    'report_month',
    'report_year',
    'source_file',
    'email_subject',
    'email_received_at',
  ];

  const colList = columns.join(', ');
  const placeholder = `(${columns.map(() => '?').join(', ')})`;

  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const chunk = rows.slice(i, i + BATCH_SIZE);
    const placeholders = chunk.map(() => placeholder).join(', ');
    const sql = `INSERT INTO daily_gas_reports (${colList}) VALUES ${placeholders}`;

    const values: (string | number | null)[] = [];
    for (const row of chunk) {
      values.push(
        buyerName,
        row.reportDate,
        row.nominationVolumeMmscfd,
        row.nominationEnergyMmbtuPerDay,
        row.supplierAvailabilityMmbtuPerDay,
        row.deliveryVolumeMmscfd,
        row.deliveryEnergyMmbtuPerDay,
        row.ghvBtuPerScf,
        row.linepackEnergyBbtu,
        reportMonth,
        reportYear,
        sourceFile,
        emailSubject ?? null,
        emailReceivedAt ?? null
      );
    }

    const stmt = db.prepare(sql).bind(...values);
    const result = await stmt.run();
    inserted += result.meta.changes ?? chunk.length;
  }

  return inserted;
}

/**
 * Main ingestion logic.
 */
export async function ingestToD1(
  db: D1Database,
  kv: KVNamespace,
  parsed: ParsedExcelResult,
  overwrite: boolean,
  emailSubject?: string,
  emailReceivedAt?: string
): Promise<ProcessResult> {
  const { buyerName, reportMonth, reportYear, rows, sourceFile } = parsed;

  const result: ProcessResult = {
    success: false,
    buyerName,
    reportMonth,
    totalRowsInFile: rows.length,
    rowsInserted: 0,
    rowsSkipped: 0,
    lastDateProcessed: null,
    mode: overwrite ? 'overwrite' : 'incremental',
    errors: [],
  };

  if (rows.length === 0) {
    result.errors.push('No valid data rows found in the Excel file.');
    return result;
  }

  // Sort rows by date ascending
  const sortedRows = [...rows].sort((a, b) => a.reportDate.localeCompare(b.reportDate));

  if (overwrite) {
    // ── OVERWRITE MODE ──
    // 1. Delete existing data for this buyer+month
    await deleteMonthData(db, buyerName, reportMonth);

    // 2. Insert all rows
    result.rowsInserted = await insertBatch(
      db, buyerName, reportMonth, reportYear, sourceFile,
      emailSubject, emailReceivedAt, sortedRows
    );

    // 3. Update KV to the last date in this file
    const lastDate = sortedRows[sortedRows.length - 1].reportDate;
    await setLastProcessedDate(kv, buyerName, reportMonth, lastDate);
    result.lastDateProcessed = lastDate;
    result.success = true;
    return result;
  }

  // ── INCREMENTAL MODE ──
  const lastProcessed = await getLastProcessedDate(kv, buyerName, reportMonth);

  // If KV is empty, treat as first upload → insert all rows
  const cutoffDate = lastProcessed ?? '0000-00-00';

  const newRows = sortedRows.filter(r => r.reportDate > cutoffDate);
  result.rowsSkipped = sortedRows.length - newRows.length;

  if (newRows.length === 0) {
    result.success = true;
    result.lastDateProcessed = lastProcessed;
    result.errors.push(`All ${sortedRows.length} rows are already present (last processed: ${lastProcessed}).`);
    return result;
  }

  result.rowsInserted = await insertBatch(
    db, buyerName, reportMonth, reportYear, sourceFile,
    emailSubject, emailReceivedAt, newRows
  );

  const lastDate = newRows[newRows.length - 1].reportDate;
  await setLastProcessedDate(kv, buyerName, reportMonth, lastDate);
  result.lastDateProcessed = lastDate;
  result.success = true;

  return result;
}
