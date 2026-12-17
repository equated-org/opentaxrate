import { FORMS } from "./matrix-2026.js";
import { PRODUCTS } from "./matrix-products.js";

const references = new Map<string, number>(Object.entries(PRODUCTS).map(([ref, [code]]) => [code, Number(ref)]));

export function sstReference(code: string): number | null {
  return references.get(code) ?? null;
}

/** Only for the exact published category. A checkbox may be qualified by
 * comments or apply to just one tax, so it must never settle an amount. */
export function matrixEvidence(state: string, code: string, date: string) {
  const reference = sstReference(code);
  const form = FORMS[state];
  if (!reference || !form || date < "2026-12-16" || date > "2026-12-31") return;
  const mark: "taxable" | "exempt" | "unspecified" = form.taxable.includes(reference) ? "taxable" : form.exempt.includes(reference) ? "exempt" : "unspecified";
  return { reference, version: form.version, mark, url: "https://sst.streamlinedsalestax.org/api/files/TM/download/" + form.form };
}
