<script lang="ts">
	import { depth } from '$lib/codes';
	import { followHash } from '$lib/docs/anchors';
	import DocsFilter from '$lib/docs/DocsFilter.svelte';
	import type { Entry, MappedFacts, MappingRow } from '../../../../../src/taxability/code-mapping';
	import { normalizeCatalogCode, type Catalog } from '../../../../../src/taxability/catalog-code';

	let { data } = $props();

	/** The mapping data (+page.server.ts, from src/taxability/code-mapping.json):
	 *  every named code by the codes page's categories with its entries in each
	 *  catalog, and every Streamlined matrix row. The filter matches codes,
	 *  names and notes in any catalog, so typing a Stripe, TaxJar, Avalara or
	 *  Streamlined code finds the row; an exact code also answers above. */
	const CATALOGS = $derived(data.catalogs);
	const SHORT = $derived(CATALOGS.map((c) => c.name.replace(/ (product tax codes|tax codes|Library of Definitions)$/, '')));
	const GROUPS = $derived(data.groups);
	const CODES = $derived(GROUPS.flatMap((g) => g.codes));
	type Row = (typeof CODES)[number];

	const SECTIONS = $derived(data.sections);
	const ROWS = $derived(SECTIONS.flatMap((s) => s.rows));
	const MAPPED = $derived(ROWS.filter((r) => r.relation !== 'none'));
	const UNMAPPED = $derived(
		SECTIONS.map((s) => ({ section: s.section, rows: s.rows.filter((r) => r.relation === 'none') })).filter((s) => s.rows.length)
	);
	const count = (relation: MappingRow['relation']) => ROWS.filter((r) => r.relation === relation).length;

	const factText = (facts: MappedFacts) =>
		Object.entries(facts).map(([field, value]) => (value === null ? `${field}: your value` : `${field}: ${value}`));

	let query = $state('');
	const words = $derived(query.trim().toLowerCase().split(/\s+/).filter(Boolean));
	const text = (r: Row) =>
		`${r.code} ${r.name} ${r.catalogs.flat().map((e) => `${e.code ?? ''} ${e.name ?? ''} ${e.note ?? ''}`).join(' ')}`.toLowerCase();
	const matches = (r: Row) => words.every((w) => text(r).includes(w));
	const shown = $derived(CODES.filter(matches).length);

	/** A catalog code typed whole: our codes for it in each catalog that has it. */
	const reverse = $derived.by(() => {
		const typed = query.trim();
		if (!typed || /\s/.test(typed)) return [];
		const hits: Array<{ catalog: string; entry: Entry; code: string }> = [];
		CATALOGS.forEach((c, i) => {
			const key = c.key as Catalog;
			const want = normalizeCatalogCode(key, typed);
			for (const r of CODES)
				for (const e of r.catalogs[i]) if (e.code && normalizeCatalogCode(key, e.code) === want) hits.push({ catalog: c.name, entry: e, code: r.code });
		});
		const order = { exact: 0, narrower: 1, broader: 2, unverified: 3, none: 4 };
		return hits.sort((a, b) => order[a.entry.fit] - order[b.entry.fit]);
	});

	const rowMatches = (r: MappingRow) => words.every((w) => `${r.reference} ${r.label} ${r.code} ${r.named ?? ''}`.toLowerCase().includes(w));
	const mappedShown = $derived(MAPPED.filter(rowMatches).length);

	/** Which groups are open: all closed in the prerendered page; a search
	 *  opens the ones that match, and clearing it closes them. */
	let opened = $state<Record<string, boolean>>({});
	// Only when the search changes, so a group opened by hand or by a link stays open.
	let searched = '';
	$effect(() => {
		const key = words.join(' ');
		if (key === searched) return;
		searched = key;
		opened = Object.fromEntries([
			...GROUPS.map((g) => [`code:${g.group}`, !!key && g.codes.some(matches)]),
			...UNMAPPED.map((s) => [`sst:${s.section}`, !!key && s.rows.some(rowMatches)])
		]);
	});
	$effect(() => followHash((details) => (details.open = true)));
</script>

<svelte:head>
	<title>Code mapping · OpenTaxRate Docs</title>
	<meta
		name="description"
		content="The OpenTaxRate code for Streamlined Sales Tax reference numbers and Stripe Tax, TaxJar and Avalara tax codes, with the sale facts that close the gap."
	/>
</svelte:head>

<h1>Code mapping</h1>
<p class="lead">
	Translate the product codes you already use into OpenTaxRate codes. What each code covers is on
	<a class="link" href="/docs/taxability">Taxability codes</a>.
</p>

<DocsFilter bind:value={query} label="Search codes in any catalog" placeholder="Our code, txcd_…, PC040100, 20010 or words" {shown} total={CODES.length} />

