<!--
  The map's address pin, drawn like the site's line art: a thin ink outline,
  an accent head and a paper dot. The tip is the bottom edge, so the marker
  anchors at 'bottom'.
-->
<script lang="ts">
	let { size = 30, color = 'var(--accent)' }: { size?: number; color?: string } = $props();
</script>

<svg width={size} height={size * (34 / 26)} viewBox="0 0 26 34" aria-hidden="true">
	<path
		d="M13 33C13 33 2 20.5 2 12.5a11 11 0 0 1 22 0C24 20.5 13 33 13 33Z"
		fill={color}
		stroke="var(--pin-ink, #373a37)"
		stroke-width="1.5"
		stroke-linejoin="round"
	/>
	<circle cx="13" cy="12.5" r="4.25" fill="var(--pin-paper, #f8f6f0)" stroke="var(--pin-ink, #373a37)" stroke-width="1.25" />
</svg>
