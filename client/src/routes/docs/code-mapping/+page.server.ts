// Every Streamlined reference row and how it relates to the named codes
// (src/taxability/matrix-mapping.ts), read when the page is prerendered.
// The only public page that lists raw sst.NNNNN codes.
import { codeMapping } from '../../../../../src/taxability/matrix-mapping';

export function load() {
	return { sections: codeMapping() };
}