{#if reverse.length}
	<div class="reverse" aria-live="polite">
		{#each reverse as h, i (i)}
			<p>
				{h.catalog} <code>{h.entry.code}</code>
				{#if h.entry.name}<span class="muted">{h.entry.name}</span>{/if}
				→ <a class="link" href="#{h.code}"><code>{h.code}</code></a>
				<span class="tag {h.entry.fit}">{h.entry.fit}</span>
				{#if h.entry.safe}<span class="tag safe">safe</span>{/if}
				{#if h.entry.facts}with <code>facts</code>
					{#each factText(h.entry.facts) as f (f)}<span class="fact">{f}</span>{/each}{/if}
				{#if h.entry.note}<span class="muted">{h.entry.note}</span>{/if}
			</p>
		{/each}
	</div>
{/if}

<h2 id="catalogs">By code</h2>
<p>
	Each catalog code is read from the vendor's own published list. <span class="tag exact">exact</span> means the same thing;
	<span class="tag broader">broader</span>: their code covers more than ours, so ours is one kind of it;
	<span class="tag narrower">narrower</span>: their code is one kind of ours; <span class="tag none">none</span>: searched, nothing
	fits. Where their code says more than ours (business use, a delivery method, a size), send those
	<a class="link" href="/docs/taxability#facts">sale facts</a> with our code; “your value” means send the amount you know.
	<span class="tag safe">safe</span>: reviewed by hand, their code can be read as this one code alone with the facts shown; their
	code maps to no other code here.
</p>
<p class="muted small">
	Read from
	{#each CATALOGS as c, i (c.key)}<a class="link" href={c.url}>{c.name}</a> ({c.read}){i < CATALOGS.length - 1 ? ', ' : '.'}{/each}
</p>

<div class="groups">
	{#each GROUPS as g (g.group)}
		{@const visible = g.codes.filter(matches).length}
		<details bind:open={opened[`code:${g.group}`]} hidden={!visible}>
			<summary>{g.group} <span class="count">({words.length ? `${visible} of ${g.codes.length}` : g.codes.length})</span></summary>
			<ul class="mapped">
				{#each g.codes as r (r.code)}
					<li id={r.code} hidden={!matches(r)} style:--depth={depth(r.code)}>
						<p class="ours">
							<a class="link" href="/docs/taxability#{r.code}"><code>{r.code}</code></a>
							<span class="muted">{r.name}</span>
						</p>
						<div class="cells">
							{#each r.catalogs as entries, i (i)}
								<div>
									<p class="catalog">{SHORT[i]}</p>
									<ul>
										{#each entries as e, j (j)}
											<li>
												{#if e.code}<code>{e.code}</code>{/if}
												<span class="tag {e.fit}">{e.fit}</span>
												{#if e.safe}<span class="tag safe">safe</span>{/if}
												{#if e.facts}<span class="facts">{#each factText(e.facts) as f (f)}<span class="fact">{f}</span>{/each}</span>{/if}
												{#if e.name}<span class="muted block">{e.name}</span>{/if}
												{#if e.note}<span class="muted block">{e.note}</span>{/if}
											</li>
										{/each}
									</ul>
								</div>
							{/each}
						</div>
					</li>
				{/each}
			</ul>
		</details>
	{/each}
</div>
{#if words.length && !shown && !reverse.length}<p>No code matches “{query.trim()}”.</p>{/if}

<h2 id="api">From the API</h2>
<p>
	<code>GET /v1/products?from=stripe:txcd_10103001</code> returns our codes for a vendor's code, closest first, each with its
	<code>match</code> (fit, <code>safe</code>, the facts to send). <code>GET /v1/products/{'{code}'}</code> lists a code's
	<code>mappings</code> in all four catalogs. <code>/v1/rate</code> takes only our codes: a vendor's code there is a 400.
	Examples are in the <a class="link" href="/docs#products">API reference</a>.
</p>

<h2 id="treatments">Reading answers after migrating</h2>
<p>
	A reading aid, not a guarantee: the vendors define their fields for their own engines, and a row below can disagree with
	what a vendor returns for the same sale. Compare each answer's rules and citations, not just the label.
</p>
<table>
	<thead><tr><th>OpenTaxRate</th><th>Stripe <code>taxability_reason</code></th><th>Avalara</th></tr></thead>
	<tbody>
		<tr><td><code>taxable</code></td><td><code>standard_rated</code></td><td>The whole amount in <code>taxableAmount</code></td></tr>
		<tr><td><code>special_rate</code> (a tax at a rate of its own)</td><td><code>reduced_rated</code></td><td>The whole amount in <code>taxableAmount</code>, at the lower rate</td></tr>
		<tr><td><code>exempt</code></td><td><code>product_exempt</code></td><td>The whole amount in <code>exemptAmount</code></td></tr>
		<tr><td><code>zero_rated</code></td><td><code>zero_rated</code></td><td>Taxable at a rate of 0</td></tr>
		<tr><td><code>partial</code> with <code>share</code> on a tax</td><td><code>taxable_basis_reduced</code></td><td>Price × <code>share</code> in <code>taxableAmount</code>, the rest in <code>exemptAmount</code></td></tr>
		<tr><td><code>partial</code> because some taxes tax it and others don't</td><td><code>portion_standard_rated</code> or <code>portion_product_exempt</code></td><td>Taxable for some jurisdictions and exempt for others, in the line's <code>details</code></td></tr>
		<tr><td><code>not_researched</code></td><td><code>not_supported</code></td><td>No equivalent; don't read it as taxable or exempt</td></tr>
		<tr><td><code>conditional</code></td><td>No equivalent: settle it with a narrower code or <code>facts</code> first</td><td>No equivalent</td></tr>
	</tbody>
</table>

<h2 id="streamlined">Streamlined numbers with a named code</h2>
<p>
	Every row of the Streamlined taxability matrix with a named code. <span class="tag exact">exact</span> A named code means the
	row ({count('exact')}). <span class="tag broader">broader</span> The named code's definition contains the product but covers
	more, and a state can treat the product apart from it; <code>sst.</code> and the number is the more specific code
	({count('broader')}).
</p>
<table class="map" hidden={!mappedShown}>
	<thead><tr><th>Number</th><th>Streamlined product</th><th>Our code</th><th>Relation</th></tr></thead>
	<tbody>
		{#each MAPPED as r (r.reference)}
			<tr id="sst-{r.reference}" hidden={!rowMatches(r)}>
				<td class="font-num">{r.reference}</td>
				<td>{r.label}</td>
				<td>
					<a class="link" href="/docs/taxability#{r.named}"><code>{r.named}</code></a>
					{#if r.facts}{#each factText(r.facts) as f (f)}<span class="fact">{f}</span>{/each}{/if}
				</td>
				<td>
					<span class="tag {r.relation}">{r.relation}</span>
					{#if r.code !== r.named}<span class="specific">or <code>{r.code}</code></span>{/if}
				</td>
			</tr>
		{/each}
	</tbody>
</table>
{#if words.length && !mappedShown}<p>None of these match.</p>{/if}

<h2 id="unmapped">Streamlined products without a named code</h2>
<p>
	No named code covers these {count('none')} products: send <code>sst.</code> and the number (<code>sst.61010</code>), which answers
	by that product's own rules.
</p>
<div class="groups">
	{#each UNMAPPED as s (s.section)}
		{@const visible = s.rows.filter(rowMatches).length}
		<details bind:open={opened[`sst:${s.section}`]} hidden={!visible}>
			<summary>{s.section} <span class="count">({words.length ? `${visible} of ${s.rows.length}` : s.rows.length})</span></summary>
			<table class="plain">
				<tbody>
					{#each s.rows as r (r.reference)}
						<tr id="sst-{r.reference}" hidden={!rowMatches(r)}>
							<td><code>{r.code}</code></td>
							<td>{r.label}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</details>
	{/each}
</div>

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
	.tag.exact,
	.tag.safe {
		border-color: var(--accent);
		color: var(--accent);
	}
	.tag.broader,
	.tag.narrower {
		border-color: var(--text-2);
		color: var(--text-2);
	}
	.tag.none,
	.tag.unverified {
		border-style: dashed;
	}
	.muted {
		font-size: 13px;
		color: var(--text-muted);
	}
	.small {
		font-size: 13px;
	}
	.fact {
		display: inline-block;
		border-radius: 6px;
		background: var(--accent-soft);
		padding: 0 0.35rem;
		font-size: 12px;
		white-space: nowrap;
	}
	.reverse {
		margin-top: 1rem;
		border-left: 3px solid var(--accent);
		padding-left: 0.75rem;
	}
	.reverse p {
		margin-top: 0.35rem;
	}
	.block {
		display: block;
	}
	.facts {
		display: inline-flex;
		flex-wrap: wrap;
		gap: 0.2rem;
		vertical-align: middle;
	}
	.mapped {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.mapped > li {
		border-top: 1px solid var(--border);
		padding: 0.7rem 0 0.8rem calc(var(--depth, 0) * 1rem);
		scroll-margin-top: 96px;
	}
	.mapped > li:target {
		background: var(--accent-soft);
	}
	.mapped > li[hidden] {
		display: none;
	}
	.ours {
		margin: 0 0 0.4rem;
	}
	.cells {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(11.5rem, 1fr));
		gap: 0.5rem 1rem;
		font-size: 14px;
	}
	.cells ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.cells li + li {
		margin-top: 0.35rem;
	}
	.catalog {
		margin: 0 0 0.15rem;
		font-size: 12px;
		font-weight: 500;
		color: var(--text-muted);
		text-transform: uppercase;
		letter-spacing: 0.03em;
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
