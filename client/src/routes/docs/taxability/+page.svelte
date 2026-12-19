<script lang="ts">
	import TaxabilityBeta from '$lib/TaxabilityBeta.svelte';
	import { depth } from '$lib/codes';
	import { followHash } from '$lib/docs/anchors';
	import DocsFilter from '$lib/docs/DocsFilter.svelte';

	let { data } = $props();

	/** The named codes by category, with their definitions from
	 *  src/taxability/codes.ts (+page.server.ts). Each row's id is its code:
	 *  answers and the picker link to /docs/taxability#<code>, which opens
	 *  the row's category (followHash). */
	const GROUPS = $derived(data.groups);
	const TOTAL = $derived(GROUPS.reduce((n, g) => n + g.codes.length, 0));

	let query = $state('');
	const words = $derived(query.trim().toLowerCase().split(/\s+/).filter(Boolean));
	const matches = (c: { code: string; name: string; definition: string }) =>
		words.every((w) => `${c.code} ${c.name} ${c.definition}`.toLowerCase().includes(w));
	const shown = $derived(GROUPS.reduce((n, g) => n + g.codes.filter(matches).length, 0));

	/** Which categories are open: all closed in the prerendered page; a
	 *  filter opens the ones that match, and clearing it closes them. */
	let opened = $state<Record<string, boolean>>({});
	// Only when the filter changes, so a group opened by hand or by a link stays open.
	let filtered = '';
	$effect(() => {
		const key = words.join(' ');
		if (key === filtered) return;
		filtered = key;
		opened = Object.fromEntries(GROUPS.map((g) => [g.group, !!key && g.codes.some(matches)]));
	});
	$effect(() => followHash((details) => (details.open = true)));

	const REQUEST = `GET /v1/rate?address=210+Capitol+Ave,+Hartford,+CT+06106&code=food.grocery`;

	const RESPONSE = `{
  "rate": 0.0635,
  ...
  "taxability": {
    "food.grocery": {
      "treatment": "not_taxed",
      "rate": 0,
      "taxes": [
        { "tax": "CT", "name": "Connecticut", "level": "state", "kind": "general", "parts": ["CT"], "treatment": "exempt", "rate": 0,
          "rule": { "summary": "Food products for human consumption (groceries) are exempt from Connecticut sales tax.", "citations": [ ... ], ... } }
      ]
    }
  }
}`;
</script>

<svelte:head>
	<title>Taxability codes · OpenTaxRate Docs</title>
	<meta name="description" content="The codes OpenTaxRate's code= parameter takes, what each covers, and how to read the answer." />
</svelte:head>

<h1>Taxability codes <TaxabilityBeta /></h1>
<p>Product taxability is in beta. Coverage varies by location and product. Check the cited rules and sale details before collecting tax.</p>
<p class="lead">
	Name what was sold with <code>code</code>, and the answer says whether that sale is taxed at the address, at what rate, and
	which government page says so.
</p>

<h2 id="codes">What a code is</h2>
<p>
	A code names what was sold, in just enough detail for the tax rules to tell it apart: a good, food, software or a service,
	and within food whether someone prepared it. The code is the same everywhere; each place's rules decide how it is taxed.
</p>
<pre><code>{REQUEST}</code></pre>
<pre><code>{RESPONSE}</code></pre>
<p>
	Send several codes, comma-separated, to look up an invoice's lines at once (<code>&amp;code=food.catering,delivery</code>). An
	unknown code is a 400. Codes form a hierarchy: send the narrowest one that's true (<code>food.prepared.hot</code>, not
	<code>food.prepared</code>), and fewer answers come back <code>conditional</code>. A code ending in <code>.other</code> means
	none of the listed kinds. Where a place has no rule of its own for a narrower code, it answers by its parent's rule; a kind
	cut out of its siblings (a salad to go, once cold prepared food; a costume, once everyday clothing; a physician's services,
	once other professional services) answers as those siblings do until a place has a rule for it, and its cases name the
	sibling code to send. The sibling keeps its meaning, so <code>service.professional.other</code> still covers a physician's
	services for callers that don't send the narrower code.
