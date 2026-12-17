<script lang="ts">
	import TryIt from './TryIt.svelte';

	/** GET /v1/products/{code} to try, the code the caller's. */
	let code = $state('software.saas');
	const path = $derived(`/v1/products/${encodeURIComponent(code.trim())}`);
</script>

<TryIt {path}>
	<label>code<input bind:value={code} required spellcheck="false" autocapitalize="off" /></label>
</TryIt>

<style>
	label {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		font-family: 'Geist Mono Variable', ui-monospace, monospace;
		font-size: 12px;
		font-weight: 600;
		color: var(--text-2);
	}
	input {
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--bg);
		padding: 0.4rem 0.6rem;
		font-family: inherit;
		font-size: 13px;
		font-weight: 400;
		color: var(--text);
	}
</style>
