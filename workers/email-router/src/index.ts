import PostalMime from 'postal-mime';

/**
 * Email Router Worker
 *
 * Receives emails forwarded to mail@data.marendra.com,
 * parses them to identify the report type, extracts Excel attachments,
 * and forwards them to the Excel-to-D1 processor worker via RPC.
 *
 * Setup:
 *   1. Deploy this worker
 *   2. In Cloudflare Dashboard → Email Routing → Routes:
 *      - Add catch-all or specific route for mail@data.marendra.com
 *      - Action: "Send to a Worker" → select this worker
 *   3. Configure your Outlook to auto-forward emails containing
 *      "MEPG - PLN Duri & PLTGU Riau Daily Notification" to mail@data.marendra.com
 */

interface Env {
  // Service binding to the Excel processor (used as direct fetch fallback)
  EXCEL_PROCESSOR?: Fetcher;
}

// ── Authorized sender ──
const ALLOWED_SENDER = 'arif.marendra@medcoenergi.com';

// ── Report patterns ──
// Maps a lowercase search pattern → buyer name
const REPORT_PATTERNS: { pattern: string; buyerName: string }[] = [
  {
    pattern: 'weekly data nominasi',
    buyerName: '__weekly_workbook__',
  },
  {
    pattern: 'mepg - pln duri & pltgu riau daily notification',
    buyerName: 'PLN Duri',
  },
  {
    pattern: 'pln duri',
    buyerName: 'PLN Duri',
  },
  {
    pattern: 'pln epi',
    buyerName: 'PLN Epi',
  },
  {
    pattern: 'mepg',
    buyerName: 'PLN Duri', // fallback for MEPG reports
  },
];

export default {
  async email(message: ForwardableEmailMessage, env: Env, _ctx: ExecutionContext) {
    const receivedAt = new Date().toISOString();

    // ── 1. Read & parse raw email ──
    const raw = new Response(message.raw);
    const arrayBuffer = await raw.arrayBuffer();
    const parsed = await PostalMime.parse(arrayBuffer);

    const fromAddress = (parsed.from?.address || message.from || '').toLowerCase().trim();
    const subject = parsed.subject || '';
    const textBody = parsed.text || '';
    const htmlBody = parsed.html || '';

    console.log(`📧 Email from: ${fromAddress} | Subject: ${subject}`);

    // ── 2. Validate sender ──
    // Since it's auto-forwarded from Outlook, the From should be the corporate email.
    // We also allow any @medcoenergi.com sender as a safety net.
    if (!fromAddress.includes(ALLOWED_SENDER) && !fromAddress.endsWith('@medcoenergi.com')) {
      console.log(`⛔ Unauthorized sender: ${fromAddress}. Rejecting.`);
      message.setReject(`Unauthorized sender: ${fromAddress}`);
      return;
    }

    // ── 3. Detect report type ──
    // Search in subject AND body (forwarded emails often have the original subject in the body)
    const searchableText = `${subject} ${textBody} ${htmlBody || ''}`.toLowerCase();

    let matchedBuyer: string | undefined;
    for (const { pattern, buyerName } of REPORT_PATTERNS) {
      if (searchableText.includes(pattern)) {
        matchedBuyer = buyerName;
        console.log(`✅ Matched pattern: "${pattern}" → buyer: ${buyerName}`);
        break;
      }
    }

    if (!matchedBuyer) {
      console.log(`❌ No report pattern matched. Search text snippet: ${searchableText.slice(0, 200)}`);
      message.setReject('No recognized report pattern found in email');
      return;
    }

    // ── 4. Extract Excel attachments ──
    const attachments = parsed.attachments || [];
    const excelAttachments = attachments.filter((att) => {
      const name = (att.filename || '').toLowerCase();
      return name.endsWith('.xlsx') || name.endsWith('.xls');
    });

    if (excelAttachments.length === 0) {
      console.log(`❌ No Excel attachments found. Total attachments: ${attachments.length}`);
      message.setReject('No Excel attachment found');
      return;
    }

    console.log(`📎 Found ${excelAttachments.length} Excel attachment(s)`);

    // ── 5. Call Excel Processor via HTTP POST ──
    const processorUrl = 'https://excel-to-d1-worker.marendra.workers.dev';
    const results: any[] = [];

    for (const attachment of excelAttachments) {
      const filename = attachment.filename || 'report.xlsx';
      const isWeeklyWorkbook =
        matchedBuyer === '__weekly_workbook__' ||
        filename.toLowerCase().includes('weekly data nominasi');

      try {
        // postal-mime returns content as Uint8Array; ensure we pass an ArrayBuffer
        let content: ArrayBuffer;
        if (attachment.content instanceof Uint8Array) {
          content = attachment.content.buffer.slice(
            attachment.content.byteOffset,
            attachment.content.byteOffset + attachment.content.byteLength
          );
        } else if (Array.isArray(attachment.content)) {
          content = new Uint8Array(attachment.content).buffer;
        } else {
          content = attachment.content as ArrayBuffer;
        }

        console.log(
          `🚀 Processing ${filename} (${content.byteLength} bytes) for ${isWeeklyWorkbook ? 'weekly workbook' : matchedBuyer}`
        );

        const base64 = arrayBufferToBase64(content);

        const params: Record<string, unknown> = {
          fileBase64: base64,
          filename,
          overwrite: false,
          emailSubject: subject,
          emailReceivedAt: receivedAt,
        };
        if (!isWeeklyWorkbook) {
          params.buyerName = matchedBuyer;
        }

        const response = await fetch(processorUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            method: 'processExcel',
            params,
          }),
        });

        const result = await response.json();
        results.push(result);
        console.log(`✅ Result for ${filename}:`, JSON.stringify(result));
      } catch (err: any) {
        console.error(`🔥 Failed to process ${filename}:`, err.message);
      }
    }

    // ── 6. Optional: reply with summary ──
    const successes = results.filter((r) => r.success);
    const failures = results.filter((r) => !r?.success);

    console.log(
      `🏁 Done. Success: ${successes.length}, Failed: ${failures.length}`
    );

    // Log failures but do NOT reject the email — rejecting causes an SMTP bounce
    // back to the sender (Outlook) which looks like a delivery failure.
    if (failures.length > 0 && successes.length === 0) {
      console.error(
        `⛔ All attachments failed to process: ${failures.map((f) => f.errors.join(', ')).join('; ')}`
      );
    }
  },
};

// ── Helper: ArrayBuffer → base64 ──
function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}
