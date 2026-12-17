<script lang="ts">
	import { followHash } from '$lib/docs/anchors';
	import DocsFilter from '$lib/docs/DocsFilter.svelte';
	import type { MappingRow } from '../../../../../src/taxability/matrix-mapping';

	let { data } = $props();

	/** Each Streamlined section's rows (+page.server.ts): the rows with a
	 *  named code first, in one table; the rest by section, collapsed. */
	const SECTIONS = $derived(data.sections);
	const ROWS = $derived(SECTIONS.flatMap((s) => s.rows));
	const MAPPED = $derived(ROWS.filter((r) => r.relation !== 'none'));
	const UNMAPPED = $derived(
		SECTIONS.map((s) => ({ section: s.section, rows: s.rows.filter((r) => r.relation === 'none') })).filter((s) => s.rows.length)
	);
	const count = (relation: MappingRow['relation']) => ROWS.filter((r) => r.relation === relation).length;

	let query = $state('');
	const words = $derived(query.trim().toLowerCase().split(/\s+/).filter(Boolean));
	const matches = (r: MappingRow) => words.every((w) => `${r.reference} ${r.label} ${r.code} ${r.named ?? ''}`.toLowerCase().includes(w));
	const shown = $derived(ROWS.filter(matches).length);
	const mappedShown = $derived(MAPPED.filter(matches).length);

	/** Which sections are open: all closed in the prerendered page; a search
	 *  opens the ones that match, and clearing it closes them. */
	let opened = $state<Record<string, boolean>>({});
	// Only when the search changes, so a section opened by hand or by a link stays open.
	let searched = '';
	$effect(() => {
		const key = words.join(' ');
		if (key === searched) return;
		searched = key;
		opened = Object.fromEntries(UNMAPPED.map((s) => [s.section, !!key && s.rows.some(matches)]));
	});
	$effect(() => followHash((details) => (details.open = true)));

	/** OpenTaxRate, Streamlined definition, Stripe Tax, TaxJar, Avalara; * is
	 *  the nearest code where the provider has no exact match. */
	const PROVIDERS: Array<[string, string, string, string, string]> = [
		['goods.general', 'tangible personal property', 'txcd_99999999', '(none)', 'P0000000'],
		['clothing', 'clothing', 'txcd_30011000', '20010', 'PC040100'],
		['alcohol.off_premises', 'alcoholic beverages', 'txcd_41020001*', '50202201A0000*', 'PA2020200*'],
		['alcohol.on_premises', 'alcoholic beverages', '(none)', '(none)', 'PA2010200*'],
		['food.grocery', 'food and food ingredients', 'txcd_40040000', '40030', 'PF050002'],
		['food.prepared', 'prepared food', 'txcd_40060003', '41000', 'PA0010000'],
		['food.catering', 'prepared food (catering)', 'txcd_40060003*', '41000*', 'SF096370'],
		['rental', 'lease or rental', '(none)', '(none)', 'PR091000'],
		['service.goods.repair', "(services aren't defined)", 'txcd_20080005', '19007', 'SR060200'],
		['service.goods.cleaning', "(services aren't defined)", 'txcd_20090004*', '19006*', '(none)'],
		['software.saas', 'prewritten computer software, remote access', 'txcd_10103001', '30070', 'SW054003'],
		['software.custom', 'computer software, not prewritten', 'txcd_10203001', '19005*', 'DC010200'],
		['service.professional', "(services aren't defined)", 'txcd_20060000', '19005', 'SC160000'],
		['construction.real_property', '(not defined)', 'txcd_20070010', '(none)', 'SC150603'],
		['delivery', 'delivery charges', 'txcd_92010001', 'shipping', 'FR010000'],
		['nontaxable', '—', 'txcd_00000000', '(none)', 'ON030000']
	];
</script>

<svelte:head>
	<title>Code mapping · OpenTaxRate Docs</title>
	<meta
		name="description"
		content="The OpenTaxRate code for each Streamlined Sales Tax reference number, and for common Stripe Tax, TaxJar and Avalara tax codes."
	/>
</svelte:head>

<h1>Code mapping</h1>
<p class="lead">
	Translate the product codes you already use into OpenTaxRate codes. What each code covers is on
	<a class="link" href="/docs/taxability">Taxability codes</a>.
</p>

<DocsFilter bind:value={query} label="Search Streamlined numbers" placeholder="Number, product or code" {shown} total={ROWS.length} />

<h2 id="streamlined">Streamlined numbers with a named code</h2>
<p>
	<span class="tag exact">Exact</span> The number has a named code of its own ({count('exact')}).
	<span class="tag broader ml-2">Broader</span> The named code's definition contains the product but covers more, and a state can
	treat the product apart from it; <code>sst.</code> and the number is the more specific code ({count('broader')}).
