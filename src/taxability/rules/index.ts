/**
 * The rules, in their two forms. The reviewed files in the caller's rules folder (src/paths.ts)
 * (us-NY.json, ca-BC.json, ca-federal.json: one per place), read and
 * checked by readRuleFiles, are what people edit and what ingest loads.
 * The table `tax_rules` is what a release carries and the resolver
 * reads: every row, once per process, indexed by tax and code. A data
 * release replaces the table and restarts the API, so the copy here is
 * never stale for long.
 *
 * `tax` is what a rule covers:
 *   "NY"           every part of a New York answer, state and local;
 *   "GA:local"     only the local parts there, where they differ from the
 *                  state's ("GA" then covers the state part alone);
 *   "CO:local:01:ttr17"
 *                  one local part, named by its code in the answer's
 *                  `parts` (Denver's city tax): where one jurisdiction
 *                  sets its own base or rate; the other local parts keep
 *                  "CO:local" or "CO";
 *   "IL:additional:mpea"
 *                  a separate tax (tax_definitions, kind "additional"):
 *                  charged beside the general parts, never instead of one,
 *                  where the seller is inside its areas (areas.json), at
 *                  its own dated rate (taxes.json → tax_rates, class
 *                  "additional") on the codes its rules make taxable;
 *   "IL:additional:x:0160001:restaurant"
 *                  the same, its code naming the general part whose area it
 *                  shares (Chicago's), which places it when no seller areas
 *                  were matched;
 *   "CA:additional:lodging"
 *                  a shared separate-tax rule: no tax of its own, it answers
 *                  for every separate tax that lists it (taxes.json
 *                  "shared"), after that tax's own key. One rule then serves
 *                  hundreds of taxes, each still at its own rate;
 *   "CO:administered"
 *                  the state part and the local taxes the state
 *                  administers, never a self-collected home-rule city's
 *                  part (../self-collected.ts), where the state's
 *                  guidance says it doesn't reach them (Colorado's
 *                  software rules);
 *   "AK:state"     only the state part, leaving local parts to an
 *                  "AK:local" rule or unresearched;
 *   "CA:GST/HST"   the federal base, GST or HST;
 *   "ON/CA:HST"    a province's HST, which either has its own rule (Ontario's
 *                  prepared-food rebate) or "follows" the federal base, as
 *                  checked for that code;
 *   "BC:PST"       a provincial tax, by its part code.
 */
import { resolution, validDecisions, type Resolution } from "../decisions.js";
import { factOutOfPlace, isAbsent, type FactField } from "../facts.js";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { db } from "../../db/client.js";
import { and, eq, ne } from "drizzle-orm";
import { broadScopes, checkedScopes, checkedSharedScopes } from "../scopes.js";
import { bindings } from "../geography.js";
import { taxAreas, taxRules, taxDefinitions, taxRates } from "../../db/schema.js";
import { parentOf, TAX_CODES, type TaxCode } from "../codes.js";
import { rulesDir } from "../../paths.js";
import { RATE_CLASSES, type RateClass } from "../../rates/types.js";
import { PER, type FlatAmount, type Per } from "../amounts.js";
export { PER, type FlatAmount, type Per } from "../amounts.js";

/** Authoring and test inputs only. Serving reads PostgreSQL. */
export const RULES_DIR = rulesDir();

/** special_rate: taxed at the rule's own `rate` instead of the part's general rate
 *  (a state's lower rate on groceries). */
export type PartTreatment = "taxable" | "special_rate" | "exempt" | "zero_rated" | "conditional" | "not_a_sale";

export interface Citation {
  title: string;
  url: string;
  /** The sentence on that page the rule rests on, verbatim. */
  quote?: string;
  /** Set at ingest, never in rule files: OpenTaxRate's archived copy that
   *  shows the quote (evidence.opentaxrate.com, pinned to its SHA-256 and
   *  opening at the sentence), and that copy's hash. */
  archived?: string;
  sha256?: string;
  /** For a PDF: the page the quote is on (1-based), set at ingest. */
  page?: number;
}

/** A slice of the price a rate applies to (Condition.bands), in dollars:
 *  above `above` (exclusive), up to `upTo` (inclusive); open where absent. */
export interface Band {
  above?: number;
  upTo?: number;
}

