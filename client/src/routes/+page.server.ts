import releases from '$lib/data-releases.json';

import catalog from '$lib/policy-index.json';

export function load() {
	return {
		latestRelease: { tag: releases[0].tag, published: releases[0].published, summary: releases[0].changes[0] },
		ruleCodes: catalog.codes
	};
}
