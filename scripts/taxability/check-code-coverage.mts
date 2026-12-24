// Coverage of the public codes: for every public code and every place the API
// covers, what the engine answers for a plain request (no facts, today) at the
// state level and for a generic local part, and whether that answer rests on
// research of that product there.
//
//   DATABASE_URL=... npx tsx scripts/taxability/check-code-coverage.mts [RULES_DIR]
//       [--report] [--date YYYY-MM-DD] [--out DIR] [--population FILE] [--cases DIR]
//
// RULES_DIR defaults to the configured rules folder (src/paths.ts). The rate
// database supplies each place's real parts: its state part, every local part
// with a general rate on the day (tax_definitions, tax_rates), each with its
// class rates and cases, and the reviewed scope restrictions. Provinces use
// provinceParts; a statewide state its one part.
//
// A pair (place, code) is, at each level:
//   settled         a rule filed for the code (or every kind of it) settles it
//   conditional     a rule filed for it asks for a fact or a narrower code
//   inherited       answered by a broader code's rule (including a residual
//                   .other), or a split sibling's:
//                   nobody filed a rule for this product here
//   not_researched  the engine refuses (no rule, or a class rate missing)
// Separate taxes are counted apart (all taxes outside for the general answer;
// then each applicable tax inside). A code passes only when all local parts,
// own-base cities and applicable separate taxes also have reviewed coverage.
//
// --population: the Census subcounty estimates CSV (sub-est2024.csv), used
// to weigh home-rule places. --cases: the dev city cases (never a held-out
// folder). Writes JSON and markdown to OUT (default
// <research>/coverage). Exits 1 when a public code has a pair not researched
// or inherited, unless --report.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { requireDevPath } from "../tuning/city-inputs.mjs";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { client, db } from "../../src/db/client.js";
import { caseWordsOf, compiledOf, fileRules, parentOf, PUBLIC_CODES, subcodesOf, taxabilityOf, TAX_CODES, type TaxCode } from "../../src/taxability/index.js";
import { SPLIT_FROM } from "../../src/taxability/codes.js";
import { broadScopes } from "../../src/taxability/scopes.js";
import { parseTaxKey, readTaxFiles, ruleOn, type Rule, type RuleSet } from "../../src/taxability/rules/index.js";
import { SELF_COLLECTED } from "../../src/taxability/self-collected.js";
import { ADDRESS_RATE_STATES } from "../../src/rates/index.js";
import { STATEWIDE_STATES } from "../../src/rates/statewide.js";
import { isProvince, provinceParts } from "../../src/rates/canada.js";
import { conditionCoverage } from "../tuning/condition-coverage.mjs";
import { STATE_REPORTING } from "../../src/rates/reporting.js";
import type { RatePart } from "../../src/rates/types.js";
import { STATE_FIPS } from "../../src/coverage.js";
import { copiesByUrl, sourcesRoot } from "../../src/ingest/archive.js";
import { pageText, quoteOnPage } from "../../src/taxability/fetch.js";
import { researchDir, rulesDir } from "../../src/paths.js";

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const valued = new Set(["--date", "--out", "--population", "--cases"]);
const positional = args.filter((a, i) => !a.startsWith("--") && !valued.has(args[i - 1] ?? ""));
const dir = path.resolve(positional[0] ?? rulesDir());
const date = opt("--date") ?? new Date().toISOString().slice(0, 10);
const out = path.resolve(opt("--out") ?? path.join(researchDir(), "analysis/coverage"));
const report = args.includes("--report");
const casesDir = path.resolve(opt("--cases") ?? path.join(researchDir(), "benchmarks/suites/city-eval", "cases-dev-relabel"));
const populationFile = opt("--population") ?? path.join(out, "inputs", "sub-est2024.csv");
// The held-out sets are the test: never read here.
requireDevPath(casesDir);
const caseFiles = existsSync(casesDir) ? readdirSync(casesDir).filter(f => f.endsWith(".jsonl")).map(f => path.join(casesDir, f)) : [];
for (const file of caseFiles) requireDevPath(file);
if (opt("--cases") && !caseFiles.length) throw new Error(`No development JSONL files in ${casesDir}`);

const rules: RuleSet = fileRules(dir);
const rows = <T,>(q: ReturnType<typeof sql>) => db.execute(q).then((r) => r as unknown as T[]);

// The reviewed scope restrictions, as loadRules keeps them: only the lists
// that differ from the broad scopes.
const scopes = new Map<string, string[]>();
try {
  for (const r of await rows<{ state: string; type: string; code: string; scopes: string[] }>(sql`select state, type, code, scopes from tax_definitions where kind in ('general','combined')`))
    if (r.scopes.length && r.scopes.length !== broadScopes(r.state, `${r.type}:${r.code}`, r.type === "45").length) scopes.set(`${r.state}:${r.type}:${r.code}`, r.scopes);
} catch (error) {
  throw new Error(`The rate database (DATABASE_URL) has no tax_definitions on the current schema: ${(error as Error).message}`);
}
rules.scopes = scopes;
const compiled = compiledOf(rules);
const archive = copiesByUrl();
const isArchived = (url: string) => archive.has(url);

// ---------------------------------------------------------------- parts
type Part = RatePart & { name?: string | null; ids?: Record<string, string> };
const partRows = await rows<{ state: string; type: string; code: string; name: string | null; ids: Record<string, string>; rate: string | null }>(sql`
  select d.state, d.type, d.code, d.name, d.ids,
    (select r.rate from tax_rates r where r.state = d.state and r.type = d.type and r.code = d.code and r.class = 'general'
       and r.starts_on <= ${date} and r.ends_on >= ${date} order by r.starts_on desc limit 1) as rate
  from tax_definitions d where d.kind in ('general','combined')`);
const classRows = await rows<{ state: string; type: string; code: string; class: string; rate: string; when: string }>(sql`
  select state, type, code, class, rate, applies_when as when from tax_rates
  where class not in ('general','sst_food_drug','additional') and starts_on <= ${date} and ends_on >= ${date}`);
