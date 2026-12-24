/**
 * How a code (codes.ts) is taxed at an answered address on a date: each
 * part of the rate matched to the dated, cited rule for the code (rules/),
 * the parts grouped by the rule that decided them, and the rate on that
 * sale added up from the parts that tax it.
 *
 * A US state's rule covers every part of its answer, state and local,
 * unless the state has a separate "XX:local" rule for its local parts, or
 * one local part has its own ("CO:local:01:ttr17", Denver's city tax, by
 * the part's code): the most specific rule decides each part. A state's
 * "XX:administered" rule decides its state part and the local taxes it
 * administers, but not a self-collected home-rule city's part
 * (self-collected.ts), which is then not researched unless it has a rule
 * of its own. In
 * Canada each tax has its own rules: the GST reads the federal base; an
 * HST province's HST reads its own rule, which is either the province's
 * own treatment (Ontario's prepared-food rebate) or "follows" the federal
 * base, as checked for that code; the PST, QST or RST is its own. The
 * rules come from the database (rules/index.ts), passed in, and are
 * resolved once per rule set into a table (compile.ts): a part's rule is a
 * lookup by its chain of keys, the code and the date.
 *
 * A part with no rule in force on the date is "not_researched", and then
 * the sale has no rate: it never falls back to the general rate. A rule
 * whose outcome turns on facts the code doesn't fix is "conditional", and
 * lists them; the rate is null until the caller settles them.
 *
 * A special-rate rule may name a class of sale (rateClass: "restaurant",
 * "grocery") instead of a rate: each part it decides is then taxed at that
 * part's own rate for the class, from the state's rate table
 * (RatePart.classRates), so one Arizona rule gives every city its own
 * restaurant rate. A part with no rate for the class on the date is not
 * researched, as a part with no rule is; it never takes its general rate.
 *
 * The rest of the module, behind this file:
 *   codes.ts        the codes, and what each covers
 *   compile.ts      the rules resolved into the table the lookup reads:
 *                   chains of keys, codes, dated segments
 *   rules/          the reviewed rule files (one per place), the watch list
 *                   and certificates the fortnightly fetch uses, and the table
 *                   loader the lookup reads (index.ts)
 *   ingest.ts       files → checked → tax_rules, cited pages archived
 *   fetch.ts        the fortnightly re-download of cited and watched pages
 *   evaluate.ts     the benchmark: the rules against the agencies' examples
 */
import type { AddressRate, RatePart } from "../rates/index.js";
import { namedCode, TAX_CODES, type SentCode, type TaxCode } from "./codes.js";
import { addNeededFacts, type FactDefinitions } from "./facts.js";
import { extendOutcomes } from "./outcomes.js";
import { decide, decisionInput, exceptionFor, shownCondition, type FactMatch, type SaleFacts } from "./decisions.js";
import { caseWordsOf, compiledOf, differs, keysFor, type TaxAreas } from "./compile.js";
import { loadRules as loadRuleSet, parseTaxKey, type Band, type Condition, type FlatAmount, type Rule, type RuleSet, type PartTreatment, type SeparateTax } from "./rules/index.js";
import { matrixEvidence } from "./matrix.js";
import { SELF_COLLECTED } from "./self-collected.js";

export { TAX_CODES, PUBLIC_CODES, isPublicCode, isTaxCode, namedCode, parentOf, publicDescription, subcodesOf, type SentCode, type TaxCode } from "./codes.js";
export { fileRules, ruleSet, type Rule, type RuleSet, type PartTreatment, type Citation, type Condition, type FlatAmount, type SeparateTax } from "./rules/index.js";
export { caseWordsOf, compiledOf, type CaseWords, type CompiledRules, type Segment } from "./compile.js";

/** Every rule in the database, read once, and resolved (compiledOf) as it
 *  loads, so no request pays for it. */
export const loadRules = (): Promise<RuleSet> => loadRuleSet().then((rules) => (compiledOf(rules), rules));

/** A rule as an answer shows it: without the tax and code it's keyed by. */
export type ShownRule = Omit<Rule, "tax" | "code" | "notes" | "follows" | "treatment"> & { treatment: PartTreatment };

