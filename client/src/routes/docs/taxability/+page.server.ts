// The codes and their definitions, read from the API's own list
// (src/taxability/codes.ts) when the page is prerendered, so the page
// can't fall behind what code= accepts. Named codes only, in the picker's
// groups ($lib/codes): Streamlined sst.NNNNN codes are accepted but listed
// only on /docs/code-mapping.
import { CODE_GROUPS } from '$lib/codes';
import { publicDescription, type TaxCode } from '../../../../../src/taxability/codes';

export function load() {
	return {
		groups: CODE_GROUPS.map(({ group, codes }) => ({
			group,
			codes: codes.map(([code, name]) => ({ code, name, definition: publicDescription(code as TaxCode) }))
		}))
	};
}
