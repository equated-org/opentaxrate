/**
 * Address and product cases built from what states and cities publish
 * (statements joined to real addresses; the folder is the caller's):
 *
 *   tsx scripts/bench-cities.mts CASES_DIR OUT_DIR [--final-rate] [--product CODE] [--jurisdiction GEOID] [--sample N] [--states AL,CO] [--rates FILE] [--files] [--usual-annotations FILE]
 *
 * --rates keeps each address's rate parts in FILE and reads them back, so a rerun after a
 * rule change skips the address lookups (delete it after a rate-data change).
 *
 * Each case is asked as a caller would: the address's point gives the rate
 * parts and tax areas, the code and its general facts give the treatment.
 * It is scored against the published statements: the state's treatment,
 * the local treatment, each named place's, each separate tax, and the
 * combined rate where the statements settle all of it (see score). Only
 * wrong costs. A case is right only when every check passes and the answer
 * has a final rate; the checks alone are reported apart as its part-level
 * outcome (parts).
 * Each sale is asked twice, by code alone and with the case's facts, and the
 * summary shows what the facts changed and what still stands open.
 *
 * Nothing here knows a place, a tax or a separate tax by name: what a statement
 * means is in the case (written by the case builder from the statements and
 * their review verdicts), and what a part adds is the engine's own figure.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { client } from "../src/db/client.js";
import { addressRates } from "../src/rates/index.js";
import { givenFacts } from "../src/taxability/evaluate.js";
import { researchDir } from "../src/paths.js";
import { matchSellerAreas } from "../src/taxability/geography.js";
import { isTaxCode, loadRules, partShare, selectedCaseOf, taxabilityWithFacts, type Taxability } from "../src/taxability/index.js";
import type { TaxAreas } from "../src/taxability/compile.js";
import { fileRules } from "../src/taxability/rules/index.js";
import type { RatePart } from "../src/rates/types.js";
import { cityLookupKey, requireFinalRate } from "./tuning/city-inputs.mjs";
import { measureUsual, usualAnnotations, usualRuleCoverage } from "./tuning/bench-city-usual.mjs";
import { saleFacts, type SaleFacts } from "../src/taxability/facts.js";

type Want = "taxed" | "not_taxed";
/** A separate tax a statement names (the case files call it a levy): a rate, or a fixed amount per unit. */
type SeparateTax = { geoid: string; name: string; levy: string; rate: number; base?: string; amount?: number; per?: string };
interface Case {
  id: string; state: string; date: string; code: string; facts: string; given?: Record<string, Record<string, unknown>>;
  address: { id: string; street: string; city: string; zip: string; lon: number; lat: number };
  general: number | null; labelDate?: string; primary: string;
  regions?: { geoid: string }[];
  /** Deciding facts the statements name that no sale attribute carries (their missingAttribute). */
  missingFacts?: string[];
  /** Two readers found that the words name no narrower product and no further fact. */
  vague?: true;
  expected: { state?: Want; stateRate?: number; local?: Want; rate?: number; leviesComplete?: boolean;
    places?: { geoid: string; name: string; treatment: Want; rate?: number }[]; levies?: SeparateTax[] };
}
const [dir, out] = process.argv.slice(2);
const flag = (n: string) => { const i = process.argv.indexOf(n); return i < 0 ? undefined : process.argv[i + 1]; };
const catalogFile = flag("--catalog-defaults");
const catalogDefaults = catalogFile ? saleFacts.parse(Object.fromEntries(
  Object.entries(JSON.parse(readFileSync(catalogFile, "utf8")).fields as Record<string, { default: unknown }>)
    .filter(([, field]) => field.default !== null).map(([key, field]) => [key, field.default]),
)) : undefined;
const only = flag("--states")?.split(",");
const finalRate = process.argv.includes("--final-rate");
const product = flag("--product"), jurisdiction = flag("--jurisdiction");
for (const option of ["--product","--jurisdiction"]) if (process.argv.includes(option) && (!flag(option) || flag(option)!.startsWith("--"))) throw Error(option + " requires a value");
let cases: Case[] = readdirSync(dir).filter(f => f.endsWith(".jsonl") && (!only || only.includes(f.slice(0, 2))))
  .flatMap(f => readFileSync(join(dir, f), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)));
