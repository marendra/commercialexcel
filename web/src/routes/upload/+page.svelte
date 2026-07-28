<script lang="ts">
	let file: File | null = $state(null);
	let buyerName = $state('');
	let reportMonth = $state('');
	let overwrite = $state(false);
	let loading = $state(false);
	let result: any = $state(null);
	let error: string | null = $state(null);
	let dragOver = $state(false);
	let fileInput: HTMLInputElement | null = $state(null);

	function isWeeklyNominasiFile(filename: string): boolean {
		return filename.toLowerCase().includes('weekly data nominasi');
	}

	function detectBuyer(filename: string): string {
		if (isWeeklyNominasiFile(filename)) return '';
		const lower = filename.toLowerCase();
		if (lower.includes('pln epi')) return 'PLN Epi';
		if (lower.includes('pln duri')) return 'PLN Duri';
		if (lower.includes('mepg')) return 'PLN Duri';
		return '';
	}

	const ID_MONTHS: Record<string, string> = {
		januari: 'January',
		februari: 'February',
		maret: 'March',
		april: 'April',
		mei: 'May',
		juni: 'June',
		juli: 'July',
		agustus: 'August',
		september: 'September',
		oktober: 'October',
		november: 'November',
		desember: 'December'
	};

	function detectMonth(filename: string): string {
		const lower = filename.toLowerCase();
		for (const [id, en] of Object.entries(ID_MONTHS)) {
			const m = lower.match(new RegExp(`\\b${id}\\b[^\\d]*(20\\d{2})`));
			if (m) return `${en} ${m[1]}`;
		}
		const match = filename.match(
			/(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2},\s+)?20\d{2}/i
		);
		if (!match) return '';
		const month = match[1];
		const year = match[0].match(/20\d{2}/)?.[0] || '';
		return `${month} ${year}`;
	}

	function setFile(f: File | null) {
		if (!f) return;
		file = f;
		if (!buyerName) buyerName = detectBuyer(f.name);
		if (!reportMonth) reportMonth = detectMonth(f.name);
	}

	function onFileChange(e: Event) {
		const input = e.target as HTMLInputElement;
		if (input.files && input.files[0]) {
			setFile(input.files[0]);
		}
	}

	function onDrop(e: DragEvent) {
		e.preventDefault();
		dragOver = false;
		const dropped = e.dataTransfer?.files[0];
		if (dropped) setFile(dropped);
	}

	function onDragOver(e: DragEvent) {
		e.preventDefault();
		dragOver = true;
	}

	function onDragLeave(e: DragEvent) {
		e.preventDefault();
		dragOver = false;
	}

	function clearFile() {
		file = null;
		if (fileInput) fileInput.value = '';
	}

	async function handleSubmit(e: Event) {
		e.preventDefault();
		if (!file) return;

		loading = true;
		result = null;
		error = null;

		const formData = new FormData();
		formData.append('file', file);
		const weekly = isWeeklyNominasiFile(file.name);
		const detectedBuyer = buyerName || detectBuyer(file.name);
		if (!weekly && detectedBuyer) {
			formData.append('buyerName', detectedBuyer);
		}
		formData.append('reportMonth', reportMonth || detectMonth(file.name));
		formData.append('overwrite', String(overwrite));

		try {
			const res = await fetch('/api/upload', {
				method: 'POST',
				body: formData
			});
			const data = await res.json();
			if (!data.success) {
				error = data.error || 'Upload failed';
			} else {
				result = data;
			}
		} catch (err: any) {
			error = err.message || 'Network error';
		} finally {
			loading = false;
		}
	}
</script>

