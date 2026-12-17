<script lang="ts">
	import { depth } from '$lib/codes';
	import DocsFilter from '$lib/docs/DocsFilter.svelte';

	let { data } = $props();

	/** The named codes in the picker's groups, with their definitions from
	 *  src/taxability/codes.ts (+page.server.ts). Each row's id is its code:
	 *  answers and the picker link to /docs/taxability#<code>. */
	const GROUPS = $derived(data.groups);
	const TOTAL = $derived(GROUPS.reduce((n, g) => n + g.codes.length, 0));
	const groupId = (group: string) => 'group-' + group.toLowerCase().replace(/[^a-z0-9]+/g, '-');

	let query = $state('');
	const words = $derived(query.trim().toLowerCase().split(/\s+/).filter(Boolean));
	const matches = (c: { code: string; name: string; definition: string }) =>
		words.every((w) => `${c.code} ${c.name} ${c.definition}`.toLowerCase().includes(w));
	const shown = $derived(GROUPS.reduce((n, g) => n + g.codes.filter(matches).length, 0));

	const REQUEST = `GET /v1/rate?address=210+Capitol+Ave,+Hartford,+CT+06106&code=food.grocery`;

	const RESPONSE = `{
  "rate": 0.0635,
  ...
  "taxability": {
    "food.grocery": {
      "treatment": "not_taxed",
      "rate": 0,
      "taxes": [
        {
          "tax": "CT",
          "parts": ["CT"],
          "treatment": "exempt",
          "rate": 0,
          "rule": {
            "summary": "Food products for human consumption (groceries) are exempt from Connecticut sales tax.",
            "citations": [ ... ]
          }
        }
      ]
    }
  }
}`;

	const CONDITIONAL = `"food.prepared": {
  "treatment": "conditional",
  "rate": null,
  "taxes": [
    {
      "tax": "CA",
      "treatment": "conditional",
      "rate": null,
      "rule": {
        "summary": "Ready-to-eat food is taxable when hot, served as a meal or for eating at the retailer's facilities, or sold to go by a seller meeting the 80-80 rule; otherwise cold food to go is exempt.",
        "conditions": [
          { "when": "Sold as a hot prepared food product ...", "treatment": "taxable" },
          { "when": "Cold food to go ..., when none of the above applies", "treatment": "exempt" },
          ...
        ],
        "citations": [ ... ]
      }
    }
  ]
}`;

	const DESCRIBE_LINE = `GET /v1/rate?address=210+Capitol+Ave,+Hartford,+CT+06106
  &describe=monthly subscription to an online photo-editing app for a family's personal use`;

	const DESCRIBE_RESPONSE = `"monthly subscription to an online photo-editing app for a family's personal use": {
  "treatment": "taxable",
  "rate": 0.0635,
  "taxes": [ ... ],
  "interpreted": {
    "from": "text",
    "code": "software.saas",
    "confidence": 1,
    "conditions": [
      { "tax": "CT", "when": ["Bought for personal, non-business use"], "confidence": 1 }
    ]
  }
}`;
</script>

<svelte:head>
	<title>Taxability codes · OpenTaxRate Docs</title>
	<meta name="description" content="The codes OpenTaxRate's code= parameter takes, what each covers, and how to read the answer." />
</svelte:head>

<h1>Taxability codes</h1>
<p class="lead">
	Name what was sold with <code>code</code>, and the answer says whether that sale is taxed at the address, at what rate, and
	which government page says so.
</p>

<h2 id="codes">What a code is</h2>
<p>
	A code names what the thing sold is, in just enough detail for the tax rules to tell it apart: a tangible good, food,
	software or a service, and within food whether someone prepared it. The code is the same everywhere; each place's rules
	decide how it is taxed. Who bought it (a reseller, an exempt organization) and where the sale is sourced are yours to decide.
</p>
<pre><code>{REQUEST}</code></pre>
<pre><code>{RESPONSE}</code></pre>
<p>
	The general <code>rate</code> is unchanged; <code>taxability</code> holds one entry per code. Send several codes,
	comma-separated, to look up an invoice's lines at once: <code>&amp;code=food.catering,delivery</code>. An unknown code is a
	400 listing the valid ones. See <a class="link" href="/docs#taxability">Taxability</a> in the API reference for every field.
</p>
<p>
	Codes form a hierarchy: <code>food.prepared.hot</code> is a kind of <code>food.prepared</code>. Send the narrowest code that's
	true. It carries the fact a state's rule turns on (hot or cold, legal or IT), so the answer comes back settled instead of
	<code>conditional</code>. A broader code still answers, from its own rule or as conditional on its subcodes. A code ending in
	<code>.other</code> means none of the listed kinds: <code>service.professional.other</code> is a professional service that
	isn't legal, accounting, IT or another listed kind.
</p>
<p id="mapping">
	Already classify products with Streamlined reference numbers, or with Stripe, TaxJar or Avalara tax codes? See
	<a class="link" href="/docs/code-mapping">Code mapping</a> for the code to send.