if (product) cases = cases.filter(c => c.code === product);
if (jurisdiction) cases = cases.filter(c => c.primary === jurisdiction || c.regions?.some(r => r.geoid === jurisdiction));
if (finalRate) cases.forEach(requireFinalRate);
if (!cases.length) throw new Error(`No city cases selected in ${dir}. Choose a suite containing JSONL files and check --states.`);
if (new Set(cases.map(c => c.id)).size !== cases.length) throw new Error("Duplicate city case ID in input");
const sample = Number(flag("--sample") ?? 0);
if (process.argv.includes("--sample") && (!Number.isSafeInteger(sample) || sample < 1)) throw new Error("--sample needs a positive integer");
if (sample && cases.length > sample) {
  const key = new Map(cases.map(c => [c, createHash("sha256").update(c.id).digest("hex")]));
  cases = cases.sort((a, b) => (key.get(a)! < key.get(b)! ? -1 : 1)).slice(0, sample);
}
process.env.STATE_LOOKUPS = "";
globalThis.fetch = async () => { throw new Error("no network in this benchmark"); };

const WORST = ["wrong", "not_researched", "declined", "no_address", "unscored", "right"] as const;
type Outcome = (typeof WORST)[number];
type DefaultOutcome = "right" | "wrong" | "none";
interface CityResult {
  id: string; state: string; code: string; primary: string;
  /** parts: the worst check alone, as scored before a right needed a final rate. */
  outcome: Outcome; parts: Outcome; bare: Outcome; got: string; checks: number; open: string[]; unsupported: string[];
  general?: Outcome; default?: Outcome; declinedAs?: ReturnType<typeof declinedAs>;
  usual?: DefaultOutcome; usualRate?: number | null;
  highest?: DefaultOutcome; highestRate?: number | null;
  usualRange?: ReturnType<typeof measureUsual>["range"];
  /** Declined: whether one of the answers the question leads to is the published one. */
  listed?: boolean;
  /** The sale's own words leave the product or a fact open (Case.vague), so asking is the right answer. */
  vague?: true;
}
const EPS = 5e-6;
const near = (a: number, b: number) => Math.abs(a - b) < EPS;
const reaches = (a: number, b: number) => a >= b - EPS;
/** A place's name as its Census outline and its rate part both spell it: without the kind of government. */
const plain = (s: string) => s.toUpperCase()
  .replace(/\(BALANCE\)|\b(CITY AND BOROUGH|CONSOLIDATED GOVERNMENT|METROPOLITAN GOVERNMENT|UNIFIED GOVERNMENT|CITY|TOWN|VILLAGE|BOROUGH|TOWNSHIP|COUNTY|PARISH|MUNICIPALITY|OF)\b/g, "")
  .replace(/[^A-Z0-9]/g, "");
/** Workers over a list, eight at a time. */
async function pooled<T>(list: T[], work: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: 8 }, async () => { while (next < list.length) await work(list[next++]); }));
}

/** One case against one answer. Each published statement is one check:
 *
 *  - state, local and each named place: taxed or not, read from what the
 *    part adds to the rate (a class rate of zero is not taxed; a part whose
 *    general rate is zero says nothing about "taxed"; a part that offsets
 *    another, with a negative rate, is not a tax of its own);
 *  - the state's own rate for the product where the statement gives one;
 *  - each separate tax: charged when the answer has an additional tax at
 *    its rate, when it is the address's own rate part of that name and
 *    rate, or when a state special rate carries the statewide separate taxes.
 *    Separate taxes found none of those ways are checked together: the answer's
 *    rate must reach the parts' own rates for the product plus every separate tax,
 *    so one separate tax cannot pass on another's account. Where a part's own rate
 *    for the product is not known apart from the separate tax (a class or special
 *    rate with no published place rate), that check is left out;
 *  - a separate tax that replaces the general tax ("included"): the rate reaches it; a separate tax the case
 *    says is a share of the place's general rate ("general"): the rate reaches that rate;
 *  - no additional tax beyond the published ones, where the list is complete;
 *  - the combined rate, where the statements settle all of it. A statement
 *    about "local" is about the city and county, so neither it nor the
 *    legacy combined rate is checked on a district where the address has both.
 *    --final-rate always checks a separately sourced same-day total.
 *
 *  The worst check is the case's part-level outcome (parts); a case with
 *  nothing to check at its address is unscored. The case's outcome is that,
 *  except that every check passing is right only where the answer has a
 *  final rate: with none (conditional or not researched as a whole), a check
 *  that passed on one part doesn't settle the sale, and the case is declined
 *  or not researched as the answer is. */
