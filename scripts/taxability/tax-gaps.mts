// Every tax in force on a day that has no rate row, no area or no rule
// reaching it, by state and kind: the research backlog.
//
//   DATABASE_URL=... npx tsx scripts/taxability/tax-gaps.mts [OUT.json] [--date YYYY-MM-DD]
//
// Reads the loaded database (tax_definitions, tax_rates, tax_rules,
// tax_areas, geo_areas, tax_sets) and the rules as the service loads them.
//
// In force: a general or combined key with a general rate on the day; a
// separate tax with a rate or a rule reaching it on the day (one with
// neither is counted as "dormant", not as a gap).
// Rate: a general rate row (general, combined) or the tax's own additional
// row (separate) in force on the day; a separate tax whose rules all state
// their rate (or exempt) needs none.
// Area: a separate tax's links in the loaded mapping version with an
// outline in force on the day. A general key's area is a tax set naming it
// (range states, by code) or a rate outline whose region is its code (map
// states);
// keys no area places by design (the state's own, "kx" kept authorities,
// statewide types) are counted under "unplaceable" instead.
// Rule: any rule in force on the day under one of the keys the tax asks
// (its own, then its scopes).
import { writeFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { db } from "../../src/db/client.js";
import { loadRules } from "../../src/taxability/index.js";
import { keysFor } from "../../src/taxability/compile.js";

const args = process.argv.slice(2);
const at = args.indexOf("--date");
const day = at >= 0 ? args[at + 1] : new Date().toISOString().slice(0, 10);
const out = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--date");

const rows = <T,>(q: ReturnType<typeof sql>) => db.execute(q).then((r) => r as unknown as T[]);
const rules = await loadRules();
const ruled = new Set<string>();
// The keys with a rule charging a separate tax its own rate ("taxable"): a rule
// that states its rate (special_rate) or exempts needs no rate row.
const ownRate = new Set<string>();
for (const list of rules.values()) for (const r of list) if (r.from <= day && day <= (r.to ?? "9999-12-31")) {
  ruled.add(r.tax);
  if (r.treatment === "taxable" || r.conditions.some((c) => c.treatment === "taxable")) ownRate.add(r.tax);
}

const defs = await rows<{ state: string; type: string; code: string; kind: string; scopes: string[] }>(
  sql`select state, type, code, kind, scopes from tax_definitions where kind <> 'metadata'`);
const key = (s: string, t: string, c: string) => `${s}|${t}|${c}`;
const general = new Set((await rows<{ k: string }>(sql`select distinct state || '|' || type || '|' || code k from tax_rates
  where class = 'general' and ${day}::date between starts_on and ends_on`)).map((r) => r.k));
const separateRates = new Set((await rows<{ k: string }>(sql`select distinct state || '|' || type || '|' || code k from tax_rates
  where class = 'additional' and ${day}::date between starts_on and ends_on`)).map((r) => r.k));
const mapped = new Set((await rows<{ tax: string }>(sql`select distinct l.tax from tax_areas l
  join geo_areas a using (state, kind, region)
  where l.version = ${rules.areaVersion ?? ""} and not l.excluded and ${day}::date between a.starts_on and a.ends_on`)).map((r) => r.tax));
// Range states: every county, place and district a tax set in use names.
const rangeStates = new Set((await rows<{ state: string }>(sql`select distinct state from tax_sets`)).map((r) => r.state));
const inSets = new Set<string>();
for (const r of await rows<{ state: string; county: string; place: string; districts: string }>(sql`select state, county, place, districts from tax_sets`)) {
  // By code alone: some files name a district under another type than its rate's.
  if (r.county) inSets.add(`${r.state}|${r.county}`);
  if (r.place) inSets.add(`${r.state}|${r.place}`);
  for (const d of (r.districts ?? "").split(/\s+/).filter(Boolean)) inSets.add(`${r.state}|${d.slice(d.indexOf(":") + 1)}`);
}
const outlined = new Set((await rows<{ k: string }>(sql`select distinct state || '|' || region k from geo_areas
  where purpose = 'rate' and ${day}::date between starts_on and ends_on`)).map((r) => r.k));
const UNPLACEABLE = new Set(["45", "kx", "rc"]);

type Counts = { total: number; noRate: number; noArea: number; noRule: number; unplaceable: number; dormant: number };
const empty = (): Counts => ({ total: 0, noRate: 0, noArea: 0, noRule: 0, unplaceable: 0, dormant: 0 });
const byState: Record<string, Record<string, Counts>> = {};
const byKind: Record<string, Counts> = {};
const lists: Record<string, Record<string, string[]>> = {};
const note = (state: string, kind: string, gap: keyof Counts, tax: string) => {
  for (const c of [((byState[state] ??= {})[kind] ??= empty()), (byKind[kind] ??= empty())]) c[gap]++;
  if (gap !== "total" && gap !== "unplaceable") (((lists[kind] ??= {})[gap] ??= [])).push(tax);
};

for (const d of defs) {
  const id = key(d.state, d.type, d.code);
  if (d.kind === "additional") {
    const tax = `${d.state}:additional:${d.code}`;
    const keys = [tax, ...d.scopes];
    const rate = separateRates.has(id), rule = keys.some((k) => ruled.has(k));
    if (!rate && !rule) { note(d.state, d.kind, "dormant", tax); continue; }
    note(d.state, d.kind, "total", tax);
    if (!rate && (!rule || keys.some((k) => ownRate.has(k)))) note(d.state, d.kind, "noRate", tax);
    if (!mapped.has(tax)) note(d.state, d.kind, "noArea", tax);
    if (!rule) note(d.state, d.kind, "noRule", tax);
    continue;
  }
  if (!general.has(id)) continue;
  const tax = `${d.state}:${d.type}:${d.code}`;
  note(d.state, d.kind, "total", tax);
  const keys = keysFor(d.state, { kind: d.type === "45" ? "state" : "city", code: `${d.type}:${d.code}` }, rules.scopes);
  if (!keys.some((k) => ruled.has(k))) note(d.state, d.kind, "noRule", tax);
  if (UNPLACEABLE.has(d.type)) note(d.state, d.kind, "unplaceable", tax);
  else {
    // A code's own region: the code, or its place before "@county".
    const region = `${d.state}|${d.code.split("@")[0]}`;
    if (!(rangeStates.has(d.state) ? inSets.has(region) : outlined.has(region))) note(d.state, d.kind, "noArea", tax);
  }
}

const report = {
  date: day,
  method: "scripts/taxability/tax-gaps.mts: general and combined keys with a general rate on the date; separate taxes with a rate or a rule reaching them on the date (dormant: neither). noArea for a general key: no tax set naming its code (range states, any type) or no rate outline in force with its code (before any @county) as region (map states); state, kx and rc keys are unplaceable by design. A general noArea can be a key the boundary files name under another code; check before researching.",
  byKind,
  byState,
  lists,
};
writeFileSync(out ?? "/dev/stdout", JSON.stringify(report, null, 2) + "\n");
console.error(JSON.stringify(byKind));
process.exit(0);
