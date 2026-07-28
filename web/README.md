# Commercial Excel — Web Portal

SvelteKit app on Cloudflare Pages for **browsing** gas report data in D1 and **uploading** Excel files when corporate email forwarding is blocked.

**Production**: https://commercialexcel-web.pages.dev

## Routes

| Path | Default? | Description |
|---|---|---|
| `/` | Yes | Browse data — filters, table, average, chart |
| `/upload` | No | Upload Excel → `excel-to-d1-worker` |

## Browse data

- **Buyer** dropdown from `GET /api/buyers` (D1).
- **Nomination** vs **Actual flow**.
- **Volume (MMSCF/d)** vs **Energy (MMBTU/d)**.
- **From / to** date range.
- **Query data** loads `GET /api/reports` with the selected parameters.

### Results UI

- Table: **10 rows per page**, pagination controls.
- **Average** row in the table footer (all days in the query, not just the current page).
- Bottom **dock** (desktop): period average + line chart for the **full** queried range (X = date, Y = selected metric).

Key files:

- `src/routes/+page.svelte` — browse page
- `src/routes/api/buyers/+server.ts` — buyer list
- `src/routes/api/reports/+server.ts` — time series query
- `src/lib/TimeSeriesChart.svelte` — SVG chart
- `src/lib/report-metrics.ts` — flow/unit → SQL column mapping

## Upload data

- Drag & drop or browse `.xls` / `.xlsx`.
- Auto-detect buyer and month from filename (optional for **Weekly Data Nominasi** workbooks).
- `POST /api/upload` proxies to `excel-to-d1-worker`.
- Overwrite mode for re-processing a buyer + month.

Key file: `src/routes/api/upload/+server.ts`

## Configuration

D1 is bound on Pages for read APIs (`web/wrangler.toml`):

```toml
[[d1_databases]]
binding = "DB"
database_name = "gas-reports-db"
database_id = "7f9356ce-2363-4401-aed6-1bfcb8a5f8fe"
```

Writes still go through the Excel worker (upload API), not direct inserts from the portal.

## Development

```bash
npm install
npm run dev -- --open
```

Local D1 requires Wrangler/Pages dev with the same binding; otherwise browse APIs return “Database not configured”.

## Build & deploy

```bash
npm run build
npx wrangler pages deploy .svelte-kit/cloudflare --project-name commercialexcel-web --branch main
```

Or:

```bash
npx wrangler pages deploy
```

(`wrangler.toml` sets `pages_build_output_dir = ".svelte-kit/cloudflare"`.)

## Stack

- SvelteKit 2.x, Svelte 5 runes
- `@sveltejs/adapter-cloudflare`
- Cloudflare Pages + D1 (read), Workers (ingest)

See also [ARCHITECTURE.md](../ARCHITECTURE.md) for the full pipeline, weekly Excel format, and worker APIs.