export interface Condition {
  resolve?: Resolution;
  when: string;
  treatment: "taxable" | "special_rate" | "exempt" | "zero_rated";
  /** The part's rate in this case, where it isn't the part's full rate. */
  rate?: number;
  /** In place of `rate`: each part is taxed at its own rate for this class
   *  in this case (its classRates entry), as on a rule. */
  rateClass?: RateClass;
  /** The share of the charge taxed in this case, where the law taxes only
   *  part of it (0 < base < 1; Texas taxes 80% of a data processing
   *  charge): the rate applies to that share, so the rate on the whole
   *  charge is the rate times base. */
  base?: number;
  /** In place of `base`: the bands of the price the rate applies to, each
   *  counted once, so the taxed share is the price inside them over the
   *  price (item.unitPrice). A band with `above` and/or `upTo` is that slice
   *  of the price (Massachusetts taxes clothing only above $175: one band
   *  `{ above: 175 }`); a band with neither is the whole price, so two
   *  such bands charge the rate twice (Arkansas's local rental vehicle tax,
   *  equal to the local sales tax, on top of it). A limited band needs the
   *  price: the case's facts must test unitPrice. */
  bands?: Band[];
  /** In an answer for a broad code: the narrower code this case is, which
   *  the caller can send instead. Never in rule files. */
  code?: string;
  /** In an answer, on a taxable case of a separate tax charged as a fixed
   *  amount: that amount, from the tax's dated row. Never in rule files. */
  amount?: FlatAmount;
}

export interface Rule {
  tax: string;
  code: TaxCode;
  /** First day in force. */
  from: string;
  /** Last day in force; open-ended when absent. */
  to?: string;
  /** effective: the sources give `from` as the day the rule took effect;
   *  earliest_verified: the rule may be older, but isn't read before it. */
  fromIs: "effective" | "earliest_verified";
  /** "follows": the rule for `follows` applies, as checked for this code. */
  treatment: Exclude<PartTreatment, "not_a_sale"> | "follows";
  /** For "special_rate": the rate charged on the code instead, for all the
   *  parts the rule decides together (a state part; every local part of
   *  an "XX:local" rule, Utah's 1.25% across its local taxes on food; or
   *  the one part of an "XX:local:<part code>" rule, Denver's 4.00% on
   *  food and drink). */
  rate?: number;
  /** For "special_rate", in place of `rate`: each part the rule decides is
   *  taxed at its own rate for this class (RatePart.classRates, loaded from
   *  the state's own rate table: Arizona's city restaurant rates), so one
   *  rule serves every city. A part with no rate for the class on the date
   *  is not researched; never taxed at its general rate instead. */
  rateClass?: RateClass;
  /** For "taxable" or "special_rate": the share of the charge taxed, where
   *  the law taxes only part of it (0 < base < 1), as on a condition. */
  base?: number;
  /** In an answer, on a taxable separate tax charged as a fixed amount: that
   *  amount (as on Condition). Never in rule files. */
  amount?: FlatAmount;
  follows?: string;
  summary: string;
  /** The facts the outcome turns on, for a conditional rule; exceptions
   *  worth knowing, for a settled one. */
  conditions: Condition[];
  citations: Citation[];
  /** What couldn't be verified, for the reviewer; not shown in answers. */
  notes?: string;
}

/** One dated rate of a separate tax: from `from` to `to`, both included
 *  ("9999-12-31" open-ended). Either a rate on the price or, for a tax
 *  charged as a fixed amount, that amount: never both. */
export type TaxRate = { citation?: Citation; from: string; to: string } & ({ rate: number; amount?: undefined } | { amount: FlatAmount; rate?: undefined });

/** A separate tax ("XX:additional:<code>"): the shared keys it answers to
 *  after its own (taxDefinitions.scopes), and its own dated rates, none overlapping.
 *  A rule that makes it "taxable" charges the rate in force on the date; on
 *  a date with none it is not researched, never 0 or a part's rate. */
export interface SeparateTax {
  scopes: string[];
  rates: TaxRate[];
  /** Its name as stored (taxes.json `name`, tax_definitions.name), where one
   *  is; "{place}" in it stands for the place the seller was matched in
   *  ("{place} local option meals excise"). */
  name?: string;
  /** The areas it is mapped to, as areas.json describes them (its included
   *  rows' `area`, "; " between several): a name of last resort. */
  area?: string;
  /** Where the tax is owed (taxes.json `sourcing`, tax_definitions.sourcing):
   *  "destination" where the buyer receives the sale, as its source says;
   *  absent where the seller makes it (the default, where the source doesn't
   *  say). A seller's tax is settled from an address only with site=seller. */
  sourcing?: Sourcing;
}

