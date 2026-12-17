/** How each Streamlined row (PRODUCTS) relates to the named codes, for the
 *  public code-mapping page. Display only: nothing here changes how a code
 *  is answered.
 *
 *  - exact: the row's own code is a named code.
 *  - broader: the row answers as its sst.NNNNN code, and the named code
 *    below is one whose published definition (codes.ts) clearly contains
 *    the product. The named code is broader, and a state can treat the row
 *    apart from it, so the sst code stays the precise one.
 *  - none: no named code clearly contains it (telecommunications, durable
 *    medical equipment, a medicine whose named code is a sibling row).
 *    Only a clear containment goes in BROADER; never a near match. */
import type { TaxCode } from "./codes.js";
import { PRODUCTS } from "./matrix-products.js";

type Reference = keyof typeof PRODUCTS;

export const BROADER = {
  20015: "clothing",
  20030: "clothing.equipment",
  20040: "clothing.equipment",
  20050: "clothing",
  30025: "software.custom",
  30035: "software.custom",
  30050: "software.prewritten",
  30060: "software.prewritten",
} as const satisfies Partial<Record<Reference, TaxCode>>;

/** The Streamlined Library of Definitions' sections, by first reference number. */
export const SECTIONS: Array<[from: number, name: string]> = [
  [20000, "Clothing"],
  [30000, "Computers and software contracts"],
  [31000, "Digital products"],
  [40000, "Food and food ingredients"],
  [51000, "Drugs, medicine and personal care"],
  [52000, "Durable medical equipment"],
  [52500, "Breast pumps and supplies"],
  [53000, "Mobility-enhancing equipment"],
  [54000, "Prosthetic devices"],
  [60000, "Telecommunications"],
  [70000, "Firearm safety and storage"],
];

export type MappingRow = {
  reference: string;
  label: string;
  /** The code this row answers as: its named code, or sst.NNNNN. */
  code: string;
  relation: "exact" | "broader" | "none";
  /** The named code: the row's own (exact) or one that contains it (broader). */
  named: string | null;
};

const broader = BROADER as Record<string, TaxCode>;

/** Every Streamlined row once, in reference order, grouped by section. */
export function codeMapping(): Array<{ section: string; rows: MappingRow[] }> {
  const sections = SECTIONS.map(([, section]) => ({ section, rows: [] as MappingRow[] }));
  for (const [reference, [code, label]] of Object.entries(PRODUCTS)) {
    const index = SECTIONS.reduce((last, [from], i) => (+reference >= from ? i : last), -1);
    const raw = code.startsWith("sst.");
    const named = raw ? (broader[reference] ?? null) : code;
    sections[index].rows.push({ reference, label, code, relation: !raw ? "exact" : named ? "broader" : "none", named });
  }
  return sections.filter((s) => s.rows.length);
}
