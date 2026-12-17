// The codes and their definitions, read from the API's own list
// (src/taxability/codes.ts) when the page is prerendered, so the page
// can't fall behind what code= accepts. Named codes only, in the docs'
// categories ($lib/docs/categories): Streamlined sst.NNNNN codes are
// accepted but listed only on /docs/code-mapping.
import { codeCategories } from '$lib/docs/categories';
import { publicDescription, type TaxCode } from '../../../../../src/taxability/codes';

export function load() {
	return {
		groups: codeCategories().map(({ category, codes }) => ({
			group: category,
			codes: codes.map(([code, name]) => ({ code, name, definition: publicDescription(code as TaxCode) }))
		}))
	};
}
