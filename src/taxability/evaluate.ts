/**
 * The taxability rules scored against cases taken from the agencies' own
 * worked examples and statements (artifacts/taxability/research/benchmarks/agency/evals/**.json), each with the
 * sentence that settles it. The cases were written apart from the rules,
 * so a rule and its test don't share a reading.
 *
 * A case expects an outcome per tax it names: `sales` for a US sale as a
 * whole, `state` and `local` where a state's local taxes treat the code
 * differently, `federal` and `provincial` in Canada, and `rate` for an
 * exact combined rate including additional product taxes. It is right when every one comes out as
 * the source says; wrong when a tax is charged that the source says isn't,
 * or the reverse; "kind" when the tax due agrees but zero-rated and exempt
 * are swapped; declined when a rule turns on facts the code doesn't fix;
 * and not researched when no rule covers it. Only wrong answers cost: a
 * decline sends the caller to the facts, a wrong rate charges the wrong
 * tax.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { researchDir } from "../paths.js";
import { isProvince, provinceParts } from "../rates/canada.js";
import { STATEWIDE_STATES, statewideRate } from "../rates/statewide.js";
import { RATE_CLASSES, type RatePart } from "../rates/types.js";
import { matchSellerAreas, type Site } from "./geography.js";
import type { TaxAreas } from "./compile.js";
import { parseFacts, saleFacts, type SaleFacts } from "./facts.js";
import { isTaxCode, taxabilityWithFacts, type RuleSet, type Taxability } from "./index.js";

type Expected = "taxed" | "zero_rated" | "not_taxed";

export interface TaxabilityCase {
  id: string;
  place: string;
  /** Part code for a named US municipality, e.g. Juneau 00:ttr686. */
  localCode?: string;
  /** Explicit general-rate fixture for numeric tests of additional taxes. */
  parts?: RatePart[];
  date: string;
  code: string;
  facts: string;
  /** What the caller sends as facts=, grouped as the API takes it. */
  given?: Record<string, Record<string, unknown>>;
  /** Recorded establishment point. Expected membership is never supplied to the resolver. */
  seller?: Pick<Site, "lon" | "lat" | "margin">;
  expected: {
    district?: { tax: string; membership: "inside" | "outside" | "unknown"; increment: number | null };
    sales?: Expected; state?: Expected; local?: Expected; federal?: Expected; provincial?: Expected; rate?: number;
  };
  source?: { title: string; url: string; quote: string };
  sources?: Array<{ title: string; url: string; quote: string }>;
  notes?: string;
}

export const OUTCOMES = ["right", "wrong", "kind", "declined", "not_researched"] as const;
export type Outcome = (typeof OUTCOMES)[number];

export interface Scored {
  case: TaxabilityCase;
  outcome: Outcome;
  /** What came back, per expectation. */
  got: string;
}

/** The cases live outside the repository with the other benchmark sets
 *  (the caller's research folder, src/paths.ts; backed up by `pnpm bench backup`). */
const DEFAULT_DIR = join(researchDir(), "benchmarks/agency/evals");

/** Range states whose files carry only the state's rate: no local sales
 *  taxes (read from the loaded rates, 2026-10-30). */
const STATE_RATE_ONLY = ["IN", "KY", "MI", "NJ", "RI"];

/** The parts a case is scored on, as a real answer there has them: a
 *  province's taxes; a state part alone where the state has one rate
 *  everywhere (no local sales taxes), at that rate where it's known, so a
 *  case can expect the rate its source states; else a state and a local
 *  part, so a case can expect them apart, at nominal rates. The local part
 *  has a nominal rate for every class of sale too, only so that a rule
 *  taxing each part at its own class rate (rateClass) is found: what that
 *  rule charges is the location's loaded rate, which may be zero (an
 *  Illinois town with no local grocery tax), so it is scored as declined,
 *  as a rule conditional on the location would be. */
export function partsAt(place: string, date: string, localCode?: string): RatePart[] {
  if (localCode !== undefined && (isProvince(place) || !/^[A-Za-z0-9._-]+:[A-Za-z0-9._-]+$/.test(localCode) || localCode === `${place}:state` || /^[A-Z]{2}:(GST|HST|PST|QST|RST)$/.test(localCode)))
    throw new Error(`Invalid local code for ${place}: ${localCode}`);
  if (isProvince(place)) return provinceParts(place, date);
  const one = statewideRate(place, date);
  const state: RatePart = { kind: "state", name: place, code: `${place}:state`, rate: one && "rate" in one && one.rate > 0 ? one.rate : 0.04 };
  if (!localCode && (STATEWIDE_STATES.includes(place) || STATE_RATE_ONLY.includes(place))) return [state];
  const local = 0.02;
  return [state, { kind: "city", name: `${place} local`, code: localCode ?? `${place}:local`, rate: local, classRates: Object.fromEntries(RATE_CLASSES.map((c) => [c, local])) }];
}

/** The treatment of the group holding a part; conditional where its rule
 *  charges each part's own class rate, which turns on the location. */