function score(c: Case, parts: RatePart[], t: Taxability, stable: boolean) {
  const got: string[] = [], outcomes: Outcome[] = [];
  const push = (label: string, o: Outcome, detail: string) => { outcomes.push(o); got.push(`${label} ${detail}`); };
  const open: Outcome = t.treatment === "not_researched" ? "not_researched" : "declined";
  const groupOf = (p: RatePart) => t.taxes.find(x => x.parts.includes(p.code));
  const statusOf = (p: RatePart) => { const g = groupOf(p); return g?.rule?.rateClass && g.rate === null ? "conditional" : g?.treatment ?? "not_researched"; };
  /** What one part adds to the rate, by the engine's own arithmetic: null where its tax is open,
   *  or where several parts settled together on a case that doesn't say how they share it. */
  const added = (p: RatePart): number | null => {
    const g = groupOf(p);
    if (!g?.rule || g.rate === null) return null;
    if (g.parts.length === 1) return g.rate;
    // A selected class identifies each part's own rate, even when the
    // cited rule remains conditional. Other grouped cases retain the
    // existing scoring of their separate-tax checks.
    const selected = selectedCaseOf(g);
    const priced = selected?.rateClass ? selected : g.rule;
    if (g.treatment !== priced.treatment) return g.treatment === "exempt" || g.treatment === "zero_rated" ? 0 : null;
    return partShare(priced, p, g.parts[0] === p.code);
  };
  /** A fixed special rate that several parts share falls on the first: each of them is taxed. */
  const sharesFixedRate = (p: RatePart) => { const g = groupOf(p); return !!g && g.parts.length > 1 && g.treatment === "special_rate" && !(selectedCaseOf(g) ?? g.rule)?.rateClass; };
  /** Taxed or not at one part, against the statement. */
  const part = (label: string, p: RatePart, want: Want, name = p.name ?? p.code) => {
    if (p.rate < 0) return;
    const status = statusOf(p);
    if (status === "not_researched" || status === "conditional") return push(label, status === "conditional" ? "declined" : "not_researched", `${name} ${status}`);
    const r = sharesFixedRate(p) ? null : added(p), taxed = r === null ? status === "taxable" || status === "special_rate" : r > 0;
    // A part with no general rate cannot show "taxed".
    if (!taxed && want === "taxed" && p.rate === 0 && status !== "exempt") return;
    push(label, taxed === (want === "taxed") ? "right" : "wrong", `${name} ${status}${r === null ? "" : ` ${r}`}`);
  };

  const e = c.expected, statePart = parts.find(p => p.kind === "state"), locals = parts.filter(p => p.kind !== "state");
  // Each fixed amount: charged when the answer charges that amount per that unit.
  for (const l of (e.levies ?? []).filter(l => (l.amount ?? 0) > 0)) {
    const label = `${l.levy} $${l.amount}/${l.per}`;
    const charged = (t.amounts ?? []).some(a => near(a.amount, l.amount!) && a.per === l.per);
    push("levy", charged ? "right" : t.rate === null ? open : "wrong", `${label} ${charged ? "charged" : t.rate === null ? "open" : "not charged"}`);
  }
  const listed = (e.levies ?? []).filter(l => l.rate > 0);
  const statewide = listed.filter(l => l.geoid.startsWith("state:"));
  const names = (list: SeparateTax[]) => list.map(l => `${l.levy} ${l.rate}`).join(" + ");
  // Whether a state special rate carries the statewide separate taxes (then they are not looked for again).
  let carried = false;
  if (e.state && statePart) {
    const ours = added(statePart), special = statusOf(statePart) === "special_rate" && ours !== null && ours > 0;
    const sum = statewide.reduce((n, l) => n + l.rate, 0);
    if (e.state === "not_taxed" && special) {
      // The general tax doesn't apply and a statewide separate tax does: one special rate may be that tax.
      if (statewide.length && reaches(sum, ours!)) { carried = true; push("state", "right", `special_rate ${ours} is ${names(statewide)}`); }
      else if (statewide.length || e.leviesComplete) push("state", "wrong", `special_rate ${ours}`);
    } else {
      part("state", statePart, e.state, "");
      if (e.state === "taxed" && e.stateRate !== undefined && ours !== null && ours > 0) {
        const onTop = statewide.filter(l => l.base !== "included").reduce((n, l) => n + l.rate, 0);
        if (near(ours, e.stateRate)) push("state rate", "right", `${ours}`);
        else if (onTop && near(ours, e.stateRate + onTop)) { carried = true; push("state rate", "right", `${ours} with ${names(statewide)}`); }
        else push("state rate", "wrong", `${ours} for ${e.stateRate}`);
      }
    }
  }
  const districts = locals.filter(p => p.kind === "district" && p.rate > 0), own = locals.filter(p => p.kind !== "district");
  if (e.local) for (const p of own.length ? own : locals) part("local", p, e.local);
  const called = (p: RatePart, name: string) => !!p.name && plain(p.name) === plain(name);
  /** The parts a statement about a named place speaks of: that kind of part, else a district of that name. */
  const named = (name: string, kind: string) => {
    const same = locals.filter(p => called(p, name));
    const ofKind = same.filter(p => p.kind === kind);
    return ofKind.length ? ofKind : same.filter(p => p.kind === "district");
  };
  const kindOf = (geoid: string) => (geoid.startsWith("county") ? "county" : "city");
  // A place's own rate for the product, where its statement gives one.
  const published = new Map<string, number>();
  // Where the address has no local tax, a place's published rate with no part of its name is the state tax's
  // rate there (Atlantic City's 3.625% sales tax on rooms).
  let stateThere: number | undefined;
  for (const place of e.places ?? []) {
    const found = named(place.name, kindOf(place.geoid));
    for (const p of found) part("place", p, place.treatment, place.name);
    if (found.length === 1 && place.rate !== undefined) published.set(found[0].code, place.rate);
    if (!found.length && place.rate !== undefined && place.treatment === "taxed" && locals.every(p => p.rate <= 0)) stateThere = place.rate;
  }

  // The answer's additional taxes not yet matched to a published separate tax.
  const left = t.taxes.filter(g => g.tax.includes(":additional"));
  let matched = 0;
  const take = (rate: number) => {
    const i = left.findIndex(g => g.rate !== null && near(g.rate, rate));
    if (i >= 0) matched += left.splice(i, 1)[0].rate!;
    return i >= 0;
  };
  const together: SeparateTax[] = [], general = parts.reduce((n, p) => n + Math.max(p.rate, 0), 0);
  for (const l of carried ? listed.filter(l => !statewide.includes(l)) : listed) {
    const label = `${l.levy} ${l.rate}`;
    if (take(l.rate)) { push("levy", "right", label); continue; }
    if (l.base === "included" || l.base === "general") {
      // It replaces the general tax (the rate reaches it), or is a share of the general rate (the rate reaches that).
      const least = l.base === "general" ? general : l.rate;
      if (t.rate === null) push("levy", open, `${label} open`);
      else push("levy", reaches(t.rate, least) ? "right" : "wrong", `${label} ${reaches(t.rate, least) ? "within" : "above"} ${t.rate}`);
      continue;
    }
    // The separate tax is the address's own rate part of that name.
    const p = named(l.name, kindOf(l.geoid)).find(x => near(x.rate, l.rate));
    if (p) part("levy", p, "taxed", `${label} as part`);
    else together.push(l);
  }
  if (together.length) {
    // What each part adds for the product apart from any separate tax: the statement's figure, or the
    // part's general rate or nothing where the answer taxes it plainly or not at all.
    const base = (p: RatePart): number | null => {
      const g = groupOf(p), stated = p.kind === "state" ? e.stateRate ?? stateThere : published.get(p.code);
      if (stated !== undefined) return stated;
      if (p.rate <= 0 || g?.treatment === "exempt" || g?.treatment === "zero_rated") return 0;
      return g?.treatment === "taxable" ? added(p) : null;
    };
    const bases = [...(statePart && e.state !== "not_taxed" ? [statePart] : []), ...(e.local === "not_taxed" ? [] : locals)].map(base);
    if (t.rate === null) push("levy", left.length || t.treatment === "conditional" ? "declined" : "not_researched", `${names(together)} open`);
    else if (bases.every(b => b !== null)) {
      const floor = bases.reduce((n: number, b) => n + b!, 0) + matched + [...together, ...(carried ? statewide : [])].reduce((n, l) => n + l.rate, 0);
      const ok = reaches(t.rate, floor);
      push("levy", ok ? "right" : "wrong", `${names(together)} ${ok ? "within" : "absent from"} ${t.rate} (parts and separate taxes ${Math.round(floor * 1e6) / 1e6})`);
    }
  }
  const unpublished = left.filter(g => (g.rate ?? 0) > 0);
  if (e.leviesComplete && unpublished.length) push("levy", "wrong", `unpublished ${unpublished.map(g => g.tax).join(",")}`);
  if (e.rate !== undefined && (finalRate || (stable && !(own.length && districts.length))))
    push("rate", t.rate === null ? open : near(t.rate, e.rate) ? "right" : "wrong", `${t.rate} for ${e.rate}`);
  const checked: Outcome = outcomes.length ? WORST.find(o => outcomes.includes(o))! : "unscored";
  const outcome: Outcome = checked === "right" && t.rate === null ? open : checked;
  return { outcome, parts: checked, got: got.join("; "), checks: outcomes.length };
}