/** Where a separate tax is owed: at the seller's location, or where the buyer receives the sale. */
export type Sourcing = "seller" | "destination";

/** Each separate tax's area description: its included rows' areas, in order, "; " between. */
export function areaNames(rows: Iterable<{ tax: string; area: string }>): Map<string, string> {
  const by = new Map<string, string[]>();
  for (const { tax, area } of rows) {
    const list = by.get(tax) ?? [];
    if (!list.includes(area)) by.set(tax, [...list, area]);
  }
  return new Map([...by].map(([tax, list]) => [tax, list.join("; ")]));
}

/** The rules by `${tax}|${code}`, each list in date order; the general
 *  parts whose scopes differ from broadScopes ("XX:type:code" → scopes);
 *  every separate tax, by its key. */
export type RuleSet = Map<string, Rule[]> & {
  areaVersion?: string;
  scopes?: ReadonlyMap<string, string[]>;
  separate?: ReadonlyMap<string, SeparateTax>;
};

export function ruleSet(rules: Rule[], separate?: ReadonlyMap<string, SeparateTax>): RuleSet {
  const set: RuleSet = new Map();
  for (const r of rules) set.set(`${r.tax}|${r.code}`, [...(set.get(`${r.tax}|${r.code}`) ?? []), r]);
  for (const list of set.values()) list.sort((a, b) => a.from.localeCompare(b.from));
  if (separate) set.separate = separate;
  return set;
}

/** The problems with a set of separate taxes and the rule keys beside them:
 *  a shared key that isn't its own state's separate-tax key or is itself a
 *  tax, two rates in force on one day, and a separate-tax rule key no tax
 *  answers to. One check for the files and the database. */
export function separateProblems(separate: ReadonlyMap<string, SeparateTax>, ruleKeys: Iterable<string>): string[] {
  const problems: string[] = [];
  const shared = new Set<string>();
  for (const [tax, t] of separate) {
    try {
      checkedSharedScopes(tax, t.scopes);
    } catch (error) {
      problems.push((error as Error).message);
    }
    for (const scope of t.scopes) {
      if (separate.has(scope)) problems.push(`${tax}: shared key ${scope} is itself a tax`);
      shared.add(scope);
    }
    const sorted = [...t.rates].sort((a, b) => a.from.localeCompare(b.from));
    for (const [i, r] of sorted.entries()) {
      if (r.to < r.from) problems.push(`${tax}: a rate ends before it starts (${r.from})`);
      if (i && sorted[i - 1].to >= r.from) problems.push(`${tax}: two rates in force on ${r.from}`);
    }
  }
  for (const key of new Set(ruleKeys))
    if (parseTaxKey(key)?.scope === "additional" && !separate.has(key) && !shared.has(key))
      problems.push(`${key}: a separate-tax rule no tax answers to (map it in areas.json, or list it as shared in taxes.json)`);
  return problems;
}

/** The taxes among `rated` (those with rates loaded now) that a package
 *  still maps but gives no rate: a partial taxes.json, never applied. */
export const lostRates = (rated: Iterable<string>, separate: ReadonlyMap<string, SeparateTax>): string[] =>
  [...new Set(rated)].filter((tax) => separate.get(tax)?.rates.length === 0);

/** A separate tax's row of tax_rates as a TaxRate: applies_when "per <unit>"
 *  marks a fixed amount in dollars (the rate column holding the amount), ""
 *  a rate. One encoding for ingest (perOf) and the loader. */
export const perOf = (r: TaxRate) => (r.amount ? `per ${r.amount.per}` : "");
export function storedRate(from: string, to: string, value: number, appliesWhen: string): TaxRate {
  if (!appliesWhen) return { from, to, rate: value };
  const per = /^per (\w+)$/.exec(appliesWhen)?.[1];
  if (!PER.includes(per as Per)) throw Error(`A separate tax's rate row from ${from} applies "${appliesWhen}": not a unit (${PER.join(", ")})`);
  return { from, to, amount: { amount: value, per: per as Per } };
}

/** The rule for `tax` and `code` in force on `date`, or null. */
export function ruleOn(rules: RuleSet, tax: string, code: TaxCode, date: string): Rule | null {
  return rules.get(`${tax}|${code}`)?.find((r) => r.from <= date && (!r.to || date <= r.to)) ?? null;
}

