<script lang="ts">
	import releases from '$lib/data-releases.json';

	const size = (bytes: number) => `${Math.round(bytes / 1e6)} MB`;
</script>

<svelte:head>
	<title>Data releases · OpenTaxRate Docs</title>
	<meta name="description" content="Every published OpenTaxRate data release, with what changed in each and where to download it." />
</svelte:head>

<h1>Data releases</h1>
<p class="lead">Every published snapshot of the tax data, newest first, and what changed in it.</p>
<p>
	A release is a database dump of every state's rates, address ranges and outlines, built from the states' own files and checked
	against their own answers before it's published. A scheduled run refreshes the data every month and publishes a release only
	if it passes those checks. The API serves one release at a time. Each download comes with its SHA-256.
</p>

<h2 id="unreleased">Unreleased changes</h2>
<ul>
	<li>Browse eight categories in “What’s sold” or search by name or code. All previous codes still work. Check the updated definitions for groceries, candy, soft drinks and confirmed non-sales before reusing a saved classification.</li>
	<li>Added item rules for food, medicines, personal care and digital purchases. Where a state matrix leaves local treatment unresolved, the lookup can show its source without assigning a combined rate.</li>
	<li>Limited Colorado meal rules and Montana exemptions to the taxes covered by their sources. Updated dated rates for DC and several local jurisdictions.</li>
	<li>Added exemptions for specific medical products and software contracts, earlier coverage in six states and local food rules in Juneau, Fort Collins and Aurora.</li>
	<li>Added checks for home medical equipment, eligible prescribers, business software purchases and support-only contracts.</li>
	<li>Added an offline taxability check and repaired the scheduled update’s Node and pnpm selection.</li>
</ul>

{#each releases as release (release.tag)}
	<h2 id={release.tag}>{release.tag}</h2>
	<p>
		Published {release.published} ·
		<a class="link" href={release.url}>Release page</a> ·
		<a class="link" href={`${release.url.replace('/tag/', '/download/')}/${release.dump.name}`}>{release.dump.name}</a>
		({size(release.dump.bytes)})
	</p>
	<ul>
		{#each release.changes as change, i (i)}
			<li>{change}</li>
		{/each}
	</ul>
{/each}
