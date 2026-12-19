<script lang="ts">
	import { GITHUB } from '$lib/examples';
	import SourceLayers from '$lib/landing/SourceLayers.svelte';
	import StateSources from '$lib/landing/StateSources.svelte';
	import SiteFooter from '$lib/landing/SiteFooter.svelte';
	import SiteNav from '$lib/landing/SiteNav.svelte';
	import TaxabilitySources from '$lib/landing/TaxabilitySources.svelte';

	let { data } = $props();
</script>

<svelte:head>
	<title>Sources · OpenTaxRate</title>
	<meta name="description" content="Where OpenTaxRate gets sales tax rates, how it matches them to your address, and what the results cover." />
</svelte:head>

<div class="flex min-h-dvh flex-col">
	<SiteNav />

	<main class="mx-auto w-full max-w-[760px] flex-1 px-5 pt-14 pb-20 sm:px-8 sm:pt-20">
		<article>
			<h1 class="text-[36px] leading-tight font-semibold tracking-tight sm:text-[48px]">Where the rates come from</h1>
			<p class="mt-5 text-xl leading-relaxed text-[var(--text-2)]">
				Published tax rates, boundaries, and product rules from state and local agencies, with sources you can check.
			</p>

			<SourceLayers />

			<section>
				<h2>What we use</h2>
				<p>
					State and local tax agencies publish rate tables, address lists, maps, and product rules.
					We bring those sources together so you can look up an address and item in one place.
				</p>
				<ul>
					<li><strong>Published rates.</strong> State tax tables, local notices, and city ordinances give the general rate for each jurisdiction.</li>
					<li><strong>Boundaries and address lists.</strong> Official street ranges and tax maps show which county, city, and special districts cover an address.</li>
					<li><strong>Product rules and local levies.</strong> Agency guides and city ordinances determine when an item is exempt, taxed at a reduced rate, or carries an extra local tax.</li>
					<li><strong>Official lookups.</strong> California uses indexed CDTFA tax areas, with the state’s live lookup as a fallback.</li>
				</ul>
			</section>

			<section>
				<h2>How address and product work together</h2>
				<p>
					First, we match your street address to its jurisdictions (state, county, city, and any special districts like transit)
					and combine their general sales tax rates.
				</p>
				<p>
					If you also tell us what was sold, we apply the state and local product rules for those exact jurisdictions:
				</p>
				<ul>
					<li><strong>Diapers.</strong> Exempt from sales tax in many states, even when general items at the same address are taxed.</li>
					<li><strong>Hot food and prepared meals.</strong> Usually taxed at the full rate, and many cities and counties add an extra local meals tax on top.</li>
					<li><strong>Groceries and software.</strong> Taxed differently from state to state, and sometimes taxed by a city even when the state exempts them.</li>
				</ul>
			</section>

			<section>
				<h2>How current is the data?</h2>
				<p>
					Most lookups run against collected agency data that we refresh on a regular schedule, with California’s live lookup as a fallback.
					Every rate and product rule carries an effective date and links back to the official source.
				</p>
			</section>

			<section>
				<h2>What a result covers</h2>
				<p>
					Every lookup returns the combined rate, the jurisdiction breakdown, and the official sources behind it.
					Include a product category and the rate adjusts for state and local exemptions or special levies, citing the exact agency rule.
				</p>
				<p>
					We cover all 50 states and DC. If the published boundaries or rules for an address are ambiguous,
					we decline the lookup rather than guessing.
				</p>
			</section>

			<div class="mt-12 border-t border-[var(--border)] pt-6 text-sm leading-relaxed text-[var(--text-muted)]">
				<p>
					Want to check a particular state?
					<a class="link" href="{GITHUB}/blob/main/docs/state-coverage.html" target="_blank" rel="noopener">See the detailed state coverage reference on GitHub</a>
					for source links and limits by state.
				</p>
			</div>
			<StateSources />
			<TaxabilitySources places={data.taxabilitySources} />
		</article>
	</main>

	<SiteFooter />
</div>

<style>
	section {
		margin-top: 2.5rem;
	}
	h2 {
		font-size: 1.25rem;
		font-weight: 600;
		line-height: 1.4;
		margin-bottom: 0.75rem;
	}
	section p, li {
		color: var(--text-2);
		font-size: 1rem;
		line-height: 1.8;
	}
	section p + p {
		margin-top: 1rem;
	}
	ul {
		list-style: disc;
		padding-left: 1.25rem;
		margin-top: 1rem;
	}
	li + li {
		margin-top: 0.75rem;
	}
	strong {
		font-weight: 600;
		color: var(--text);
	}
</style>
