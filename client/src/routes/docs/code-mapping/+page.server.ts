// The mapping data (src/taxability/code-mapping.json, read through
// code-mapping.ts) when the page is prerendered: every named code in the
// docs' categories ($lib/docs/categories) with its Streamlined, Stripe,
// TaxJar and Avalara entries, and every Streamlined matrix row with the
// named code it relates to. The only public page that lists raw sst.NNNNN codes.
import { codeCategories } from '$lib/docs/categories';
import { CATALOG_KEYS, CATALOGS, codeMapping, MAPPING } from '../../../../../src/taxability/code-mapping';

export function load() {
	return {
		catalogs: CATALOG_KEYS.map((key) => ({ key, ...CATALOGS[key] })),
		groups: codeCategories().map(({ category, codes }) => ({
			group: category,
			codes: codes.map(([code, name]) => ({
				code,
				name,
				// An entry's own url and read, where it has them, override its catalog's.
				catalogs: CATALOG_KEYS.map((key) => MAPPING[code]?.[key] ?? [])
			}))
		})),
		sections: codeMapping()
	};
}