const classes = new Map<string, Pick<RatePart, "classRates" | "classCases">>();
for (const r of classRows) {
  const key = `${r.state}|${r.type}:${r.code}`;
  const c = classes.get(key) ?? classes.set(key, {}).get(key)!;
  const k = r.class as keyof NonNullable<RatePart["classRates"]>;
  if (r.when) ((c.classCases ??= {})[k] ??= []).push({ when: r.when, rate: Number(r.rate) });
  else (c.classRates ??= {})[k] = Number(r.rate);
}
const statePartRow = new Map<string, (typeof partRows)[number]>();
const localParts = new Map<string, Part[]>();
for (const r of partRows) {
  if (r.type === "45") statePartRow.set(r.state, r);
  else if (r.rate !== null) {
    const code = `${r.type}:${r.code}`;
    const list = localParts.get(r.state) ?? localParts.set(r.state, []).get(r.state)!;
    list.push({ kind: "city", code, rate: Number(r.rate), name: r.name, ids: r.ids, ...classes.get(`${r.state}|${code}`) });
  }
}
function stateParts(place: string): Part[] {
  if (isProvince(place)) return provinceParts(place, date);
  const row = statePartRow.get(place);
  const code = row ? `45:${row.code}` : place;
  return [{ kind: "state", code, rate: row?.rate ? Number(row.rate) : 0, ...classes.get(`${place}|${code}`) }];
}

// ---------------------------------------------------------- one answer
type Category = "settled" | "conditional" | "inherited" | "not_researched";
interface Provenance { kind: "own" | "kinds" | "residual" | "inherited" | "split"; key: string; from?: TaxCode[] }
interface PartAnswer {
  category: Category;
  treatment: string;
  /** For conditional: a narrower code (product), a fact, or the class rate's cases. */
  on?: "product" | "facts" | "rate_cases";
  why?: "no_rule" | "no_class_rate";
  provenance?: Provenance;
  citations?: number;
  archived?: number;
  /** The rule (key and code) the answer rests on. */
  rule?: string;
  /** Research or evidence still needed even when the engine has a question. */
  coverageGaps?: string[];
}

const NARROWER = new Map((Object.keys(TAX_CODES) as TaxCode[]).map((c) => [c, (Object.keys(TAX_CODES) as TaxCode[]).filter((n) => n.startsWith(`${c}.`))]));

/** Direct research of this code, or direct research of every narrower kind.
 * A broader rule cannot establish that a narrower code was checked. */
function filedForCode(keys: string[], code: TaxCode): boolean {
  if (keys.some((key) => ruleOn(rules, key, code, date))) return true;
  const children = subcodesOf(code);
  return children.length > 0 && children.every((child) => filedForCode(keys, child));
}

function researchGaps(rule: Rule): string[] {
  const gaps: string[] = [];
  if (!rule.citations.length || rule.citations.some((c) => !isArchived(c.url))) gaps.push("unarchived_citation");
  if (/^No special treatment found:/i.test(rule.summary) && (new Set(rule.citations.map((c) => c.url)).size < 3 || !rule.citations.some((c) => c.quote))) gaps.push("incomplete_search");
  if (rule.conditions.some((c) => ["research", "jurisdiction"].includes((c.resolve ?? caseWordsOf(c)?.inner?.resolve)?.kind ?? ""))) gaps.push("unresolved_condition");
  return gaps;
}

/** Whose research the answer is: the code's own rule under the deciding key,
 *  its kinds', a broad code's (residual or inherited) or split siblings'. */
function provenanceOf(state: string, part: Part, code: TaxCode, rule: Rule | { tax: string }): Provenance {
  const chain = compiled.chainOf(state, part);
  const lineage = [code, ...NARROWER.get(code)!];
  const ancestors: TaxCode[] = [];
  for (let c = parentOf(code); c; c = parentOf(c)) ancestors.push(c);
  const any = (k: string, codes: TaxCode[]) => codes.some((c) => ruleOn(rules, k, c, date));
  const key = chain.includes(rule.tax) ? rule.tax : chain.find((k) => any(k, [...lineage, ...ancestors])) ?? rule.tax;
  if (ruleOn(rules, key, code, date)) return { kind: "own", key };
  if (filedForCode([key], code)) return { kind: "kinds", key };
  const split = SPLIT_FROM[code];
  if (split?.length && chain.every((k) => !any(k, lineage))) return { kind: "split", key, from: [...split] };
  const parent = ancestors.find((c) => ruleOn(rules, key, c, date));
  if (parent) return code === `${parent}.other` ? { kind: "residual", key, from: [parent] } : { kind: "inherited", key, from: [parent] };
  return filedForCode(chain, code) ? { kind: "kinds", key } : { kind: "inherited", key, from: [...subcodesOf(code)] };
}

function answer(state: string, part: Part, code: TaxCode, outside: Map<string, "outside" | "inside">): PartAnswer {
  if (code === "nontaxable") return { category: "settled", treatment: "not_a_sale" };
  const t = taxabilityOf({ state, parts: [part] }, code, date, rules, outside);
  const g = t.taxes.find((x) => x.parts.includes(part.code))!;
  if (g.treatment === "not_researched")
    return { category: "not_researched", treatment: "not_researched", why: compiled.ruleFor(state, part, code, date) ? "no_class_rate" : "no_rule" };
  const resolved = g.rule!;
  const provenance = provenanceOf(state, part, code, { tax: g.tax });
  const cites = resolved.citations ?? [];
  const filed = compiled.ruleFor(state, part, code, date);
  const gaps = filed ? researchGaps(filed) : [];
  const base: PartAnswer = {
    category: "settled",
    treatment: g.treatment,
    provenance,
    citations: cites.length,
    archived: cites.filter((c) => isArchived(c.url)).length,
    rule: `${provenance.key}|${provenance.kind === "own" ? code : provenance.from?.join("+") ?? code}`,
    ...(gaps.length ? { coverageGaps: gaps } : {}),
  };
  if (g.treatment === "conditional")
    Object.assign(base, { category: "conditional", on: resolved.conditions.some((k) => caseWordsOf(k)) ? "product" : part.classCases && resolved.conditions.every((k) => !k.resolve) && !resolved.rateClass ? "rate_cases" : "facts" });
  if (["inherited", "split", "residual"].includes(provenance.kind)) base.category = "inherited";
  return base;
}

const complete = (a: PartAnswer) => a.category !== "inherited" && a.category !== "not_researched" && !a.coverageGaps?.length;

