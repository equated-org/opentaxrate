<script lang="ts">
	/** A docs page's filter box: the page hides what doesn't match `value`.
	 *  The prerendered page lists everything; this only narrows it. */
	let {
		value = $bindable(''),
		label,
		placeholder,
		shown,
		total
	}: { value?: string; label: string; placeholder: string; shown: number; total: number } = $props();
</script>

<div class="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2">
	<input type="search" class="field min-w-0 flex-1 sm:max-w-sm" aria-label={label} {placeholder} bind:value />
	<p class="!mt-0 text-[13px] text-[var(--text-muted)]" aria-live="polite">
		{#if value.trim()}{shown} of {total} match{:else}{total} in all{/if}
	</p>
</div>

<style>
	.field {
		border: 1px solid var(--border);
		border-radius: 9.6px;
		background: var(--surface);
		color: var(--text);
		padding: 7px 11px;
		font-size: 14px;
	}
	/* Below 16px a phone zooms the page on focus. */
	@media (max-width: 639px) {
		.field {
			font-size: 16px;
		}
	}
</style>