/** The plain general-rate answer at an address: every part taxable at its general rate, no separate tax. */
function generalAnswer(parts: RatePart[]): Taxability {
  const rate = Math.round(parts.reduce((n, p) => n + p.rate, 0) * 1e6) / 1e6;
  const rule = { from: "0000-01-01", fromIs: "effective" as const, treatment: "taxable" as const, summary: "The general rate, as if no rule applied.", conditions: [], citations: [] };
  return { treatment: "taxable", rate, taxes: [{ tax: "general", kind: "general", parts: parts.map(p => p.code), treatment: "taxable", rate, rule }] };
}
/** Why a case was declined: the rules leave it open (a blocker, no branch), the case lacks a fact no
 *  attribute carries (the statements' missingAttribute), or the case could have settled it (a fact,
 *  a narrower code or a choice). */
function declinedAs(open: string[], missing?: string[]): "rules_open" | "no_attribute" | "case_could_settle" {
  if (open.some(o => /^(research|calculation|jurisdiction|unmatched|legacy)/.test(o))) return "rules_open";
  return missing?.length ? "no_attribute" : "case_could_settle";
}

/** What stands open on one tax after the facts: a prose choice by topic, the facts a rule would take, or the reason. */
function openLabel(d: ReturnType<typeof taxabilityWithFacts>["pending"][number]["decision"]): string {
  if (d.kind === "choice") return `choice:${d.topic}`;
  if (d.kind === "facts") return `facts:${d.missing.join("+")}`;
  return "reason" in d ? `${d.kind}:${d.reason}` : d.kind;
}
/** Each distinct key with its count, most frequent first. */
function counts(keys: string[]): [string, number][] {
  const n = new Map<string, number>();
  for (const k of keys) n.set(k, (n.get(k) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]);
}

