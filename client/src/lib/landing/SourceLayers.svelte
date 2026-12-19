<script lang="ts">
	/**
	 * How a rate is built from layers of state and local data: address lists,
	 * map outlines, and product rules, beside one tall pixel scene of the three
	 * stacked over a city block.
	 */
	const LAYERS = [
		{
			key: 'list',
			title: 'Address lists',
			body: 'Many states publish street ranges ("even houses 2700 to 2798 on Airport Way S are in Seattle"), so matching an address to its tax jurisdictions is a direct table lookup.'
		},
		{
			key: 'outline',
			title: 'Map outlines',
			body: 'Other states, like Texas and California, publish tax boundaries on a map. We place the address on the map to find its county, city, and special districts.'
		},
		{
			key: 'product',
			title: 'Product rules',
			body: 'What you sell can change the rate too. A state may exempt diapers while a city adds a local tax on hot food. Pass a product category and we apply the rules for those jurisdictions.'
		}
	] as const;
</script>

<section class="layers" aria-labelledby="layers">
	<h2 id="layers">A rate is built from layers</h2>
	<div class="split">
		<img class="scene" src="/sources/layers.webp" width="832" height="1248" alt="Three isometric layers stacked from simplest to most detailed: a minimal street grid and address range table on top, colored tax district outlines with a map pin in the middle, and the full neighborhood with product rule cards for hot food, groceries, and software at the bottom" />
		<ol class="steps">
			{#each LAYERS as layer (layer.key)}
				<li>
					<p class="label">{layer.title}</p>
					<p>{layer.body}</p>
				</li>
			{/each}
		</ol>
	</div>
</section>

<style>
	.layers {
		margin-top: 2.5rem;
		padding-bottom: 2.5rem;
		border-bottom: 1px solid var(--border);
	}
	h2 {
		font-size: 1.25rem;
		font-weight: 600;
		line-height: 1.4;
		margin-bottom: 1rem;
	}
	p {
		color: var(--text-2);
		font-size: 1rem;
		line-height: 1.75;
	}
	.label {
		color: var(--text);
		font-weight: 600;
	}
	.split {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr);
		gap: 1.5rem;
		align-items: center;
	}
	/* The scene is drawn on white: multiplied into the page's own background
	   in light mode, and set on a soft white card in dark. */
	.scene {
		display: block;
		width: 100%;
		height: auto;
		mix-blend-mode: multiply;
	}
	:global(.dark) .scene {
		mix-blend-mode: normal;
		border-radius: var(--radius-card);
	}
	.steps {
		display: grid;
		gap: 1rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.steps p + p {
		margin-top: 0.25rem;
	}
	@media (max-width: 640px) {
		.split {
			grid-template-columns: minmax(0, 1fr);
		}
		.scene {
			max-width: 22rem;
			justify-self: center;
		}
	}
</style>
