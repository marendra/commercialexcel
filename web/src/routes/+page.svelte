<script lang="ts">
	import { onMount } from 'svelte';
	import TimeSeriesChart from '$lib/TimeSeriesChart.svelte';
	import {
		FLOW_OPTIONS,
		UNIT_OPTIONS,
		formatValue,
		type FlowType,
		type UnitType
	} from '$lib/report-metrics';

	const PAGE_SIZE = 10;

	type DataRow = { date: string; value: number | null };

	let buyers = $state<string[]>([]);
	let buyersLoading = $state(true);
	let buyersError = $state<string | null>(null);

	let selectedBuyer = $state('');
	let flow = $state<FlowType>('nomination');
	let unit = $state<UnitType>('mmbtu');
	let dateFrom = $state('');
	let dateTo = $state('');

	let queryLoading = $state(false);
	let queryError = $state<string | null>(null);
	let rows = $state<DataRow[]>([]);
	let valueLabel = $state('');
	let currentPage = $state(1);

	const totalPages = $derived(Math.max(1, Math.ceil(rows.length / PAGE_SIZE)));
	const pageRows = $derived(
		rows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
	);

	const numericValues = $derived(
		rows
			.map((r) => r.value)
			.filter((v): v is number => v !== null && v !== undefined && !Number.isNaN(v))
	);

	const averageValue = $derived(
		numericValues.length > 0
			? numericValues.reduce((sum, v) => sum + v, 0) / numericValues.length
			: null
	);

	const hasResults = $derived(rows.length > 0);

	function defaultDateRange(): { from: string; to: string } {
		const now = new Date();
		const to = formatIsoDate(now);
		const start = new Date(now.getFullYear(), now.getMonth(), 1);
		return { from: formatIsoDate(start), to };
	}

	function formatIsoDate(d: Date): string {
		const y = d.getFullYear();
		const m = String(d.getMonth() + 1).padStart(2, '0');
		const day = String(d.getDate()).padStart(2, '0');
		return `${y}-${m}-${day}`;
	}

	onMount(async () => {
		const defaults = defaultDateRange();
		dateFrom = defaults.from;
		dateTo = defaults.to;

		try {
			const res = await fetch('/api/buyers');
			const data = await res.json();
			if (!data.success) {
				buyersError = data.error || 'Failed to load buyers';
				return;
			}
			buyers = data.buyers ?? [];
			if (buyers.length > 0) {
				selectedBuyer = buyers[0];
			}
		} catch (err: unknown) {
			buyersError = err instanceof Error ? err.message : 'Failed to load buyers';
		} finally {
			buyersLoading = false;
		}
	});

	async function queryData(e: Event) {
		e.preventDefault();
		queryError = null;
		rows = [];
		currentPage = 1;

		if (!selectedBuyer) {
			queryError = 'Please select a buyer';
			return;
		}

		queryLoading = true;
		try {
			const params = new URLSearchParams({
				buyer: selectedBuyer,
				flow,
				unit,
				from: dateFrom,
				to: dateTo
			});
			const res = await fetch(`/api/reports?${params}`);
			const data = await res.json();
			if (!data.success) {
				queryError = data.error || 'Query failed';
				return;
			}
			rows = data.rows ?? [];
			valueLabel = data.label ?? '';
		} catch (err: unknown) {
			queryError = err instanceof Error ? err.message : 'Network error';
		} finally {
			queryLoading = false;
		}
	}

	function goToPage(page: number) {
		if (page < 1 || page > totalPages) return;
		currentPage = page;
	}
</script>