let loaded: Promise<RuleSet> | null = null;

/** Read the taxes, their rates and the product rules from the same release
 * snapshot. Offline file-only callers use the same default scopes as ingestion. */
export function loadRules(): Promise<RuleSet> {
  loaded ??= db.transaction(async (tx) => {
    const registry = await tx.select({ state: taxDefinitions.state, type: taxDefinitions.type, code: taxDefinitions.code, scopes: taxDefinitions.scopes, name: taxDefinitions.name, sourcing: taxDefinitions.sourcing })
      .from(taxDefinitions).where(ne(taxDefinitions.kind, "metadata"));
    const scopes = new Map<string, string[]>();
    const separate = new Map<string, SeparateTax>();
    for (const { state, type, code, scopes: list, name, sourcing } of registry) {
      if (type === "additional") separate.set(`${state}:additional:${code}`, { scopes: list, rates: [], ...(name ? { name } : {}), ...(sourcing === "destination" ? { sourcing } : {}) });
      else {
        // Retain only exceptions. A state's thousands of identical default
        // chains share the same compiled lookup, including synthetic parts.
        checkedScopes(state, type, code, list);
        if (list.length !== broadScopes(state, `${type}:${code}`, type === "45").length)
          scopes.set(`${state}:${type}:${code}`, list);
      }
    }
    const rates = await tx.select({ state: taxRates.state, code: taxRates.code, rate: taxRates.rate, from: taxRates.startsOn, to: taxRates.endsOn, appliesWhen: taxRates.appliesWhen, source: taxRates.source })
      .from(taxRates).where(and(eq(taxRates.class, "additional"), eq(taxRates.type, "additional")));
    for (const r of rates) {
      const tax = separate.get(`${r.state}:additional:${r.code}`);
      if (!tax) throw Error(`A rate for ${r.state}:additional:${r.code}, which isn't a tax`);
      const rate = storedRate(r.from, r.to, Number(r.rate), r.appliesWhen);
      const citation = storedCitation(r.source);
      if (citation) rate.citation = citation;
      tax.rates.push(rate);
    }
    const rows = await tx.select().from(taxRules);
    const problems = separateProblems(separate, rows.map((r) => r.tax));
    if (problems.length) throw Error(`The separate taxes have problems:\n  ${problems.join("\n  ")}`);
    const rules = ruleSet(
      rows.map((r) => ({
        tax: r.tax,
        code: r.code as TaxCode,
        from: r.startsOn,
        ...(r.endsOn === "9999-12-31" ? {} : { to: r.endsOn }),
        fromIs: r.fromIs as Rule["fromIs"],
        treatment: r.treatment as Rule["treatment"],
        ...(r.rate !== null ? { rate: r.rate } : {}),
        ...(r.rateClass ? { rateClass: r.rateClass as RateClass } : {}),
        ...(r.base !== null ? { base: r.base } : {}),
        ...(r.follows ? { follows: r.follows } : {}),
        summary: r.summary,
        conditions: r.conditions as Condition[],
        citations: r.citations,
        ...(r.notes ? { notes: r.notes } : {}),
      })),
      separate,
    );
    const areaVersion = rows.find(r => r.areaVersion)?.areaVersion ?? undefined;
    if (areaVersion) {
      const links = await tx.selectDistinct({ tax: taxAreas.tax, area: taxAreas.area }).from(taxAreas)
        .where(and(eq(taxAreas.version, areaVersion), eq(taxAreas.excluded, false))).orderBy(taxAreas.tax, taxAreas.area);
      for (const [tax, area] of areaNames(links)) {
        const t = separate.get(tax);
        if (t) t.area = area;
      }
    }
    return Object.assign(rules, { scopes, areaVersion });
  }, { isolationLevel: "repeatable read", accessMode: "read only" })
    .catch((error) => {
      loaded = null;
      throw error;
    });
  return loaded;
}

/** What a rule's `tax` key covers (see the top of this file), or null for
 *  a key no rule may have. One reader for the rule files' check, ingest's
 *  part warnings and the resolver's scopes. */
export type TaxKey =
  | { scope: "all" | "state" | "local" | "administered"; state: string }
  | { scope: "additional"; state: string; part: string }
  | { scope: "part"; state: string; part: string }
  | { scope: "federal" | "hst" | "provincial"; state?: string };

