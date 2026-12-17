<script lang="ts">
	import type { Taxability } from '$lib/api';
	import { pct } from './format';

	let { outcomes, code }: { outcomes: NonNullable<Taxability['outcomes']>; code: string } = $props();
	let selected = $state<number | null>(null);
	const id = $props.id();
</script>

<fieldset class="mt-3 text-sm">
	<legend class="font-medium">{code === 'food.snack' ? 'How were the snacks sold?' : 'Which describes this sale?'}</legend>
	{#each outcomes as outcome, i}
		<label class="mt-2 flex cursor-pointer items-baseline gap-2">
			<input type="radio" name={id} value={i} bind:group={selected} />
			<span class="flex-1">{outcome.when}</span>
			<span class="font-num">{pct(outcome.rate)}</span>
		</label>
	{/each}
	<label class="mt-2 flex cursor-pointer items-baseline gap-2">
		<input type="radio" name={id} value={-1} bind:group={selected} />
		I'm not sure
	</label>
	<div aria-live="polite">
		{#if selected === -1}
			<p class="mt-3 text-[var(--text-2)]">Confirm the sale details before choosing a rate.</p>
		{:else if selected !== null}
			<p class="mt-3 font-semibold">Rate for this choice · {pct(outcomes[selected].rate)}</p>
		{/if}
	</div>
</fieldset>
