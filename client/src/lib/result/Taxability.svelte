<script lang="ts">
	/** How the sale the lookup named (code=) is taxed here: the rate to charge,
	 *  or why there isn't one; each tax's rule with its dates and the pages
	 *  it was read from, linked to the original and to OpenTaxRate's archived
	 *  copy, scrolled to the quoted sentence. An original that's gone
	 *  (offline-originals.json) is named, not linked: the copy is the evidence.
	 *  With describe=, what the words were read as: the code, the cases they
	 *  settled, or the codes they could be; a model only picked among offered
	 *  options, and the rules decided. */
	import { STATE_NAMES } from '$lib/states';
	import type { RatePart, Taxability } from '$lib/api';
	import { codeName, isCode } from '$lib/codes';
	import { archivedOn, offline, offlineChecked } from '$lib/evidence';
	import { pct, titleCase } from './format';
	import { caseText, taxName } from './refine';

	interface Props {
		taxability: Record<string, Taxability>;
		/** The day the answer is for (YYYY-MM-DD). */
		date: string;
		/** The answer's parts, for naming the taxes a rule decides. */
		parts: RatePart[];
		preview?: boolean;
		/** Ask again with a narrower code (an outcome's), where the page can. */
		onpick?: (code: string) => void;
		/** Show each code's verdict here; off when the page's headline already
		 *  gives it (one code), leaving the cases, the rules and the sources. */
		headline?: boolean;
		/** The page is asking about the sale: its questions stand in for the
		 *  list of cases, and the rules start closed. */
		asking?: boolean;
	}
	let { taxability, date, parts, preview = false, onpick, headline = true, asking = false }: Props = $props();

	const HEADLINE: Record<Taxability['treatment'], string> = {
		taxable: 'Taxed',
		partial: 'Partly taxed',
		not_taxed: 'Not taxed',
		conditional: 'Depends on the sale',
		not_researched: 'Not researched yet'
	};
	const TREATMENT: Record<string, string> = {
		taxable: 'taxable',
		special_rate: 'special rate',
		exempt: 'exempt',
		zero_rated: 'zero-rated',
		conditional: 'depends',
		not_a_sale: 'not a sale',
		not_researched: 'not researched'
	};

	const namedParts = $derived(parts.map((part) => {
		const { kind, name } = part;
		return (kind === 'city' || kind === 'county') && name && name === name.toUpperCase()
			? { ...part, name: titleCase(name) }
			: part;
	}));
	function level(g: Taxability['taxes'][number]) {
		if (!g.parts.length) return '';
		const kinds = g.parts.map((code) => parts.find((part) => part.code === code)?.kind);
		if (kinds.every((kind) => kind && kind !== 'state')) return 'Local · ';
		return g.tax in STATE_NAMES && kinds.every((kind) => kind === 'state') ? 'State · ' : '';
	}

	const calendar = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
	const day = (value: string) => calendar.format(new Date(value));

	/** The archived copy in force on the answer's day, scrolled to the quote. */
	const archived = (url: string, quote?: string) => archivedOn(url, date, quote);
	const docsHref = (code: string) => `/docs/taxability#${encodeURIComponent(code)}`;
	const sure = (p: number) => `${Math.round(p * 100)}%`;
	/** The facts a description can't settle (needs), in words. */
	const NEED: Record<string, string> = {
		code: 'which code it is',
		one_item: 'one item per request (the description names several)',
		seller_kind: "the seller's share of prepared-food sales",
		seller_license: "the seller's license, registration or nonprofit status",
		locality: 'which local taxes the place levies',
		payment_date: 'when it was paid for',
		title_transfer: 'when title passed',
		qualifying_total: 'the qualifying total',
		contract_total: 'the contract total',
		quantity_by_kind: 'how many of each kind'
	};
</script>