export function parseTaxKey(tax: string): TaxKey | null {
  let m: RegExpExecArray | null;
  if (tax === "CA:GST/HST") return { scope: "federal" };
  if ((m = /^([A-Z]{2})\/CA:(GST|HST)$/.exec(tax))) return { scope: "hst", state: m[1] };
  if ((m = /^([A-Z]{2}):(PST|QST|RST)$/.exec(tax))) return { scope: "provincial", state: m[1] };
  if ((m = /^([A-Z]{2}):additional:[a-z][a-z0-9_-]*$/.exec(tax))) return { scope: "additional", state: m[1], part: "" };
  // A part identifier includes its type and the adapter's stored code. Codes
  // may contain composite separators or spaces within a combined-code name.
  if ((m = /^([A-Z]{2}):additional:([A-Za-z0-9._-]+:[A-Za-z0-9._@>-]+(?: [A-Za-z0-9._@>-]+)*):[a-z][a-z0-9_-]*$/.exec(tax))) return { scope: "additional", state: m[1], part: m[2] };
  if ((m = /^([A-Z]{2}):local:([A-Za-z0-9._-]+:[A-Za-z0-9._@>-]+(?: [A-Za-z0-9._@>-]+)*)$/.exec(tax))) return { scope: "part", state: m[1], part: m[2] };
  if ((m = /^([A-Z]{2})(?::(local|state|administered))?$/.exec(tax))) return { scope: (m[2] as "local" | "state" | "administered" | undefined) ?? "all", state: m[1] };
  return null;
}

/** A place's rule file: us-NY.json, ca-BC.json, ca-federal.json. */
export const RULE_FILE = /^(us|ca)-[A-Za-z]+\.json$/;

// A real calendar day: 2020-02-31 fails here, not at load.
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d, "not a calendar date");
// The share of a charge taxed, where the law taxes only part of it.
const share = z.number().gt(0).lt(1);
const rateClass = z.enum(RATE_CLASSES);
// A rate a rule or a separate tax charges, as a decimal. The bound is a
// sanity check, set above the highest published local rate (Pittsburgh's
// 37.5% parking tax).
const rateValue = z.number().gt(0).max(0.5);
// A fixed amount a separate tax charges, in dollars per unit (tax_rates
// holds it in its rate column, numeric(8, 6)).
const amountValue = z.number().gt(0).lt(100);
const RuleFile = z.array(
  z
    .object({
      tax: z.string().refine((t) => parseTaxKey(t) !== null, "not a tax key: XX, XX:state, XX:local, XX:administered, XX:local:<part code>, XX:additional:<part code>:<tag>, CA:GST/HST, XX/CA:HST or XX:PST"),
      code: z.enum(Object.keys(TAX_CODES) as [keyof typeof TAX_CODES]).refine((c) => c !== "nontaxable", "nontaxable is never a rule"),
      from: day,
      to: day.optional(),
      fromIs: z.enum(["effective", "earliest_verified"]),
      treatment: z.enum(["taxable", "special_rate", "exempt", "zero_rated", "conditional", "follows"]),
      rate: rateValue.optional(),
      rateClass: rateClass.optional(),
      base: share.optional(),
      follows: z.string().optional(),
      summary: z.string().min(10),
      conditions: z.array(
        z
          .object({ resolve: resolution.optional(), when: z.string().min(3), treatment: z.enum(["taxable", "special_rate", "exempt", "zero_rated"]), rate: z.number().min(0).max(1).optional(), rateClass: rateClass.optional(), base: share.optional(),
            bands: z.array(z.object({ above: z.number().gt(0).optional(), upTo: z.number().gt(0).optional() }).strict().refine((b) => b.above === undefined || b.upTo === undefined || b.above < b.upTo, "a band's upTo is above its above")).min(1).optional() })
          .strict()
          .refine((c) => c.rateClass === undefined || (c.treatment === "special_rate" && c.rate === undefined), "rateClass is a special_rate case's rate: never beside rate")
          .refine((c) => c.base === undefined || c.treatment === "taxable" || c.treatment === "special_rate", "base is a share of the charge taxed: only on a taxable or special_rate case")
          .refine((c) => c.bands === undefined || (c.base === undefined && (c.treatment === "taxable" || c.treatment === "special_rate")), "bands are the taxed slices of the price: only on a taxable or special_rate case, never beside base")
          // A slice of the price needs the price: the case is found only with it.
          .refine((c) => !c.bands?.some((b) => b.above !== undefined || b.upTo !== undefined)
            || (c.resolve?.kind === "facts" && c.resolve.match.every((m) => m.unitPrice !== undefined && !isAbsent(m.unitPrice))), "a band with a limit needs the price: the case's facts test item.unitPrice in every alternative"),
      ),
      citations: z.array(z.object({ title: z.string().min(2), url: z.string().url(), quote: z.string().optional() }).strict()).min(1),
      notes: z.string().optional(),
    })
    .strict()
    .refine((r) => {
      if (parseTaxKey(r.tax)?.scope !== "additional") return true;
      // A separate tax is taxed at its own rate (taxable: its rate rows), at
      // a rate the rule states, or not at all; never at a part's rate.
      const own = (k: { treatment: string; rate?: number; rateClass?: string }) =>
        k.rateClass === undefined && (k.treatment === "special_rate" ? k.rate !== undefined : k.rate === undefined);
      return own(r) && ["taxable", "special_rate", "exempt", "conditional"].includes(r.treatment)
        && r.conditions.every((c) => own(c) && c.treatment !== "zero_rated");
    }, "a separate tax is taxable (at its own rate), special_rate with a rate, exempt (a narrower code its broader rule would reach), or conditional on such cases or exempt ones")
    .refine((r) => !r.to || r.to >= r.from, "to is before from")
    .refine((r) => (r.treatment === "follows") === Boolean(r.follows), "follows is set exactly when treatment is follows")
    // Only a province's HST follows the federal base. A US local rule that
    // followed its state's would join the state's parts and lose its rate.
    .refine((r) => r.treatment !== "follows" || r.tax.includes("/"), "only a province's HST rule (\"XX/CA:HST\") may follow another")
    .refine((r) => (r.treatment === "special_rate") === (r.rate !== undefined || r.rateClass !== undefined), "rate or rateClass is set exactly when treatment is special_rate")
    .refine((r) => r.rate === undefined || r.rateClass === undefined, "a special rate is a rate or a class's rates, not both")
    .refine((r) => r.treatment !== "conditional" || r.conditions.length > 0, "a conditional rule lists its conditions")
    .refine(validDecisions, "conditional cases require a consistent resolution with disjoint facts, distinct choices or an explicit blocker")
    .refine((r) => r.base === undefined || r.treatment === "taxable" || r.treatment === "special_rate", "base is a share of the charge taxed: only on a taxable or special_rate rule"),
);