/** The answer's parts one rule decided, and what it decided. */
export interface TaxGroup {
  /** What the rule covers: "NY", "CA:GST/HST", "ON/CA:HST", "BC:PST"; "*"
   *  for a nontaxable line, which no rule decides. */
  tax: string;
  /** What a person would call it: the names of the parts it decides; for a
   *  separate tax, its stored name (with the place the seller was matched
   *  in), else the area it is mapped to as stored. Absent where nothing
   *  names it. */
  name?: string;
  /** The level of government of every part it decides, or of the part a
   *  separate tax is keyed to; absent where they differ or nothing records it. */
  level?: RatePart["kind"];
  /** general: parts of the address's rate; additional: a separate tax
   *  (tax_definitions.kind), charged beside the general rate. */
  kind: "general" | "additional";
  /** General parts this rule decides. An additional product tax has none. */
  parts: string[];
  treatment: PartTreatment | "not_researched";
  /** What these parts add to the sale's rate; null when conditional or
   *  not researched. */
  rate: number | null;
  /** Null only when not researched. */
  rule: ShownRule | null;
  /** A separate tax charged as a fixed amount, where it charges it: that
   *  amount, beside its rate (0), never in it. */
  amount?: FlatAmount;
  /** Where `rate` is on a share of the charge (base, bands at the price):
   *  that share and the rate before it, so price × share × fullRate is the
   *  tax exactly. Absent where the whole charge is taxed. */
  share?: number;
  fullRate?: number;
}

/** The case used to price a settled group, alongside the original cited rule.
 * Kept outside the serialized answer so part-level checks can use the same
 * rate class and taxable share as the calculation. */
const selectedCases = new WeakMap<TaxGroup, Condition>();
export const selectedCaseOf = (group: TaxGroup): Condition | undefined => selectedCases.get(group);

/** A fixed amount the sale bears, and the tax (TaxGroup.tax) that charges it. */
export type ChargedAmount = FlatAmount & { tax: string };

export interface Taxability {
  neededFacts?: FactDefinitions;
  question?: string;
  matrix?: ReturnType<typeof matrixEvidence>;
  /** taxable: every part at its rate; partial: some parts, or a special
   *  rate; not_taxed: no part; conditional: turns on the rules' listed
   *  facts; not_researched: a part has no rule for this code on this date. */
  treatment: "taxable" | "partial" | "not_taxed" | "conditional" | "not_researched";
  /** The combined rate on this sale; null unless every part is settled. */
  rate: number | null;
  /** The fixed amounts the settled taxes charge beside the rate (Georgia's
   *  $5 a room-night): never part of `rate`. Absent where there are none. */
  amounts?: ChargedAmount[];
  taxes: TaxGroup[];
  /** On a conditional answer, each case the rules list with the sale's
   *  combined rate in it, and the narrower code that is that case, where
   *  one is. Where several taxes turn on facts, their cases are combined
   *  only where they describe the same case (outcomesOf); else each case
   *  is listed for its own tax, and `independent` is set. */
  outcomes?: Outcome[];
  /** The undecided taxes turn on their facts independently: each outcome
   *  is one tax's case (its `tax`), at that case's rate for its tax plus
   *  the settled taxes; combine one case per tax. */
  independent?: true;
  /** On an independent answer, the whole sale's possible totals (combinedOf). */
  combined?: CombinedTotal[];
}

/** One total an independent answer can come to: every open tax charged in
 *  one of the cases listed for it, plus the settled taxes. */
export interface CombinedTotal {
  rate: number;
  amounts?: ChargedAmount[];
  cases: { tax: string; when: string[] }[];
}

export interface Outcome {
  id?: string;
  label?: string;
  /** Every field must hold: a value, or for a number the range it must fall in. */
  facts?: FactMatch;
  anyOf?: FactMatch[];
  when: string;
  rate: number;
  /** The fixed amounts charged in this case, beside its rate. */
  amounts?: ChargedAmount[];
  code?: string;
  /** On an independent answer: the tax this case is for. */
  tax?: string;
}

/** At most this many combinations are listed; past it, none are. */
export const MOST_OUTCOMES = 24;

const NOT_A_SALE: ShownRule = {
  from: "0000-01-01",
  fromIs: "effective",
  treatment: "not_a_sale",
  summary: "Not a sale of anything, as the caller says; no jurisdiction's rules are consulted.",
  conditions: [],
  citations: [],
};

/** What `parts` add to the sale's rate under a rule or case `k`, on the
 *  whole charge: each part's rate when taxable; a fixed special rate once
 *  for all of them (Utah's 1.25% for all its local taxes on food); each
 *  part's own rate for a class a special rate names; nothing when exempt or
 *  zero-rated; times `base` where only a share of the charge is taxed.
 *  Null when conditional, or when a special rate has no rate, or a part
 *  lacks the class's rate: never the general rate instead. Added part by
 *  part, rounded at each step after the first. */
/** What one part adds under a rule or case `k` (see rateOf). `first` is
 *  whether it is the first of the parts sharing `k`: a fixed special rate is
 *  counted on that one alone. Null where a special rate has no rate, or the
 *  part lacks the class's rate. */