const treatmentOf = (t: Taxability, partCode: string) => {
  const group = t.taxes.find((g) => g.parts.includes(partCode));
  return group?.rule?.rateClass ? "conditional" : (group?.treatment ?? "not_researched");
};

/** How one tax's answer compares with what the source expects. */
function compare(treatment: string, expected: Expected): Outcome {
  if (treatment === "not_researched") return "not_researched";
  if (treatment === "conditional") return "declined";
  const got: Expected = treatment === "taxable" || treatment === "special_rate" ? "taxed" : treatment === "zero_rated" ? "zero_rated" : "not_taxed";
  if (got === expected) return "right";
  return (got === "taxed") !== (expected === "taxed") ? "wrong" : "kind";
}

const WORST: Outcome[] = ["wrong", "kind", "not_researched", "declined", "right"];

export function scoreCase(c: TaxabilityCase, rules: RuleSet, taxAreas?: TaxAreas): Scored {
  if (c.seller && !taxAreas) throw new Error(`${c.id}: missing seller placement`);
  if (!isTaxCode(c.code)) throw new Error(`${c.id}: unknown code ${c.code}`);
  const parts = c.parts ?? partsAt(c.place, c.date, c.localCode);
  const answer = taxabilityWithFacts({ state: c.place, parts, taxAreas }, c.code, c.date, rules, { facts: givenFacts(c).facts }).answer;
  return scoreAnswer(c, parts, answer, taxAreas);
}

/** Use the same dated PostGIS links and uncertainty margin as a seller lookup. */
export async function scoreCases(cases: TaxabilityCase[], rules: RuleSet): Promise<Scored[]> {
  const placements = new Map<TaxabilityCase, TaxAreas>();
  const sellers = cases.filter(c => c.seller);
  for (const date of new Set(sellers.map(c => c.date))) {
    if (!rules.areaVersion) throw new Error("Seller cases require imported policy and boundaries");
    const batch = sellers.filter(c => c.date === date);
    const sites = batch.map((c, i) => ({ ...c.seller!, id: String(i), state: c.place }));
    const hits = await matchSellerAreas(date, rules.areaVersion, sites);
    batch.forEach((c, i) => placements.set(c, hits.get(String(i))!));
  }
  return cases.map(c => scoreCase(c, rules, placements.get(c)));
}

/** A case's attributes as the API reads them. A set can name attributes the
 *  API doesn't take yet (`unsupported`), or give a value the API's own type
 *  for that attribute refuses (`rejected`: a value the attribute list has
 *  and the API doesn't take yet, or a malformed one). Neither is sent, both
 *  are listed, so the case scores as a caller would fare today; the API's
 *  typing (parseFacts) is what decides, and is not loosened here. */
export function givenFacts(c: Pick<TaxabilityCase, "given">): { facts: SaleFacts; unsupported: string[]; rejected: string[] } {
  const known: Record<string, unknown> = {};
  const unsupported: string[] = [];
  const rejected: string[] = [];
  const shape = saleFacts.shape as Record<string, { safeParse(v: unknown): { success: boolean } }>;
  for (const [group, fields] of Object.entries(c.given ?? {}))
    for (const [field, value] of Object.entries(fields)) {
      if (!(field in shape)) unsupported.push(`${group}.${field}`);
      else if (value === undefined || !shape[field].safeParse(value).success) rejected.push(`${group}.${field}`);
      else known[field] = value;
    }
  return { facts: parseFacts(known), unsupported, rejected };
}