</p>
<p id="precedence">
	Where two sibling codes both seem to fit, the one naming the narrower circumstance wins. Food served to be eaten at the
	seller's tables or on its tableware is <code>food.prepared.dine_in</code>, hot or cold; a bakery item the seller baked and
	sells without utensils is <code>food.prepared.bakery</code>, even warmed; a tray of food to go is
	<code>food.prepared.platter</code>, even heated. <code>food.prepared.hot</code> is the rest of heated prepared food. A
	drink of more than half fruit juice is <code>food.juice</code>; a drink of more than half vegetable juice (tomato or
	vegetable juice) is neither <code>food.juice</code> nor <code>food.soft_drink</code>, so send <code>food.grocery</code>,
	whose "juice drinks" are the drinks of <code>food.juice</code>.
</p>
<p id="mapping">
	Already use Streamlined numbers, or Stripe, TaxJar or Avalara tax codes? See
	<a class="link" href="/docs/code-mapping">Code mapping</a>.
</p>

<h2 id="find">Find your code</h2>
<DocsFilter bind:value={query} label="Filter codes" placeholder="Code or words, e.g. sandwich" {shown} total={TOTAL} />

<div class="groups">
	{#each GROUPS as g (g.group)}
		{@const visible = g.codes.filter(matches).length}
		<details bind:open={opened[g.group]} hidden={!visible}>
			<summary>
				{g.group}
				<span class="count">{words.length ? `${visible} of ${g.codes.length}` : g.codes.length}</span>
			</summary>
			<ul class="codes">
				{#each g.codes as c (c.code)}
					<li id={c.code} style:--depth={depth(c.code)} hidden={!matches(c)}>
						<code class="code">{c.code}</code>
						<span class="definition">{c.definition}</span>
					</li>
				{/each}
			</ul>
		</details>
	{/each}
</div>
{#if words.length && !shown}
	<p>No code matches “{query.trim()}”. Try a broader word, or see <a class="link" href="/docs/code-mapping">Code mapping</a>.</p>
{/if}

<h2 id="treatments">Reading the answer</h2>
<table>
	<thead><tr><th>Treatment</th><th>Meaning</th><th><code>rate</code></th></tr></thead>
	<tbody>
		<tr><td><code>taxable</code></td><td>Every part taxes it.</td><td>The combined rate</td></tr>
		<tr><td><code>partial</code></td><td>Some parts, a reduced rate, or a share of the charge (then each tax has <code>share</code> and <code>fullRate</code>).</td><td>The sum of the taxing parts</td></tr>
		<tr><td><code>not_taxed</code></td><td>No part taxes it.</td><td><code>0</code></td></tr>
		<tr><td><code>conditional</code></td><td>It turns on facts the code doesn't fix.</td><td><code>null</code></td></tr>
		<tr><td><code>not_researched</code></td><td>No researched rule for this code here on this date.</td><td><code>null</code></td></tr>
	</tbody>
</table>
<p>
	A <code>null</code> rate means there is no settled rate for this sale. Never charge the general rate in its place: settle a
	conditional sale (below); a <code>not_researched</code> one has no researched rule to settle, so send it to a person.
	Each entry in <code>taxes</code> is one tax with its <code>name</code>, <code>level</code> (state, county, city or district)
	and <code>kind</code>: <code>general</code> for parts of the address's sales tax, <code>additional</code> for a separate
	local tax such as a meals excise. See <a class="link" href="/docs#taxability">Taxability</a> for every field.
</p>
<p id="amounts">
	Some taxes are a fixed amount, not a rate: Georgia's $5 a room-night hotel fee. They come in <code>amounts</code>, each with
	its <code>tax</code>, the dollars and what they are charged <code>per</code> (<code>night</code>, <code>day</code>,
	<code>rental</code> or <code>item</code>), and never in <code>rate</code>: multiply by the nights, days, rentals or items
	yourself, and add them to the tax on the price.
</p>

<h3 id="reading">Conditional answers</h3>
<p>
	A conditional answer lists its cases in the rule's <code>conditions</code> and, with each case's combined rate, in
	<code>outcomes</code>. Where an outcome names a narrower <code>code</code>, send that code instead. Where it carries
	<code id="facts">facts</code>, send them as URL-encoded JSON in <code>facts=</code>
	(<code>code=software.saas&amp;facts=&#123;"buyer":&#123;"use":"business"&#125;,"item":&#123;"enterpriseSystem":true&#125;&#125;</code>)
	and the answer comes back settled. A price is a fact too: <code>facts=&#123;"item":&#123;"unitPrice":200&#125;&#125;</code>
	settles Massachusetts clothing (see <a class="link" href="/docs#price">the example</a>).
	Facts describe the sale in general terms, never a place's law: the kind of seller, where the food is eaten, a price, a share
	of sales. Where a rule turns on an amount, the outcome shows the range
	(<code>&#123;"sellerPreparedFoodShare":&#123;"gt":50&#125;&#125;</code>) and you send the number
	(<code>facts=&#123;"sale":&#123;"sellerType":"restaurant","sellerPreparedFoodShare":80&#125;&#125;</code>). A fact can also put a
	sale in one of a settled rule's exceptions; without it the usual treatment stands.
	A settled rule's <code>conditions</code> are its exceptions: charge its rate unless one fits your sale.
</p>
<p id="outcomes">
	How outcomes combine when several taxes are undecided (<code>independent</code>), a rule that taxes a share of the charge
	(<span id="base"><code>base</code></span>), separate local taxes and <code>site=seller</code>, and every field are in the API
	reference: <a class="link" href="/docs#taxability">Taxability</a>, <a class="link" href="/docs#settle">Settling a conditional
	answer</a>, <a class="link" href="/docs#facts">Sale facts</a> and <a class="link" href="/docs#separate">Separate local taxes</a>.
	<span id="coverage"><code>GET /v1/coverage</code> lists the codes researched in each place.</span>
</p>

<h3 id="describe">Describing the sale in plain words</h3>
<p>
	With an API key, send <code>describe</code> with one item as you'd write it on a receipt line, up to 200 characters, instead
	of or beside a code. A model only chooses among the codes and cases in their own words; it never sees a rate, a treatment, the
	address or the date, and the rules decide the tax as they do for <code>code</code>.
</p>
<details class="more">
	<summary>How a description is read</summary>
	<ul>
		<li>
			<strong>Alone</strong>, the entry is keyed by the text. Where the words fit a broad code but not which kind, the broad code
			answers. Where they could be several codes, the answer is <code>conditional</code> with <code>candidates</code>; where no
			code covers it, <code>not_researched</code>.
		</li>
		<li>
			<strong>Beside one code</strong>, the code answers and the words only settle its cases; if they point elsewhere,
			<code>interpreted.mismatch</code> is <code>true</code> and nothing is settled from them.
		</li>
		<li>
			Cases the words establish settle that tax (<code>interpreted.conditions</code>); silence settles nothing. Facts words
			can't carry stay open, named in <code>needs</code>: <code>seller_kind</code>, <code>seller_license</code>,
			<code>locality</code>, <code>payment_date</code>, <code>title_transfer</code>, <code>qualifying_total</code>,
			<code>contract_total</code>, <code>quantity_by_kind</code>, <code>code</code> or <code>one_item</code>.
		</li>
		<li>If the model can't be asked, the entry answers as without the text, with <code>interpreted.unavailable: true</code>.</li>
	</ul>
</details>

<style>
	.groups {
		margin-top: 1rem;
		border-top: 1px solid var(--border-strong);
	}
	.groups details {
		border-bottom: 1px solid var(--border);
	}
	.groups details[hidden] {
		display: none;
	}
	summary {
		cursor: pointer;
		padding: 0.7rem 0;
		font-weight: 500;
	}
	summary:hover {
		color: var(--text);
	}
	.count {
		margin-left: 0.4rem;
		font-size: 13px;
		font-weight: 400;
		color: var(--text-muted);
	}
	.codes {
		padding-bottom: 0.5rem;
		font-size: 14px;
	}
	.codes li {
		display: grid;
		grid-template-columns: minmax(0, 17rem) minmax(0, 1fr);
		gap: 0.25rem 1rem;
		border-top: 1px solid var(--border);
		padding: 0.6rem 0 0.6rem calc(var(--depth, 0) * 1rem);
		line-height: 1.6;
		scroll-margin-top: 96px;
	}
	.codes li[hidden] {
		display: none;
	}
	.codes li:target {
		background: var(--accent-soft);
	}
	.code {
		justify-self: start;
		align-self: start;
		overflow-wrap: anywhere;
	}
	.definition {
		color: var(--text-2);
	}
	@media (max-width: 639px) {
		.codes li {
			grid-template-columns: minmax(0, 1fr);
		}
	}
	.more {
		margin-top: 0.75rem;
		font-size: 14px;
		color: var(--text-2);
	}
	.more summary {
		font-size: 14px;
		color: var(--text-2);
	}
	.more ul {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		list-style: disc;
		padding-left: 1.25rem;
		line-height: 1.7;
	}
</style>
