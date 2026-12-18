import { checkedScopes } from "../taxability/scopes.js";
import type { JurisdictionRow, RateKindOf } from "./states/index.js";

// Address replacements, refusal markers and police-jurisdiction warnings
// never produce their own RatePart (rates/map.ts).
const AUXILIARY = new Set(["addr", "maybe", "no", "need", "pj", "pjnear"]);

export function taxKind(type: string, code: string, rateKind?: RateKindOf) {
  if (type === "additional") throw Error("The additional namespace belongs to product taxes");
  if (AUXILIARY.has(type)) return "metadata";
  // Publishers can give an ordinary part a key normally used for a combined
  // area, or use their own codes for combined rates. Their adapters decide.
  return rateKind?.(type, code) ?? (type === "x" ? "combined" : "general");
}

/** One entry per publisher key, irrespective of the number of dated rates.
 * Preserve auxiliary source metadata, but never imply a tax from a name alone. */
export function registerTaxes(state: string, rates: Iterable<string>, descriptions: JurisdictionRow[], rateKind?: RateKindOf) {
  const names = new Map<string, JurisdictionRow>();
  for (const row of descriptions) {
    const key = `${row.type}:${row.code}`;
    if (names.has(key)) throw Error(`Duplicate jurisdiction ${state}:${key}`);
    names.set(key, row);
  }
  const entries: (JurisdictionRow & { kind: ReturnType<typeof taxKind>; scopes: string[] })[] = [];
  for (const key of new Set(rates)) {
    const at = key.indexOf(":");
    const type = key.slice(0, at), code = key.slice(at + 1);
    const kind = taxKind(type, code, rateKind);
    if (kind === "metadata") continue;
    const row = names.get(key);
    names.delete(key);
    entries.push({ type, code, name: row?.name ?? null, ids: row?.ids ?? {}, kind,
      scopes: checkedScopes(state, type, code, row?.scopes) });
  }
  for (const row of names.values()) {
    if (row.scopes || row.type === "additional") throw Error(`No ordinary rate for ${state}:${row.type}:${row.code}`);
    entries.push({ ...row, kind: "metadata", scopes: [] });
  }
  return entries;
}