export function partShare(k: Priced, part: RatePart, first: boolean): number | null {
  const base = shareOfCharge(k);
  if (base === null) return null;
  if (k.treatment === "taxable") return part.rate * base;
  if (k.treatment !== "special_rate") return 0;
  if (k.rateClass) {
    const own = part.classRates?.[k.rateClass];
    return own === undefined ? null : own * base;
  }
  return k.rate === undefined ? null : first ? k.rate * base : 0;
}

/** A rule or case as priced: its treatment, rate or class, and the share of the charge it taxes. */
type Priced = Pick<Condition, "rate" | "rateClass" | "base" | "bands"> & { treatment: string };

/** The share of the price inside `bands` (Condition.bands) at `price`, each
 *  band counted once; null where a band has a limit and the price isn't known. */
export function bandShare(bands: Band[], price?: number): number | null {
  let share = 0;
  for (const { above = 0, upTo } of bands) {
    if (above === 0 && upTo === undefined) share += 1;
    else if (price === undefined || !(price > 0)) return null;
    else share += Math.max(0, Math.min(price, upTo ?? price) - above) / price;
  }
  return share;
}

/** The share of the charge `k` taxes: its bands', else its base, else all of it. */
const shareOfCharge = (k: Priced) => (k.bands ? bandShare(k.bands) : k.base ?? 1);

/** A rate on a share of the charge as that share and the parts' rate on the
 *  whole (TaxGroup.share, fullRate); nothing where the whole is taxed. */
function shareFields(k: Priced, parts: RatePart[]): Pick<TaxGroup, "share" | "fullRate"> {
  const share = shareOfCharge(k);
  if (share === null || share === 1 || (k.treatment !== "taxable" && k.treatment !== "special_rate")) return {};
  const fullRate = rateOf({ ...k, base: undefined, bands: undefined }, parts);
  return fullRate === null ? {} : { share, fullRate };
}

/** A group's parts, as the answer states them. */
const partsOf = (t: Pick<TaxGroup, "parts">, parts: RatePart[]) => t.parts.flatMap((code) => parts.find((p) => p.code === code) ?? []);

/** Stands for the matched place in a separate tax's stored name. */
const PLACE = "{place}";

/** How a group reads to a caller (TaxGroup.name, level, kind): a general
 *  group by its parts' names and their one level; a separate tax by its
 *  stored name, with the place the seller was matched in, or the part its
 *  key names, for "{place}", else its area as stored, at that part's level. */
function labelOf(tax: string, parts: RatePart[], answer: Sale, separate?: Pick<SeparateTax, "name" | "area">): Pick<TaxGroup, "name" | "level" | "kind"> {
  const one = <T,>(values: T[]) => (values.length && values.every((v) => v === values[0]) ? values[0] : undefined);
  if (!separate) {
    const names = parts.flatMap((p) => (p.name ? [p.name] : []));
    const level = one(parts.map((p) => p.kind));
    return { ...(names.length ? { name: names.join(", ") } : {}), ...(level ? { level } : {}), kind: "general" };
  }
  const key = parseTaxKey(tax);
  const part = key?.scope === "additional" && key.part ? answer.parts.find((p) => p.code === key.part) : undefined;
  const place = answer.taxAreas?.places?.get(tax) ?? part?.name ?? undefined;
  const stored = separate.name;
  const name = stored && (!stored.includes(PLACE) || place) ? stored.replace(PLACE, place ?? "") : separate.area;
  return { ...(name ? { name } : {}), ...(part ? { level: part.kind } : {}), kind: "additional" };
}

/** A case with bands as the sale's price settles them: its share of the
 *  charge as a base, or exempt where no part of the price falls in a band
 *  (an item at or under a threshold is not taxed, not taxed at nothing).
 *  Left as it is without the price. */
export function atPrice(k: Condition, price: number | undefined): Condition {
  if (!k.bands) return k;
  const share = bandShare(k.bands, price);
  if (share === null) return k;
  const { bands: _, ...rest } = k;
  if (share === 0 && (k.treatment === "taxable" || k.treatment === "special_rate")) {
    const { rate: _r, rateClass: _c, base: _b, amount: _a, ...plain } = rest;
    return { ...plain, treatment: "exempt" };
  }
  return { ...rest, base: share };
}

function rateOf(k: Priced, parts: RatePart[]): number | null {
  if (k.treatment === "conditional") return null;
  let sum: number | null = null;
  for (const [i, part] of parts.entries()) {
    const add = partShare(k, part, i === 0);
    if (add === null) return null;
    sum = i ? round(sum! + add) : add;
  }
  const share = shareOfCharge(k);
  return sum ?? (k.treatment === "special_rate" && k.rate !== undefined ? (share === null ? null : k.rate * share) : 0);
}

export const round = (n: number) => Math.round(n * 1e6) / 1e6;