const RANK: Record<Category, number> = { settled: 0, conditional: 1, inherited: 2, not_researched: 3 };
const worst = (list: PartAnswer[]): PartAnswer => list.reduce((a, b) => (RANK[b.category] > RANK[a.category] || (a.category === b.category && complete(a) && !complete(b)) ? b : a));

// ------------------------------------------------------------- the matrix
const PLACES = ADDRESS_RATE_STATES;
const CODES = PUBLIC_CODES.filter((c) => c !== "nontaxable");

// A statute or a complete official opt-in register can determine the base
// throughout a state, even where jurisdictions otherwise set their own base.
// The assertion must name the precise product, period and archived evidence.
// It cannot substitute for a completed, directly researched rule on the part.
const baseResearchFile = path.join(dir, "local-base-research.json");
const baseResearchSchema = z.array(z.object({
  state: z.string().refine((s) => PLACES.includes(s) && !isProvince(s)),
  codes: z.array(z.enum(CODES)).min(1),
  partTypes: z.array(z.string().regex(/^[A-Za-z0-9._-]+$/)).min(1).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  basis: z.string().min(20),
  citations: z.array(z.object({ title: z.string().min(2), url: z.string().url(), quote: z.string().min(1) }).strict()).min(1),
}).strict().refine((r) => !r.to || r.from <= r.to, "Invalid effective period"));
const baseResearch = existsSync(baseResearchFile) ? baseResearchSchema.parse(JSON.parse(readFileSync(baseResearchFile, "utf8"))) : [];
const baseResearchUrls = new Map<string, { partTypes?: string[]; urls: Set<string> }[]>();
const baseResearchTexts = new Map<string, string | null>();
for (const row of baseResearch) {
  if (row.from > date || (row.to && row.to < date)) continue;
  for (const citation of row.citations) {
    const copies = archive.get(citation.url) ?? [];
    if (!copies.some((copy) => {
      if (!baseResearchTexts.has(copy.file)) baseResearchTexts.set(copy.file, pageText(readFileSync(path.join(sourcesRoot(), copy.file)), { layout: true }));
      const content = baseResearchTexts.get(copy.file);
      return content !== null && content !== undefined && quoteOnPage(content, citation.quote);
    })) throw new Error(`Local base research ${row.state}: unverified quote at ${citation.url}`);
  }
  for (const code of row.codes) {
    const key = `${row.state}|${code}`;
    const entries = baseResearchUrls.get(key) ?? [];
    if (entries.some((entry) => !entry.partTypes || !row.partTypes || entry.partTypes.some((type) => row.partTypes!.includes(type))))
      throw new Error(`Overlapping local base research for ${key} on ${date}`);
    entries.push({ partTypes: row.partTypes, urls: new Set(row.citations.map((c) => c.url)) });
    baseResearchUrls.set(key, entries);
  }
}
interface Pair {
  place: string;
  code: TaxCode;
  category: Category;
  state: PartAnswer;
  /** The generic local part (the profile most local parts share); null where the place has no local parts. */
  local: PartAnswer | null;
  /** Every local part, by category. */
  localParts?: Record<Category, number>;
  localIncomplete?: number;
}
const pairs: Pair[] = [];
interface Profile { signature: string; parts: Part[]; ownKey: boolean; selfCollected: boolean }
const profilesOf = new Map<string, Profile[]>();
const localProfileGaps = new Map<string, { parts: string[]; codes: { code: TaxCode; answer: PartAnswer }[] }[]>();
const separateOf = (state: string) => [...(rules.separate ?? [])].filter(([k]) => k.startsWith(`${state}:`));

for (const place of PLACES) {
  const outside = new Map(separateOf(place).map(([k]) => [k, "outside" as const]));
  const sparts = stateParts(place);
  const locals = isProvince(place) || STATEWIDE_STATES.includes(place) && !localParts.has(place) ? [] : localParts.get(place) ?? [];
  // Local parts with the same chain and class rates answer alike: one profile.
  const groups = new Map<string, Profile>();
  for (const p of locals) {
    const chain = compiled.chainOf(place, p);
    const signature = `${chain.join(">")}|${Object.keys(p.classRates ?? {}).sort()}|${Object.keys(p.classCases ?? {}).sort()}`;
    const g = groups.get(signature) ?? groups.set(signature, { signature, parts: [], ownKey: chain.includes(`${place}:local:${p.code}`), selfCollected: Object.hasOwn(SELF_COLLECTED[place]?.parts ?? {}, p.code) }).get(signature)!;
    g.parts.push(p);
  }
  const profiles = [...groups.values()].sort((a, b) => b.parts.length - a.parts.length);
  profilesOf.set(place, profiles);
  const profileGaps = profiles.map((p) => ({ parts: p.parts.map((part) => part.code), codes: [] as { code: TaxCode; answer: PartAnswer }[] }));
  localProfileGaps.set(place, profileGaps);
  const generic = profiles.find((p) => !p.ownKey && !p.selfCollected) ?? profiles[0];
  for (const code of CODES) {
    const state = worst(sparts.map((p) => answer(place, p, code, outside)));
    let local: PartAnswer | null = null;
    let tally: Record<Category, number> | undefined;
    let localIncomplete = 0;
    if (generic) {
      tally = { settled: 0, conditional: 0, inherited: 0, not_researched: 0 };
      for (const [i, prof] of profiles.entries()) {
        const a = answer(place, prof.parts[0], code, outside);
        if (prof === generic) local = a;
        tally[a.category] += prof.parts.length;
        if (!complete(a)) {
          localIncomplete += prof.parts.length;
          profileGaps[i].codes.push({ code, answer: a });
        }
      }
    }
    const category = local ? worst([state, local]).category : state.category;
    pairs.push({ place, code, category, state, local, ...(tally ? { localParts: tally, localIncomplete } : {}) });
  }
}