/** One answer for case `c`, on the parts it was asked at, scored. */
export function scoreAnswer(c: TaxabilityCase, parts: RatePart[], t: Taxability, taxAreas?: TaxAreas): Scored {
  const outcomes: Outcome[] = [];
  const got: string[] = [];
  const expect = (label: string, treatment: string, expected: Expected | undefined) => {
    if (!expected) return;
    outcomes.push(compare(treatment, expected));
    got.push(`${label} ${treatment}`);
  };
  const e = c.expected;
  // The sale as a whole: every part must agree with the source, so a wrong
  // state answer can't hide behind a conditional local one.
  if (e.sales) {
    const each = parts.map((p) => compare(treatmentOf(t, p.code), e.sales!));
    outcomes.push(WORST.find((o) => each.includes(o)) ?? "right");
    got.push(`sales ${parts.map((p) => treatmentOf(t, p.code)).join("/")}`);
  }
  const statePart = parts.find(p => p.kind === "state");
  expect("state", treatmentOf(t, statePart?.code ?? `${c.place}:state`), e.state);
  const local = c.localCode ? [c.localCode] : parts.filter(p => p.kind !== "state").map(p => p.code);
  if (local.length === 0) expect("local", "not_researched", e.local);
  for (const part of local) expect("local", treatmentOf(t, part), e.local);
  const federal = parts.find((p) => p.code === "CA:GST" || p.code === "CA:HST");
  const provincial = parts.find((p) => /:(PST|QST|RST)$/.test(p.code));
  if (e.federal && !federal) throw new Error(`${c.id}: ${c.place} has no federal tax`);
  if (e.provincial && !provincial) throw new Error(`${c.id}: ${c.place} has no provincial tax`);
  if (federal) expect("federal", treatmentOf(t, federal.code), e.federal);
  if (provincial) expect("provincial", treatmentOf(t, provincial.code), e.provincial);
  if (e.district) {
    const { tax, membership, increment } = e.district;
    if (!c.seller || !taxAreas) throw new Error(`${c.id}: district expectation requires seller coordinates`);
    const actual = taxAreas.get(tax);
    const group = t.taxes.find(g => g.tax === tax);
    // Outside must omit the tax. A boundary refusal must be visible and
    // must keep the total open. Missing links cannot pass as an exemption.
    const matches = membership === "outside"
      ? !group && increment === 0
      : group && group.rate === increment && (increment !== null || t.rate === null);
    outcomes.push(actual === membership && matches ? "right" : "wrong");
    got.push(`${tax} ${actual}, increment ${group ? group.rate : "absent"}`);
  }
  if (e.rate !== undefined) {
    const located = t.taxes.some((g) => g.rule?.rateClass);
    outcomes.push(located ? "declined" : t.rate === null ? compare(t.treatment, "taxed") : Math.abs(t.rate - e.rate) < 1e-9 ? "right" : "wrong");
    got.push(`rate ${t.rate}`);
  }
  if (!outcomes.length) throw new Error(`${c.id}: expects nothing`);
  return { case: c, outcome: WORST.find((o) => outcomes.includes(o))!, got: got.join(", ") };
}

/** Every *.json under `dir`, including subdirectories. */
export function loadCases(dir = DEFAULT_DIR): TaxabilityCase[] {
  return readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((f) => (f.isDirectory() ? loadCases(join(dir, f.name)) : f.name.endsWith(".json") ? (JSON.parse(readFileSync(join(dir, f.name), "utf8")) as TaxabilityCase[]) : []));
}

/** A fingerprint of the case set: the gate compares wrong answers case by
 *  case only between runs scored on the same cases. */
export function casesHash(dir = DEFAULT_DIR): string {
  const hash = createHash("sha256");
  for (const c of loadCases(dir).sort((a, b) => a.id.localeCompare(b.id))) hash.update(JSON.stringify(c));
  return hash.digest("hex").slice(0, 16);
}

/** Score every case against imported or checked-in rules. */
export function scoreTaxability(rules: RuleSet, dir?: string, filesOnly = false) {
  const cases = loadCases(dir);
  if (!cases.length) throw new Error(`No taxability cases in ${dir ?? DEFAULT_DIR}`);
  if (!filesOnly) return scoreCases(cases, rules);
  const offline = cases.filter(c => !c.seller);
  if (offline.length !== cases.length) console.warn(`Skipped ${cases.length - offline.length} seller cases requiring PostGIS`);
  return scoreCases(offline, rules);
}

export function printScore(scored: Scored[], options: { list?: boolean } = {}) {
  const count = (rows: Scored[]) => Object.fromEntries(OUTCOMES.map((o) => [o, rows.filter((r) => r.outcome === o).length]));
  const places = [...new Set(scored.map((s) => s.case.place))].sort();
  const row = (label: string, rows: Scored[]) => {
    const n = count(rows);
    return `${label.padEnd(6)} ${String(rows.length).padStart(5)} ${OUTCOMES.map((o) => String(n[o]).padStart(o.length + 2)).join("")}`;
  };
  console.log(`${"place".padEnd(6)} ${"cases".padStart(5)} ${OUTCOMES.map((o) => `  ${o}`).join("")}`);
  for (const p of places) console.log(row(p, scored.filter((s) => s.case.place === p)));
  console.log(row("all", scored));
  const missing = new Map<string, number>();
  for (const s of scored) for (const a of givenFacts(s.case).unsupported) missing.set(a, (missing.get(a) ?? 0) + 1);
  if (missing.size)
    console.log(`attributes the API doesn't take yet: ${[...missing].sort((a, b) => b[1] - a[1]).map(([a, n]) => `${a} ${n}`).join(", ")}`);
  const refused = new Map<string, number>();
  for (const s of scored) for (const a of givenFacts(s.case).rejected) refused.set(a, (refused.get(a) ?? 0) + 1);
  if (refused.size)
    console.log(`attribute values the API doesn't take (not sent): ${[...refused].sort((a, b) => b[1] - a[1]).map(([a, n]) => `${a} ${n}`).join(", ")}`);
  for (const s of scored)
    if (s.outcome === "wrong" || s.outcome === "kind" || options.list)
      console.log(`  ${s.outcome.padEnd(14)} ${s.case.id.padEnd(7)} ${s.case.code.padEnd(27)} ${s.case.date}  expected ${JSON.stringify(s.case.expected)}, got ${s.got}`);
}