/** A rule or case of a separate tax that charges its fixed amount. */
const charges = (k: { treatment: string; amount?: FlatAmount }): k is { treatment: "taxable"; amount: FlatAmount } => k.treatment === "taxable" && k.amount !== undefined;
/** The fixed amounts `picked` cases of `taxes` charge (one case per tax). */
const amountsOf = (picked: Condition[], taxes: TaxGroup[]): ChargedAmount[] => picked.flatMap((k, i) => (charges(k) ? [{ tax: taxes[i].tax, ...k.amount }] : []));

/** How `code` is taxed in `answer` on `date`. */
type Sale = Pick<AddressRate, "state" | "parts"> & { taxAreas?: TaxAreas };

export function taxabilityOf(answer: Sale, code: TaxCode, date: string, rules: RuleSet, areas: TaxAreas | undefined = answer.taxAreas): Taxability {
  return evaluate({ ...answer, taxAreas: areas }, code, date, rules);
}

/** Internal opt-in path. Group numbers refer to answer.taxes. A broad
 * product's rule is settled only as kindsAgree allows: a kind's predicates
 * are never applied to another kind's cases. */
export function taxabilityWithFacts(
  answer: Sale, code: TaxCode, date: string, rules: RuleSet,
  input: { facts?: SaleFacts; choices?: Record<string, string> } = {},
) {
  const parsed = decisionInput.parse(input);
  const sources = new Map<number, Rule>();
  const used = new Set<string>();
  const picks = new Map<number, Condition>();
  const pending: { group: number; decision: Exclude<ReturnType<typeof decide>, { kind: "matched" }> }[] = [];
  const price = parsed.facts.unitPrice;
  const original = evaluate(answer, code, date, rules, (group, rule, classCases) => {
    // A settled rule: the facts sent can only move the sale into one of
    // its exceptions. Missing or failing facts leave its usual treatment.
    if (rule.treatment !== "conditional") {
      const exception = exceptionFor(rule, parsed.facts);
      if (exception !== undefined) picks.set(group, atPrice(shownCondition(rule.conditions[exception]), price));
      return;
    }
    sources.set(group, rule);
    if (!classCases && rule.conditions.some(caseWordsOf)) {
      const agreed = kindsAgree(rule, parsed.facts);
      if (agreed) picks.set(group, atPrice(agreed, price));
      else pending.push({ group, decision: { kind: "product" } });
      return;
    }
    const decision = classCases ? { kind: "jurisdiction", reason: "rate_class" } as const : decide(rule, parsed);
    if (decision.kind === "matched") {
      if (decision.id) used.add(decision.id);
      picks.set(group, atPrice(shownCondition(rule.conditions[decision.index]), price));
    } else pending.push({ group, decision });
  });
  if (Object.keys(parsed.choices).some(id => !used.has(id))) throw new Error("Unknown taxability question");
  const result = picks.size ? settleCases(original, answer.parts, picks) : original;
  if (original.matrix) result.matrix = original.matrix;
  if (result.outcomes) extendOutcomes(result, openCasesOf(result)!, sources, parsed.facts);
  return { answer: result, pending };
}

/** The case of a broad code's rule that the facts settle whichever kind of
 *  the product it is: each kind's own rule is decided from the facts alone
 *  (its matching case, or its settled treatment unless the facts place the
 *  sale in one of its exceptions), and every kind comes out alike. Undefined
 *  when no facts were sent and a kind's rule is conditional, when a kind
 *  stays open, or when two kinds differ: then only the narrower code settles
 *  it. With no facts, kinds settled alike that differ only in exceptions
 *  the facts decide answer their usual treatment, as one settled rule does. */
function kindsAgree(rule: Rule, facts: SaleFacts): Condition | undefined {
  // Each kind's own rule, with the broad rule's cases made from it.
  const kinds = new Map<Rule, Condition[]>();
  for (const k of rule.conditions) {
    const kind = caseWordsOf(k)?.rule;
    if (!kind) return undefined;
    kinds.set(kind, [...(kinds.get(kind) ?? []), k]);
  }
  if (!Object.keys(facts).length && [...kinds.keys()].some((k) => k.treatment === "conditional")) return undefined;
  let agreed: Condition | undefined;
  for (const [kind, cases] of kinds) {
    // The broad rule's case made from one of the kind's filed cases; its settled treatment has none.
    const madeFrom = (filed?: Condition) => cases.find((k) => caseWordsOf(k)!.inner === filed);
    let pick: Condition | undefined;
    if (kind.treatment === "conditional") {
      if (kind.conditions[0]?.resolve?.kind !== "facts") return undefined;
      const decision = decide(kind, { facts, choices: {} });
      if (decision.kind !== "matched") return undefined;
      pick = madeFrom(kind.conditions[decision.index]);
    } else {
      const exception = exceptionFor(kind, facts);
      // An exception treated as the rule itself is its settled treatment.
      pick = (exception === undefined ? undefined : madeFrom(kind.conditions[exception])) ?? madeFrom();
    }
    if (!pick || (agreed && differs(agreed, pick))) return undefined;
    agreed ??= pick;
  }
  return agreed && shownCondition(agreed);
}