// ---------------------------------------------------------------- tallies
const count = (list: Pair[], cat: Category) => list.filter((p) => p.category === cat).length;
const tally = (list: Pair[]) => ({ pairs: list.length, settled: count(list, "settled"), conditional: count(list, "conditional"), inherited: count(list, "inherited"), not_researched: count(list, "not_researched") });
const byCode = CODES.map((code) => {
  const list = pairs.filter((p) => p.code === code);
  const failing = list.filter((p) => !complete(p.state) || (p.localIncomplete ?? 0) > 0);
  return { code, ...tally(list), passes: failing.length === 0, failingPlaces: failing.map((p) => `${p.place}${p.category === "inherited" ? "~" : ""}`),
    localPartsIncomplete: list.reduce((n, p) => n + (p.localIncomplete ?? 0), 0), homeRulePairsIncomplete: 0, separatePairsIncomplete: 0 };
});
const byPlace = PLACES.map((place) => {
  const list = pairs.filter((p) => p.place === place);
  return { place, ...tally(list), localParts: localParts.get(place)?.length ?? 0, profiles: profilesOf.get(place)?.length ?? 0 };
});
const summary = { date, rulesDir: dir, places: PLACES.length, codes: CODES.length, ...tally(pairs), codesPassing: [] as TaxCode[] };

// ----------------------------------------------------- what backs each answer
const inForce = (r: Rule) => r.from <= date && (!r.to || date <= r.to);
const filed = [...rules.values()].flat().filter(inForce);
const uncitedTaxable = filed.filter((r) => r.treatment === "taxable" && !r.citations.length);
const unarchivedTaxable = filed.filter((r) => r.treatment === "taxable" && r.citations.length && !r.citations.some((c) => isArchived(c.url)));
const researched = pairs.flatMap((p) => [p.state, ...(p.local ? [p.local] : [])].filter((a) => a.category !== "not_researched" && a.treatment !== "not_a_sale").map((a) => ({ p, a })));
const hazards: Record<string, Record<string, string[]>> = {};
for (const p of pairs)
  for (const [level, a] of [["state", p.state], ["local", p.local]] as const)
    if (a?.category === "inherited") {
      const parent = a.provenance!.from!.join("+");
      ((hazards[parent] ??= {})[p.code] ??= []).push(level === "state" ? p.place : `${p.place}:local`);
    }
// A taxable rule whose quote the same key also cites for many other codes
// rests on the general imposition, not on a reading of that product: the
// "no special treatment" finding, recorded or not.
const quoteUse = new Map<string, number>();
for (const r of filed) for (const c of r.citations) if (c.quote) quoteUse.set(`${r.tax}|${c.quote}`, (quoteUse.get(`${r.tax}|${c.quote}`) ?? 0) + 1);
const generalImposition = filed.filter((r) => r.treatment === "taxable" && r.citations.length && r.citations.every((c) => !c.quote || (quoteUse.get(`${r.tax}|${c.quote}`) ?? 0) >= 5));
const backing = {
  date,
  rulesInForce: filed.length,
  answers: researched.length,
  answersWithNoCitation: researched.filter(({ a }) => !a.citations).length,
  answersWithNoArchivedCitation: researched.filter(({ a }) => !a.archived).length,
  settledTaxableAnswersWithNoCitation: researched.filter(({ a }) => a.treatment === "taxable" && !a.citations).length,
  taxableRules: filed.filter((r) => r.treatment === "taxable").length,
  taxableRulesCitingOnlyAGeneralQuote: generalImposition.length,
  taxableRulesCitingOnlyAGeneralQuoteByCode: Object.entries(generalImposition.reduce<Record<string, number>>((m, r) => ((m[r.code] = (m[r.code] ?? 0) + 1), m), {})).sort((a, b) => b[1] - a[1]),
  uncitedTaxableRules: uncitedTaxable.map((r) => ({ tax: r.tax, code: r.code, from: r.from, summary: r.summary })),
  taxableRulesWithNoArchivedCitation: unarchivedTaxable.map((r) => ({ tax: r.tax, code: r.code, urls: r.citations.map((c) => c.url) })),
  inheritedByParent: hazards,
};

// ------------------------------------------------------------ separate taxes
// Use the same dated shape keys as the request-time seller-area lookup.
const areaBindings = readTaxFiles(dir).areas;
const shapeKey = (state: string, kind: string, region: string) => JSON.stringify([state, kind, region]);
const wantedShapes = new Map<string, { state: string; kind: string; region: string }>();
for (const a of areaBindings) for (const region of a.ids)
  wantedShapes.set(shapeKey(a.state, a.kind, region), { state: a.state, kind: a.kind, region });
