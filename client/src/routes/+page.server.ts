import releases from '$lib/data-releases.json';

// Only the distinct code names reach the picker. The rule files stay on the server.
const files = import.meta.glob<{ code: string }[]>('../../../src/taxability/rules/{us,ca}-*.json', {
	eager: true,
	import: 'default'
});

export function load() {
	return {
		latestRelease: { tag: releases[0].tag, published: releases[0].published, summary: releases[0].changes[0] },
		ruleCodes: [...new Set(Object.values(files).flatMap(rows => rows.map(row => row.code)))]
	};
}
