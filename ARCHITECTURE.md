# Commercial Excel — Gas Report Ingestion Architecture

## Overview

An automated pipeline that receives daily gas nomination and delivery reports via email, parses Excel attachments, and writes structured data into a Cloudflare D1 SQLite database. The system supports incremental ingestion (only new rows) and overwrite modes, using Cloudflare KV for date tracking.

---

## High-Level Architecture

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                              OPERATOR / PLANT                                │
│  (PT Transportasi Gas Indonesia / Medco Energi)                            │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                                      │ sends email with Excel attachment
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                              OUTLOOK (Corporate)                             │
│  arif.marendra@medcoenergi.com                                               │
│  • Auto-forward blocked by corporate policy                                  │
│  • Manual forward to mail@data.marendra.com — ALSO BLOCKED                 │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                                      │ (blocked — corporate policy)
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                    WEB UPLOAD PORTAL (Alternative)                           │
│  URL: https://commercialexcel-web.pages.dev                                  │
│                                                                              │
│  Manual upload path:                                                         │
│  • User downloads Excel attachment from Outlook                              │
│  • Visits the web portal and uploads the file                                │
│  • Portal proxies file to excel-to-d1-worker                                 │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │ HTTP POST (multipart)
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                         EXCEL PROCESSOR WORKER                               │
│  Worker: excel-to-d1-worker                                                  │
│  URL: https://excel-to-d1-worker.marendra.workers.dev                        │
│                                                                              │
│  Responsibilities:                                                           │
│  • Parse Excel file (SheetJS / xlsx)                                         │
│  • Extract data rows (skip empty future rows)                                │
│  • Compute derived columns (volume from energy + GHV)                        │
│  • Insert into D1 (batch: 5 rows per statement)                              │
│  • Update KV tracker (last processed date per buyer/month)                   │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Legacy Email Path (Currently Broken)

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                        CLOUDFLARE EMAIL ROUTING                              │
│  Domain: data.marendra.com                                                   │
│  Route: mail@data.marendra.com → email-router Worker                         │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                                      │ raw email stream
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                           EMAIL ROUTER WORKER                                │
│  Worker: email-router                                                        │
│  URL: https://email-router.marendra.workers.dev                              │
│                                                                              │
│  Responsibilities:                                                           │
│  • Parse MIME email (postal-mime)                                            │
│  • Validate sender (arif.marendra@medcoenergi.com)                           │
│  • Detect report type from subject + body                                    │
│  • Extract Excel attachments (.xls / .xlsx)                                  │
│  • Forward to excel-to-d1-worker via HTTP POST                               │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                                      │ HTTP POST (JSON-RPC)
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                         EXCEL PROCESSOR WORKER                               │
│  Worker: excel-to-d1-worker                                                  │
│  URL: https://excel-to-d1-worker.marendra.workers.dev                        │
│                                                                              │
│  Responsibilities:                                                           │
│  • Parse Excel file (SheetJS / xlsx)                                         │
│  • Extract data rows (skip empty future rows)                                │
│  • Compute derived columns (volume from energy + GHV)                        │
│  • Insert into D1 (batch: 5 rows per statement)                              │
│  • Update KV tracker (last processed date per buyer/month)                   │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                                      │ SQLite INSERT / KV PUT
                                      ▼