const missingShapes = new Set((await rows<{ state: string; kind: string; region: string }>(sql`
  select w.state, w.kind, w.region
  from jsonb_to_recordset(${JSON.stringify([...wantedShapes.values()])}::jsonb) as w(state text, kind text, region text)
  where not exists (select 1 from geo_areas g
    where (g.state, g.kind, g.region) = (w.state, w.kind, w.region)
      and ${date}::date between g.starts_on and g.ends_on and g.region not like 'held:%')
`)).map(g => shapeKey(g.state, g.kind, g.region)));
const missingAreas = new Map<string, { kind: string; region: string; excluded: boolean }[]>();
for (const a of areaBindings) for (const region of a.ids) {
  if (!missingShapes.has(shapeKey(a.state, a.kind, region))) continue;
  for (const tax of a.taxes) {
    const list = missingAreas.get(tax) ?? [];
    list.push({ kind: a.kind, region, excluded: a.excluded === true });
    missingAreas.set(tax, list);
  }
}
const separateReport: Array<{ state: string; code: TaxCode; tax: string; reason: "no_rate" | "no_rule"; confirmedRefusal: boolean }> = [];
const incompleteSeparate: Array<{ state: string; code: TaxCode; tax: string; reasons: string[] }> = [];
const noSchedule = [...(rules.separate ?? [])].filter(([, t]) => !t.rates.some((r) => r.from <= date && date <= r.to)).map(([k]) => k);
const pricedInRule = new Set<string>();
const exemptRules = new Set<string>();
const otherRules = new Set<string>();
for (const place of PLACES) {
  const sep = separateOf(place);
  if (!sep.length) continue;
  const sparts = stateParts(place);
  const inside = new Map(sep.map(([k]) => [k, "inside" as const]));
  for (const code of CODES) {
    for (const { tax, rule } of compiled.additionalFor(place, sparts, code, date, inside)) {
      const t = rules.separate!.get(tax)!;
      if (rule) {
        if ([rule, ...rule.conditions].some((r) => r.treatment === "special_rate" && r.rate !== undefined)) pricedInRule.add(tax);
        if ([rule, ...rule.conditions].every((r) => r.treatment === "exempt" || r.treatment === "zero_rated"))
          exemptRules.add(tax);
        else
          otherRules.add(tax);
        const reasons = researchGaps(rule);
        if (!filedForCode([tax, ...t.scopes], code)) reasons.push("inherited");
        if (missingAreas.has(tax)) reasons.push("missing_area");
        if (reasons.length) incompleteSeparate.push({ state: place, code, tax, reasons });
        continue;
      }
      const reason = t.rates.some((r) => r.from <= date && date <= r.to) ? "no_rule" : "no_rate";
      // That tax alone inside: the sale must be refused, never the general rate.
      const only = new Map(sep.map(([k]) => [k, k === tax ? ("inside" as const) : ("outside" as const)]));
      const confirmedRefusal = taxabilityOf({ state: place, parts: sparts }, code, date, rules, only).treatment === "not_researched";
      separateReport.push({ state: place, code, tax, reason, confirmedRefusal });
      incompleteSeparate.push({ state: place, code, tax, reasons: missingAreas.has(tax) ? [reason, "missing_area"] : [reason] });
    }
  }
}
const missingRate = new Set(separateReport.filter((r) => r.reason === "no_rate").map((r) => r.tax));
// A dated exemption for every applicable code can establish that a
// separate levy does not reach a mapped area. It needs no positive schedule.
const noCharge = noSchedule.filter((tax) => exemptRules.has(tax) && !otherRules.has(tax) && !missingRate.has(tax));
const noChargeSet = new Set(noCharge);
const unpricedTaxes = noSchedule.filter((tax) => !noChargeSet.has(tax) && (!pricedInRule.has(tax) || missingRate.has(tax)));
const separate = {
  date,
  taxes: rules.separate?.size ?? 0,
  unpriced: unpricedTaxes.length,
  noSchedule: noSchedule.length,
  ratesInRules: noSchedule.length - unpricedTaxes.length - noCharge.length,
  noCharge: noCharge.length,
  unpricedByState: Object.fromEntries([...new Set(unpricedTaxes.map((k) => k.slice(0, 2)))].sort().map((s) => [s, unpricedTaxes.filter((k) => k.startsWith(s)).length])),
  unpricedReachingAPublicCode: new Set(separateReport.filter((r) => r.reason === "no_rate").map((r) => r.tax)).size,
  pairsRefused: separateReport.length,
  pairsRefusedForNoRate: separateReport.filter((r) => r.reason === "no_rate").length,
  refusalsConfirmed: separateReport.filter((r) => r.confirmedRefusal).length,
  violations: separateReport.filter((r) => !r.confirmedRefusal),
  missingAreaTaxes: missingAreas.size,
  missingAreas: Object.fromEntries(missingAreas),
  incompletePairs: incompleteSeparate.length,
  incomplete: incompleteSeparate,
  byStateAndCode: Object.entries(separateReport.reduce<Record<string, number>>((m, r) => ((m[`${r.state} ${r.code}`] = (m[`${r.state} ${r.code}`] ?? 0) + 1), m), {})).sort((a, b) => b[1] - a[1]),
};

// --------------------------------------------------------------- dev cases
interface DevCase { given?: Record<string, Record<string, unknown>>; sources?: { url?: string; quote?: string }[]; state: string; code: string; regions: Array<{ geoid: string; name: string }>; expected: { state?: string; stateRate?: number; local?: string; places?: Array<{ geoid: string; treatment: string; rate?: number }>; levies?: Array<{ geoid: string; levy: string; rate?: number }> } }
const devCases = caseFiles.flatMap(file => readFileSync(file, "utf8").split("\n").filter(Boolean).map(line => {
  const c = JSON.parse(line) as DevCase & { split?: string };
  if (c.split && c.split !== "dev") throw new Error(`Non-development case in ${file}`);
  return c;
}));
/** The state's own answer in a case: its general rate, or an override (exempt, a rate of its own, a state levy). */
const stateOverride = (c: DevCase) => c.expected.state === "not_taxed" || c.expected.stateRate !== undefined || (c.expected.levies ?? []).some((l) => l.geoid.startsWith("state:"));
const examplesByPair = new Map<string, DevCase[]>();
const evalByPair = new Map<string, { cases: number; general: number; override: number }>();
const evalByCity = new Map<string, { cases: number; general: number; override: number }>();
for (const c of devCases) {
  if (c.expected.state !== undefined) {
    const key = [c.state, c.code].join("|");
    if (!examplesByPair.has(key)) examplesByPair.set(key, []);
    examplesByPair.get(key)!.push(c);
    const e = evalByPair.get(`${c.state}|${c.code}`) ?? evalByPair.set(`${c.state}|${c.code}`, { cases: 0, general: 0, override: 0 }).get(`${c.state}|${c.code}`)!;
    e.cases++;
    e[stateOverride(c) ? "override" : "general"]++;
  }
  for (const r of c.regions) {
    const place = c.expected.places?.find((p) => p.geoid === r.geoid);
    const levy = (c.expected.levies ?? []).some((l) => l.geoid === r.geoid);
    const e = evalByCity.get(`${r.geoid}|${c.code}`) ?? evalByCity.set(`${r.geoid}|${c.code}`, { cases: 0, general: 0, override: 0 }).get(`${r.geoid}|${c.code}`)!;
    e.cases++;
    // A local override: the place treats it otherwise than the state, or levies on it.
    const differs = levy || (place && c.expected.state !== undefined && place.treatment !== (c.expected.state === "taxed" ? "taxed" : "not_taxed")) || (c.expected.local !== undefined && c.expected.state !== undefined && c.expected.local !== c.expected.state);
    e[differs ? "override" : "general"]++;
  }
}
const evaluation = {
  casesDir,
  cases: devCases.length,
  pairs: pairs.map((p) => ({ place: p.place, code: p.code, category: p.category, ...(evalByPair.get(`${p.place}|${p.code}`) ?? { cases: 0, general: 0, override: 0 }) })),
};
const researchedNoCase = evaluation.pairs.filter((p) => (p.category === "settled" || p.category === "conditional") && !p.cases);
const caseNoResearch = evaluation.pairs.filter((p) => (p.category === "inherited" || p.category === "not_researched") && p.cases);

