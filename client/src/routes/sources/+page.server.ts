import catalog from '$lib/policy-index.json';
import type { PlaceSources } from '$lib/evidence';
import { stateName } from '$lib/states';

export function load() {
	const places: PlaceSources[] = catalog.sources.map((entry) => ({
		...entry,
		country: entry.country === 'US' ? 'US' : 'CA',
		name: entry.place === 'federal' ? 'Canada (GST/HST)' : stateName(entry.place)
	}));
	// The states and DC, then Canada.
	places.sort((a, b) => b.country.localeCompare(a.country) || a.name.localeCompare(b.name));
	return { taxabilitySources: places };
}