function evaluate(
  answer: Sale, code: TaxCode, date: string, rules: RuleSet,
  /** Called for each rule the caller's facts can still change: a conditional
   *  one, or a settled one with an exception that facts decide. */
  onDecision?: (group: number, rule: Rule, classCases: boolean) => void,
): Taxability {
  // Not a sale: no rule is consulted, every part in one group.
  if (code === "nontaxable")
    return { treatment: "not_taxed", rate: 0, taxes: answer.parts.length ? [{ tax: "*", ...labelOf("*", answer.parts, answer), parts: answer.parts.map((p) => p.code), treatment: "not_a_sale", rate: 0, rule: NOT_A_SALE }] : [] };
  const state = answer.state.toUpperCase();
  const compiled = compiledOf(rules);
  // Parts grouped by the rule that decided them, in the order the parts
  // come; a part with no rule is its own group.
  const groups = new Map<string, { tax: string; rule: Rule | null; classCases?: boolean; parts: RatePart[] }>();
  for (const part of answer.parts) {
    const found = compiled.ruleFor(state, part, code, date);
    // A rule naming a class answers only for a part with that class's rate,
    // or conditionally on the cases its rate turns on (classCases).
    const cases = found?.treatment === "special_rate" && found.rateClass && rateOf(found, [part]) === null ? part.classCases?.[found.rateClass] : undefined;
    const rule = cases?.length ? onCases(found!, cases) : found && (found.treatment !== "special_rate" || rateOf(found, [part]) !== null) ? found : null;
    // Unresearched parts group by the broadest key they'd answer to: a
    // state's parts together, each Canadian tax on its own.
    const broadest = keysFor(state, part, rules.scopes).at(-1) ?? `${state}:state`;
    // One rule decides each group; a rule made for this part (conditional
    // on a narrower code's local rule) shares its tax and day, not its answer.
    // A part conditional on its own class cases is a group of its own.
    const key = rule ? `${rule.tax}/${rule.from}/${rule.treatment}${cases?.length ? `/${part.code}` : ""}` : `?${broadest}`;
    const group = groups.get(key);
    if (group) group.parts.push(part);
    else groups.set(key, { tax: rule?.tax ?? broadest, rule, parts: [part], classCases: Boolean(cases?.length) });
  }
  // A matching part establishes location only. The extra tax contributes
  // its own increment, without charging or replacing that part again.
  const extras = new Set<string>();
  for (const extra of compiled.additionalFor(state, answer.parts, code, date, answer.taxAreas)) {
    groups.set(extra.tax, { ...extra, parts: [] });
    extras.add(extra.tax);
  }
  const taxes = Array.from(groups.values(), ({ tax, rule, parts, classCases }, index): TaxGroup => {
    const codes = parts.map((p) => p.code);
    const label = labelOf(tax, parts, answer, extras.has(tax) ? rules.separate?.get(tax) ?? {} : undefined);
    if (!rule) return { tax, ...label, parts: codes, treatment: "not_researched", rate: null, rule: null };
    const { tax: _tax, code: _code, notes: _notes, follows: _follows, treatment, ...rest } = rule;
    if (treatment === "follows") throw new Error(`Unresolved rule for ${tax}`);
    if (treatment === "conditional" || rule.conditions.some((c) => c.resolve)) {
      onDecision?.(index, rule, Boolean(classCases));
      rest.conditions = rule.conditions.map(shownCondition);
    }
    const rate = rateOf(rule, parts);
    return { tax, ...label, parts: codes, treatment, rate, rule: { ...rest, treatment }, ...(charges(rule) ? { amount: rule.amount } : {}), ...(rate !== null ? shareFields(rule, parts) : {}) };
  });
  const result = answerOf(taxes, answer.parts);
  if (result.treatment === "not_researched") {
    const evidence = matrixEvidence(state, code, date);
    if (evidence) result.matrix = evidence;
  }
  return result;
}

/** The sale's answer from its groups: its treatment, its rate when every
 *  group is settled, and a conditional answer's cases. */