// ------------------------------------------------------- home rule, by data
const population = new Map<string, { name: string; pop: number }>();
const byName = new Map<string, string>();
const norm = (s: string) => s.toLowerCase().replace(/\(.*?\)/g, " ").replace(/[^a-z ]+/g, " ").replace(/\b(city and county|city and borough|city|town|village|borough|parish|county|municipality|census area|of|and|inside|within)\b/g, " ").replace(/\s+/g, " ").trim();
if (existsSync(populationFile)) {
  for (const line of readFileSync(populationFile, "latin1").split("\n").slice(1)) {
    const f = line.split(",");
    if (f.length < 16) continue;
    const [sumlev, st, county, placeFips] = f;
    const pop = Number(f.at(-1));
    const geoid = sumlev === "162" ? `place:${st}${placeFips}` : sumlev === "050" ? `county:${st}${county}` : null;
    if (!geoid) continue;
    population.set(geoid, { name: f[8], pop });
    const key = `${st}|${norm(f[8])}`;
    if (!byName.has(key) || sumlev === "162") byName.set(key, geoid);
  }
}
for (const c of devCases) for (const r of c.regions) if (!byName.has(`${r.geoid.split(":")[1].slice(0, 2)}|${norm(r.name)}`)) byName.set(`${r.geoid.split(":")[1].slice(0, 2)}|${norm(r.name)}`, r.geoid);
function geoidOf(state: string, p: Part): string | null {
  const fips = STATE_FIPS[state];
  if (!fips) return null;
  const [type, code] = p.code.split(":");
  if (/^01/.test(type) && /^\d{5}$/.test(code)) return `place:${fips}${code}`;
  const name = Object.hasOwn(SELF_COLLECTED[state]?.parts ?? {}, p.code) ? SELF_COLLECTED[state]!.parts[p.code] : p.name ?? "";
  return byName.get(`${fips}|${norm(name)}`) ?? null;
}
const CODE_HOSTS = /amlegal|municode|ecode360|codepublishing|generalcode|codelibrary|sterlingcodifiers|qcode|ordlink/i;
const archiveUrls = [...archive.keys()];
function archivedPages(name: string): string[] {
  const words = norm(name).split(" ").filter((w) => w.length > 2);
  if (!words.length) return [];
  const slug = words.join("");
  const dashed = words.join("-");
  return archiveUrls.filter((u) => {
    const l = u.toLowerCase();
    return (CODE_HOSTS.test(l) && (l.includes(dashed) || l.includes(slug) || l.includes(words.join("_")))) || new URL(u).hostname.replace(/^www\./, "").split(".")[0].includes(slug);
  }).slice(0, 5);
}

const collectsOwn = /collects? (their|its) own|each municipality|with each|with the (city|locality|municipality)/i;
const levyOnly = /hospitality|lodging|accommodation|meals/i;
const homeRule = PLACES.filter((p) => !isProvince(p)).map((state) => {
  const locals = localParts.get(state) ?? [];
  const self = Object.keys(SELF_COLLECTED[state]?.parts ?? {});
  const adminKey = locals.flatMap((p) => Object.keys(p.ids ?? {})).find((k) => /administ/i.test(k));
  const adminLocal = adminKey ? locals.filter((p) => !/state/i.test(p.ids?.[adminKey] ?? "")) : [];
  const notes = (STATE_REPORTING[state]?.notes ?? []).filter((n) => collectsOwn.test(n));
  const generalNote = notes.some((n) => !levyOnly.test(n));
  const statePairs = pairs.filter((p) => p.place === state);
  const genericLocalNotResearched = statePairs.filter((p) => p.local?.category === "not_researched").length;
  const partKeys = new Set([...rules.keys()].map((k) => k.slice(0, k.indexOf("|"))).filter((k) => parseTaxKey(k)?.scope === "part" && k.startsWith(`${state}:`)));
  const reasons: string[] = [];
  if (self.length) reasons.push(`${self.length} self-collected parts (src/taxability/self-collected.ts)`);
  if (adminLocal.length) reasons.push(`${adminLocal.length} local parts whose rate data marks them administered other than by the state (${adminKey})`);
  if (generalNote) reasons.push(`reporting note: ${notes.join(" ")}`);
  if (locals.length && genericLocalNotResearched > CODES.length / 2) reasons.push(`generic local part not researched for ${genericLocalNotResearched} of ${CODES.length} codes (no state rule reaches local parts)`);
  const ownBase = reasons.length > 0;
  // The jurisdictions that set their own base: the parts the data marks
  // locally collected, else every local part of the state.
  const cityParts = !ownBase ? [] : self.length ? locals.filter((p) => self.includes(p.code)) : adminLocal.length ? adminLocal : locals;
  const cities = cityParts.map((p) => {
    const chain = compiled.chainOf(state, p);
    const own = `${state}:local:${p.code}`;
    const name = self.includes(p.code) ? SELF_COLLECTED[state]!.parts[p.code] : p.name ?? p.code;
    const geoid = geoidOf(state, p);
    const answers = CODES.map((c) => answer(state, p, c, new Map(separateOf(state).map(([k]) => [k, "outside" as const]))));
    const ownCodes = CODES.filter((c, i) => chain.includes(own) && filedForCode([own], c) && answers[i].provenance?.key === own && complete(answers[i]));
    const mandatedBaseCodes = CODES.filter((c, i) => {
      const urls = baseResearchUrls.get(`${state}|${c}`)?.find((entry) => !entry.partTypes || entry.partTypes.includes(p.code.split(":")[0]))?.urls;
      if (!urls || ownCodes.includes(c) || !complete(answers[i])) return false;
      const rule = compiled.ruleFor(state, p, c, date);
      return !!rule && rule.code === c && rule.citations.some((citation) => urls.has(citation.url));
    });
    const coveredCodes = [...ownCodes, ...mandatedBaseCodes];
    const dev = geoid ? CODES.reduce((n, c) => n + (evalByCity.get(`${geoid}|${c}`)?.cases ?? 0), 0) : 0;
    // Per code: the dev cases there and what they expect, beside whether the
    // city has a rule of its own and what the engine answers.
    const byCode = Object.fromEntries(CODES.map((c, i) => {
      const e = geoid ? evalByCity.get(`${geoid}|${c}`) : undefined;
      return [c, { ownRule: ownCodes.includes(c), mandatedBase: mandatedBaseCodes.includes(c), engine: answers[i].category, ...(e ? e : {}) }];
    }));
    return {
      part: p.code, name, geoid, population: geoid ? population.get(geoid)?.pop ?? null : null,
      byCode,
      devCases: dev,
      archived: archivedPages(name),
      ownRuleCodes: ownCodes,
      mandatedBaseCodes,
      coveredCodes,
      answeredByStateRules: answers.filter((a, i) => !ownCodes.includes(CODES[i]) && a.category !== "not_researched").length,
      notResearched: answers.filter((a) => a.category === "not_researched").length,
    };
  }).sort((a, b) => b.devCases - a.devCases || (b.population ?? 0) - (a.population ?? 0));
  return {
    state,
    base: ownBase ? "own_base" : partKeys.size ? "state_base_with_local_rules" : "state_base",
    reasons,
    levyNotes: notes.filter((n) => levyOnly.test(n)),
    localParts: locals.length,
    partRuleKeys: partKeys.size,
    cities,
  };
});
const homeRuleSummary = homeRule.filter((h) => h.base === "own_base").map((h) => ({
  state: h.state, cities: h.cities.length,
  placePopulation: h.cities.reduce((n, c) => n + (c.geoid?.startsWith("place:") ? c.population ?? 0 : 0), 0),
  countyPopulation: h.cities.reduce((n, c) => n + (c.geoid?.startsWith("county:") ? c.population ?? 0 : 0), 0),
  withPopulation: h.cities.filter((c) => c.population !== null).length,
  devCases: h.cities.reduce((n, c) => n + c.devCases, 0),
  withAnyOwnRule: h.cities.filter((c) => c.ownRuleCodes.length).length,
  ownRulePairs: h.cities.reduce((n, c) => n + c.ownRuleCodes.length, 0),
  mandatedBasePairs: h.cities.reduce((n, c) => n + c.mandatedBaseCodes.length, 0),
  coveredPairs: h.cities.reduce((n, c) => n + c.coveredCodes.length, 0),
  pairs: h.cities.length * CODES.length,
  withArchivedPage: h.cities.filter((c) => c.archived.length).length,
  ownRuleNoDevCase: h.cities.reduce((n, c) => n + Object.values(c.byCode).filter((x) => x.ownRule && !("cases" in x)).length, 0),
  devCaseNoOwnRule: h.cities.reduce((n, c) => n + Object.values(c.byCode).filter((x) => !x.ownRule && "cases" in x).length, 0),
  devCaseOverrideNoOwnRule: h.cities.reduce((n, c) => n + Object.values(c.byCode).filter((x) => !x.ownRule && "override" in x && (x as { override: number }).override > 0).length, 0),
}));