┌─────────────────────────────┐    ┌─────────────────────────────┐
│         D1 DATABASE         │    │       KV NAMESPACE          │
│  gas-reports-db             │    │  TRACKER_KV                 │
│                             │    │                             │
│  Table: daily_gas_reports   │    │  Key pattern:               │
│  View: monthly_gas_summary  │    │  last_processed:{buyer}:{mo}│
└─────────────────────────────┘    └─────────────────────────────┘
```

---

## Data Model

### Table: `daily_gas_reports`

Generic daily gas nomination & delivery table. Supports any buyer/plant.

| Column | Type | Nullable | Description |
|---|---|---|---|
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | No | Surrogate key |
| `buyer_name` | `TEXT` | No | Buyer / offtaker name (e.g., `PLN Duri`, `PLN Epi`) |
| `report_date` | `TEXT` | No | Calendar date in ISO-8601 (`YYYY-MM-DD`) |
| `nomination_volume_mmscfd` | `REAL` | Yes | Daily nomination volume in **million standard cubic feet per day** (derived: `energy_mmbtu / ghv`) |
| `nomination_energy_mmbtu_per_day` | `REAL` | Yes | Daily nomination energy in **million BTU per day** |
| `supplier_availability_mmbtu_per_day` | `REAL` | Yes | Supplier (CPGL) availability in **mmbtu/d** |
| `delivery_volume_mmscfd` | `REAL` | Yes | Actual delivered volume in **mmscfd** |
| `delivery_energy_mmbtu_per_day` | `REAL` | Yes | Actual delivered energy in **mmbtu/d** |
| `ghv_btu_per_scf` | `REAL` | Yes | Gross Heating Value in **BTU per standard cubic foot** |
| `linepack_energy_bbtu` | `REAL` | Yes | Linepack inventory energy in **billion BTU** |
| `report_month` | `TEXT` | No | Human-readable month (`June 2026`) — parsed from filename |
| `report_year` | `INTEGER` | Yes | Year (`2026`) — extracted from filename |
| `source_file` | `TEXT` | No | Original Excel filename for audit trail |
| `email_subject` | `TEXT` | Yes | Email subject that triggered ingestion |
| `email_received_at` | `TEXT` | Yes | ISO-8601 timestamp when email arrived |
| `created_at` | `TEXT DEFAULT CURRENT_TIMESTAMP` | Yes | Row insertion timestamp |

#### Constraints

```sql
UNIQUE(buyer_name, report_date, report_month)
```

Prevents duplicate entries for the same buyer + date + month combination.

#### Indexes

```sql
CREATE INDEX idx_gas_buyer ON daily_gas_reports(buyer_name);
CREATE INDEX idx_gas_month ON daily_gas_reports(report_month);
CREATE INDEX idx_gas_date  ON daily_gas_reports(report_date);
CREATE INDEX idx_gas_year  ON daily_gas_reports(report_year);
```

---

### View: `monthly_gas_summary`

Pre-aggregated monthly rollup for dashboards and quick reporting.

| Column | Description |
|---|---|
| `buyer_name` | Buyer |
| `report_month` | `June 2026` |
| `report_year` | `2026` |
| `days_reported` | Count of days with data |
| `total_nomination_mmbtu` | Sum of nomination energy |
| `total_delivery_mmbtu` | Sum of delivery energy |
| `total_delivery_mmscf` | Sum of delivery volume |
| `avg_ghv` | Average GHV for the month |

---

## KV Tracking

### Key Pattern

```
last_processed:{buyer_name}:{report_month}
```

Example:
```
last_processed:PLN Duri:June 2026 → 2026-06-04
```

### Purpose

Stores the **latest date with actual data** for a given buyer + month. Used by the incremental ingestion logic to skip already-processed rows.

### Lifecycle

| Event | KV Action |
|---|---|
| First upload (overwrite) | PUT `last_processed` = max date in file |
| Incremental upload | PUT `last_processed` = newest inserted date |
| Overwrite re-upload | PUT `last_processed` = max date in file |
| Manual clear | DELETE key |

---

## Worker Details

### 1. Email Router Worker (`email-router`)

**Location**: `workers/email-router/src/index.ts`

**Trigger**: Cloudflare Email Routing (`eventType: "email"`)

**Inputs**:
- Raw MIME email stream (`ForwardableEmailMessage.raw`)

**Processing Flow**:

1. **Parse** — `postal-mime` parses the raw email into headers, body (text + HTML), and attachments
2. **Validate sender** — Must contain `arif.marendra@medcoenergi.com` or end with `@medcoenergi.com`
3. **Detect report type** — Searches concatenated subject + body text for patterns:
   | Pattern | Buyer |
   |---|---|
   | `mepg - pln duri & pltgu riau daily notification` | `PLN Duri` |
   | `pln duri` | `PLN Duri` |
   | `pln epi` | `PLN Epi` |
   | `mepg` | `PLN Duri` (fallback) |
4. **Extract attachments** — Filters for `.xls` / `.xlsx` files
5. **Forward via HTTP** — Base64-encodes the file and POSTs to `excel-to-d1-worker` as JSON-RPC

**Output**: Logs success/failure; rejects email if validation fails

---

### 2. Excel Processor Worker (`excel-to-d1-worker`)

**Location**: `workers/excel-to-d1/src/index.ts`

**Trigger**: HTTP POST (multipart form-data or JSON-RPC)

**Inputs**:

```json
{
  "method": "processExcel",
  "params": {
    "fileBase64": "<base64-encoded-excel>",
    "filename": "MEPG - PLN Duri Notification of June 2026.xlsx",
    "buyerName": "PLN Duri",
    "reportMonth": "June 2026",
    "overwrite": false,
    "emailSubject": "...",
    "emailReceivedAt": "2026-06-05T09:00:00Z"
  }
}
```

**Processing Flow**:

1. **Parse Excel** — `SheetJS (xlsx)` reads `.xls` and `.xlsx` from ArrayBuffer
2. **Extract rows** — Reads from row 10 onward (0-indexed: row 9), skipping header rows
3. **Skip empty rows** — Any row where all numeric columns are `null` is discarded
4. **Parse dates** — Converts strings like `1-Jun-26` → `2026-06-01`
5. **Parse numbers** — Strips comma thousands separators (e.g., `1,036` → `1036`)
6. **Derive volume** — `nomination_volume_mmscfd = nomination_energy_mmbtu / ghv_btu_per_scf`
7. **Ingest into D1** — Batch inserts in groups of 5 rows (respects D1 ~100 parameter limit)
8. **Update KV** — Sets `last_processed:{buyer}:{month}` to the newest date

**Modes**:

| Mode | Behavior |
|---|---|
| **Incremental** (`overwrite: false`) | Read KV → skip rows ≤ last_processed → insert only new rows |
| **Overwrite** (`overwrite: true`) | DELETE all rows for buyer+month → INSERT all rows from file |

**Output**:

```json
{
  "success": true,
  "buyerName": "PLN Duri",
  "reportMonth": "June 2026",
  "totalRowsInFile": 4,
  "rowsInserted": 1,
  "rowsSkipped": 3,
  "lastDateProcessed": "2026-06-04",
  "mode": "incremental",
  "errors": []
}
```

---

## Web Portal

Since corporate email forwarding is blocked, a SvelteKit application on Cloudflare Pages provides **browse** (default) and **upload** flows.

**Location**: `web/`

**URL**: https://commercialexcel-web.pages.dev

### Navigation

| Route | Purpose |
|---|---|
| `/` | **Browse data** (default) — query D1 and view table + chart |
| `/upload` | **Upload data** — ingest Excel via `excel-to-d1-worker` |

### Browse data (`/`)

1. Choose **buyer** (populated from D1).
2. Choose **Nomination** vs **Actual flow**.
3. Choose **Volume (MMSCF/d)** vs **Energy (MMBTU/d)**.
4. Set **from** / **to** dates (defaults: first day of current month through today).
5. Click **Query data**.

**Results (desktop layout)**:

- Paginated table — **10 rows per page**.
- **Average** row at the bottom of the table (mean over all days in the query range, not only the current page).
- Fixed **footer dock**: period average summary + full-range **line chart** (date on X, selected metric on Y) so filters and table stay above the chart without scrolling on typical desktop viewports.

**Pages API** (SvelteKit endpoints, D1 binding `DB`):

| Endpoint | Description |
|---|---|
| `GET /api/buyers` | Distinct `buyer_name` values, sorted |
| `GET /api/reports?buyer=&flow=nomination\|actual&unit=volume\|mmbtu&from=YYYY-MM-DD&to=YYYY-MM-DD` | Daily series for charts/table; dedupes multiple uploads per calendar day using latest `created_at` |

**Metric mapping** (SQL columns):

| flow | unit | Column |
|---|---|---|
| nomination | volume | `nomination_volume_mmscfd` |
| nomination | mmbtu | `nomination_energy_mmbtu_per_day` |
| actual | volume | `delivery_volume_mmscfd` |
| actual | mmbtu | `delivery_energy_mmbtu_per_day` |

### Upload data (`/upload`)

1. User downloads the Excel attachment from Outlook (or uses a weekly nominasi workbook).
2. Opens **Upload data** in the portal.
3. Selects the file; buyer and month are auto-detected from the filename when possible.
4. Clicks **Upload & Process**.
5. Portal proxies the file via `POST /api/upload` → `excel-to-d1-worker`.
6. Result card shows rows inserted, skipped, last date processed, mode (and per-buyer breakdown for weekly workbooks).

**Weekly nominasi workbooks** (filename contains `Weekly Data Nominasi`): buyer is not required on upload; the worker fans out to all buyers in the sheet.

### Tech Stack

| Layer | Technology |
|---|---|
| Framework | SvelteKit 2.x (Svelte 5 runes) |
| Adapter | `@sveltejs/adapter-cloudflare` |
| Hosting | Cloudflare Pages |
| Read path | D1 binding on Pages (`web/wrangler.toml` → `gas-reports-db`) |
| Write path | `src/routes/api/upload/+server.ts` → `excel-to-d1-worker` |

### Pages D1 binding

```toml
# web/wrangler.toml
[[d1_databases]]
binding = "DB"
database_name = "gas-reports-db"
database_id = "7f9356ce-2363-4401-aed6-1bfcb8a5f8fe"
```

### Deploy

```bash
cd web
npm run build
npx wrangler pages deploy .svelte-kit/cloudflare --project-name commercialexcel-web --branch main
```

---

## Excel Column Mapping

### PLN Duri Report Format

Source file: `MEPG - PLN Duri Notification of June 2026.xlsx`
Sheet: `PLN DURI-frm`

| Excel Column | Header Row Label | SQL Column | Unit | Notes |
|---|---|---|---|---|
| A | `Date` | `report_date` | — | `1-Jun-26` → `2026-06-01` |
| B | `Daily PLN Nomination (mmbtu)` | `nomination_energy_mmbtu_per_day` | mmbtu/d | |
| C | `Daily CPGL Availability (mmbtu)` | `supplier_availability_mmbtu_per_day` | mmbtu/d | |
| D | `MEPG Receipt Quantity Volume (mmscf)` | `delivery_volume_mmscfd` | mmscfd | |
| E | `MEPG Receipt Quantity Energy (mmbtu)` | `delivery_energy_mmbtu_per_day` | mmbtu/d | |
| F | `GHV (btu/scf)` | `ghv_btu_per_scf` | btu/scf | Used to derive nomination volume |
| G | `Linepack Energy (bbtu)` | `linepack_energy_bbtu` | bbtu | |

### Data Start Row

Header rows occupy rows 1–9. Data begins at **row 10** (0-indexed: row 9).

### Weekly Data Nominasi format (2026)

Source example: `Weekly Data Nominasi dan Realisasi update Juli 2026.xlsx`

- **Sheet name**: Indonesian month + year in parentheses, e.g. `Juli (2026)`.
- **Row 2**: repeating buyer blocks; each block starts with **Usulan Nominasi … (MMBTU)** (nomination energy).
- **Actual** columns use **(MMSCF)** for volume and **(MMBTU)** for energy; multi-stream buyers (SSB / LMT) appear as multiple Actual groups per buyer.
- **Column A**: day of month `1–31` (summary rows such as Average/TOTAL are skipped).

Parser: `workers/excel-to-d1/src/weekly-nominasi-parser.ts`. One workbook produces **multiple buyers**; ingestion runs once per buyer with the same KV/D1 rules as daily reports.

---

## API Reference

### Excel Processor Endpoints

#### `POST /` — JSON-RPC

```bash
curl -X POST https://excel-to-d1-worker.marendra.workers.dev \
  -H "Content-Type: application/json" \
  -d '{
    "method": "processExcel",
    "params": {
      "fileBase64": "...",
      "filename": "report.xlsx",
      "buyerName": "PLN Duri",
      "overwrite": false
    }
  }'
