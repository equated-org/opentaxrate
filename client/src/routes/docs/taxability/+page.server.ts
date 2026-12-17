// The codes and their definitions, read from the API's own list
// (src/taxability/codes.ts) when the page is prerendered, so the page
// can't fall behind what code= accepts. Named codes only: Streamlined
// sst.NNNNN codes are accepted but not listed (isPublicCode).
import { PUBLIC_CODES, publicDescription } from '../../../../../src/taxability/codes';

export function load() {
	return { codes: PUBLIC_CODES.map((code) => [code, publicDescription(code)]) as Array<[string, string]> };
}
