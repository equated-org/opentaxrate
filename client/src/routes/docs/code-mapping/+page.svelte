<script lang="ts">
	import DocsFilter from '$lib/docs/DocsFilter.svelte';
	import type { MappingRow } from '../../../../../src/taxability/matrix-mapping';

	let { data } = $props();

	/** Each Streamlined section's rows (+page.server.ts). */
	const SECTIONS = $derived(data.sections);
	const ROWS = $derived(SECTIONS.flatMap((s) => s.rows));
	const count = (relation: MappingRow['relation']) => ROWS.filter((r) => r.relation === relation).length;
	const sectionId = (section: string) => 'sst-' + section.toLowerCase().replace(/[^a-z0-9]+/g, '-');

	let query = $state('');
	const words = $derived(query.trim().toLowerCase().split(/\s+/).filter(Boolean));
	const matches = (r: MappingRow) => words.every((w) => `${r.reference} ${r.label} ${r.code} ${r.named ?? ''}`.toLowerCase().includes(w));
	const shown = $derived(ROWS.filter(matches).length);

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
	Already classify products with Streamlined reference numbers or another provider's tax codes? Find the OpenTaxRate code to
	send as <code>code</code>. The named codes and their definitions are on <a class="link" href="/docs/taxability">Taxability codes</a>.
</p>

<h2 id="streamlined">Streamlined reference numbers</h2>
<p>
	The Streamlined Sales Tax taxability matrix numbers each product its member states report on. Every row below is accepted by
	<code>code</code>: send its named code where it has one, else <code>sst.</code> and the number (<code>sst.20030</code>), which
	answers by that row's own rules.
</p>
<dl class="relations">
	<div><dt><span class="tag exact">Exact</span></dt><dd>The row has a named code of its own ({count('exact')} rows).</dd></div>
	<div>
		<dt><span class="tag broader">Broader</span></dt>
		<dd>
			The named code's definition contains this product, but covers more. A state can treat the product apart from it, so
			the <code>sst.</code> code is the more specific one to send ({count('broader')} rows).
		</dd>
	</div>
	<div>
		<dt><span class="tag">None</span></dt>
		<dd>No named code clearly contains it; send the <code>sst.</code> code ({count('none')} rows).</dd>
	</div>
</dl>

<nav class="mt-5 flex flex-wrap gap-2" aria-label="Streamlined sections">
	{#each SECTIONS as s (s.section)}
		<a class="chip !py-1 !text-[13px]" href="#{sectionId(s.section)}">{s.section}</a>
	{/each}
</nav>
<DocsFilter bind:value={query} label="Search Streamlined rows" placeholder="Number, product or code" {shown} total={ROWS.length} />

{#each SECTIONS as s (s.section)}
	{@const visible = s.rows.filter(matches).length}
	<section aria-labelledby={sectionId(s.section)} hidden={!visible}>
		<h3 id={sectionId(s.section)}>{s.section} <span class="range">{s.rows[0].reference}–{s.rows[s.rows.length - 1].reference}</span></h3>
		<table class="map">
			<thead><tr><th>Number</th><th>Streamlined product</th><th>Send</th><th>Named code</th></tr></thead>
			<tbody>
				{#each s.rows as r (r.reference)}
					<tr id="sst-{r.reference}" hidden={!matches(r)}>
						<td class="font-num">{r.reference}</td>
						<td>{r.label}</td>
						<td><code>{r.code}</code></td>
						<td><span class="named">
							{#if r.relation === 'exact'}
								<span class="tag exact">Exact</span>
							{:else if r.relation === 'broader'}
								<span class="tag broader">Broader</span>
								<a class="link" href="/docs/taxability#{r.named}"><code>{r.named}</code></a>
							{:else}
								<span class="tag">None</span>
							{/if}
						</span></td>
					</tr>
				{/each}
			</tbody>
		</table>
	</section>
{/each}
{#if words.length && !shown}
	<p>No Streamlined row matches “{query.trim()}”.</p>
{/if}

<h2 id="providers">Stripe Tax, TaxJar and Avalara</h2>
<p>
	The named codes' definitions follow the Streamlined Sales Tax Library of Definitions, which 24 states have written into their
	law. Where a state tests differently, the difference is in the rule's <code>conditions</code>, not a different code. If you
	already have another provider's product tax code, translate it with this table.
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
	* The nearest code; that provider has no exact match. For alcohol each provider splits beer, wine and spirits: the beer code
	is shown, and its wine and spirits codes map the same way.
</p>

<style>
	.relations {
		margin-top: 1rem;
		display: grid;
		gap: 0.5rem;
		font-size: 14px;
		color: var(--text-2);
		line-height: 1.6;
	}
	.relations div {
		display: grid;
		grid-template-columns: 5.5rem minmax(0, 1fr);
		gap: 0.75rem;
	}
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
	.range {
		margin-left: 0.4rem;
		font-size: 13px;
		font-weight: 400;
		color: var(--text-muted);
	}
	.named {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem 0.5rem;
	}
	.map tr[hidden] {
		display: none;
	}
	.map tr {
		scroll-margin-top: 96px;
	}
	.map tr:target td {
		background: var(--accent-soft);
	}
	/* The same columns in every section. */
	@media (min-width: 640px) {
		.map {
			table-layout: fixed;
		}
		.map th:nth-child(1) {
			width: 4.5rem;
		}
		.map th:nth-child(3) {
			width: 11rem;
		}
		.map th:nth-child(4) {
			width: 15rem;
		}
	}
	/* A phone stacks each row: the number and product, then what to send. */
	@media (max-width: 639px) {
		.map thead {
			display: none;
		}
		.map tr {
			display: grid;
			grid-template-columns: 3.5rem minmax(0, 1fr);
			gap: 0.15rem 0.5rem;
			border-bottom: 1px solid var(--border);
			padding: 0.6rem 0;
		}
		.map td {
			border: 0;
			padding: 0;
		}
		.map td:nth-child(3) {
			grid-column: 2;
		}
		.map td:nth-child(4) {
			grid-column: 2;
		}
	}
	.providers {
		min-width: 44rem;
	}
</style>
