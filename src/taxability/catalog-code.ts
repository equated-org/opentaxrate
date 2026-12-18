/** The catalogs the code mapping (code-mapping.ts) relates our codes to, and
 *  how a code typed for one is matched. Kept apart from the mapping data so
 *  the docs page can match typed codes without bundling it twice. */
export const CATALOG_KEYS = ["streamlined", "stripe", "taxjar", "avalara"] as const;
export type Catalog = (typeof CATALOG_KEYS)[number];

/** The catalog's code as written in the data: Stripe's with its txcd_
 *  prefix, the others' as printed, so "30011000", "TXCD_30011000" and
 *  "txcd_30011000" all find the same Stripe code. */
export function normalizeCatalogCode(catalog: Catalog, typed: string): string {
  const raw = typed.trim();
  if (catalog === "stripe") return "txcd_" + raw.replace(/^txcd_/i, "");
  return raw.toUpperCase();
}