<section class="flex flex-col gap-5" aria-label="How this sale is taxed">
	{#each Object.entries(taxability) as [code, t] (code)}
		{@const read = t.interpreted}
		{@const shownCode = isCode(code) ? code : (read?.code ?? null)}
		<div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
			{#if !asking}
				{#if !headline}<h3 class="font-semibold text-[var(--text)]">Why this rate?</h3>{/if}
				<p class="text-sm text-[var(--text-muted)]">
					{#if !isCode(code)}“{code}”{#if shownCode} · {/if}{/if}
					{#if shownCode}
						<a class="underline-offset-2 hover:underline" href={docsHref(shownCode)} title={shownCode}>{codeName(shownCode)}</a>
					{/if}
				</p>
			{/if}
			{#if headline}
				<p class="mt-1 flex items-baseline gap-3">
					<span class="text-[22px] font-semibold tracking-[-0.02em] text-[var(--text)]">{HEADLINE[t.treatment]}</span>
					{#if t.rate !== null}<span class="font-num text-[22px] font-semibold text-[var(--text)]">{pct(t.rate)}</span>{/if}
				</p>
			{/if}
			{#if read}
				<div class="mt-2 rounded-lg bg-[var(--bg-muted)] px-3 py-2 text-[13px] text-[var(--text-2)]" aria-label="How the description was read">
					{#if read.unavailable}
						<p>The description couldn't be read just now; this answers as if it wasn't sent.</p>
					{:else}
						{#if read.from === 'text' && read.code}
							<p>Read as <span class="font-medium text-[var(--text)]">{codeName(read.code)}</span> <span class="font-num">({read.code}, {sure(read.confidence ?? 0)})</span>.</p>
						{:else if read.from === 'code' && read.code && read.mismatch}
							<p class="text-[var(--warn)]">
								The description reads as {codeName(read.code)} <span class="font-num">({read.code})</span>, not the code sent; this answers for the code.
								{#if onpick}<button type="button" class="link ml-1" onclick={() => onpick(read.code!)}>use {codeName(read.code)}</button>{/if}
							</p>
						{:else if read.from === 'code' && read.mismatch}
							<p class="text-[var(--warn)]">The description doesn't read as anything the codes cover; this answers for the code sent.</p>
						{:else if !read.code && read.candidates?.length}
							<p>
								Not one code: it could be
								{#each read.candidates as c, k (c)}{k ? ', ' : ' '}{#if onpick}<button type="button" class="link" onclick={() => onpick(c)}>{codeName(c)}</button>{:else}{codeName(c)}{/if}{/each}.
								Pick the one that fits.
							</p>
						{:else if read.from === 'text' && !read.code}
							<p>No code here covers what the description says was sold.</p>
						{/if}
						{#each read.conditions ?? [] as c, k (k)}
							<p class="mt-1">Settled from the description: <span class="text-[var(--text)]">{c.when.join(' or ')}</span> <span class="font-num text-[var(--text-muted)]">({c.tax}, {sure(c.confidence)})</span></p>
						{/each}
						{#if read.unestablished?.length}
							<p class="mt-1">The description doesn't establish what defines {read.unestablished.map(codeName).join(' or ')}.</p>
						{/if}
						{#if t.needs?.length}
							<p class="mt-1">A description can't settle: {t.needs.map((n) => NEED[n] ?? n).join('; ')}.</p>
						{/if}
						{#if t.unresearched?.includes('locality')}
							<p class="mt-1">Not researched for this place yet: which of its local taxes apply.</p>
						{/if}
						<p class="mt-1 text-[12px] text-[var(--text-muted)]">A model only picked among the codes' and rules' own words; the rules decided the tax. Facts the description doesn't state stay open.</p>
					{/if}
				</div>
			{/if}
			{#if t.matrix}
				<p class="mt-2 text-sm text-[var(--text-2)]">
					The <a class="underline" href={t.matrix.url}>state matrix (CSV, {t.matrix.version})</a>
					{t.matrix.mark === 'unspecified' ? 'has no single mark for' : 'marks'} item {t.matrix.reference}{t.matrix.mark === 'unspecified' ? '' : ' as ' + t.matrix.mark}.
					Exceptions or local rules remain unresolved. No combined item rate is available.
				</p>
			{:else if t.treatment === 'not_researched' && headline}
				<p class="mt-1 text-sm text-[var(--text-2)]">
					No rule for this here on {date} yet. The combined rate above is for a general sale; don't use it for this one.
				</p>
			{:else if t.treatment === 'conditional'}
				{#if headline}<p class="mt-1 text-sm text-[var(--text-2)]">The answer turns on facts this code doesn't carry; each is listed below.</p>{/if}
				{#if t.outcomes?.length && !asking}
					{#if t.combined}
						<p class="mt-2 text-[13px] text-[var(--text-2)]">The whole sale comes to one of these totals, depending on each tax below.</p>
						<ul class="mt-3 flex flex-col gap-3 text-sm">
							{#each t.combined as total, j (j)}
								<li class="flex items-baseline gap-3">
									<span class="font-num w-14 shrink-0 font-semibold text-[var(--text)]">{pct(total.rate)}</span>
									<ul class="flex flex-col gap-1 text-[var(--text-2)]">
										{#each total.cases as c (c.tax)}
											{@const group = t.taxes.find((g) => g.tax === c.tax)}
											<li><span class="font-medium">{group ? taxName(group, namedParts) : c.tax}:</span> {c.when.map((when) => caseText({ when })).join('; or ')}</li>
										{/each}
									</ul>
								</li>
							{/each}
						</ul>
					{:else}
					{#if t.independent}
						<p class="mt-2 text-[13px] text-[var(--text-2)]">
							These taxes turn on their facts independently: pick one case for each tax. Each rate is that case plus the settled taxes.
						</p>
					{/if}
					<ul class="mt-3 flex flex-col gap-1.5 text-sm">
						{#each t.outcomes as o, j (j)}
							<li class="flex items-baseline gap-3">
								<span class="font-num w-14 shrink-0 font-semibold text-[var(--text)]">{pct(o.rate)}</span>
								<span class="text-[var(--text-2)]">{caseText(o)}</span>
							</li>
						{/each}
					</ul>
					{/if}
				{/if}
			{/if}

			{#snippet rules()}
			<ul class="mt-4 flex flex-col gap-4">
				{#each t.taxes as g, i (i)}
					<li class="border-t border-[var(--border)] pt-4 text-sm">
						<div class="flex items-baseline justify-between gap-3 text-base font-semibold text-[var(--text)]">
							<h4>{taxName(g, namedParts)}</h4>
							{#if g.rate !== null && g.treatment !== 'exempt'}
								<span class="font-num shrink-0 tabular-nums">{pct(g.rate)}</span>
							{/if}
						</div>
						<p class="text-[13px] text-[var(--text-muted)] first-letter:uppercase">{level(g)}{TREATMENT[g.treatment] ?? g.treatment}</p>
						{#if g.rule}
							<p class="mt-2 leading-relaxed text-[var(--text-2)]">{g.rule.conditions.some((c) => c.code) ? 'Depends on which kind it is.' : g.rule.summary}</p>
							{#if g.rule.conditions.length && (asking || !(t.outcomes?.length && g.treatment === 'conditional'))}
								<ul class="mt-2 flex flex-col gap-1 text-[13px] text-[var(--text-2)]">
									{#each g.rule.conditions as c, j (j)}
										<li class="flex gap-2">
											<span class="shrink-0 font-medium">{TREATMENT[c.treatment] ?? c.treatment}{c.rate !== undefined ? ` ${pct(c.rate)}` : c.rateClass ? ` (each part's ${c.rateClass} rate)` : ''}</span>
											<span>{caseText(c)}</span>
										</li>
									{/each}
								</ul>
							{/if}
							{@const { citations: sources, fromIs, from, to } = g.rule}
							{#snippet dates()}
								<span class="text-[12px] text-[var(--text-muted)]">
									{fromIs === 'earliest_verified' ? 'Earliest verified' : 'Effective'}
									{day(from)}{to ? ` through ${day(to)}` : ''}
								</span>
							{/snippet}
							{#if !preview && sources.length}
								<details class="mt-2 text-[13px]">
									<summary class="flex cursor-pointer flex-wrap items-baseline justify-between gap-x-3 py-1">
										<span class="sources font-medium text-[var(--accent)]">{sources.length} source{sources.length === 1 ? '' : 's'}</span>
										{@render dates()}
									</summary>
									<ul class="mt-2 flex flex-col gap-3 rounded-lg bg-[var(--bg)] p-3">
										{#each sources as c, k (k)}
											<li>
												<div class="flex items-baseline justify-between gap-2">
													<a class="link" href={c.archived ?? archived(c.url, c.quote)} target="_blank" rel="noopener" title="Open archived copy at the quoted sentence">{c.title}{c.page ? ` · p. ${c.page}` : ''}</a>
													{#if offline(c.url)}
														<span class="text-[var(--text-muted)]" title="{c.url} was gone when checked on {offlineChecked}">Original offline</span>
													{:else}
														<a class="shrink-0 px-1 text-base text-[var(--accent)]" href={c.page ? `${c.url}#page=${c.page}` : c.url} target="_blank" rel="noopener" aria-label="Open original of {c.title}" title="Open original (may have changed)">↗</a>
													{/if}
												</div>
												{#if c.quote}
													<details>
														<summary class="cursor-pointer py-1 text-[var(--text-muted)]">Excerpt</summary>
														<blockquote class="mt-1 border-l-2 border-[var(--border)] pl-3 leading-relaxed text-[var(--text-2)]">“{c.quote}”</blockquote>
													</details>
												{/if}
											</li>
										{/each}
									</ul>
								</details>
							{:else}
								<p class="mt-2">{@render dates()}</p>
							{/if}
						{/if}
					</li>
				{/each}
			</ul>
			{/snippet}
			{#if asking}
				<details>
					<summary class="cursor-pointer text-sm text-[var(--text-muted)]">Rules and sources</summary>
					{@render rules()}
				</details>
			{:else}
				{@render rules()}
			{/if}
		</div>
	{/each}
</section>

<style>
	.sources::before {
		content: '';
		display: inline-block;
		width: 0.45em;
		height: 0.45em;
		border: solid currentColor;
		border-width: 0 1.5px 1.5px 0;
		transform: translateY(-0.14em) rotate(-45deg);
		margin-right: 0.65em;
	}
	details[open] > summary > .sources::before {
		transform: translateY(-0.25em) rotate(45deg);
	}
</style>
