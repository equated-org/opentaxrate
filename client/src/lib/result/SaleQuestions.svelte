<script lang="ts">
	/** The questions that settle a sale's rate, one step at a time, above the
	 *  answers already given (each can be changed). The kind, the seller's
	 *  address and facts ask the API again; a tax's cases are already priced
	 *  in the answer, so picking one only updates the page. */
	import type { Facts, SaleChange, Taxability } from '$lib/api';
	import { codeName } from '$lib/codes';
	import { pct } from './format';
	import { broader, factName, taxName, valueName, type Picks, type Step } from './refine';

	interface Props {
		t: Taxability;
		code: string;
		step: Step | null;
		parts: Array<{ code: string; name?: string | null }>;
		facts: Facts;
		site?: 'seller';
		picks: Picks;
		onpick: (picks: Picks) => void;
		/** None of the listed kinds: the cases left over are asked instead. */
		other: boolean;
		onother: (other: boolean) => void;
		onask: (change: SaleChange) => void;
	}
	let { t, code, step, parts, facts, site, picks, onpick, other, onother, onask }: Props = $props();

	const uid = $props.id();
	const parent = $derived(broader(code));
	const answered = $derived(Object.entries(facts));
	let delivered = $state(false);
	const nameOf = (tax: string) => {
		const g = t.taxes.find((g) => g.tax === tax);
		return g ? taxName(g, parts) : tax;
	};
</script>

{#snippet given(label: string, value: string, change: SaleChange)}
	<div class="flex items-baseline gap-3">
		<dt class="text-[var(--text-muted)]">{label}</dt>
		<dd class="flex min-w-0 flex-1 items-baseline justify-between gap-3">
			<span class="font-medium">{value}</span>
			<button type="button" class="link text-[12.5px]" aria-label="Change {label.toLowerCase()}" onclick={() => onask(change)}>Change</button>
		</dd>
	</div>
{/snippet}

<section class="rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] p-4 text-sm" aria-label="About this sale">
	{#if parent || site || answered.length}
		<dl class="flex flex-col gap-1.5">
			{#if parent}{@render given('Kind', codeName(code), { code: parent })}{/if}
			{#if site}{@render given('Sold from', 'This address', { site: undefined })}{/if}
			{#each answered as [key, value] (key)}
				{@render given(factName(key), valueName(value), { facts: { [key]: undefined } })}
			{/each}
		</dl>
		{#if step}<hr class="my-4 border-[var(--border)]" />{/if}
	{/if}

	{#if step?.kind === 'code'}
		<h3 class="font-semibold" id="{uid}-q">Which kind is it?</h3>
		<div class="mt-3 flex flex-wrap gap-2" role="group" aria-labelledby="{uid}-q">
			{#each step.codes as c (c)}
				<button type="button" class="chip" onclick={() => onask({ code: c })}>{codeName(c)}</button>
			{/each}
			{#if step.other}<button type="button" class="chip" onclick={() => onother(true)}>Something else</button>{/if}
		</div>
	{:else if step?.kind === 'site'}
		<h3 class="font-semibold" id="{uid}-q">Is this the seller's address?</h3>
		<p class="mt-1 text-[var(--text-2)]">A separate tax on this sale depends on where the seller is.</p>
		<div class="mt-3 flex flex-wrap gap-2" role="group" aria-labelledby="{uid}-q">
			<button type="button" class="chip" onclick={() => onask({ site: 'seller' })}>Yes, sold from here</button>
			<button type="button" class="chip" aria-pressed={delivered} onclick={() => (delivered = true)}>No, delivered here</button>
		</div>
		<p aria-live="polite" class={delivered ? 'mt-3 text-[var(--text-2)]' : ''}>
			{#if delivered}The customer's address can't settle that tax, so there is no complete rate for this sale.{/if}
		</p>
	{:else if step?.kind === 'facts'}
		<div class="flex flex-col gap-4">
			{#each step.facts as [key, definition] (key)}
				<div role="group" aria-labelledby="{uid}-{key}">
					<h3 class="font-semibold" id="{uid}-{key}">{definition.question}</h3>
					{#if definition.type === 'number'}
						<form
							class="mt-2 flex flex-wrap items-center gap-2"
							onsubmit={(e) => {
								e.preventDefault();
								const value = new FormData(e.currentTarget).get('amount');
								if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) onask({ facts: { [key]: Number(value) } });
							}}
						>
							<input
								class="font-num w-32 rounded-lg border border-[var(--border-strong)] bg-transparent px-3 py-1.5"
								type="number"
								name="amount"
								required
								min={definition.min}
								max={definition.max}
								step={definition.integer ? 1 : 'any'}
								inputmode={definition.integer ? 'numeric' : 'decimal'}
								aria-labelledby="{uid}-{key}"
							/>
							{#if definition.unit === 'percent'}<span class="text-[var(--text-muted)]">%</span>{/if}
							<button type="submit" class="chip">Set</button>
						</form>
					{:else}
						<div class="mt-2 flex flex-wrap gap-2">
							{#each definition.type === 'boolean' ? [true, false] : definition.values as value (value)}
								<button type="button" class="chip" onclick={() => onask({ facts: { [key]: value } })}>{valueName(value)}</button>
							{/each}
						</div>
					{/if}
				</div>
			{/each}
		</div>
	{:else if step?.kind === 'cases'}
		{#if other}<button type="button" class="link mb-4 text-[12.5px]" onclick={() => onother(false)}>‹ Back to the kinds</button>{/if}
		<div class="flex flex-col gap-5">
			{#each step.taxes as { tax, cases } (tax)}
				<fieldset>
					<legend class="font-semibold">{tax ? `${nameOf(tax)}: which fits?` : 'Which describes this sale?'}</legend>
					{#each cases as c (c.index)}
						<label class="mt-2 flex cursor-pointer items-baseline gap-2.5">
							<input type="radio" name="{uid}-{tax}" value={c.index} checked={picks[tax] === c.index} onchange={() => onpick({ ...picks, [tax]: c.index })} />
							<span class="min-w-0 flex-1 leading-snug text-[var(--text-2)]">{c.when}</span>
							{#if !tax}<span class="font-num">{pct(c.rate)}</span>{/if}
						</label>
					{/each}
				</fieldset>
			{/each}
		</div>
	{/if}
</section>
