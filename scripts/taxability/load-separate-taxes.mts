/**
 * Loads reviewed separate (additional) taxes from a findings file into the
 * rule folder: each tax's dated rates into taxes.json, its place into
 * areas.json, and the shared and replaced rule rows into us-XX.json.
 *
 *   npx tsx scripts/taxability/load-separate-taxes.mts FINDINGS.json [RULES_DIR] [--dry]
 *
 * FINDINGS.json is a findings file (`{state, taxes: [...]}`, the research
 * shape) after review. Each row of `taxes` is one tax at one place:
 *   place, geoid ("place:4801000", "county:48027", "cousub:…"), tag (the
 *   tax's kind, "hotel"), rate (null: a tax known there with no researched
 *   rate, mapped and not researched), from, to?, url, quote, and optional
 *   key (an existing tax key to reuse), shared (shared rule keys) and hold
 *   (a reason: the row is skipped), note (why a tax has no rate) and
 *   excluded (the place is inside the tax's area but not reached: a city
 *   inside a county whose tax is on its unincorporated area). Rows naming
 *   one key are one tax: its dated rates, its areas (one row of areas.json,
 *   all of one kind) and its exclusions.
 * `rules` (optional): rule rows written as given (the shared keys' rules, a
 *   general rule's replaced condition), matched on tax, code and from.
 *
 * Only the rows the file names are touched; every other entry, area row and
 * rule keeps its place and content. Running it twice changes nothing.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { RULES_DIR, readRuleFiles, type Per } from "../../src/taxability/rules/index.js";
import { applyPlan, rateRow, type PlannedTax } from "../../src/taxability/separate-load.js";

const args = process.argv.slice(2);
const [findingsFile, dirArg] = args.filter((a) => !a.startsWith("--"));
if (!findingsFile) throw Error("usage: load-separate-taxes.mts FINDINGS.json [RULES_DIR] [--dry]");
const dir = path.resolve(dirArg ?? RULES_DIR);
const dry = args.includes("--dry");

type Row = {
  place: string; geoid: string; tag: string; rate: number | null; amount?: number | null; per?: Per | null; from?: string | null; to?: string | null;
  url?: string; quote?: string; key?: string; shared?: string[]; hold?: string; note?: string; excluded?: boolean;
};
type Rule = { tax: string; code: string; from: string } & Record<string, unknown>;
/** A fixed amount as the rates review writes it (flat-amounts.json): one tax
 *  (`tax`, a key or a name) at one place, the codes it is charged on, and
 *  its source; `when`, a case of the sale the amount holds in. */
type Amount = { tax: string; key?: string; place?: string; geoid: string; amount: number; per: Per; from: string; to?: string; when?: string;
  codes?: string[]; applies_to?: string[]; source: { url: string; quote: string; title?: string }; shared?: string[]; note?: string; hold?: string };
type Findings = { state: string; taxes: Row[]; rules?: Rule[] };
const raw = JSON.parse(readFileSync(findingsFile, "utf8")) as Findings | Amount[] | { amounts: Amount[] };
const amounts = Array.isArray(raw) ? raw : "amounts" in raw ? raw.amounts : null;

/** flat-amounts.json as findings, one per state. A tax is its key, or its
 *  name (one tax where every place has the same amounts, else one per
 *  place). A row is held where its amount holds only in a case (`when`: no
 *  sale fact settles one tax's amount by case) or its place is a whole
 *  state (not a census area this loader maps). Each code a tax is charged
 *  on that none of its keys has a rule for gets a taxable rule under its
 *  own key, citing the row's source. */
function amountFindings(list: Amount[]): Findings[] {
  const states = new Map<string, Findings>();
  const named = (a: Amount) => /^[A-Z]{2}:additional:/.test(a.tax) ? a.tax : undefined;
  const sameEverywhere = new Map<string, boolean>();
  for (const a of list) {
    const terms = (b: Amount) => JSON.stringify([b.amount, b.per, b.from, b.to ?? null, b.when ?? null]);
    sameEverywhere.set(a.tax, list.filter((b) => b.tax === a.tax).every((b) => b.place === a.place || terms(b) === terms(a)));
  }
  for (const a of list) {
    const state = named(a)?.slice(0, 2) ?? a.tax.slice(0, 2);
    if (!/^[A-Z]{2}$/.test(state)) throw Error(`${a.tax}: no state`);
    const tail = slug(a.tax.replace(/^[A-Z]{2}\s+/, ""));
    const key = a.key ?? named(a) ?? `${state}:additional:${sameEverywhere.get(a.tax) ? tail : `${slug(a.place ?? "")}-${tail}`}`;
    const hold = a.hold ?? (a.when ? `the amount holds only where ${a.when}` : a.geoid.startsWith("state:") ? "a whole state: map its area by hand" : undefined);
    const f = states.get(state) ?? states.set(state, { state, taxes: [], rules: [] }).get(state)!;
    f.taxes.push({ key, place: a.place ?? key, geoid: a.geoid, tag: "", rate: null, amount: a.amount, per: a.per, from: a.from, to: a.to,
      url: a.source.url, quote: a.source.quote, shared: a.shared, note: a.note, hold });
    if (hold) continue;
    const ruled = JSON.parse(readFileSync(path.join(dir, `us-${state}.json`), "utf8")) as Rule[];
    const keys = [key, ...(a.shared ?? [])];
    for (const code of a.codes ?? a.applies_to ?? [])
      if (!ruled.some((r) => keys.includes(r.tax) && r.code === code) && !f.rules!.some((r) => r.tax === key && r.code === code))
        f.rules!.push({ tax: key, code, from: a.from, fromIs: "earliest_verified", treatment: "taxable",
          summary: `${a.tax.replace(/^[A-Z]{2}\s+/, "")}: a fixed $${a.amount.toFixed(2)} per ${a.per}, charged beside any tax on the price.`,
          conditions: [], citations: [{ title: a.source.title ?? a.tax, url: a.source.url, quote: a.source.quote }] });
  }
  return [...states.values()];
}