</p>

<h2 id="find">Find your code</h2>
<nav class="mt-4 flex flex-wrap gap-2" aria-label="Code groups">
	{#each GROUPS as g (g.group)}
		<a class="chip !py-1 !text-[13px]" href="#{groupId(g.group)}">{g.group}</a>
	{/each}
</nav>
<DocsFilter bind:value={query} label="Filter codes" placeholder="Code or words, e.g. sandwich" {shown} total={TOTAL} />

{#each GROUPS as g (g.group)}
	{@const visible = g.codes.filter(matches)}
	<section aria-labelledby={groupId(g.group)} hidden={!visible.length}>
		<h3 id={groupId(g.group)}>{g.group}</h3>
		<ul class="codes">
			{#each g.codes as c (c.code)}
				<li id={c.code} class:sub={depth(c.code) > 0} style:--depth={depth(c.code)} hidden={!matches(c)}>
					<code class="code">{c.code}</code>
					<span class="definition">{c.definition}</span>
				</li>
			{/each}
		</ul>
	</section>
{/each}
{#if words.length && !shown}
	<p>No code matches “{query.trim()}”. Try a broader word, or see <a class="link" href="/docs/code-mapping">Code mapping</a>.</p>
{/if}

<p>
	A price limit isn't a code. Where a state exempts clothing only below a price per item (New York under $110), or taxes only
	the part above a limit (Massachusetts above $175), the <code>clothing</code> rule is <code>conditional</code> and each case
	names the amount. Alcohol is often taxed by a separate liquor or drink tax as well: the answer covers the sales tax only, and
	the rule's summary names the other tax. A motor vehicle rental has no code; most places tax it apart from the sales tax.
</p>

<h2 id="treatments">Reading the answer</h2>
<p>Each entry's <code>treatment</code> describes the sale as a whole.</p>
<table>
	<thead><tr><th>Treatment</th><th>Meaning</th><th><code>rate</code></th></tr></thead>
	<tbody>
		<tr><td><code>taxable</code></td><td>Every part taxes it at its rate.</td><td>The combined rate</td></tr>
		<tr><td><code>partial</code></td><td>Some parts, a reduced rate, or a share of the charge: a restaurant meal in British Columbia pays GST but not PST.</td><td>The sum of the taxing parts</td></tr>
		<tr><td><code>not_taxed</code></td><td>No part taxes it.</td><td><code>0</code></td></tr>
		<tr><td><code>conditional</code></td><td>The outcome turns on facts the code doesn't fix.</td><td><code>null</code></td></tr>
		<tr><td><code>not_researched</code></td><td>A part has no researched rule for this code on this date.</td><td><code>null</code></td></tr>
	</tbody>
</table>
<p>
	A <code>null</code> rate means there is no settled rate for this sale. Never charge the general rate in its place: pick a case
	(below), or send the sale to a person or another engine.
</p>
<p>
	Each of <code>taxes</code> gives the legal treatment of its parts: <code>taxable</code>, <code>exempt</code>,
	<code>zero_rated</code>, <code>conditional</code>, <code>not_a_sale</code> or <code>not_researched</code>. Exempt and zero-rated
	both mean no tax, but a Canadian return reports them on different lines. A rule's <code>fromIs</code> is
	<code>effective</code> when its sources give the day it took effect, and <code>earliest_verified</code> when it is likely older
	but earlier dates aren't researched; those dates answer <code>not_researched</code>.
</p>

<h3 id="reading">Conditional answers</h3>
<p>
	When <code>rate</code> is a number, charge it, unless the rule's <code>conditions</code> list an exception that fits your sale
	(Kentucky taxes SaaS at 6%, except under a lump-sum or fixed-price contract signed on or before February 25, 2022): a settled rule's conditions are
	its exceptions. When the treatment is <code>conditional</code>, pick the case in <code>outcomes</code> that fits the sale and
	charge its <code>rate</code>, or show the cases and let a person pick.
</p>
<pre><code>{CONDITIONAL}</code></pre>
<p>
	A sandwich to go in Los Angeles is conditional: hot, it's taxed; cold, it isn't, unless the seller falls under California's
	80-80 rule (shortened above; the API returns each case in full). A narrower code settles the facts codes carry, such as hot or
	cold. Facts about the seller or the sale, such as whether the seller hands over napkins, stay conditional whatever code you
	send.
</p>
<p id="facts">
	Some cases turn on facts you can state. An outcome may carry <code>facts</code>: send that object, URL-encoded JSON, as
	<code>facts=</code> on the next lookup (<code>code=software.saas&amp;facts=&#123;"use":"business","businessBuyer":true&#125;</code>)
	and the answer comes back settled. Add <code>include=facts</code> for <code>neededFacts</code>, the facts still missing.
	<code>GET /v1/products/&#123;code&#125;</code> lists the facts a code's rules ask about.
</p>

<h3 id="outcomes">Outcomes</h3>
<p>
	Each outcome is one case with the sale's combined <code>rate</code> in it, and the narrower <code>code</code> where the case is
	one (send it instead to get a settled answer). Where several taxes are undecided (a state and its local tax, or GST and PST),
	their cases are paired only where they describe the same sale: take-and-bake pizza in Montpelier, Vermont has four outcomes,
	and a whole uncooked pizza (0%) is never paired with a taxable meal.
</p>
<p>
	Where the taxes' cases don't pair up, the answer has <code>independent: true</code>: choose one case per tax. Each outcome is
	then one tax's case, named in its <code>tax</code> and prefixed to its <code>when</code> (<code>"BC:PST: ..."</code>), with
	that case's rate plus the settled taxes'. Don't add outcome rates together: the sale's rate is the settled taxes' rate plus,
	for each undecided tax, its chosen case's rate less the settled taxes'.
</p>

<h3 id="base">A share of the charge</h3>
<p>
	Some laws tax only part of a charge: Texas taxes 80% of a SaaS or data processing charge, so at 8.25% the tax is 6.6% of the
	full price. Such a rule carries <code>base</code> (<code>0.8</code>), and every <code>rate</code> in the answer already applies
	it. Charge <code>rate</code> on the full price; don't reduce the amount as well.
</p>

<h3 id="coverage">Coverage</h3>
<p>
	Every state, DC and every Canadian province and territory has researched rules, but coverage varies by code, date and local
	tax. A code or date without a rule in a place answers <code>not_researched</code>, and the general <code>rate</code> is still
	returned. <code>GET /v1/coverage</code> lists each place's <code>taxabilityCodes</code>, the codes researched there today.
	Where no rule settles a rate, <code>matrix</code> may link the state's published
	<a class="link" href="https://sst.streamlinedsalestax.org/otm">Streamlined taxability matrix</a> entry; its mark can have
	exceptions, so it never sets a rate.
</p>

<h2 id="describe">Describing the sale in plain words</h2>
<p>
	With an API key, send <code>describe</code> with what was sold, as you'd write it on a receipt line: one item, up to 200
	characters. A model (TypeSafe's Jev) reads it, but only to choose among options in their own words: which code's definition
	the words establish, and which of a rule's <code>conditions</code> they describe. It never sees a rate, a treatment, the
	address or the date; the rules decide the tax exactly as they do for <code>code</code>.
</p>
<pre><code>{DESCRIBE_LINE}</code></pre>
<pre><code>{DESCRIBE_RESPONSE}</code></pre>
<ul class="mt-3 flex list-disc flex-col gap-2 pl-5 leading-relaxed text-[var(--text-2)]">
	<li>
		<strong>Alone</strong>, the entry is keyed by the text. Where the words fit a broad code but not which kind, the broad code
		answers (<code>food.prepared</code>, not a guess at hot or cold). Where they could be several codes, the answer is
		<code>conditional</code>, <code>interpreted.code</code> is <code>null</code> and <code>candidates</code> lists them; send one
		as <code>code</code>. Where no code covers it (a haircut), it's <code>not_researched</code>.
	</li>
	<li>
		<strong>Beside one code</strong>, the code answers as sent and the words only settle its cases. If they point to a
		different code, <code>interpreted.mismatch</code> is <code>true</code> and nothing is settled from them.
	</li>
	<li>
		<strong>Cases</strong> the words establish settle that tax, and <code>interpreted.conditions</code> names them. Silence
		settles nothing: "sold without utensils" holds only where the words say so.
	</li>
	<li>
		<strong>Facts words can't carry</strong> stay open, named in <code>needs</code>: <code>seller_kind</code>,
		<code>seller_license</code>, <code>locality</code>, <code>payment_date</code>, <code>title_transfer</code>,
		<code>qualifying_total</code>, <code>contract_total</code>, <code>quantity_by_kind</code>, <code>code</code> (no one code
		fits) or <code>one_item</code> (send one item per line). A price or count in the words is never taken as the sale's.
		<code>unresearched: ["locality"]</code> means our rules don't have that place's local law yet. A buyer's own exemption is
		yours to claim: the answer is for an ordinary buyer.
	</li>
	<li>
		<strong>Failures.</strong> If the model can't be asked, the entry answers as if no text was sent, with
		<code>interpreted.unavailable: true</code>.
	</li>
</ul>
<p>
	A confidence is a model signal, not proof: thresholds tuned on the agencies' worked examples decide what is used. Name the
	facts that matter (hot or cold, who sold it, personal or business use) and more answers settle.
</p>

<style>
	.codes {
		margin-top: 0.5rem;
		border-top: 1px solid var(--border-strong);
		font-size: 14px;
	}
	.codes li {
		display: grid;
		grid-template-columns: minmax(0, 17rem) minmax(0, 1fr);
		gap: 0.25rem 1rem;
		border-bottom: 1px solid var(--border);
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
</style>