</p>
<table class="map" hidden={!mappedShown}>
	<thead><tr><th>Number</th><th>Streamlined product</th><th>Our code</th><th>Relation</th></tr></thead>
	<tbody>
		{#each MAPPED as r (r.reference)}
			<tr id="sst-{r.reference}" hidden={!matches(r)}>
				<td class="font-num">{r.reference}</td>
				<td>{r.label}</td>
				<td><a class="link" href="/docs/taxability#{r.named}"><code>{r.named}</code></a></td>
				<td>
					{#if r.relation === 'exact'}
						<span class="tag exact">Exact</span>
					{:else}
						<span class="tag broader">Broader</span> <span class="specific">or <code>{r.code}</code></span>
					{/if}
				</td>
			</tr>
		{/each}
	</tbody>
</table>
{#if words.length && !mappedShown}<p>None of these match.</p>{/if}

<h2 id="providers">Stripe Tax, TaxJar and Avalara</h2>
<p>
	The named codes follow the Streamlined Library of Definitions, which 24 states have written into their law; where a state
	tests differently, the difference is in the rule's <code>conditions</code>, not a different code.
</p>
<div class="overflow-x-auto">
	<table class="providers">
		<thead><tr><th>OpenTaxRate</th><th>Streamlined definition</th><th>Stripe Tax</th><th>TaxJar</th><th>Avalara</th></tr></thead>
		<tbody>
			{#each PROVIDERS as [code, sst, stripe, taxjar, avalara] (code)}
				<tr>
					<td><a class="link" href="/docs/taxability#{code}"><code>{code}</code></a></td>
					<td>{sst}</td>
					<td><code>{stripe}</code></td>
					<td><code>{taxjar}</code></td>
					<td><code>{avalara}</code></td>
				</tr>
			{/each}
		</tbody>
	</table>
</div>
<p>
	* The nearest code; that provider has no exact match. For alcohol the beer code is shown; the wine and spirits codes map the
	same way.
</p>

<h2 id="unmapped">Streamlined products without a named code</h2>
<p>
	No named code covers these {count('none')} products: send <code>sst.</code> and the number (<code>sst.61010</code>), which answers
	by that product's own rules.
</p>
<div class="groups">
	{#each UNMAPPED as s (s.section)}
		{@const visible = s.rows.filter(matches).length}
		<details bind:open={opened[s.section]} hidden={!visible}>
			<summary>{s.section} <span class="count">({words.length ? `${visible} of ${s.rows.length}` : s.rows.length})</span></summary>
			<table class="plain">
				<tbody>
					{#each s.rows as r (r.reference)}
						<tr id="sst-{r.reference}" hidden={!matches(r)}>
							<td><code>{r.code}</code></td>
							<td>{r.label}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</details>
	{/each}
</div>
{#if words.length && !shown}
	<p>No Streamlined number matches “{query.trim()}”.</p>
{/if}

<style>
	.tag {
		display: inline-block;
		border: 1px solid var(--border-strong);
		border-radius: 999px;
		padding: 0 0.5rem;
		font-size: 12px;
		line-height: 1.6;
		color: var(--text-muted);
		white-space: nowrap;
	}
	.tag.exact {
		border-color: var(--accent);
		color: var(--accent);
	}
	.tag.broader {
		border-color: var(--text-2);
		color: var(--text-2);
	}
	.specific {
		font-size: 13px;
		color: var(--text-muted);
		white-space: nowrap;
	}
	tr[hidden],
	table[hidden],
	details[hidden] {
		display: none;
	}
	tr {
		scroll-margin-top: 96px;
	}
	tr:target td {
		background: var(--accent-soft);
	}
	.groups {
		margin-top: 1rem;
		border-top: 1px solid var(--border-strong);
	}
	.groups details {
		border-bottom: 1px solid var(--border);
	}
	summary {
		cursor: pointer;
		padding: 0.7rem 0;
		font-weight: 500;
	}
	.count {
		font-size: 13px;
		font-weight: 400;
		color: var(--text-muted);
	}
	.plain {
		margin-top: 0;
		margin-bottom: 0.75rem;
	}
	.plain td {
		padding-top: 0.4rem;
		padding-bottom: 0.4rem;
	}
	.providers {
		min-width: 44rem;
	}
	/* A phone stacks each mapped row: the number and product, then the code and relation. */
	@media (max-width: 639px) {
		.map thead {
			display: none;
		}
		.map tr:not([hidden]) {
			display: grid;
			grid-template-columns: 3.5rem auto minmax(0, 1fr);
			gap: 0.15rem 0.5rem;
			border-bottom: 1px solid var(--border);
			padding: 0.6rem 0;
		}
		.map td {
			border: 0;
			padding: 0;
		}
		.map td:nth-child(2) {
			grid-column: 2 / 4;
		}
		.map td:nth-child(3) {
			grid-column: 2;
		}
	}
</style>