export type RuleRow = z.infer<typeof RuleFile>[number] & { file: string };

/** taxes.json, beside areas.json: one entry per separate tax that has a
 *  rate or shares a rule. `shared`: the separate-tax rule keys it answers
 *  to after its own, most specific first ("CA:additional:lodging"); `rates`:
 *  its dated rates, each with the page and sentence it was read from. Every
 *  tax here is mapped in areas.json; a mapped tax with no entry has no rate
 *  (a rule making it taxable is then not researched). `note`: why a tax
 *  known to exist has no rate (or another reviewer's remark); not loaded. */
export const TaxesFile = z.array(
  z
    .object({
      tax: z.string().refine((t) => parseTaxKey(t)?.scope === "additional", "not a separate tax key: XX:additional:<code>"),
      /** The tax's name, where reviewed: "{place}" stands for the place the
       *  seller is matched in, for a tax several places each impose. */
      name: z.string().min(1).optional(),
      note: z.string().optional(),
      /** Where the tax is owed, from its source's own words: "destination"
       *  where the source says the sale is taxed where the buyer receives
       *  it. Absent: at the seller's location. */
      sourcing: z.object({ at: z.literal("destination"), source: z.object({ url: z.string().url(), quote: z.string().min(10) }).strict() }).strict().optional(),
      shared: z.array(z.string()).optional(),
      rates: z
        .array(
          z
            .object({
              rate: rateValue.optional(),
              amount: amountValue.optional(),
              per: z.enum(PER).optional(),
              from: day,
              to: day.optional(),
              source: z.object({ url: z.string().url(), quote: z.string().optional() }).strict(),
            })
            .strict()
            .refine((r) => (r.rate === undefined) !== (r.amount === undefined), "a rate or a fixed amount, exactly one")
            .refine((r) => (r.amount === undefined) === (r.per === undefined), "a fixed amount names what it is per (night, day, rental, item)")
            .refine((r) => !r.to || r.to >= r.from, "to is before from"),
        )
        .default([]),
    })
    .strict(),
);
export type TaxEntry = z.infer<typeof TaxesFile>[number];