// The publication gate also checks every identified own-base jurisdiction
// and each applicable separate tax. A good generic local answer is insufficient.
for (const c of byCode) {
  for (const h of homeRule.filter((h) => h.base === "own_base")) {
    const missing = h.cities.filter((city) => !city.coveredCodes.includes(c.code)).length;
    c.homeRulePairsIncomplete += missing;
    if (missing && !c.failingPlaces.some((p) => p.replace(/~$/, "") === h.state)) c.failingPlaces.push(h.state);
  }
  const separateMissing = incompleteSeparate.filter((r) => r.code === c.code);
  c.separatePairsIncomplete = separateMissing.length;
  for (const { state } of separateMissing) if (!c.failingPlaces.some((p) => p.replace(/~$/, "") === state)) c.failingPlaces.push(state);
  c.passes = c.failingPlaces.length === 0;
}
summary.codesPassing = byCode.filter((c) => c.passes).map((c) => c.code);
// The dev addresses inside one of those jurisdictions, of all dev addresses.
const homeGeoids = new Set(homeRule.flatMap((h) => (h.base === "own_base" ? h.cities.flatMap((c) => (c.geoid ? [c.geoid] : [])) : [])));
const addresses = new Map<string, boolean>();
for (const c of devCases as Array<DevCase & { address?: { id: string } }>) if (c.address) addresses.set(c.address.id, addresses.get(c.address.id) || c.regions.some((r) => homeGeoids.has(r.geoid)));
const devAddresses = { total: addresses.size, inOwnBaseJurisdiction: [...addresses.values()].filter(Boolean).length };
const usPopulation = [...population].filter(([g]) => g.startsWith("county:")).reduce((n, [, v]) => n + v.pop, 0);

// ------------------------------------------------------------------- gaps
const STATE_NAME = (s: string) => s;
const pointer = (place: string, from?: TaxCode[]) => {
  const keys = compiled.chainOf(place, stateParts(place)[0]);
  const urls = new Set<string>();
  for (const c of from ?? ["goods.general" as TaxCode]) for (const k of keys) for (const cite of ruleOn(rules, k, c, date)?.citations ?? []) urls.add(cite.url);
  return [...urls].slice(0, 4);
};
const gaps: Record<string, Array<{ code: TaxCode; level: "state" | "local" | "both"; why: "not_researched" | "inherited"; inheritsFrom?: TaxCode[]; devCases: number; start: string[] }>> = {};
for (const p of pairs) {
  const bad = (a: PartAnswer | null) => a && !complete(a);
  if (!bad(p.state) && !bad(p.local)) continue;
  const level = bad(p.state) && bad(p.local) ? "both" : bad(p.state) ? "state" : "local";
  const a = bad(p.state) ? p.state : p.local!;
  (gaps[p.place] ??= []).push({
    code: p.code, level, why: a.category === "inherited" ? "inherited" : "not_researched",
    ...(a.category === "inherited" ? { inheritsFrom: a.provenance!.from } : {}),
    devCases: evalByPair.get(`${p.place}|${p.code}`)?.cases ?? 0,
    start: pointer(p.place, a.provenance?.from),
  });
}
for (const list of Object.values(gaps)) list.sort((a, b) => b.devCases - a.devCases || a.code.localeCompare(b.code));

// Eight groups balanced by pairs to research (largest first, to the lightest group).
const regions = Array.from({ length: 8 }, (_, i) => ({ group: i + 1, states: [] as string[], pairs: 0 }));
for (const [place, list] of Object.entries(gaps).sort((a, b) => b[1].length - a[1].length)) {
  const g = regions.reduce((a, b) => (b.pairs < a.pairs ? b : a));
  g.states.push(place);
  g.pairs += list.length;
}

