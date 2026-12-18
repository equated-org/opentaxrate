import { FORMS, FORMS_UNTIL } from "./matrix-2026.js";
import { PRODUCTS } from "./matrix-products.js";

const references = new Map<string, number>(Object.entries(PRODUCTS).map(([ref, [code]]) => [code, Number(ref)]));

export function sstReference(code: string): number | null {
  return references.get(code) ?? null;
}

/** Where a state's matrix form is published. */
export const formUrl = (form: number) => "https://sst.streamlinedsalestax.org/api/files/TM/download/" + form;

/** Only for the exact published category, from the day its state's form
 * was published and in effect (FORMS.from) to the end of its year. A checkbox may be qualified by
 * comments or apply to just one tax, so it must never settle an amount. */
export function matrixEvidence(state: string, code: string, date: string) {
  const reference = sstReference(code);
  const form = FORMS[state];
  if (!reference || !form || date < form.from || date > FORMS_UNTIL) return;
  const mark: "taxable" | "exempt" | "unspecified" = form.taxable.includes(reference) ? "taxable" : form.exempt.includes(reference) ? "exempt" : "unspecified";
  return { reference, version: form.version, mark, url: formUrl(form.form) };
}