/** The separate taxes in `dir`: every tax areas.json maps, with its shared
 *  keys and rates from taxes.json. Empty where there is no areas.json. */
export function readTaxFiles(dir = RULES_DIR): { areas: z.infer<typeof bindings>; entries: TaxEntry[]; separate: Map<string, SeparateTax> } {
  const read = (file: string) => (existsSync(path.join(dir, file)) ? JSON.parse(readFileSync(path.join(dir, file), "utf8")) : undefined);
  const areasJson = read("areas.json");
  const areas = areasJson === undefined ? [] : bindings.parse(areasJson);
  const taxesJson = read("taxes.json");
  const entries = TaxesFile.parse(taxesJson ?? []);
  const separate = new Map<string, SeparateTax>();
  const described = areaNames(areas.flatMap((a) => (a.excluded ? [] : a.taxes.map((tax) => ({ tax, area: a.area })))));
  for (const tax of areas.flatMap((a) => a.taxes).sort()) separate.set(tax, { scopes: [], rates: [], ...(described.has(tax) ? { area: described.get(tax) } : {}) });
  // A package that maps separate taxes states their rates, even as an empty
  // list: a missing file would load every mapped tax with no rate at all.
  const problems: string[] = separate.size && taxesJson === undefined ? [`taxes.json is missing, but areas.json maps ${separate.size} separate taxes`] : [];
  for (const e of entries) {
    const tax = separate.get(e.tax);
    if (!tax) problems.push(`taxes.json: ${e.tax} isn't mapped in areas.json`);
    else if (tax.scopes.length || tax.rates.length) problems.push(`taxes.json: ${e.tax} is listed twice`);
    else separate.set(e.tax, { ...tax, scopes: e.shared ?? [], rates: e.rates.map((r) => ({ ...fileRate(r), citation: rateCitation(e.tax, r) })), ...(e.name ? { name: e.name } : {}), ...(e.sourcing ? { sourcing: e.sourcing.at } : {}) });
  }
  if (problems.length) throw new Error(`The separate taxes have problems:\n  ${problems.join("\n  ")}`);
  return { areas, entries, separate };
}

/** A separate rate has its own dated source, even when many taxes share a rule. */
export function rateCitation(tax: string, r: TaxEntry["rates"][number]): Citation {
  return { title: `Rate for ${tax} from ${r.from}`, ...r.source };
}

/** Older releases stored only "taxes.json URL" in the source column. */
export function storedCitation(source: string): Citation | undefined {
  if (!source.startsWith("taxes.json ")) return undefined;
  const data = source.slice("taxes.json ".length);
  if (data.startsWith("{")) return JSON.parse(data) as Citation;
  return /^https?:\/\//.test(data) ? { title: "Separate tax rate", url: data } : undefined;
}

/** Include the rate rows in the same archive, watch and verification passes as product rules. */
export function evidenceRows({ rules, entries }: Pick<ReturnType<typeof readRuleFiles>, "rules" | "entries">) {
  return [...rules, ...entries.flatMap(({ tax, rates, sourcing }) => [
    ...rates.map((r) => ({ file: "taxes.json", tax, code: "additional", from: r.from, to: r.to, value: fileRate(r), citations: [rateCitation(tax, r)] })),
    // Where the tax is owed is checked against its page as a rule is.
    ...(sourcing ? [{ file: "taxes.json", tax, code: "sourcing", from: rates[0]?.from ?? "", to: undefined as string | undefined, value: sourcing.at, citations: [{ title: `Where ${tax} is owed`, ...sourcing.source }] }] : []),
  ])];
}

/** A taxes.json rate row as the resolver reads it. */
export const fileRate = (r: TaxEntry["rates"][number]): TaxRate => {
  const to = r.to ?? "9999-12-31";
  return r.amount !== undefined ? { from: r.from, to, amount: { amount: r.amount, per: r.per! } } : { from: r.from, to, rate: r.rate! };
};

/** The rules in `dir` as the resolver reads them, the separate taxes
 *  included: what ingest would load, without a database. */
