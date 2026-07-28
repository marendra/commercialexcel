import { WorkerEntrypoint } from 'cloudflare:workers';
import type { Env, ProcessOptions, ProcessResult } from './types';
import { parseGasReportExcel } from './parser';
import { ingestToD1 } from './db';

// ───────────────────────────────────────────────────────────────
// HTTP API Handler (for web interface / direct POST)
// ───────────────────────────────────────────────────────────────

export default {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    // CORS preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
        },
      });
    }

    if (request.method !== 'POST') {
      return jsonResponse({ success: false, error: 'Only POST is supported' }, 405);
    }

    try {
      const contentType = request.headers.get('content-type') || '';

      // ── JSON-RPC style call ──
      if (contentType.includes('application/json')) {
        const body = (await request.json()) as {
          method?: string;
          params?: {
            fileBase64?: string;
            filename?: string;
            buyerName?: string;
            reportMonth?: string;
            overwrite?: boolean;
            emailSubject?: string;
            emailReceivedAt?: string;
          };
        };

        if (body.method !== 'processExcel') {
          return jsonResponse({ success: false, error: 'Unknown method. Use "processExcel".' }, 400);
        }

        const params = body.params || {};
        if (!params.fileBase64 || !params.filename) {
          return jsonResponse({ success: false, error: 'fileBase64 and filename are required' }, 400);
        }

        const buffer = base64ToArrayBuffer(params.fileBase64);
        const result = await processExcelBuffer(env, buffer, params.filename, {
          buyerName: params.buyerName,
          reportMonth: params.reportMonth,
          overwrite: params.overwrite ?? false,
          emailSubject: params.emailSubject,
          emailReceivedAt: params.emailReceivedAt,
        });

        return jsonResponse(result, result.success ? 200 : 422);
      }

      // ── Multipart form-data upload ──
      if (contentType.includes('multipart/form-data')) {
        const formData = await request.formData();
        const file = formData.get('file');
        if (!(file instanceof File)) {
          return jsonResponse({ success: false, error: 'Missing "file" in form-data' }, 400);
        }

        const options: ProcessOptions = {
          buyerName: stringOrUndefined(formData.get('buyerName')),
          reportMonth: stringOrUndefined(formData.get('reportMonth')),
          overwrite: formData.get('overwrite') === 'true',
          emailSubject: stringOrUndefined(formData.get('emailSubject')),
          emailReceivedAt: stringOrUndefined(formData.get('emailReceivedAt')),
        };

        const buffer = await file.arrayBuffer();
        const result = await processExcelBuffer(env, buffer, file.name, options);
        return jsonResponse(result, result.success ? 200 : 422);
      }

      return jsonResponse(
        { success: false, error: 'Content-Type must be multipart/form-data or application/json' },
        400
      );
    } catch (err: any) {
      return jsonResponse({ success: false, error: err.message || 'Internal error' }, 500);
    }
  },
};

// ───────────────────────────────────────────────────────────────
// RPC Entrypoint (for Cloudflare Worker-to-Worker calls)
// ───────────────────────────────────────────────────────────────

export class ExcelProcessor extends WorkerEntrypoint<Env> {
  /**
   * Process an Excel file via RPC.
   *
   * @param fileBuffer  Raw ArrayBuffer of the Excel file
   * @param filename    Original filename (used for buyer detection & month parsing)
   * @param options     Processing flags (buyerName, reportMonth, overwrite, etc.)
   */
  async processFile(
    fileBuffer: ArrayBuffer,
    filename: string,
    options: ProcessOptions = {}
  ): Promise<ProcessResult> {
    return processExcelBuffer(this.env, fileBuffer, filename, options);
  }
}

// ───────────────────────────────────────────────────────────────
// Shared business logic
// ───────────────────────────────────────────────────────────────

async function processExcelBuffer(
  env: Env,
  buffer: ArrayBuffer,
  filename: string,
  options: ProcessOptions
): Promise<ProcessResult> {
  const parsedList = parseGasReportExcel(buffer, filename, options);

  if (parsedList.length === 0) {
    return {
      success: false,
      buyerName: options.buyerName ?? 'Unknown',
      reportMonth: options.reportMonth ?? '',
      totalRowsInFile: 0,
      rowsInserted: 0,
      rowsSkipped: 0,
      lastDateProcessed: null,
      mode: options.overwrite ? 'overwrite' : 'incremental',
      errors: ['No valid data rows found in the Excel file.'],
    };
  }

  if (parsedList.length === 1) {
    const result = await ingestToD1(
      env.DB,
      env.TRACKER_KV,
      parsedList[0],
      options.overwrite ?? false,
      options.emailSubject,
      options.emailReceivedAt
    );
    return { ...result, format: 'single' };
  }

  const buyerResults: ProcessResult[] = [];
  for (const parsed of parsedList) {
    const result = await ingestToD1(
      env.DB,
      env.TRACKER_KV,
      parsed,
      options.overwrite ?? false,
      options.emailSubject,
      options.emailReceivedAt
    );
    buyerResults.push(result);
  }

  const success = buyerResults.every((r) => r.success);
  const reportMonth = parsedList[0].reportMonth;
  const totalRowsInFile = buyerResults.reduce((n, r) => n + r.totalRowsInFile, 0);
  const rowsInserted = buyerResults.reduce((n, r) => n + r.rowsInserted, 0);
  const rowsSkipped = buyerResults.reduce((n, r) => n + r.rowsSkipped, 0);
  const errors = buyerResults.flatMap((r) => r.errors);

  const lastDates = buyerResults.map((r) => r.lastDateProcessed).filter((d): d is string => !!d);
  lastDates.sort();

  return {
    success,
    buyerName: `Weekly workbook (${parsedList.length} buyers)`,
    reportMonth,
    totalRowsInFile,
    rowsInserted,
    rowsSkipped,
    lastDateProcessed: lastDates.length > 0 ? lastDates[lastDates.length - 1] : null,
    mode: options.overwrite ? 'overwrite' : 'incremental',
    errors,
    format: 'weekly',
    buyersProcessed: parsedList.length,
    buyerResults,
  };
}

// ───────────────────────────────────────────────────────────────
// Helpers
// ───────────────────────────────────────────────────────────────

function jsonResponse(data: object, status: number): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
    },
  });
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function stringOrUndefined(val: FormDataEntryValue | null): string | undefined {
  if (typeof val === 'string' && val.trim().length > 0) return val.trim();
  return undefined;
}