<div class="browse" class:has-results={hasResults}>
	<div class="card filters">
		<form onsubmit={queryData}>
			<div class="field">
				<label for="buyer-select">Buyer</label>
				<select id="buyer-select" bind:value={selectedBuyer} disabled={buyersLoading || buyers.length === 0}>
					{#if buyersLoading}
						<option value="">Loading buyers…</option>
					{:else if buyers.length === 0}
						<option value="">No buyers in database</option>
					{:else}
						{#each buyers as name}
							<option value={name}>{name}</option>
						{/each}
					{/if}
				</select>
			</div>

			<fieldset class="field">
				<legend>Data type</legend>
				<div class="radio-row">
					{#each FLOW_OPTIONS as opt}
						<label class="radio">
							<input type="radio" name="flow" value={opt.value} bind:group={flow} />
							{opt.label}
						</label>
					{/each}
				</div>
			</fieldset>

			<fieldset class="field">
				<legend>Unit</legend>
				<div class="radio-row">
					{#each UNIT_OPTIONS as opt}
						<label class="radio">
							<input type="radio" name="unit" value={opt.value} bind:group={unit} />
							{opt.label}
						</label>
					{/each}
				</div>
			</fieldset>

			<div class="row dates">
				<div class="field">
					<label for="from">From date</label>
					<input id="from" type="date" bind:value={dateFrom} required />
				</div>
				<div class="field">
					<label for="to">To date</label>
					<input id="to" type="date" bind:value={dateTo} required />
				</div>
			</div>

			<button type="submit" class="submit-btn" disabled={queryLoading || !selectedBuyer}>
				{#if queryLoading}
					<span class="spinner"></span> Querying…
				{:else}
					Query data
				{/if}
			</button>
		</form>

		{#if buyersError}
			<p class="hint error">{buyersError}</p>
		{/if}
	</div>

	{#if queryError}
		<div class="alert alert-error"><strong>Error:</strong> {queryError}</div>
	{/if}

	{#if hasResults}
		<section class="results-workspace" aria-label="Query results">
			<div class="card table-panel">
				<div class="results-head">
					<h2>Results</h2>
					<p>{rows.length} day(s) · {valueLabel}</p>
				</div>

				<div class="table-wrap">
					<table>
						<thead>
							<tr>
								<th>Date</th>
								<th>{valueLabel}</th>
							</tr>
						</thead>
						<tbody>
							{#each pageRows as row}
								<tr>
									<td>{row.date}</td>
									<td class="num">{formatValue(row.value)}</td>
								</tr>
							{/each}
						</tbody>
						<tfoot>
							<tr class="average-row">
								<td>Average <span class="avg-note">(all {numericValues.length} days)</span></td>
								<td class="num">{formatValue(averageValue)}</td>
							</tr>
						</tfoot>
					</table>
				</div>

				<div class="pagination">
					<button
						type="button"
						class="page-btn"
						disabled={currentPage <= 1}
						onclick={() => goToPage(currentPage - 1)}
					>
						Previous
					</button>
					<span>Page {currentPage} of {totalPages}</span>
					<button
						type="button"
						class="page-btn"
						disabled={currentPage >= totalPages}
						onclick={() => goToPage(currentPage + 1)}
					>
						Next
					</button>
				</div>
			</div>

			<aside class="results-dock" aria-label="Summary and trend chart">
				<div class="dock-average">
					<span class="dock-label">Period average</span>
					<strong class="dock-value">{formatValue(averageValue)}</strong>
					<span class="dock-meta">{valueLabel} · {numericValues.length} days with data</span>
				</div>
				<div class="dock-chart">
					<TimeSeriesChart points={rows} label={valueLabel} height={200} />
				</div>
			</aside>
		</section>
	{:else if !queryLoading && !queryError}
		<p class="hint">Select filters and click <strong>Query data</strong> to load the table and chart.</p>
	{/if}
</div>

<style>
	.browse {
		display: flex;
		flex-direction: column;
		gap: 1.25rem;
	}
	.browse.has-results {
		flex: 1;
		min-height: 0;
	}
	.card {
		background: white;
		border-radius: 12px;
		padding: 1.5rem;
		box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
	}
	.filters .field {
		margin-bottom: 1rem;
		display: flex;
		flex-direction: column;
	}
	.filters fieldset.field {
		border: 1px solid #e2e8f0;
		border-radius: 8px;
		padding: 0.75rem 1rem 1rem;
	}
	.filters legend {
		font-weight: 600;
		font-size: 0.875rem;
		color: #4a5568;
		padding: 0 0.25rem;
	}
	.filters label {
		font-weight: 600;
		font-size: 0.875rem;
		margin-bottom: 0.35rem;
		color: #4a5568;
	}
	.radio-row {
		display: flex;
		flex-wrap: wrap;
		gap: 1rem;
	}
	.radio {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		font-weight: 500;
		margin: 0;
	}
	.radio input {
		width: auto;
	}
	.filters input,
	.filters select {
		padding: 0.6rem 0.75rem;
		border: 1px solid #cbd5e0;
		border-radius: 8px;
		font-size: 1rem;
		background: white;
	}
	.filters input:focus,
	.filters select:focus {
		outline: none;
		border-color: #2c5282;
		box-shadow: 0 0 0 3px rgba(44, 82, 130, 0.1);
	}
	.row.dates {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 1rem;
	}
	.row.dates .field {
		margin-bottom: 0;
	}
	.filters .submit-btn {
		width: 100%;
		padding: 0.85rem;
		background: #2c5282;
		color: white;
		border: none;
		border-radius: 8px;
		font-size: 1rem;
		font-weight: 600;
		cursor: pointer;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.5rem;
	}
	.filters .submit-btn:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}
	.spinner {
		display: inline-block;
		width: 14px;
		height: 14px;
		border: 2px solid rgba(255, 255, 255, 0.4);
		border-top-color: white;
		border-radius: 50%;
		animation: spin 0.7s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	.hint {
		color: #718096;
		text-align: center;
		margin: 0;
	}
	.hint.error {
		color: #c53030;
		margin-top: 0.5rem;
	}
	.alert-error {
		background: #fff5f5;
		color: #c53030;
		border: 1px solid #feb2b2;
		padding: 0.75rem 1rem;
		border-radius: 10px;
	}
	.results-workspace {
		display: flex;
		flex-direction: column;
		gap: 0;
		flex: 1;
		min-height: 0;
	}
	.table-panel {
		flex: 0 0 auto;
		border-radius: 12px 12px 0 0;
		padding-bottom: 0.75rem;
	}
	.results-head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.35rem;
		margin-bottom: 0.65rem;
	}
	.results-head h2 {
		margin: 0;
		font-size: 1.1rem;
	}
	.results-head p {
		margin: 0;
		color: #718096;
		font-size: 0.85rem;
	}
	.table-wrap {
		border: 1px solid #e2e8f0;
		border-radius: 8px;
		overflow: hidden;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.9rem;
	}
	th,
	td {
		padding: 0.45rem 0.75rem;
		text-align: left;
		border-bottom: 1px solid #edf2f7;
	}
	th {
		background: #f7fafc;
		font-weight: 600;
		color: #4a5568;
		font-size: 0.85rem;
	}
	td.num {
		font-variant-numeric: tabular-nums;
	}
	tfoot .average-row td {
		background: #ebf8ff;
		border-bottom: none;
		font-weight: 600;
		color: #2c5282;
	}
	.avg-note {
		font-weight: 500;
		font-size: 0.8rem;
		color: #4a5568;
	}
	.pagination {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.75rem;
		margin-top: 0.65rem;
		font-size: 0.85rem;
	}
	.page-btn {
		padding: 0.35rem 0.75rem;
		border: 1px solid #cbd5e0;
		background: white;
		border-radius: 8px;
		cursor: pointer;
		font-size: 0.85rem;
	}
	.page-btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.results-dock {
		flex: 0 0 auto;
		background: #fff;
		border: 1px solid #e2e8f0;
		border-top: 2px solid #2c5282;
		border-radius: 0 0 12px 12px;
		box-shadow: 0 -4px 12px rgba(0, 0, 0, 0.06);
		padding: 0.75rem 1rem 1rem;
	}
	.dock-average {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.35rem 0.75rem;
		margin-bottom: 0.5rem;
		padding-bottom: 0.5rem;
		border-bottom: 1px solid #e2e8f0;
	}
	.dock-label {
		font-size: 0.8rem;
		font-weight: 600;
		color: #4a5568;
		text-transform: uppercase;
		letter-spacing: 0.03em;
	}
	.dock-value {
		font-size: 1.35rem;
		color: #1e3a5f;
		font-variant-numeric: tabular-nums;
	}
	.dock-meta {
		font-size: 0.8rem;
		color: #718096;
		width: 100%;
	}
	.dock-chart {
		min-height: 0;
	}

	@media (min-width: 960px) {
		.browse.has-results {
			height: 100%;
			overflow: hidden;
		}
		.results-workspace {
			flex: 1;
			min-height: 0;
			overflow: hidden;
		}
		.table-panel {
			flex: 1;
			min-height: 0;
			overflow: auto;
			border-radius: 12px 12px 0 0;
		}
		.results-dock {
			position: sticky;
			bottom: 0;
			z-index: 2;
			flex-shrink: 0;
		}
		.dock-chart :global(.chart-wrap) {
			padding: 0.25rem 0.5rem;
		}
		.dock-chart :global(.chart) {
			min-width: 0;
		}
	}

	@media (max-width: 959px) {
		.row.dates {
			grid-template-columns: 1fr;
		}
		.results-dock {
			margin-top: 0.5rem;
			border-radius: 12px;
		}
		.table-panel {
			border-radius: 12px;
		}
	}
</style>