export function fileRules(dir = RULES_DIR): RuleSet {
  const { rules, separate } = readRuleFiles(dir);
  return ruleSet(rules, separate);
}

/** Every rule in `dir`, checked, and the separate taxes beside them
 *  (readTaxFiles: their areas, taxes.json entries and registry); throws naming every problem found. */
export function readRuleFiles(dir = RULES_DIR): { rules: RuleRow[]; files: Array<{ file: string; rules: number; sha256: string }> } & ReturnType<typeof readTaxFiles> {
  if (!existsSync(dir)) throw Error("Missing taxability data at " + dir + ". Restore the policy snapshot before ingest or file-based tests.");
  const problems: string[] = [];
  const rules: RuleRow[] = [];
  const files: Array<{ file: string; rules: number; sha256: string }> = [];
  // One file per place (us-NY.json, ca-BC.json, ca-federal.json); watch.json
  // beside them is the fortnightly fetch's, not rules.
  for (const file of readdirSync(dir).filter((f) => RULE_FILE.test(f)).sort()) {
    const text = readFileSync(path.join(dir, file), "utf8");
    const parsed = RuleFile.safeParse(JSON.parse(text));
    if (!parsed.success) {
      for (const issue of parsed.error.issues) problems.push(`${file} [${issue.path.join(".")}]: ${issue.message}`);
      continue;
    }
    rules.push(...parsed.data.map((r) => ({ ...r, file })));
    files.push({ file, rules: parsed.data.length, sha256: createHash("sha256").update(text).digest("hex") });
  }
  const end = (r: RuleRow) => r.to ?? "9999-12-31";
  const byKey = new Map<string, RuleRow[]>();
  for (const r of rules) byKey.set(`${r.tax}|${r.code}`, [...(byKey.get(`${r.tax}|${r.code}`) ?? []), r]);
  for (const [key, list] of byKey) {
    const sorted = [...list].sort((a, b) => a.from.localeCompare(b.from));
    for (let i = 1; i < sorted.length; i++)
      if (end(sorted[i - 1]) >= sorted[i].from) problems.push(`${key}: ${sorted[i - 1].from} (${sorted[i - 1].file}) overlaps ${sorted[i].from} (${sorted[i].file})`);
  }
  for (const r of rules) {
    const stray = new Set(r.conditions.flatMap((c) => (c.resolve?.kind === "facts" ? c.resolve.match.flatMap((m) => Object.keys(m) as FactField[]) : [])).filter((f) => factOutOfPlace(f, r.code)));
    for (const field of stray) problems.push(`${r.file}: ${r.tax} ${r.code} asks ${field}, a fact of other products (facts.ts)`);
    if (r.follows && !(byKey.get(`${r.follows}|${r.code}`) ?? []).some((t) => t.from <= end(r) && end(t) >= r.from))
      problems.push(`${r.file}: ${r.tax} ${r.code} follows ${r.follows}, which has no rule for ${r.code} in ${r.from}..${end(r)}`);
    // A US state's special rate is the state part's; its local parts need a
    // rule of their own for every day of it (on the code or a broader one),
    // or they'd join the state's group and their own rate would vanish.
    if (r.treatment === "special_rate" && /^[A-Z]{2}$/.test(r.tax)) {
      const local: RuleRow[] = [];
      for (let c: TaxCode | null = r.code; c; c = parentOf(c)) local.push(...(byKey.get(`${r.tax}:local|${c}`) ?? []));
      const gap = uncovered(r.from, end(r), local.map((t) => [t.from, end(t)]));
      if (gap) problems.push(`${r.file}: ${r.tax} ${r.code} has a special rate from ${r.from}, but ${r.tax}:local has no rule for it on ${gap}`);
    }
  }
  const taxes = readTaxFiles(dir);
  problems.push(...separateProblems(taxes.separate, [...byKey.keys()].map((k) => k.slice(0, k.indexOf("|")))));
  if (problems.length) throw new Error(`The taxability rules have problems:\n  ${problems.join("\n  ")}`);
  return { rules, files, ...taxes };
}

/** The first day of [from, to] none of `spans` covers, or null. */
function uncovered(from: string, to: string, spans: Array<[string, string]>): string | null {
  const next = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  let day = from;
  for (const [a, b] of [...spans].sort((x, y) => x[0].localeCompare(y[0]))) {
    if (a > day) break;
    if (b >= to) return null;
    if (b >= day) day = next(b);
  }
  return day;
}
