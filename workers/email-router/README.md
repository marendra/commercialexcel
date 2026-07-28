# Email Router Worker

Cloudflare Email Worker that receives forwarded emails, parses them, identifies the report type from subject/body, extracts Excel attachments, and routes them to the **Excel-to-D1 Worker** via RPC.

## How It Works

1. You set up an Outlook rule to auto-forward emails containing **"MEPG - PLN Duri & PLTGU Riau Daily Notification"** to `mail@data.marendra.com`
2. Cloudflare Email Routing catches the email and sends it to this Worker
3. The Worker parses the email (subject + body) to detect the report type
4. Extracts the Excel attachment(s)
5. Calls `excel-to-d1-worker` via **Service Binding RPC** to process the file

## Deployed Endpoint

- **Worker URL**: `https://email-router.marendra.workers.dev`
- **Processor Worker**: `excel-to-d1-worker` (bound via RPC)

## Setup Instructions

### 1. Configure Cloudflare Email Routing

In the Cloudflare Dashboard for `data.marendra.com`:

1. Go to **Email** → **Email Routing**
2. Enable Email Routing (if not already enabled)
3. Go to **Routes** tab
4. Click **Create address**
   - Address: `mail@data.marendra.com`
   - Action: **Send to a Worker**
   - Worker: `email-router`
5. Save

### 2. Set Up Outlook Auto-Forward Rule

In Microsoft Outlook:

1. Go to **Home** → **Rules** → **Manage Rules & Alerts**
2. Click **New Rule**
3. Select **Apply rule on messages I receive**
4. Condition: **with specific words in the subject**
   - Add: `MEPG - PLN Duri & PLTGU Riau Daily Notification`
5. Action: **forward it to people or public group**
   - Forward to: `mail@data.marendra.com`
6. Finish

### 3. How the Router Detects Reports

The router searches both the **subject** and **email body** (text + HTML) for these patterns:

| Pattern | Buyer |
|---|---|
| `mepg - pln duri & pltgu riau daily notification` | PLN Duri |
| `pln duri` | PLN Duri |
| `pln epi` | PLN Epi |
| `mepg` | PLN Duri (fallback) |

**Why search the body?** When Outlook auto-forwards an email, the original subject is sometimes moved into the body. The router scans everything to be safe.

### 4. Sender Validation

Only emails from `arif.marendra@medcoenergi.com` (or any `@medcoenergi.com` address) are accepted. Unknown senders are rejected.

## Architecture

```
Outlook (arif.marendra@medcoenergi.com)
    │
    │ auto-forward rule
    ▼
mail@data.marendra.com
    │
    │ Cloudflare Email Routing
    ▼
email-router Worker
    │
    │ 1. Parse MIME email (postal-mime)
    │ 2. Detect report type
    │ 3. Extract Excel attachment
    │ 4. Call RPC
    ▼
excel-to-d1-worker (Service Binding)
    │
    │ Insert into D1 + update KV
    ▼
D1 Database + KV Namespace
```

## Monitoring

View logs:
```bash
wrangler tail email-router
```

You'll see structured logs like:
```
📧 Email from: arif.marendra@medcoenergi.com | Subject: FW: MEPG - PLN Duri & PLTGU Riau Daily Notification of 02 June 2026
✅ Matched pattern: "mepg - pln duri & pltgu riau daily notification" → buyer: PLN Duri
📎 Found 1 Excel attachment(s)
🚀 Processing MEPG - PLN Duri Notification of June 2026.xlsx (125298 bytes) for PLN Duri
✅ Result for MEPG - PLN Duri Notification of June 2026.xlsx: {"success":true,"rowsInserted":2,...}
🏁 Done. Success: 1, Failed: 0
```

## Troubleshooting

| Problem | Cause | Fix |
|---|---|---|
| Email rejected "Unauthorized sender" | Forward rule changed the From address | Check the actual From header in Outlook forwarding settings |
| "No recognized report pattern" | Original subject is buried deep in body | Add more patterns to `REPORT_PATTERNS` array |
| "No Excel attachment" | File is zipped or renamed | Ensure the attachment has `.xls` or `.xlsx` extension |
| RPC call fails | Service binding misconfigured | Check `wrangler.toml` services binding points to `excel-to-d1-worker` |