function answerOf(taxes: TaxGroup[], parts: RatePart[]): Taxability {
  const settled = taxes.every((t) => t.rate !== null);
  const rate = settled ? round(taxes.reduce((sum, t) => sum + t.rate!, 0)) : null;
  const general = round(parts.reduce((sum, p) => sum + p.rate, 0));
  const amounts = taxes.flatMap((t) => (t.rate !== null && t.amount ? [{ tax: t.tax, ...t.amount }] : []));
  const treatment = taxes.some((t) => t.treatment === "not_researched")
    ? "not_researched"
    : !settled
      ? "conditional"
      : rate === 0 && !amounts.length
        ? "not_taxed"
        : rate === general
          ? "taxable"
          : "partial";
  const cases = treatment === "conditional" ? outcomesOf(taxes, parts) : undefined;
  return { treatment, rate, ...(amounts.length ? { amounts } : {}), taxes, ...(cases?.outcomes.length ? { outcomes: cases.outcomes, ...(cases.independent ? { independent: true as const } : {}) } : {}) };
}

/** A conditional answer's cases, each with the sale's combined rate: the
 *  settled taxes' rates plus, for each undecided tax, one of its
 *  conditions at that tax's parts' rate (a condition's own rate when it
 *  sets one, counted once; nothing when exempt or zero-rated; times its
 *  base where only a share of the charge is taxed).
 *
 *  Where several taxes are undecided, their conditions are combined only
 *  where they describe the same case (sameCase): never a state's "whole
 *  uncooked pizza" with a local "taxable meal". When every condition of
 *  every undecided tax pairs that way, each outcome is one such case.
 *  Otherwise the taxes turn on their facts independently, and each
 *  condition is its own outcome, for its tax, with the settled taxes. */
/** A rule naming a class, for a part whose rate for it turns on the cases
 *  its publisher states: conditional on them, each at its own rate. */
const onCases = (rule: Rule, cases: Array<{ when: string; rate: number }>): Rule => {
  const { rateClass: _, ...rest } = rule;
  return { ...rest, treatment: "conditional", conditions: cases.map((c) => ({ when: c.when, treatment: "special_rate", rate: c.rate, ...(rule.base !== undefined ? { base: rule.base } : {}) })) };
};

/** What one undecided tax adds to the sale's rate in case `k` (rateOf on
 *  its parts); null where it can't be computed. */
const shareOf = (t: TaxGroup, k: Condition, parts: RatePart[]) => rateOf(k, partsOf(t, parts));

function outcomesOf(taxes: TaxGroup[], parts: RatePart[]): { outcomes: Outcome[]; independent?: true } {
  const none = { outcomes: [] };
  const fixed = taxes.reduce((sum, t) => sum + (t.rate ?? 0), 0);
  const fixedAmounts = taxes.flatMap((t) => (t.rate !== null && t.amount ? [{ tax: t.tax, ...t.amount }] : []));
  const withAmounts = (more: ChargedAmount[]) => (fixedAmounts.length + more.length ? { amounts: [...fixedAmounts, ...more] } : {});
  const share = (t: TaxGroup, k: Condition) => shareOf(t, k, parts) ?? NaN;
  const open = taxes.filter((t) => t.treatment === "conditional").map((t) => ({ tax: t, conditions: t.rule?.conditions ?? [] }));
  if (!open.length || open.some((o) => !o.conditions.length)) return none;
  const done = (outcomes: Outcome[], independent?: true) =>
    outcomes.length > MOST_OUTCOMES || outcomes.some((o) => Number.isNaN(o.rate)) ? none : { outcomes: outcomes.map((o) => ({ ...o, rate: round(o.rate) })), ...(independent ? { independent } : {}) };
  // Past 3^(MOST_OUTCOMES/3) paired cases, the conditions number more
  // than MOST_OUTCOMES (a product of list lengths is at most 3^(sum/3)),
  // so neither a paired nor an independent answer lists any.
  const paired = pairedCases(open.map((o) => o.conditions), 3 ** (MOST_OUTCOMES / 3));
  if (paired === "too_many") return none;
  if (paired)
    return done(paired.map((picked) => {
      const codes = new Set(picked.map((k) => k.code));
      const [only] = codes;
      return {
        when: whenOf(picked, open.map((o) => o.tax.tax)),
        rate: fixed + picked.reduce((sum, k, i) => sum + share(open[i].tax, k), 0),
        ...withAmounts(amountsOf(picked, open.map((o) => o.tax))),
        ...(codes.size === 1 && only ? { code: only } : {}),
      };
    }));
  return done(
    open.flatMap(({ tax, conditions }) =>
      conditions.map((k) => ({ when: `${tax.tax}: ${k.when}`, rate: fixed + share(tax, k), ...withAmounts(amountsOf([k], [tax])), ...(k.code ? { code: k.code } : {}), tax: tax.tax })),
    ),
    true,
  );
}

const normal = (when: string) => when.toLowerCase().replace(/[^a-z0-9%]+/g, " ").trim();

