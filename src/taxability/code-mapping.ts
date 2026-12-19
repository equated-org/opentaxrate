/** How the codes here relate to the codes callers already use: Streamlined
 *  reference numbers, Stripe Tax product tax codes, TaxJar product tax codes
 *  and Avalara AvaTax tax codes. The data is code-mapping.json, one file for
 *  every catalog, read by the docs (/docs/code-mapping) and by this module.
 *  Display and translation only: nothing here changes how a code is answered.
 *
 *  Per public code and catalog, a list of entries:
 *  - exact: the catalog's code means the same thing.
 *  - broader: the catalog's code covers more than ours (ours is one kind of it).
 *  - narrower: the catalog's code covers less (it is one kind of ours).
 *  - none: the catalog was searched and nothing fits (the note says why).
 *  - unverified: the catalog's page couldn't be read on the last run (the note
 *    says why); a code it names is carried over from before, not re-read.
 *  `facts` names the sale facts (src/taxability/facts.ts) that, sent with our
 *  code, say what the catalog's code says: {"use": "business"}. A null value
 *  means the catalog's code fixes the fact but not one value of it (a size or
 *  a price): send the value you know. The catalog's name, page and read date
 *  are its own; an entry may override `url` and `read`. `safe` marks, after
 *  review, the entries a caller may resolve automatically. */
import data from "./code-mapping.json" with { type: "json" };
import type { TaxCode } from "./codes.js";
import { isPublicCode, PRODUCTS } from "./matrix-products.js";
import { CATALOG_KEYS, normalizeCatalogCode, type Catalog } from "./catalog-code.js";

export { CATALOG_KEYS, normalizeCatalogCode, type Catalog };
export type Fit = "exact" | "broader" | "narrower" | "none" | "unverified";
export type MappedFacts = Record<string, string | number | boolean | null>;

export type Entry = {
  /** The catalog's code; absent on none, and on unverified with nothing carried over. */
  code?: string;
  /** The catalog's own short name for the code. */
  name?: string;
  fit: Fit;
  /** Set by hand after review, never derived at run time: the catalog's code
   *  can be read as this code alone, with only the facts recorded here. Only
   *  on an exact or narrower entry whose catalog code maps to no other code. */
  safe?: true;
  facts?: MappedFacts;
  note?: string;
  /** The page it was read from and the day, where not the catalog's. */
  url?: string;
  read?: string;
};

export type CatalogInfo = { name: string; url: string; read: string; note?: string };

export const CATALOGS = data.catalogs as Record<Catalog, CatalogInfo>;

/** Every public code's entries, by catalog, in the code list's order. */
export const MAPPING = Object.fromEntries(
  Object.entries(data.codes).filter(([code]) => isPublicCode(code)),
) as unknown as Record<string, Record<Catalog, Entry[]>>;

/** An entry with its page and read date filled in from its catalog. */
export type SourcedEntry = Entry & { url: string; read: string };

/** A code's entries in one catalog, each with its page and read date. */
export function mappingFor(code: string, catalog: Catalog): SourcedEntry[] {
  const { url, read } = CATALOGS[catalog];
  return (MAPPING[code]?.[catalog] ?? []).map((e) => ({ url, read, ...e }));
}

export type Translation = { code: TaxCode; fit: Fit; safe?: true; facts?: MappedFacts; name?: string; note?: string };

// Built once: catalog → its code → our codes.
const REVERSE = new Map<Catalog, Map<string, Translation[]>>(CATALOG_KEYS.map((c) => [c, new Map()]));
for (const [code, catalogs] of Object.entries(MAPPING))
  for (const catalog of CATALOG_KEYS)
    for (const e of catalogs[catalog] ?? []) {
      if (!e.code || e.fit === "none") continue;
      const list = REVERSE.get(catalog)!;
      const key = normalizeCatalogCode(catalog, e.code);
      list.set(key, [...(list.get(key) ?? []), { code: code as TaxCode, fit: e.fit, ...(e.safe ? { safe: e.safe } : {}), facts: e.facts, name: e.name, note: e.note }]);
    }

/** Our codes for a catalog's code, closest first: exact, then the codes it
 *  is one kind of (narrower), then the ones it covers more than (broader). */
export function fromCatalog(catalog: Catalog, typed: string): Translation[] {
  const order: Record<Fit, number> = { exact: 0, narrower: 1, broader: 2, unverified: 3, none: 4 };
  return [...(REVERSE.get(catalog)!.get(normalizeCatalogCode(catalog, typed)) ?? [])].sort((a, b) => order[a.fit] - order[b.fit]);
}

/** Every catalog code the data names, for a lookup box. */
export function catalogCodes(catalog: Catalog): string[] {
  return [...REVERSE.get(catalog)!.keys()];
}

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
  /** exact: a named code means the row (its own, or one whose Streamlined
   *  entry is exact); broader: a named code contains the row, which a state
   *  can treat apart, so the sst code stays the precise one; none: no named
   *  code clearly contains it. */
  relation: "exact" | "broader" | "none";
  /** The named code: the row's own, or the one the data maps it to. */
  named: string | null;
  /** Facts that, sent with the named code, say what the row says. */
  facts?: MappedFacts;
};

/** Every Streamlined matrix row once, in reference order, grouped by
 *  section, with the named code the data relates it to. */
export function codeMapping(): Array<{ section: string; rows: MappingRow[] }> {
  const sections = SECTIONS.map(([, section]) => ({ section, rows: [] as MappingRow[] }));
  for (const [reference, [code, label]] of Object.entries(PRODUCTS)) {
    const index = SECTIONS.reduce((last, [from], i) => (+reference >= from ? i : last), -1);
    const raw = code.startsWith("sst.");
    // A row the data calls exact, else one a named code contains (the row is narrower).
    const [match] = fromCatalog("streamlined", reference).filter((t) => t.fit === "exact" || t.fit === "narrower");
    const named = raw ? (match?.code ?? null) : isPublicCode(code) ? code : null;
    const relation = named && (!raw || match?.fit === "exact") ? "exact" : named ? "broader" : "none";
    sections[index].rows.push({ reference, label, code, relation, named, ...(raw && match?.facts ? { facts: match.facts } : {}) });
  }
  return sections.filter((s) => s.rows.length);
}
