/**
 * How a reviewed plan of separate taxes (scripts/taxability/load-separate-taxes.mts)
 * changes the rule folder's taxes.json and areas.json, without the files:
 * pure, so the merge can be tested.
 *
 * A plan names taxes, each with its areas (every row has a place), its
 * exclusions, and optionally new dated rates or fixed amounts, shared keys
 * and a note. The plan's areas and exclusions are the tax's: they replace
 * what areas.json had for it (an exclusion the plan no longer lists is
 * removed). Everything else merges: a rate or amount from the plan replaces
 * the row with the same `from`, earlier and later rows stay, an open-ended
 * row is ended the day before a later row starts, and two rows that still
 * overlap refuse the plan; shared keys and a note the plan leaves out stay
 * as they were.
 */
import type { FlatAmount, TaxEntry } from "./rules/index.js";

type RateRow = TaxEntry["rates"][number];
export type AreaRow = { state: string; area: string; kind: string; ids: string[]; taxes: string[]; excluded?: true };

/** One tax as a plan states it. */
export interface PlannedTax {
  area: { state: string; area: string; kind: string; ids: string[] };
  /** The census ids it doesn't reach, by kind. */
  excluded: Map<string, string[]>;
  shared?: string[];
  note?: string;
  /** New dated rows: a rate or a fixed amount each. */
  rates: RateRow[];
}

const dayBefore = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** A tax's dated rows with the plan's merged in: see the top of this file. */
export function mergeRates(tax: string, had: RateRow[], added: RateRow[]): RateRow[] {
  const byFrom = new Map(had.map((r) => [r.from, { ...r }]));
  for (const r of added) byFrom.set(r.from, { ...r });
  const rows = [...byFrom.values()].sort((a, b) => a.from.localeCompare(b.from));
  for (const [i, r] of rows.entries()) {
    const next = rows[i + 1];
    if (!next) break;
    if (r.to === undefined) r.to = dayBefore(next.from);
    else if (r.to >= next.from) throw Error(`${tax}: the row from ${r.from} runs to ${r.to}, past the row from ${next.from}; correct the plan`);
  }
  return rows;
}

/** taxes.json and areas.json with `plan` applied, and the exclusions it
 *  removed (to report). Order is kept; new entries and rows go last. */
export function applyPlan(state: string, entries: TaxEntry[], areas: AreaRow[], plan: Map<string, PlannedTax>) {
  const nextEntries = entries.map((e) => ({ ...e }));
  const nextAreas = areas.map((a) => ({ ...a, ids: [...a.ids], taxes: [...a.taxes] }));
  const removed: string[] = [];
  for (const [tax, t] of plan) {
    const i = nextEntries.findIndex((e) => e.tax === tax);
    const was = i >= 0 ? nextEntries[i] : undefined;
    const rates = mergeRates(tax, was?.rates ?? [], t.rates);
    const shared = t.shared?.length ? t.shared : was?.shared;
    const note = t.note ?? was?.note;
    // A note says why a tax known to exist has no rate.
    const entry: TaxEntry = { tax, ...(was?.name ? { name: was.name } : {}), ...(note && !rates.length ? { note } : {}), ...(shared?.length ? { shared } : {}), rates };
    if (i >= 0) nextEntries[i] = entry;
    else nextEntries.push(entry);

    // Its area: the row for its place, or a new row.
    if (!nextAreas.some((a) => !a.excluded && a.taxes.includes(tax) && a.kind === t.area.kind && a.ids.join() === t.area.ids.join())) {
      if (nextAreas.some((a) => !a.excluded && a.taxes.includes(tax))) throw Error(`${tax} is mapped elsewhere in areas.json; give the row its own key`);
      const row = nextAreas.find((a) => !a.excluded && a.state === state && a.kind === t.area.kind && a.ids.join() === t.area.ids.join());
      if (row) row.taxes.push(tax);
      else nextAreas.push({ ...t.area, ids: [...t.area.ids], taxes: [tax] });
    }
    // Its exclusions: one row of its own per kind, as the plan lists them.
    for (let j = nextAreas.length - 1; j >= 0; j--) {
      const a = nextAreas[j];
      if (!a.excluded || a.taxes.length !== 1 || a.taxes[0] !== tax || t.excluded.has(a.kind)) continue;
      removed.push(...a.ids.map((id) => `${tax} ${id}`));
      nextAreas.splice(j, 1);
    }
    for (const [kind, ids] of t.excluded) {
      const row = nextAreas.find((a) => a.excluded && a.kind === kind && a.taxes.length === 1 && a.taxes[0] === tax);
      if (row) {
        removed.push(...row.ids.filter((id) => !ids.includes(id)).map((id) => `${tax} ${id}`));
        row.ids = ids;
      } else nextAreas.push({ state, area: `${t.area.area} (not reached)`, kind, excluded: true, ids, taxes: [tax] });
    }
  }
  return { entries: nextEntries, areas: nextAreas, removed };
}

/** A plan row's rate or fixed amount as a taxes.json row. */
export function rateRow(r: { rate?: number | null; amount?: number | null; per?: FlatAmount["per"] | null; from: string; to?: string | null; url: string; quote: string }): RateRow {
  const value = r.amount != null ? { amount: r.amount, per: r.per ?? undefined } : { rate: r.rate! };
  return { ...value, from: r.from, ...(r.to ? { to: r.to } : {}), source: { url: r.url, quote: r.quote } } as RateRow;
}
