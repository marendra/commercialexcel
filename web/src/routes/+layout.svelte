<script lang="ts">
	import { page } from '$app/state';

	let { children } = $props();

	const path = $derived(page.url.pathname);
	const isUpload = $derived(path === '/upload');
</script>

<div class="app">
	<header>
		<h1>Commercial Excel — Gas Reports</h1>
		<p>Nomination & delivery data from D1</p>
		<nav aria-label="Main">
			<a href="/" class:active={!isUpload}>Browse data</a>
			<a href="/upload" class:active={isUpload}>Upload data</a>
		</nav>
	</header>
	<main class:wide={!isUpload} class:browse-shell={!isUpload}>
		{@render children()}
	</main>
	<footer class:compact={!isUpload}>
		<p>Medco Energi Gas Report Ingestion</p>
	</footer>
</div>

<style>
	:global(body) {
		margin: 0;
		font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
		background: #f5f7fa;
		color: #1a202c;
	}
	.app {
		display: flex;
		flex-direction: column;
		min-height: 100vh;
	}
	header {
		background: linear-gradient(135deg, #1e3a5f 0%, #2c5282 100%);
		color: white;
		padding: 1rem 1rem 0.85rem;
		text-align: center;
		flex-shrink: 0;
	}
	header h1 {
		margin: 0 0 0.25rem;
		font-size: 1.45rem;
	}
	header p {
		margin: 0 0 0.75rem;
		opacity: 0.9;
		font-size: 0.88rem;
	}
	nav {
		display: inline-flex;
		gap: 0.35rem;
		background: rgba(0, 0, 0, 0.15);
		padding: 0.25rem;
		border-radius: 10px;
	}
	nav a {
		color: rgba(255, 255, 255, 0.9);
		text-decoration: none;
		padding: 0.5rem 1rem;
		border-radius: 8px;
		font-size: 0.9rem;
		font-weight: 600;
	}
	nav a:hover {
		background: rgba(255, 255, 255, 0.1);
	}
	nav a.active {
		background: white;
		color: #1e3a5f;
	}
	main {
		flex: 1;
		padding: 2rem 1rem;
		max-width: 720px;
		margin: 0 auto;
		width: 100%;
		box-sizing: border-box;
		min-height: 0;
	}
	main.wide {
		max-width: 1040px;
	}
	main.browse-shell {
		padding: 0.75rem 1rem 0;
		display: flex;
		flex-direction: column;
		overflow: hidden;
	}
	@media (min-width: 960px) {
		main.browse-shell {
			height: calc(100dvh - 7.5rem);
			max-height: calc(100dvh - 7.5rem);
		}
		footer.compact {
			display: none;
		}
	}
	footer {
		text-align: center;
		padding: 1rem;
		font-size: 0.8rem;
		color: #718096;
		border-top: 1px solid #e2e8f0;
	}
</style>