/** `narrow` is `broad` with a further fact after a semicolon: "A taxable
 *  meal ...; in a town that charges the 1% local option meals tax" is a
 *  case of "A taxable meal ...". */
const refines = (narrow: string, broad: string) => {
  const pieces = narrow.split(";");
  return pieces.slice(1).some((_, i) => normal(pieces.slice(0, i + 1).join(";")) === normal(broad));
};

/** Two taxes' conditions say the same case in the same words (normalized),
 *  or one says it with a further fact. */
const sameWords = (a: Condition, b: Condition) => normal(a.when) === normal(b.when) || refines(a.when, b.when) || refines(b.when, a.when);

/** Each tax's conditions combined case by case, where every condition of
 *  each tax pairs with the cases built so far: in the same words, else (no
 *  condition of that tax in the same words) the same narrower code. Null
 *  where some condition pairs with none, or some case with no condition of
 *  a tax: then the taxes are independent. */
function pairedCases(lists: Condition[][]): Condition[][] | null;
function pairedCases(lists: Condition[][], most: number): Condition[][] | null | "too_many";
function pairedCases(lists: Condition[][], most = Infinity): Condition[][] | null | "too_many" {
  let cases: Condition[][] = lists[0].map((k) => [k]);
  for (const list of lists.slice(1)) {
    // A case pairs with at least one condition of each further tax, so the
    // count never falls: past `most`, stop before it multiplies further
    // (one sale with a hundred local parts, each conditional).
    if (cases.length > most) return "too_many";
    const next: Condition[][] = [];
    const used = new Set<Condition>();
    for (const c of cases) {
      let found = list.filter((k) => c.every((p) => sameWords(p, k) && (!p.code || !k.code || p.code === k.code)));
      if (!found.length) found = list.filter((k) => k.code && c.every((p) => p.code === k.code));
      if (!found.length) return null;
      for (const k of found) {
        used.add(k);
        next.push([...c, k]);
      }
    }
    if (used.size < list.length) return null;
    cases = next;
  }
  return cases;
}

/** A paired case's words: its one wording, or the most specific where one
 *  refines the others; else each tax's, joined. */
function whenOf(picked: Condition[], taxNames: string[]): string {
  if (picked.length === 1) return picked[0].when;
  const longest = [...picked].sort((a, b) => b.when.length - a.when.length)[0];
  if (picked.every((k) => k === longest || normal(k.when) === normal(longest.when) || refines(longest.when, k.when))) return longest.when;
  return picked.map((k, i) => `${taxNames[i]}: ${k.when}`).join("; and ");
}

/** A conditional answer's undecided taxes (by index in `taxes`) and the
 *  cases a description can settle them by, as outcomesOf combines them:
 *  "paired", one list of cases for all of them together, each case one
 *  condition per tax; or "independent", each tax's conditions on their
 *  own. Null when nothing is undecided, or a tax lists no conditions. */
export type OpenCases =
  | { kind: "paired"; taxes: number[]; cases: Condition[][] }
  | { kind: "independent"; taxes: number[]; cases: Condition[][] };

export function openCasesOf(t: Taxability): OpenCases | null {
  const taxes = t.taxes.flatMap((g, i) => (g.treatment === "conditional" ? [i] : []));
  const lists = taxes.map((i) => t.taxes[i].rule?.conditions ?? []);
  if (!taxes.length || lists.some((l) => !l.length)) return null;
  const paired = pairedCases(lists);
  return paired ? { kind: "paired", taxes, cases: paired } : { kind: "independent", taxes, cases: lists };
}

/** What settling tax group `t` by case `k` adds to the sale's rate: the
 *  same share its outcome counts. Null where it can't be computed. */
export function caseRate(t: TaxGroup, k: Condition, parts: RatePart[]): number | null {
  const share = shareOf(t, k, parts);
  return share === null ? null : round(share);
}

/** `t` with some taxes settled, each by one of its own rule's cases
 *  (index in `t.taxes` → condition): an undecided tax's case, or the
 *  exception a settled rule lists. That tax's treatment and rate become
 *  the case's, its rule stays as cited, and the sale's treatment, rate and
 *  outcomes are recomputed from the groups, exactly as an outcome counts
 *  them. A case whose rate can't be computed leaves its tax as it was. */
export function settleCases(t: Taxability, parts: RatePart[], picks: Map<number, Condition>): Taxability {
  const taxes = t.taxes.map((g, i) => {
    const k = picks.get(i);
    const rate = k && g.rule && g.treatment !== "not_a_sale" && g.treatment !== "not_researched" ? caseRate(g, k, parts) : null;
    if (!k || rate === null) return g;
    const { amount: _, share: _s, fullRate: _f, ...rest } = g;
    const settled = { ...rest, treatment: k.treatment, rate, ...(charges(k) ? { amount: k.amount } : {}), ...shareFields(k, partsOf(g, parts)) };
    selectedCases.set(settled, k);
    return settled;
  });
  return answerOf(taxes, parts);
}

