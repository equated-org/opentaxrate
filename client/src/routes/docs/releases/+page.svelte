<script lang="ts">
	import releases from '$lib/data-releases.json';
	import { releaseDate } from '$lib/release-date';

	const size = (bytes: number) => `${Math.round(bytes / 1e6).toLocaleString('en-US')} MB`;
</script>

<svelte:head>
	<title>Data releases · OpenTaxRate Docs</title>
	<meta name="description" content="Every published OpenTaxRate data release, with what changed in each and where to download it." />
</svelte:head>

<h1>Data releases</h1>
<p class="lead">Each release includes tax rates, product rules, address ranges and tax boundaries.</p>
<details class="mt-3 text-[var(--text-2)]">
	<summary class="cursor-pointer font-medium">How we maintain the data</summary>
	<ul class="mt-3 list-disc space-y-2 pl-5 leading-relaxed">
		<li>Every two weeks, we check tax agencies’ files for changes.</li>
		<li>We publish a snapshot only after it passes checks against official answers.</li>
		<li>The API uses one snapshot at a time. Each GitHub release includes a SHA-256 checksum to verify the download.</li>
	</ul>
</details>

{#each releases as release (release.tag)}
	<h2 class="wrap-anywhere" id={release.tag}>{release.tag}</h2>
	<div class="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm text-[var(--text-2)]">
		<time class="basis-full sm:basis-auto" datetime={release.published}>Published {releaseDate(release.published)}</time>
		<a class="link" href={release.url}>GitHub release</a>
		<a class="link" href={`${release.url.replace('/tag/', '/download/')}/${release.dump.name}`}>Download dump ({size(release.dump.bytes)})</a>
	</div>
	<ul class="mt-4 list-disc space-y-2 pl-5 leading-relaxed">
		{#each release.changes as change, i (i)}
			<li>{change}</li>
		{/each}
	</ul>
{/each}
