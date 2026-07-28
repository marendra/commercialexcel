/**
 * Local smoke test: parse Weekly Data Nominasi workbook without D1.
 * Usage: npx tsx scripts/test-weekly-parse.ts [path-to-xlsx]
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseGasReportExcel } from '../workers/excel-to-d1/src/parser';

const defaultPath = resolve(
  import.meta.dirname,
  '../Weekly Data Nominasi dan Realisasi update Juli 2026.xlsx'
);

const filePath = process.argv[2] ? resolve(process.argv[2]) : defaultPath;
const buffer = readFileSync(filePath).buffer;

const results = parseGasReportExcel(buffer, filePath.split('/').pop() || 'weekly.xlsx');

console.log(
  JSON.stringify(
    {
      buyers: results.length,
      buyerNames: results.map((r) => r.buyerName).sort(),
      reportMonth: results[0]?.reportMonth,
      sample: results.slice(0, 3).map((r) => ({
        buyer: r.buyerName,
        days: r.rows.length,
        first: r.rows[0],
        last: r.rows[r.rows.length - 1],
      })),
      totalRows: results.reduce((n, r) => n + r.rows.length, 0),
    },
    null,
    2
  )
);
