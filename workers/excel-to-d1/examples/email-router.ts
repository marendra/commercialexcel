/**
 * Example: Cloudflare Email Routing Worker
 *
 * This worker receives emails forwarded from Cloudflare Email Routing,
 * inspects the subject, and routes Excel attachments to the appropriate
 * downstream processor worker.
 *
 * Usage:
 *   1. Deploy this worker as your Email Routing destination.
 *   2. Bind the Excel processor via service binding:
 *      wrangler.toml:
 *        [[services]]
 *        binding = "EXCEL_PROCESSOR"
 *        service = "excel-to-d1-worker"
 *
 *   3. Configure Cloudflare Email Routing to forward emails to this worker.
 */

import { ExcelProcessor } from '../src/index';

interface Env {
  EXCEL_PROCESSOR: Service<ExcelProcessor>;
}

export default {
  async email(message: ForwardableEmailMessage, env: Env, _ctx: ExecutionContext) {
    const subject = message.headers.get('subject') || '';
    const from = message.headers.get('from') || '';
    const receivedAt = new Date().toISOString();

    // ── Subject-based routing ──
    let buyerName: string | undefined;

    if (subject.toLowerCase().includes('pln duri')) {
      buyerName = 'PLN Duri';
    } else if (subject.toLowerCase().includes('pln epi')) {
      buyerName = 'PLN Epi';
    } else if (subject.toLowerCase().includes('mepg')) {
      buyerName = 'PLN Duri'; // default for MEPG reports
    } else {
      // Unknown subject — could log to analytics, forward to admin, or drop
      console.log(`Unknown subject: "${subject}" from ${from}`);
      return;
    }

    // ── Extract attachments ──
    const attachments = await extractAttachments(message);
    const excelAttachments = attachments.filter(
      a => a.filename.endsWith('.xlsx') || a.filename.endsWith('.xls')
    );

    if (excelAttachments.length === 0) {
      console.log(`No Excel attachment found in email from ${from}`);
      return;
    }

    // ── Process each Excel via RPC ──
    const processor = env.EXCEL_PROCESSOR.get(
      new URL('https://fake-host')
    ) as unknown as ExcelProcessor;

    for (const attachment of excelAttachments) {
      try {
        const result = await processor.processFile(
          attachment.content,
          attachment.filename,
          {
            buyerName,
            overwrite: false, // incremental by default
            emailSubject: subject,
            emailReceivedAt: receivedAt,
          }
        );

        console.log(`Processed ${attachment.filename}:`, JSON.stringify(result));
      } catch (err: any) {
        console.error(`Failed to process ${attachment.filename}:`, err.message);
      }
    }
  },
};

// ── Helpers ──

interface Attachment {
  filename: string;
  contentType: string;
  content: ArrayBuffer;
}

async function extractAttachments(message: ForwardableEmailMessage): Promise<Attachment[]> {
  const attachments: Attachment[] = [];

  // Cloudflare Email Workers expose attachments via message.attachments
  // Each attachment has: filename, type, and an async bytes() method
  for (const attachment of message.attachments) {
    const content = await attachment.bytes();
    attachments.push({
      filename: attachment.filename,
      contentType: attachment.type,
      content,
    });
  }

  return attachments;
}