const slug = (s: string) =>
  s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/\b(city|town|village|cdp|borough|municipality|township)\b/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const areaOf = (geoid: string) => {
  const [kind, id] = geoid.split(":");
  if (!["place", "county", "cousub"].includes(kind) || !/^\d+$/.test(id)) throw Error(`Not a census id: ${geoid}`);
  return { kind, ids: [`census:${kind}:${id}`] };
};

const pending = new Map<string, string>();
/** The folder's file as it stands, or as this run has changed it. */
const current = (file: string) => pending.get(file) ?? readFileSync(path.join(dir, file), "utf8");
const write = (file: string, data: unknown) => {
  const text = JSON.stringify(data, null, 2) + "\n";
  if (text === current(file)) return false;
  pending.set(file, text);
  return true;
};
const changed = new Set<string>();

for (const findings of amounts ? amountFindings(amounts) : [raw as Findings]) {
const state = findings.state;
const keyOf = (r: Row) => r.key ?? `${state}:additional:${slug(r.place)}-${r.tag}`;

// The taxes the file names, one per key, with their new rows in date order.
const taxes = new Map<string, PlannedTax>();
// Exclusions after inclusions: an excluded row names a place inside the tax's area it doesn't reach.
for (const r of findings.taxes.filter((t) => !t.hold).sort((a, b) => Number(!!a.excluded) - Number(!!b.excluded))) {
  const key = keyOf(r);
  const { kind, ids } = areaOf(r.geoid);
  if (r.excluded) {
    const t = taxes.get(key);
    if (!t) throw Error(`${key}: an exclusion with no area`);
    const list = t.excluded.get(kind) ?? [];
    if (!list.includes(ids[0])) list.push(ids[0]);
    t.excluded.set(kind, list.sort());
    continue;
  }
  const t: PlannedTax = taxes.get(key) ?? { area: { state, area: r.place, kind, ids: [] }, excluded: new Map(), shared: r.shared, rates: [] };
  if (t.area.kind !== kind) throw Error(`${key} is mapped to a ${t.area.kind} and a ${kind}`);
  if (!t.area.ids.includes(ids[0])) t.area.ids.push(ids[0]);
  if (r.note && !t.note) t.note = r.note;
  if (r.rate !== null || r.amount != null) {
    if (!r.from || !r.url || !r.quote) throw Error(`${key}: a rate or amount needs from, url and quote`);
    if (r.rate !== null && r.amount != null) throw Error(`${key}: a row is a rate or a fixed amount, not both`);
    if (!t.rates.some((x) => x.from === r.from)) t.rates.push(rateRow({ ...r, from: r.from, url: r.url, quote: r.quote }));
  }
  taxes.set(key, t);
}
for (const t of taxes.values()) t.rates.sort((a, b) => a.from.localeCompare(b.from));

// taxes.json and areas.json: the plan applied (separate-load.ts).
const applied = applyPlan(state, JSON.parse(current("taxes.json")), JSON.parse(current("areas.json")), taxes);
if (write("taxes.json", applied.entries)) changed.add("taxes.json");
if (write("areas.json", applied.areas)) changed.add("areas.json");
if (applied.removed.length) console.log(`${state}: exclusions no longer in the plan, removed: ${applied.removed.join(", ")}`);

// us-XX.json: the given rule rows, each replacing the row of its tax, code and from.
if (findings.rules?.length) {
  const file = `us-${state}.json`;
  const rules = JSON.parse(current(file)) as Rule[];
  for (const rule of findings.rules) {
    if (rule.tax !== state && !rule.tax.startsWith(`${state}:`)) throw Error(`${rule.tax} is not a ${state} rule`);
    const i = rules.findIndex((r) => r.tax === rule.tax && r.code === rule.code && r.from === rule.from);
    if (i >= 0) rules[i] = rule;
    else rules.push(rule);
  }
  if (write(file, rules)) changed.add(file);
}

const held = findings.taxes.filter((t) => t.hold).length;
const open = [...taxes.values()].filter((t) => !t.rates.length).length;
console.log(`${state}: ${taxes.size} taxes (${open} with no new rate), ${findings.rules?.length ?? 0} rules, ${held} rows held`);
}
console.log(`${dry ? "would change" : "changed"}: ${[...changed].join(", ") || "nothing"}`);
// Checked on a copy first, so a rejected change never reaches the folder.
if (!dry && changed.size) {
  const copy = mkdtempSync(path.join(tmpdir(), "separate-taxes-"));
  try {
    cpSync(dir, copy, { recursive: true });
    for (const [file, text] of pending) writeFileSync(path.join(copy, file), text);
    readRuleFiles(copy);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
  for (const [file, text] of pending) writeFileSync(path.join(dir, file), text);
}
