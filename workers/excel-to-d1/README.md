# Excel → D1 Gas Report Worker

Cloudflare Worker that reads Excel gas nomination/delivery reports and writes them into D1 SQLite.

## Features

- **Dual input**: Accept files via HTTP POST (multipart or JSON-RPC) or Cloudflare Worker RPC
- **Incremental ingestion**: Uses KV to track the last processed date; only writes new rows on subsequent uploads
- **Overwrite mode**: Full reload of a month's data when `overwrite=true`
- **Generic buyer support**: Same table handles any buyer/plant (PLN Duri today, others tomorrow)
- **Batch inserts**: Respects D1's ~100 variable limit per statement by chunking rows

## Project Structure

```
.
├── sql/
│   └── schema.sql          # D1 schema + indexes + monthly view
├── src/
│   ├── index.ts            # Worker entry point (HTTP fetch + RPC class)
│   ├── parser.ts           # Excel parsing (SheetJS)
│   ├── db.ts               # D1 ingest logic + KV tracking
│   └── types.ts            # Shared TypeScript types
├── package.json
├── tsconfig.json
└── wrangler.toml
```

## Setup

### 1. Install dependencies

```bash
npm install
```

### 2. Create & bind D1 database

```bash
# Create database
npx wrangler d1 create gas-reports-db

# Apply schema
npx wrangler d1 execute gas-reports-db --local --file=./sql/schema.sql
```

Copy the `database_id` into `wrangler.toml`:

```toml
[[d1_databases]]
binding = "DB"
database_name = "gas-reports-db"
database_id = "<paste-id-here>"
```

### 3. Create & bind KV namespace

```bash
npx wrangler kv:namespace create "TRACKER_KV"
```

Copy the `id` into `wrangler.toml`:

```toml
[[kv_namespaces]]
binding = "TRACKER_KV"
id = "<paste-id-here>"
```

### 4. Deploy

```bash
npx wrangler deploy
```

## Usage

### HTTP — Multipart Upload

```bash
curl -X POST https://<worker>.workers.dev \
  -F "file=@MEPG - PLN Duri Notification of June 2026.xlsx" \
  -F "buyerName=PLN Duri" \
  -F "overwrite=false"
```

### HTTP — JSON-RPC (useful when calling from another Worker or email processor)

```bash
curl -X POST https://<worker>.workers.dev \
  -H "Content-Type: application/json" \
  -d '{
    "method": "processExcel",
    "params": {
      "fileBase64": "<base64-encoded-excel>",
      "filename": "MEPG - PLN Duri Notification of June 2026.xlsx",
      "buyerName": "PLN Duri",
      "overwrite": false,
      "emailSubject": "MEPG Daily Report",
      "emailReceivedAt": "2026-06-05T09:00:00Z"
    }
  }'
```

### Worker-to-Worker RPC

From another Cloudflare Worker:

```typescript
import { ExcelProcessor } from 'excel-to-d1-worker';

export default {
  async fetch(req, env) {
    const excelBuffer = await fetchExcelFromEmail(); // your logic
    const processor = env.EXCEL_TO_D1.get(
      new URL('https://fake-host')
    ) as unknown as ExcelProcessor;

    const result = await processor.processFile(
      excelBuffer,
      'MEPG - PLN Duri Notification of June 2026.xlsx',
      { buyerName: 'PLN Duri', overwrite: false }
    );

    return new Response(JSON.stringify(result));
  },
};
```

Configure the service binding in the **calling** worker's `wrangler.toml`:

```toml
[[services]]
binding = "EXCEL_TO_D1"
service = "excel-to-d1-worker"
```

## Response Format

```json
{
  "success": true,
  "buyerName": "PLN Duri",
  "reportMonth": "June 2026",
  "totalRowsInFile": 30,
  "rowsInserted": 1,
  "rowsSkipped": 29,
  "lastDateProcessed": "2026-06-03",
  "mode": "incremental",
  "errors": []
}
```

## How Incremental Mode Works

1. The first time a file for "PLN Duri / June 2026" is uploaded, **all rows** are inserted.
2. The Worker stores `last_processed:PLN Duri:June 2026 = 2026-06-02` in KV.
3. Tomorrow, when the operator sends an updated file with rows 1–3 June, the Worker:
   - Reads KV → last processed = `2026-06-02`
   - Filters out rows ≤ `2026-06-02`
   - Inserts only `2026-06-03`
   - Updates KV to `2026-06-03`

## How Overwrite Mode Works

Set `overwrite=true` (or `"true"` in form-data):

1. The Worker **deletes all existing rows** for that buyer + month.
2. Inserts **all rows** from the uploaded file.
3. Updates KV to the last date in the file.

Use this when you need to correct historical data or re-seed a month from scratch.

## Buyer Auto-Detection

If `buyerName` is omitted, the Worker guesses from the filename:

| Filename contains | Buyer |
|---|---|
| `pln duri` | `PLN Duri` |
| `pln epi` | `PLN Epi` |
| `mepg` | `PLN Duri` (default) |

Override by passing `buyerName` explicitly.

## Report Month Auto-Detection

If `reportMonth` is omitted, the Worker extracts it from the filename using the pattern `Month YYYY` or `Month D, YYYY`.

Examples:
- `MEPG - PLN Duri Notification of June 2026.xlsx` → `June 2026`
- `PLN EPI_MEPG Daily Nomination of June 5, 2026.xls` → `June 2026`

## Schema Notes

- `nomination_volume_mmscfd` is **derived** from `nomination_energy_mmbtu_per_day ÷ ghv_btu_per_scf` when GHV is present.
- Empty cells in the Excel become `NULL` in D1.
- The `UNIQUE(buyer_name, report_date, report_month)` constraint prevents duplicate dates.
