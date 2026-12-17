/**
 * Opening a link to a row inside a closed <details>: on load and on every
 * hash change, open the row's group (calling `open` with the <details>),
 * then scroll the row into view. The row's :target style highlights it.
 * Returns the cleanup for an $effect.
 */
export function followHash(open: (details: HTMLDetailsElement) => void): () => void {
	const go = () => {
		const id = decodeURIComponent(location.hash.slice(1));
		const row = id && document.getElementById(id);
		if (!row) return;
		const details = row.closest('details');
		if (details && !details.open) open(details);
		// After the group has rendered open.
		requestAnimationFrame(() => row.scrollIntoView({ block: 'start' }));
	};
	go();
	addEventListener('hashchange', go);
	return () => removeEventListener('hashchange', go);
}
