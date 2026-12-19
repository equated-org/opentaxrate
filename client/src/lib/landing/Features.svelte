<script lang="ts">
	const ITEMS = [
		{
			icon: '/features/icon-address.webp',
			title: 'Resolved by street address',
			text: 'One ZIP can span multiple tax districts. We resolve each street address using state address ranges and boundary maps.'
		},
		{
			icon: '/features/icon-sources.webp',
			title: 'Sources you can check',
			text: 'Every lookup cites the official state data and effective date behind the rate.'
		},
		{
			icon: '/features/icon-uncertain.webp',
			title: 'Clear when it’s uncertain',
			text: 'If the data can’t settle on one rate, we decline the lookup instead of guessing or returning zero.'
		}
	];
</script>

<ul class="grid gap-12 md:grid-cols-3 md:gap-12 lg:gap-20">
	{#each ITEMS as item (item.title)}
		<li>
			<div class="mb-5 flex h-12 w-12 items-center justify-center">
				<img class="line-art max-h-12 max-w-12" src={item.icon} alt="" />
			</div>
			<h2 class="text-[16px] font-semibold text-[var(--text)]">{item.title}</h2>
			<p class="mt-3 max-w-[32rem] text-[14.5px] leading-[1.8] text-[var(--text-muted)]">{item.text}</p>
		</li>
	{/each}
</ul>

<p class="mt-12 max-w-[44rem] text-[14.5px] leading-[1.8] text-[var(--text-muted)]">
	<span class="font-semibold text-[var(--text)]">Built for checkout and invoicing.</span> Look up general sales tax rates by address.
	<a class="link" href="/docs/taxability">Product taxability</a> is in beta. Check the cited rules before applying a product rate or exemption.
</p>