<div class="card">
	<form onsubmit={handleSubmit}>
		<div
			class="dropzone"
			class:active={dragOver}
			class:has-file={!!file}
			ondrop={onDrop}
			ondragover={onDragOver}
			ondragleave={onDragLeave}
			onclick={() => fileInput?.click()}
			onkeydown={(e) => {
				if (e.key === 'Enter' || e.key === ' ') {
					e.preventDefault();
					fileInput?.click();
				}
			}}
			role="button"
			tabindex="0"
		>
			<input
				bind:this={fileInput}
				type="file"
				accept=".xls,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
				onchange={onFileChange}
				style="display: none;"
			/>
			{#if file}
				<div class="file-preview">
					<div class="file-icon">📄</div>
					<div class="file-info">
						<div class="file-name">{file.name}</div>
						<div class="file-size">{(file.size / 1024).toFixed(1)} KB</div>
					</div>
					<button type="button" class="clear-btn" onclick={(e) => { e.stopPropagation(); clearFile(); }}>
						✕
					</button>
				</div>
			{:else}
				<div class="dropzone-placeholder">
					<div class="dropzone-icon">📂</div>
					<p class="dropzone-text">
						<strong>Drag & drop</strong> your Excel file here<br />
						<span class="dropzone-sub">or click to browse</span>
					</p>
					<p class="dropzone-hint">Supports .xls and .xlsx</p>
				</div>
			{/if}
		</div>

		<div class="row">
			<div class="field">
				<label for="buyer">Buyer</label>
				<select id="buyer" bind:value={buyerName}>
					<option value="">Auto-detect</option>
					<option value="PLN Duri">PLN Duri</option>
					<option value="PLN Epi">PLN Epi</option>
				</select>
			</div>
			<div class="field">
				<label for="month">Report Month</label>
				<input id="month" type="text" bind:value={reportMonth} placeholder="e.g. June 2026" />
			</div>
		</div>

		<div class="field inline">
			<input id="overwrite" type="checkbox" bind:checked={overwrite} />
			<label for="overwrite">Overwrite existing data for this buyer + month</label>
		</div>

		<button type="submit" disabled={!file || loading} class="submit-btn">
			{#if loading}
				<span class="spinner"></span> Uploading…
			{:else}
				Upload & Process
			{/if}
		</button>
	</form>
</div>

{#if error}
	<div class="alert alert-error">
		<strong>Error:</strong> {error}
	</div>
{/if}

{#if result}
	<div class="alert alert-success">
		<h3>Processing complete</h3>
		<div class="result-grid">
			<div><span>Buyer:</span> {result.buyerName}</div>
			<div><span>Month:</span> {result.reportMonth}</div>
			<div><span>Rows in file:</span> {result.totalRowsInFile}</div>
			<div><span>Inserted:</span> {result.rowsInserted}</div>
			<div><span>Skipped:</span> {result.rowsSkipped}</div>
			<div><span>Last date:</span> {result.lastDateProcessed}</div>
			<div><span>Mode:</span> {result.mode}</div>
		</div>
		{#if result.errors && result.errors.length > 0}
			<div class="errors">
				<strong>Warnings:</strong>
				<ul>
					{#each result.errors as err}
						<li>{err}</li>
					{/each}
				</ul>
			</div>
		{/if}
	</div>
{/if}

<style>
	.card {
		background: white;
		border-radius: 12px;
		padding: 1.5rem;
		box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
	}
	.dropzone {
		border: 2px dashed #cbd5e0;
		border-radius: 12px;
		padding: 2rem;
		text-align: center;
		cursor: pointer;
		transition: all 0.2s ease;
		margin-bottom: 1.25rem;
		background: #f8fafc;
	}
	.dropzone:hover {
		border-color: #2c5282;
		background: #edf2f7;
	}
	.dropzone.active {
		border-color: #2c5282;
		background: #e2e8f0;
	}
	.dropzone.has-file {
		border-style: solid;
		border-color: #9ae6b4;
		background: #f0fff4;
		cursor: default;
	}
	.dropzone-placeholder {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.5rem;
	}
	.dropzone-icon {
		font-size: 2.5rem;
	}
	.dropzone-text {
		margin: 0;
		color: #2d3748;
	}
	.dropzone-sub {
		color: #718096;
		font-size: 0.9rem;
	}
	.dropzone-hint {
		margin: 0.25rem 0 0;
		font-size: 0.75rem;
		color: #a0aec0;
	}
	.file-preview {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 1rem;
	}
	.file-icon {
		font-size: 2rem;
	}
	.file-name {
		font-weight: 600;
		color: #22543d;
		word-break: break-all;
	}
	.file-size {
		font-size: 0.85rem;
		color: #718096;
	}
	.clear-btn {
		background: #fed7d7;
		color: #c53030;
		border: none;
		border-radius: 50%;
		width: 28px;
		height: 28px;
		cursor: pointer;
	}
	.field {
		margin-bottom: 1rem;
		display: flex;
		flex-direction: column;
	}
	.field.inline {
		flex-direction: row;
		align-items: center;
		gap: 0.5rem;
	}
	label {
		font-weight: 600;
		font-size: 0.875rem;
		margin-bottom: 0.35rem;
		color: #4a5568;
	}
	input,
	select {
		padding: 0.6rem 0.75rem;
		border: 1px solid #cbd5e0;
		border-radius: 8px;
		font-size: 1rem;
	}
	.row {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 1rem;
	}
	.submit-btn {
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
	.submit-btn:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}
	.spinner {
		width: 16px;
		height: 16px;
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
	.alert {
		margin-top: 1.25rem;
		padding: 1rem 1.25rem;
		border-radius: 10px;
	}
	.alert-error {
		background: #fff5f5;
		color: #c53030;
		border: 1px solid #feb2b2;
	}
	.alert-success {
		background: #f0fff4;
		color: #22543d;
		border: 1px solid #9ae6b4;
	}
	.result-grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.5rem;
	}
	@media (max-width: 600px) {
		.row {
			grid-template-columns: 1fr;
		}
	}
</style>