```

#### `POST /` — Multipart Form

```bash
curl -X POST https://excel-to-d1-worker.marendra.workers.dev \
  -F "file=@report.xlsx" \
  -F "buyerName=PLN Duri" \
  -F "overwrite=false"
```

---

## Configuration

### D1 Database

```toml
[[d1_databases]]
binding = "DB"
database_name = "gas-reports-db"
database_id = "7f9356ce-2363-4401-aed6-1bfcb8a5f8fe"
```

### KV Namespace

```toml
[[kv_namespaces]]
binding = "TRACKER_KV"
id = "6256eac80f294eabae0d089e15f7916d"
```

### Service Binding (Router → Processor)

```toml
[[services]]
binding = "EXCEL_PROCESSOR"
service = "excel-to-d1-worker"
```

---

## Deployment

### Requirements

- Cloudflare account with Workers enabled
- Domain on Cloudflare (`data.marendra.com`) for Email Routing
- wrangler CLI authenticated

### Commands

```bash
# D1
cd workers/excel-to-d1
npx wrangler d1 create gas-reports-db
npx wrangler d1 execute gas-reports-db --remote --file=./sql/schema.sql

# KV
npx wrangler kv namespace create TRACKER_KV

# Deploy workers
npx wrangler deploy                    # deploy excel processor
cd workers/email-router
npx wrangler deploy                    # deploy email router
```

### Email Routing Setup

In Cloudflare Dashboard → `data.marendra.com` → Email → Routes:

| Setting | Value |
|---|---|
| Address | `mail@data.marendra.com` |
| Action | **Send to a Worker** |
| Worker | `email-router` |

---

## Security

| Layer | Control |
|---|---|
| **Sender validation** | Only `arif.marendra@medcoenergi.com` or `@medcoenergi.com` accepted |
| **Report type validation** | Unknown subjects/body patterns are rejected |
| **Attachment validation** | Only `.xls` / `.xlsx` files processed |
| **D1 deduplication** | `UNIQUE(buyer_name, report_date, report_month)` prevents double-inserts |
| **KV isolation** | Keys namespaced by `buyer_name:report_month` |

---

## Known Limitations

1. **Corporate email forwarding fully blocked** — Both auto-forward and manual external forwarding from Outlook are blocked by Medco Energi IT policy (`550 5.7.520 Access denied, Your organization does not allow external forwarding`). A web upload portal is now the primary ingestion path.
2. **Single sheet parsing (daily reports)** — PLN Duri/EPI parsers use the first sheet only; weekly nominasi workbooks select the sheet that contains `Usulan Nominasi` headers (or match filename).
3. **Buyer auto-detection** — Relies on filename/subject string matching; explicit `buyerName` parameter overrides.
4. **Date parsing** — Supports `1-Jun-26` format; may need extension for other locale formats.
5. **D1 batch size** — Limited to 5 rows per INSERT to stay under SQLite parameter limits.

---

## Future Enhancements

- [ ] Add Slack/Teams notification on successful/failed ingestion
- [ ] Support multiple sheets per workbook
- [ ] Add buyer configuration file (no hardcoded patterns)
- [x] Web dashboard to view monthly summaries from D1
- [ ] Add data validation rules (e.g., GHV range checks, nomination vs delivery variance alerts)
- [ ] Support additional report formats (PLN EPI, etc.)