try {
  // --files reads the rule files as they stand (no ingest), with the database's area links.
  const loaded = await loadRules();
  const rules = process.argv.includes("--files") ? Object.assign(fileRules(), { areaVersion: loaded.areaVersion }) : loaded;
  const annotationFile = flag("--usual-annotations") ?? join(researchDir(), "benchmarks/suites/city-eval", "usual-annotations.json");
  const namedUsual = usualAnnotations(existsSync(annotationFile) ? JSON.parse(readFileSync(annotationFile, "utf8")) : [], rules);
  // One job per address: its rate parts on the case date and on the label's.
  const jobs = [...new Map(cases.map(c => [cityLookupKey(c), c])).values()];
  const base = new Map<string, { parts: RatePart[]; rate: number | null; then: number | null } | { error: string }>();
  mkdirSync(out, { recursive: true });
  const cache = flag("--rates");
  if (cache && existsSync(cache)) for (const [k, v] of JSON.parse(readFileSync(cache, "utf8"))) base.set(k, v);
  const todo = jobs.filter(c => !base.has(cityLookupKey(c)));
  const at = (c: Case, date: string) => addressRates.at({ state: c.state, street: c.address.street, city: c.address.city, zip: c.address.zip, pickStreet: null,
    locate: async () => ({ lon: c.address.lon, lat: c.address.lat, accuracy: "point" as const, metres: 25 }) } as Parameters<typeof addressRates.at>[0], date);
  await pooled(todo, async c => {
    try {
      const a = await at(c, c.date);
      const then = c.labelDate === c.date ? a.rate : c.labelDate ? await at(c, c.labelDate).then(x => x.rate, () => null) : null;
      base.set(cityLookupKey(c), { parts: a.parts, rate: a.rate, then });
    } catch (err) { base.set(cityLookupKey(c), { error: (err as Error).message.slice(0, 120) }); }
  });
  if (cache && todo.length) writeFileSync(cache, JSON.stringify([...base]));
  // The tax areas each address is in, grouped by state and date. Bound the spatial join for large states.
  const areas = new Map<string, TaxAreas>();
  if (rules.areaVersion) {
    const batches = new Map<string, Case[]>();
    for (const c of jobs) {
      const key = `${c.date}|${c.state}`;
      if (!batches.has(key)) batches.set(key, []);
      batches.get(key)!.push(c);
    }
    await pooled([...batches.values()], async batch => {
      const sites = batch.map(c => ({ id: cityLookupKey(c), state: c.state, lon: c.address.lon, lat: c.address.lat, margin: 25 }));
      const batchSize = 256;
      for (let start = 0; start < sites.length; start += batchSize) {
        const hits = await matchSellerAreas(batch[0].date, rules.areaVersion!, sites.slice(start, start + batchSize));
        for (const [id, hit] of hits) areas.set(id, hit);
      }
    });
  }
  const invalid: string[] = [];
  const catalogRows: unknown[] = [];
  const rows = cases.flatMap<CityResult>(c => {
    const lookup = cityLookupKey(c);
    const b = base.get(lookup)!, code = c.code;
    if (!isTaxCode(code)) throw new Error(`${c.id}: code ${code}`);
    const row = { id: c.id, state: c.state, code, primary: c.primary };
    if ("error" in b) return [{ ...row, outcome: "no_address" as Outcome, parts: "no_address" as Outcome, bare: "no_address" as Outcome, got: b.error, checks: 0, open: [] as string[], unsupported: [] as string[] }];
    let facts, unsupported: string[], rejected: string[];
    try { ({ facts, unsupported, rejected } = givenFacts(c)); }
    catch { invalid.push(`${c.id} ${code} ${JSON.stringify(c.given)}`); return []; }
    // The compile writes API values only: a refused one is a compile defect, listed and not scored.
    if (rejected.length) { invalid.push(`${c.id} ${code} ${JSON.stringify(c.given)}`); return []; }
    const sale = { state: c.state, parts: b.parts, taxAreas: areas.get(lookup) };
    const asked = taxabilityWithFacts(sale, code, c.date, rules, { facts });
    // The label's general rate is from labelDate: use the combined rate only where ours didn't move since.
    const stable = b.then !== null && b.then === b.rate && c.general !== null && near(b.then, c.general);
    const s = score(c, b.parts, asked.answer, stable);
    if (catalogDefaults && s.outcome === "declined") {
      // Benchmark-only assumptions, supplied only for omitted facts the
      // actual rule asks for. Do not select a product or a prose choice.
      const assumed: SaleFacts = {};
      let trial = asked;
      const individually: Record<string, Outcome> = {};
      const missing = (evaluation: typeof asked) => [...new Set(evaluation.pending.flatMap(p =>
        p.decision.kind === "facts" ? p.decision.missing : []))];
      for (const field of missing(asked)) {
        if (facts[field] !== undefined || catalogDefaults[field] === undefined) continue;
        const one = taxabilityWithFacts(sale, code, c.date, rules, { facts: { ...facts, [field]: catalogDefaults[field] } });
        individually[field] = score(c, b.parts, one.answer, stable).outcome;
      }
      for (let step = 0; step < Object.keys(catalogDefaults).length; step++) {
        const fields = missing(trial).filter(field => facts[field] === undefined && assumed[field] === undefined && catalogDefaults[field] !== undefined);
        if (!fields.length) break;
        Object.assign(assumed, Object.fromEntries(fields.map(field => [field, catalogDefaults[field]])));
        trial = taxabilityWithFacts(sale, code, c.date, rules, { facts: { ...facts, ...assumed } });
      }
      const scored = score(c, b.parts, trial.answer, stable);
      catalogRows.push({ id: c.id, state: c.state, code, assumed, outcome: scored.outcome, rate: trial.answer.rate,
        got: scored.got, individually });
    }
    // The same sale asked by code alone, to see what the facts changed.
    const bare = Object.keys(facts).length ? score(c, b.parts, taxabilityWithFacts(sale, code, c.date, rules, {}).answer, stable).outcome : s.outcome;
    const open = s.outcome === "declined" ? [...new Set(asked.pending.map(p => openLabel(p.decision)))] : [];
    // Every addressed case can test the general rate for the whole state/code pair.
    // The original default columns still count only cases the engine left open.
    const general = score(c, b.parts, generalAnswer(b.parts), stable).outcome;
    const fallback = s.outcome === "not_researched" || s.outcome === "declined" ? general : undefined;
    let listed = false;
    const defaults = s.outcome === "declined" ? measureUsual(sale, code, c.date, rules, facts, asked, namedUsual,
      t => { listed ||= score(c, b.parts, t, stable).outcome === "right"; }) : undefined;
    const measured = (answer: Taxability | null): DefaultOutcome => {
      if (!answer) return "none";
      const outcome = score(c, b.parts, answer, stable).outcome;
      return outcome === "right" || outcome === "wrong" ? outcome : "none";
    };
    return [{ ...row, ...s, bare, open, unsupported, general, ...(c.vague ? { vague: true as const } : {}), ...(defaults ? { listed } : {}), ...(s.outcome === "declined" ? { declinedAs: declinedAs(open, c.missingFacts) } : {}), ...(fallback ? { default: fallback } : {}),
      ...(defaults ? { usual: measured(defaults.usual), usualRate: defaults.usual?.rate ?? null,
        highest: defaults.usual ? undefined : measured(defaults.highest), highestRate: defaults.highest?.rate ?? null, usualRange: defaults.range } : {}) }];
  });
  writeFileSync(join(out, "invalid.txt"), invalid.join("\n") + "\n");
  if (invalid.length) {
    console.error(`${invalid.length} invalid cases excluded. See invalid.txt before using this score.`);
    process.exitCode = 1;
  }
  writeFileSync(join(out, "results.jsonl"), rows.map(r => JSON.stringify(r)).join("\n") + "\n");
  if (catalogDefaults) writeFileSync(join(out, "catalog-default-results.jsonl"), catalogRows.map(r => JSON.stringify(r)).join("\n") + "\n");
  const header = WORST.map(o => o.padStart(16)).join("");
  const line = (label: string, n: number, tally: number[]) => `${label.padEnd(30)} ${String(n).padStart(6)} ${tally.map(x => String(x).padStart(16)).join("")}`;
  /** One line per key, each outcome counted, in one pass over the rows. */
  const table = (key: (r: (typeof rows)[number]) => string) => {
    const by = new Map<string, number[]>();
    for (const r of rows) {
      const tally = by.get(key(r)) ?? WORST.map(() => 0);
      tally[WORST.indexOf(r.outcome)]++;
      by.set(key(r), tally);
    }
    return [...by].sort((a, b) => a[0].localeCompare(b[0])).map(([k, tally]) => line(k, tally.reduce((a, b) => a + b, 0), tally));
  };
  const top = [`${"".padEnd(30)} ${"cases".padStart(6)} ${header}`, ...table(() => "all")];
  const right = rows.filter(r => r.outcome === "right").length;
  const wrong = rows.filter(r => r.outcome === "wrong").length;
  const percent = (n: number, d: number) => d ? (100 * n / d).toFixed(2) + "%" : "n/a";
  top.push(`selected ${cases.length}, invalid ${invalid.length}, right/selected ${percent(right, cases.length)}, wrong/selected ${percent(wrong, cases.length)}, wrong/(right + wrong) ${percent(wrong, right + wrong)}`);
  // The checks alone, as scored before a right needed a final rate: right here and open above is a part right, rate open.
  const partsTally = WORST.map(o => rows.filter(r => r.parts === o).length);
  top.push(line("parts (checks only)", rows.length, partsTally),
    `parts right without a final rate: ${rows.filter(r => r.parts === "right" && r.outcome !== "right").length} (${counts(rows.filter(r => r.parts === "right" && r.outcome !== "right").map(r => r.outcome)).map(([k, n]) => `${k} ${n}`).join(", ") || "none"})`);
  // Beside each state's outcomes: what the general rate would score on its not-researched and declined cases.
  const DEFAULTS = [["not_researched", "right"], ["not_researched", "wrong"], ["declined", "right"], ["declined", "wrong"]] as const;
  const defaults = (key: (r: (typeof rows)[number]) => string) => {
    const by = new Map<string, number[]>();
    for (const r of rows) {
      const tally = by.get(key(r)) ?? DEFAULTS.map(() => 0);
      DEFAULTS.forEach(([o, d], i) => { if (r.outcome === o && r.default === d) tally[i]++; });
      by.set(key(r), tally);
    }
    return by;
  };
  const withDefaults = (lines: string[], key: (r: (typeof rows)[number]) => string) => {
    const by = defaults(key);
    return lines.map(l => `${l}${(by.get(l.slice(0, 30).trim()) ?? DEFAULTS.map(() => 0)).map(x => String(x).padStart(8)).join("")}`);
  };
  const defaultHead = `${"".padEnd(30)} ${"cases".padStart(6)} ${header}${["nr:dflR", "nr:dflW", "dec:dflR", "dec:dflW"].map(h => h.padStart(8)).join("")}`;
  const declinedLine = (() => {
    const n = counts(rows.flatMap(r => (r.declinedAs ? [r.declinedAs] : [])));
    return `declined by why: ${n.map(([k, v]) => `${k} ${v}`).join(", ") || "none"}`;
  })();
  // A vague sale has no one right rate: the right answer is a question whose answers include the published tax.
  const vague = rows.filter(r => r.vague);
  const vagueLine = `vague sales ${vague.length}: asked with the published answer listed ${vague.filter(r => r.listed).length}, asked without it ${vague.filter(r => r.outcome === "declined" && !r.listed).length}, answered ${vague.filter(r => r.outcome === "right" || r.outcome === "wrong").length}`;
  const usualRows = rows.filter(r => r.usual !== undefined);
  const usualCounts = (items: typeof usualRows) => {
    const n = (field: "usual" | "highest", result: DefaultOutcome) => items.filter(r => r[field] === result).length;
    const ranges = items.flatMap(r => r.usualRange ? [r.usualRange] : []);
    return { cases: items.length, usual_right: n("usual", "right"), usual_wrong: n("usual", "wrong"), usual_none: n("usual", "none"),
      usual_unscored: items.filter(r => r.usualRate != null && r.usual === "none").length,
      highest_right: n("highest", "right"), highest_wrong: n("highest", "wrong"), highest_none: n("highest", "none"),
      highest_partial: items.filter(r => r.usualRange && !r.usualRange.complete && r.highestRate != null).length,
      range_complete: ranges.filter(r => r.complete).length, range_partial: ranges.filter(r => !r.complete && r.min !== null).length,
      range_none: ranges.filter(r => r.min === null).length };
  };
  const usualBy = (key: (r: (typeof usualRows)[number]) => string) => {
    const groups = new Map<string, typeof usualRows>();
    for (const r of usualRows) {
      const list = groups.get(key(r)) ?? groups.set(key(r), []).get(key(r))!;
      list.push(r);
    }
    return [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([key, items]) => ({ key, ...usualCounts(items) }));
  };
  const usualSummary = { total: usualCounts(usualRows), ruleCoverage: usualRuleCoverage(rules, namedUsual),
    byReason: usualBy(r => r.declinedAs ?? ""),
    byStateCode: usualBy(r => `${r.state} ${r.code}`),
    byStateCodeReason: usualBy(r => `${r.state} ${r.code} ${r.declinedAs ?? ""}`) };
  writeFileSync(join(out, "usual-summary.json"), JSON.stringify(usualSummary, null, 2) + "\n");
  const usualState = new Map(usualBy(r => r.state).map(r => [r.key, r]));
  const usualColumns = ["usual_right", "usual_wrong", "usual_none", "highest_right", "highest_wrong", "highest_none"] as const;
  const usualHead = ["usu:R", "usu:W", "usu:N", "hi:R", "hi:W", "hi:N"].map(h => h.padStart(8)).join("");
  const stateRows = withDefaults(table(r => r.state), r => r.state).map(l => {
    const row = usualState.get(l.slice(0, 30).trim());
    return l + usualColumns.map(k => String(row?.[k] ?? 0).padStart(8)).join("");
  });
  const moved = counts(rows.filter(r => r.bare !== "no_address").map(r => `${r.bare.padEnd(15)} -> ${r.outcome.padEnd(15)}`))
    .sort((a, b) => WORST.findIndex(o => a[0].startsWith(o)) - WORST.findIndex(o => b[0].startsWith(o)));
  const report = [...top, declinedLine, vagueLine, `usual-case measurement: ${JSON.stringify(usualSummary.total)}`, "", defaultHead + usualHead, ...stateRows, "", ...table(r => r.code), "",
    "by code alone -> with the case's facts", ...moved.map(([k, n]) => `  ${k} ${String(n).padStart(7)}`), "",
    "still declined with facts, by what stands open", ...counts(rows.flatMap(r => r.open)).slice(0, 40).map(([k, n]) => `  ${String(n).padStart(7)} ${k}`), "",
    `places ${new Set(rows.map(r => r.primary)).size}, addresses ${new Set(cases.map(c => c.address.id)).size}, dated lookups ${jobs.length}`,
    `attributes not taken yet: ${counts(rows.flatMap(r => r.unsupported)).map(([a, n]) => `${a} ${n}`).join(", ") || "none"}`].join("\n");
  writeFileSync(join(out, "summary.txt"), report + "\n");
  // Where the general rate would be wrong, by state and code.
  const wrongDefault = counts(rows.filter(r => r.default === "wrong").map(r => `${r.state} ${r.code.padEnd(44)} ${r.outcome}`));
  writeFileSync(join(out, "default-wrong.txt"), ["the general rate would be wrong: state, code, our outcome, cases", ...wrongDefault.sort((a, b) => a[0].localeCompare(b[0])).map(([k, n]) => `${k} ${String(n).padStart(6)}`)].join("\n") + "\n");
  const pairs = new Map<string, { state: string; code: string; cases: number; right: number; wrong: number; unscored: number; openRight: number }>();
  for (const r of rows) {
    const key = `${r.state} ${r.code}`;
    const pair = pairs.get(key) ?? { state: r.state, code: r.code, cases: 0, right: 0, wrong: 0, unscored: 0, openRight: 0 };
    pair.cases++;
    if (r.general === "right") {
      pair.right++;
      if (r.outcome === "declined" || r.outcome === "not_researched") pair.openRight++;
    } else if (r.general === "wrong") pair.wrong++;
    else pair.unscored++;
    pairs.set(key, pair);
  }
  writeFileSync(join(out, "general-by-pair.json"), JSON.stringify([...pairs.values()].sort((a, b) => a.state.localeCompare(b.state) || a.code.localeCompare(b.code))
    .map(p => ({ ...p, allRight: p.right === p.cases })), null, 2) + "\n");
  console.log(top.join("\n"));
} finally { await client.end(); }
