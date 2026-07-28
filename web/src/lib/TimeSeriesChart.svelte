<script lang="ts">
	type Point = { date: string; value: number | null };

	let {
		points = [],
		label = 'Value',
		height = 280
	}: {
		points?: Point[];
		label?: string;
		height?: number;
	} = $props();

	const padding = { top: 16, right: 20, bottom: 44, left: 56 };
	const width = 900;

	const plotted = $derived(
		points.filter((p): p is { date: string; value: number } => p.value !== null && !Number.isNaN(p.value))
	);

	const yMin = $derived(plotted.length ? Math.min(...plotted.map((p) => p.value)) : 0);
	const yMax = $derived(plotted.length ? Math.max(...plotted.map((p) => p.value)) : 1);
	const ySpan = $derived(yMax - yMin || 1);

	const innerW = $derived(width - padding.left - padding.right);
	const innerH = $derived(height - padding.top - padding.bottom);

	function xPos(i: number, n: number): number {
		if (n <= 1) return padding.left + innerW / 2;
		return padding.left + (i / (n - 1)) * innerW;
	}

	function yPos(v: number): number {
		return padding.top + innerH - ((v - yMin) / ySpan) * innerH;
	}

	const polyline = $derived(
		plotted.map((p, i) => `${xPos(i, plotted.length)},${yPos(p.value)}`).join(' ')
	);

	const yTicks = $derived(() => {
		const ticks: number[] = [];
		for (let i = 0; i <= 4; i++) {
			ticks.push(yMin + (ySpan * i) / 4);
		}
		return ticks;
	});

	function formatTick(v: number): string {
		if (Math.abs(v) >= 1000) return v.toLocaleString('en-US', { maximumFractionDigits: 0 });
		return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
	}

	function formatDateLabel(iso: string): string {
		const d = new Date(iso + 'T12:00:00');
		return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
	}

	const xLabels = $derived(() => {
		if (plotted.length === 0) return [] as { x: number; text: string }[];
		const maxLabels = 8;
		const step = Math.max(1, Math.ceil(plotted.length / maxLabels));
		const labels: { x: number; text: string }[] = [];
		for (let i = 0; i < plotted.length; i += step) {
			labels.push({ x: xPos(i, plotted.length), text: formatDateLabel(plotted[i].date) });
		}
		const last = plotted.length - 1;
		if (last % step !== 0) {
			labels.push({ x: xPos(last, plotted.length), text: formatDateLabel(plotted[last].date) });
		}
		return labels;
	});
</script>

<div class="chart-wrap">
	{#if plotted.length === 0}
		<p class="empty">No numeric values to chart for this query.</p>
	{:else}
		<svg
			class="chart"
			viewBox="0 0 {width} {height}"
			role="img"
			aria-label="{label} time series"
		>
			<text x={padding.left} y={14} class="title">{label}</text>

			{#each yTicks() as tick}
				<line
					x1={padding.left}
					y1={yPos(tick)}
					x2={width - padding.right}
					y2={yPos(tick)}
					class="grid"
				/>
				<text x={padding.left - 8} y={yPos(tick) + 4} class="tick" text-anchor="end">
					{formatTick(tick)}
				</text>
			{/each}

			<polyline points={polyline} class="line" fill="none" />

			{#each plotted as p, i}
				<circle cx={xPos(i, plotted.length)} cy={yPos(p.value)} r="3" class="dot" />
			{/each}

			{#each xLabels() as lbl}
				<text x={lbl.x} y={height - 12} class="tick" text-anchor="middle">{lbl.text}</text>
			{/each}
		</svg>
	{/if}
</div>

<style>
	.chart-wrap {
		width: 100%;
		overflow-x: auto;
		background: #fff;
		border: 1px solid #e2e8f0;
		border-radius: 10px;
		padding: 0.5rem;
	}
	.chart {
		width: 100%;
		min-width: 600px;
		height: auto;
		display: block;
	}
	.title {
		font-size: 12px;
		fill: #4a5568;
		font-weight: 600;
	}
	.grid {
		stroke: #edf2f7;
		stroke-width: 1;
	}
	.tick {
		font-size: 11px;
		fill: #718096;
	}
	.line {
		stroke: #2c5282;
		stroke-width: 2;
	}
	.dot {
		fill: #2b6cb0;
	}
	.empty {
		margin: 0;
		padding: 2rem 1rem;
		text-align: center;
		color: #718096;
	}
</style>