// ----------------------------------------------------------------- write
mkdirSync(path.join(out, "targets"), { recursive: true });
mkdirSync(path.join(out, "targets-cities"), { recursive: true });
const json = (file: string, data: unknown) => writeFileSync(path.join(out, file), `${JSON.stringify(data, null, 1)}\n`);
json("matrix.json", { summary, byCode, byPlace, pairs });
json("backing.json", backing);
json("conditions.json", { date, casesDir, pairs: pairs.map(({ place, code }) => {
  const examples = examplesByPair.get([place, code].join("|")) ?? [];
  const filed = stateParts(place).map(part => compiled.ruleFor(place, part, code, date)).filter((r): r is Rule => !!r);
  return { place, code, ...conditionCoverage(examples, filed) };
}) });
json("separate.json", separate);
json("evaluation.json", { casesDir, cases: devCases.length, researchedNoCase: researchedNoCase.length, caseNoResearch: caseNoResearch.length, researchedNoCaseList: researchedNoCase.map((p) => `${p.place} ${p.code}`), caseNoResearchList: caseNoResearch.map((p) => ({ pair: `${p.place} ${p.code}`, category: p.category, cases: p.cases, general: p.general, override: p.override })), pairs: evaluation.pairs });
json("gaps.json", gaps);
json("regions.json", regions);
json("home-rule.json", { summary: homeRuleSummary, usPopulation, devAddresses, baseResearch, states: homeRule });
json("local-profile-gaps.json", Object.fromEntries([...localProfileGaps].map(([place, gaps]) => [place, gaps.filter((g) => g.codes.length)])));
for (const [place, list] of Object.entries(gaps))
  json(path.join("targets", `${place}.json`), list.map((g) => ({ code: g.code, why: g.why, ...(g.inheritsFrom ? { inheritsFrom: g.inheritsFrom } : {}), level: g.level, cases: g.devCases, places: [{ geoid: `state:${place}`, place: STATE_NAME(place), county: null }], start: g.start })));
for (const h of homeRule.filter((x) => x.base === "own_base"))
  json(path.join("targets-cities", `${h.state}.json`), h.cities.map(({ byCode, ...c }) => ({ ...c, codes: CODES.filter((code) => !c.coveredCodes.includes(code)), devCasesByCode: Object.fromEntries(Object.entries(byCode).flatMap(([k, v]) => ("cases" in v ? [[k, { cases: (v as { cases: number }).cases, override: (v as { override: number }).override }]] : []))) })));

const pct = (n: number, d: number) => (d ? `${((100 * n) / d).toFixed(1)}%` : "-");
const md: string[] = [];
md.push(`# Public code coverage on ${date}`, "", `Rules: \`${path.relative(process.cwd(), dir)}\`. ${PLACES.length} places × ${CODES.length} public codes (nontaxable excluded) = ${pairs.length} pairs. A pair is its worst level: the state part(s) and the generic local part.`, "");
md.push("| | pairs | share |", "|---|---:|---:|");
for (const k of ["settled", "conditional", "inherited", "not_researched"] as const) md.push(`| ${k} | ${summary[k]} | ${pct(summary[k], pairs.length)} |`);
md.push("", `Codes passing the gate (complete research and evidence for every place, local part, own-base jurisdiction and applicable separate tax): ${summary.codesPassing.length} of ${CODES.length}${summary.codesPassing.length ? `: ${summary.codesPassing.join(", ")}` : ""}.`, "");
md.push("## Own-base jurisdictions", "", "| Place | Jurisdictions | Direct local pairs | Mandated-base pairs | Uncovered pairs |", "|---|---:|---:|---:|---:|");
for (const h of homeRuleSummary) md.push(`| ${h.state} | ${h.cities} | ${h.ownRulePairs} | ${h.mandatedBasePairs} | ${h.pairs - h.coveredPairs} |`);
md.push("");
md.push("## Per code", "", "| code | settled | conditional | inherited | not researched | incomplete local parts | incomplete own-base pairs | incomplete separate taxes | failing places (~ inherited) |", "|---|---:|---:|---:|---:|---:|---:|---:|---|");
for (const c of [...byCode].sort((a, b) => b.not_researched + b.inherited - (a.not_researched + a.inherited)))
  md.push(`| ${c.code} | ${c.settled} | ${c.conditional} | ${c.inherited} | ${c.not_researched} | ${c.localPartsIncomplete} | ${c.homeRulePairsIncomplete} | ${c.separatePairsIncomplete} | ${c.failingPlaces.length > 12 ? `${c.failingPlaces.slice(0, 12).join(" ")} … (${c.failingPlaces.length})` : c.failingPlaces.join(" ")} |`);
md.push("", "## Per place", "", "| place | settled | conditional | inherited | not researched | local parts | local profiles |", "|---|---:|---:|---:|---:|---:|---:|");
for (const p of [...byPlace].sort((a, b) => b.not_researched + b.inherited - (a.not_researched + a.inherited)))
  md.push(`| ${p.place} | ${p.settled} | ${p.conditional} | ${p.inherited} | ${p.not_researched} | ${p.localParts} | ${p.profiles} |`);
writeFileSync(path.join(out, "matrix.md"), `${md.join("\n")}\n`);

console.log(JSON.stringify({ ...summary, codesPassing: summary.codesPassing.length }, null, 1));
console.log(`backing: ${backing.answersWithNoCitation} answers with no citation, ${backing.uncitedTaxableRules.length} uncited taxable rules in force; separate: ${separate.unpriced} unpriced taxes, ${separate.missingAreaTaxes} taxes with missing mapped outlines, ${separate.pairsRefused} refused pairs, ${separate.violations.length} violations`);
console.log(`evaluation: ${devCases.length} dev cases; ${researchedNoCase.length} researched pairs with no case; ${caseNoResearch.length} unresearched pairs with cases`);
console.log(`wrote ${out}`);
await client.end();
const failing = byCode.filter((c) => !c.passes).length;
if (failing && !report) {
  console.error(`${failing} public codes have incomplete research or evidence`);
  process.exitCode = 1;
}
