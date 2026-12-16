import { stateCode } from '$lib/states';
import { labelOf, type Suggestion } from './types';

function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") end--;
  return value.slice(0, end);
}

/** All 50 states, Alaska and Hawaii included, and Canada; Photon only
 *  searches inside it, and results outside the two are dropped below. */
const BBOX = '-180,17,-52,84';

interface PhotonFeature {
	geometry: { coordinates: [number, number] };
	properties: {
		countrycode?: string;
		type?: string;
		housenumber?: string;
		street?: string;
		name?: string;
		city?: string;
		town?: string;
		village?: string;
		locality?: string;
		district?: string;
		state?: string;
		postcode?: string;
	};
}

/** Photon (komoot's public instance, or a self-hosted one): one GET per
 *  keystroke burst, no key. */
export function photon(baseUrl: string) {
	const base = trimTrailingSlashes(baseUrl);
	return async (text: string, signal: AbortSignal): Promise<Suggestion[]> => {
		const params = new URLSearchParams({ q: text, bbox: BBOX, layer: 'house', limit: '8', lang: 'en' });
		// Streets too: OSM lacks many houses, and a street can take the typed number.
		params.append('layer', 'street');
		const response = await fetch(`${base}/api?${params}`, { signal });
		if (!response.ok) throw new Error(`Photon answered ${response.status}`);
		const body = (await response.json()) as { features?: PhotonFeature[] };
		const out: Suggestion[] = [];
		for (const f of body.features ?? []) {
			const p = f.properties;
			if (p.countrycode && !['US', 'CA'].includes(p.countrycode.toUpperCase())) continue;
			const state = stateCode(p.state);
			if (!state) continue;
			// A house needs its number; a street result names the street.
			if (!p.housenumber && p.type !== 'street') continue;
			const streetName = p.housenumber ? p.street : p.name;
			if (!streetName) continue;
			const fields = {
				street: [p.housenumber, streetName].filter(Boolean).join(' '),
				city: p.city ?? p.town ?? p.village ?? p.locality ?? p.district ?? '',
				state,
				zip: (p.postcode ?? '').split(/[;,]/)[0].trim()
			};
			const [lon, lat] = f.geometry.coordinates;
			out.push({ ...fields, label: labelOf(fields), lon, lat });
		}
		return out;
	};
}