/** `t` with some settled taxes made conditional on their rule's usual
 *  case (`usual`, at the rule's own treatment) or one of the exceptions it
 *  lists: where a description makes an exception likely without settling
 *  it. The sale's treatment, rate and outcomes are recomputed. */
export function reopenCases(t: Taxability, parts: RatePart[], reopen: Set<number>, usual: string): Taxability {
  const taxes = t.taxes.map((g, i) => {
    const rule = g.rule;
    if (!reopen.has(i) || !rule || !["taxable", "special_rate", "exempt", "zero_rated"].includes(rule.treatment)) return g;
    const main: Condition = {
      when: usual,
      treatment: rule.treatment as Condition["treatment"],
      ...(rule.rate !== undefined ? { rate: rule.rate } : {}),
      ...(rule.rateClass ? { rateClass: rule.rateClass } : {}),
      ...(rule.base !== undefined ? { base: rule.base } : {}),
      ...(rule.amount ? { amount: rule.amount } : {}),
    };
    const exceptions = rule.conditions.filter((k) => differs(k, rule as Rule));
    const { amount: _, share: _s, fullRate: _f, ...rest } = g;
    return { ...rest, treatment: "conditional" as const, rate: null, rule: { ...rule, treatment: "conditional" as const, conditions: [main, ...exceptions] } };
  });
  return answerOf(taxes, parts);
}

/** One entry per code asked. */
export function taxabilityByCode(answer: Sale, codes: SentCode[], date: string, rules: RuleSet, facts?: SaleFacts, includeFacts = false): Record<string, Taxability> {
  return Object.fromEntries(codes.map((code) => {
    // Keyed by the code as sent; a raw row code answers as its named code.
    const sale = taxabilityWithFacts(answer, namedCode(code)!, date, rules, { facts });
    if (includeFacts) {
      const missing = sale.pending.flatMap(({ decision }) => decision.kind === "facts" ? decision.missing : []);
      addNeededFacts(sale.answer, facts, missing);
    }
    return [code, sale.answer];
  }));
}

/** "food.catering,nontaxable" → codes as sent, or the first word that isn't one. */
export function parseCodes(text: string): { codes: SentCode[] } | { unknown: string } {
  const codes = [...new Set(text.split(",").map((s) => s.trim()).filter(Boolean))];
  const unknown = codes.find((c) => !namedCode(c));
  return unknown !== undefined ? { unknown } : { codes: codes as SentCode[] };
}

/** The codes with a rule in force on `date` for every tax a place has;
 *  nontaxable always. For /v1/coverage. */
export function researchedCodes(state: string, parts: RatePart[], date: string, rules: RuleSet): TaxCode[] {
  return (Object.keys(TAX_CODES) as TaxCode[]).filter((code) => taxabilityOf({ state, parts }, code, date, rules).treatment !== "not_researched");
}

/** Classification of an ordinary US sales-tax layer, independent of its
 * percentage. A state question need not resolve a city boundary. A local
 * question without a part must hold for every possible local rule chain.
 * This cannot decide a combined rate, separately imposed taxes or exemptions
 * requiring facts about the sale. */
export function uniformBaseTreatment(
  state: string, layer: "state" | "local", code: TaxCode, date: string, rules: RuleSet,
): "taxable" | "exempt" | "zero_rated" | null {
  const compiled = compiledOf(rules);
  const treatment = (part: string) => {
    const r = compiled.ruleFor(state, {kind: layer === "state" ? "state" : "city", code: part, rate: 0}, code, date);
    if (!r || r.conditions.length || r.base !== undefined) return null;
    return r.treatment === "taxable" || r.treatment === "exempt" || r.treatment === "zero_rated" ? r.treatment : null;
  };
  const ordinary = treatment(state + ":" + layer);
  if (!ordinary) return null;
  for (const key of rules.scopes?.keys() ?? []) {
    if (!key.startsWith(state + ":")) continue;
    const part = key.slice(3);
    if (part.startsWith("45:") === (layer === "state") && treatment(part) !== ordinary) return null;
  }
  if (layer === "state") return ordinary;
  const prefix = state + ":local:";
  const exceptions = new Set(Object.keys(SELF_COLLECTED[state]?.parts ?? {}));
  for (const chain of compiled.chains) {
    for (const key of chain) if (key.startsWith(prefix)) exceptions.add(key.slice(prefix.length));
  }
  for (const part of exceptions) if (treatment(part) !== ordinary) return null;
  return ordinary;
}
