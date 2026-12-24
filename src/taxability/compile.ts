/**
 * The rules resolved ahead of time: a lookup table, built once per rule set
 * (loadRules builds it as the rules load), so that a request only looks its
 * rule up. Conditions stay data; nothing here is evaluated per request.
 *
 * A part asks a **chain** of keys, most specific first (keysFor; only the
 * keys that have rules): a state part "XX:state", "XX:administered", "XX";
 * a local part its own "XX:local:<part code>", then "XX:local",
 * "XX:administered" (not for a self-collected city), "XX"; a Canadian tax
 * its own key. Parts with no rule of their own share their state's chain.
 *
 * For each chain and code the table holds **segments**: the days over which
 * the rule deciding that code doesn't change, and that rule (null where none
 * does). A segment starts on every day a rule that can change the answer
 * starts or stops: one under a key of the chain, or a key one of them
 * follows, for the code, a broader code or a narrower one. Adjacent equal
 * segments are merged.
 *
 * What a segment holds is decided by one procedure, resolverOn, asked on the
 * segment's first day:
 *   1. one key's rule for a code (keyRule): the code's own rule, else its
 *      nearest broader code's, unless a code on the way is researched only
 *      from a later day (then none); combined with the narrower kinds' own
 *      rules (withKinds): settled where every kind is treated as the broad
 *      rule, keeping the kinds' exceptions, else conditional on the kind.
 *      With no rule above it, a code with subcodes is settled from them
 *      (fromKinds), alike or conditional on the kind;
 *   2. the chain's rule (chainRule): the most specific key with a rule,
 *      a "follows" rule settled as the rule it follows, combined with the
 *      more specific keys' own rules for narrower kinds (withKinds again);
 *      but where that key answers only from its kinds while a more specific
 *      key has a rule for one of them, kind by kind from the chain
 *      (fromKinds), as the most specific such key's; and none at all
 *      before a one-jurisdiction key's earliest verified day.
 */
import { shownCondition } from "./decisions.js";
import type { RatePart } from "../rates/index.js";
import { CHARGES, isTaxCode, parentOf, SPLIT_FROM, subcodesOf, TAX_CODES, type TaxCode } from "./codes.js";
import { broadScopes } from "./scopes.js";
import { SELF_COLLECTED } from "./self-collected.js";
import { parseTaxKey, ruleOn, type Condition, type Rule, type RuleSet, type Sourcing, type TaxRate } from "./rules/index.js";

const CODES = Object.keys(TAX_CODES) as TaxCode[];

/** The rule keys a part answers to, most specific first. */
export function keysFor(state: string, part: Pick<RatePart, "kind" | "code">, registry?: RuleSet["scopes"]): string[] {
  if (part.code === "CA:GST") return ["CA:GST/HST"];
  // An HST province's own rule, or its "follows" rule; never the federal
  // base unchecked.
  if (part.code === "CA:HST") return [`${state}/CA:HST`];
  if (/^[A-Z]{2}:(PST|QST|RST)$/.test(part.code)) return [part.code];
  // "XX:state" and "XX:local" decide one side only; "XX" both, where
  // they share the base. "XX:local:<part code>" decides one local part,
  // where that jurisdiction sets its own base or rate (a home-rule city).
  // "XX:administered" decides the state part and the local taxes the state
  // administers, never a self-collected city's (self-collected.ts).
  const statewide = part.kind === "state";
  const scopes = registry?.get(`${state}:${part.code}`) ?? broadScopes(state, part.code, statewide);
  return statewide ? scopes : [`${state}:local:${part.code}`, ...scopes];
}

/** The days a chain's rule for a code holds unchanged: from `from` (absent:
 *  always before) to `to` (absent: open-ended), and that rule, null where
 *  none decides. */
export interface Segment {
  from?: string;
  to?: string;
  rule: Rule | null;
}

/** Where the request's address is against each separate tax's area, by
 *  tax identifier, for a single dated lookup; for a tax the address is
 *  inside, the name of the outline it was matched in (geo_areas.name,
 *  "Boston city"), where one is known. `sellerUnknown`: the request doesn't
 *  say the address is the seller's (no site=seller), so a tax owed where the
 *  seller is (SeparateTax.sourcing) can't take its membership from it. A
 *  tax the map doesn't list is unknown: given, the map is the only evidence. */
export type TaxAreas = ReadonlyMap<string, "inside" | "outside" | "unknown"> & { places?: ReadonlyMap<string, string>; sellerUnknown?: true };

export interface CompiledRules {
  /** The rule deciding `part` for `code` on `date`. */
  ruleFor(state: string, part: RatePart, code: TaxCode, date: string): Rule | null;
  /** The separate taxes on this code where the address may be: each with
   *  its rule, null where it is not researched. Where membership can't be
   *  settled (the address's place is unknown, or a tax owed where the
   *  seller is when the seller's location is unknown), the rule is a
   *  question about the location (located). */
  additionalFor(state: string, parts: RatePart[], code: TaxCode, date: string, areas?: TaxAreas): { tax: string; rule: Rule | null }[];
  /** The chain `part` asks. */
  chainOf(state: string, part: Pick<RatePart, "kind" | "code">): string[];
  /** The segments for a chain and code (compiled on first use for a chain
   *  not listed in `chains`). */
  segments(chain: string[], code: TaxCode): Segment[];
  /** Every chain a part can ask, each compiled for every code. */
  chains: string[][];
}

/** Two rules don't settle a code the same way. */
type Settles = Pick<Rule, "treatment" | "rate" | "rateClass" | "base" | "follows"> & Pick<Condition, "bands" | "amount">;
export const differs = (a: Settles, b: Settles) =>
  a.treatment !== b.treatment || a.rate !== b.rate || a.rateClass !== b.rateClass || a.base !== b.base || a.follows !== b.follows || a.treatment === "conditional"
  || JSON.stringify(a.bands) !== JSON.stringify(b.bands) || JSON.stringify(a.amount) !== JSON.stringify(b.amount);

/** The exceptions a settled rule decides from the sale's facts. */
const decided = (r: Rule) => (r.treatment === "conditional" ? "" : JSON.stringify(r.conditions.filter((c) => c.resolve && differs(c, r))
  .map((c) => [c.resolve, c.treatment, c.rate, c.rateClass, c.base, c.bands])));
/** A kind's rule can answer otherwise than `broad` for some sale: it settles
 *  the code otherwise, or the facts can place a sale in an exception of its
 *  own (residential parking exempt for a month's stay, other parking taxed). */
const diverges = (kind: Rule, broad: Rule) => differs(kind, broad) || decided(kind) !== decided(broad);

/** How a broad code's case was put together from a narrower kind's rule:
 *  the kind's label and code, the kind's own rule, and its own case as
 *  filed (`inner`), or the exception to its settled treatment. Kept beside
 *  the case, never in the answer, for reading the case as words
 *  (describe.ts) and for deciding the kind from the caller's facts
 *  (kindsAgree). */
export interface CaseWords {
  kind: string;
  code?: TaxCode;
  /** The residual kind of this broad code: none of the kinds listed. */
  residualOf?: TaxCode;
  inner?: Condition;
  exception?: true;
  /** The kind's rule this case was made from. */
  rule: Rule;
}
const caseWords = new WeakMap<Condition, CaseWords>();
export const caseWordsOf = (k: Condition): CaseWords | undefined => caseWords.get(k);

const kind = (c: TaxCode) => `${c}: ${TAX_CODES[c].replace(/\.$/, "")}`;

/** One kind of a broad code: its label, its rule, and the code to send
 *  for it, where there is one. */
type Kind = readonly [label: string, rule: Rule, code?: TaxCode, residualOf?: TaxCode];

/** A rule conditional on which kind of `code` it is, one labelled rule per
 *  kind; its dates are those all of `cited` share. */
function dependsOn(tax: string, code: TaxCode, kinds: Kind[], cited = kinds.map(([, r]) => r)): Rule {
  return {
    tax,
    code,
    ...windowOf(cited),
    treatment: "conditional",
    summary: `Depends on which kind of ${code} it is; send the narrower code to settle it.`,
    conditions: kinds.flatMap(([label, r, c, residualOf]) => conditionsOf(label, r, c, residualOf)),
    citations: citationsOf(cited),
  };
}

/** `rule` with the exceptions of `kinds`, narrower codes it settles alike,
 *  each named by its kind and code. */
function withKindExceptions(rule: Rule, kinds: Array<{ code: TaxCode; rule: Rule }>): Rule {
  const more = kinds.flatMap((k) => (k.rule.treatment === "conditional" ? [] : conditionsOf(kind(k.code), k.rule, k.code).slice(1)));
  if (!more.length) return rule;
  const all = [rule, ...kinds.map((k) => k.rule)];
  return { ...rule, ...windowOf(all), conditions: [...rule.conditions, ...more], citations: citationsOf(all) };
}

/** A rule settled from kinds that all list the same exceptions the facts
 *  decide: those exceptions, as each kind lists them, keep their facts, so
 *  the facts that place one kind's sale in one place every kind's there. */
function withDecidedExceptions(rule: Rule): Rule {
  return {
    ...rule,
    conditions: rule.conditions.map((k) => {
      const words = caseWords.get(k);
      if (!words?.exception || !words.inner?.resolve) return k;
      const own = { ...k, resolve: words.inner.resolve };
      caseWords.set(own, words);
      return own;
    }),
  };
}

const citationsOf = (rules: Pick<Rule, "citations">[]) => [...new Map(rules.flatMap((r) => r.citations).map((c) => [c.url + (c.quote ?? ""), c])).values()];

/** The dates every one of `rules` is in force together. */
function windowOf(rules: Rule[]): Pick<Rule, "from" | "to" | "fromIs"> {
  return {
    from: rules.map((r) => r.from).sort().at(-1)!,
    ...(rules.some((r) => r.to) ? { to: rules.flatMap((r) => (r.to ? [r.to] : [])).sort()[0] } : {}),
    fromIs: rules.every((r) => r.fromIs === "effective") ? "effective" : "earliest_verified",
  };
}

/** A rule as the conditions of a broader one: its own, labelled; or its
 *  settled treatment, then any exception it lists. */
function conditionsOf(label: string, r: Rule, code?: TaxCode, residualOf?: TaxCode): Rule["conditions"] {
  const send = code ? { code } : {};
  const words = (k: Condition, inner?: Condition, exception?: true) => {
    caseWords.set(k, { kind: label, rule: r, ...send, ...(residualOf ? { residualOf } : {}), ...(inner ? { inner } : {}), ...(exception ? { exception } : {}) });
    return k;
  };
  if (r.treatment === "conditional") return r.conditions.map((c) => words({ ...shownCondition(c), when: `${label}: ${c.when}`, ...send }, c));
  return [
    words({ when: label, treatment: r.treatment as "taxable" | "exempt" | "zero_rated" | "special_rate", ...(r.rate !== undefined ? { rate: r.rate } : {}), ...(r.rateClass ? { rateClass: r.rateClass } : {}), ...(r.base !== undefined ? { base: r.base } : {}), ...send }),
    ...r.conditions.filter((c) => differs(c, r)).map((c) => words({ ...shownCondition(c), when: `${label}, except ${c.when.charAt(0).toLowerCase()}${c.when.slice(1)}`, ...send }, c, true)),
  ];
}

/** The keys whose rules are one jurisdiction's or one set of taxes' own,
 *  so that an unverified earlier period isn't filled from a broader key:
 *  "XX:local:<part code>", "XX:administered", and a separate tax's keys
 *  (its own before its shared ones). */
const ownScope = (key: string) => ["part", "administered", "additional"].includes(parseTaxKey(key)?.scope ?? "");

/** Each code's narrower codes at every depth, in TAX_CODES order. */
const NARROWER = new Map(CODES.map((code) => [code, CODES.filter((c) => c.startsWith(`${code}.`))]));
/** A code is a kind of a broader code, unless it is (or narrows) a charge
 *  billed with that code's sale (CHARGES), which a broad answer leaves out. */
const charge = (code: TaxCode, narrower: TaxCode) => [...CHARGES].some((c) => c.startsWith(`${code}.`) && (narrower === c || narrower.startsWith(`${c}.`)));
/** Each code's narrower kinds at every depth: NARROWER without charges. */
const KINDS = new Map(CODES.map((code) => [code, NARROWER.get(code)!.filter((c) => !charge(code, c))]));
/** The codes directly under a code that are kinds of it. */
const kindsOf = (code: TaxCode) => subcodesOf(code).filter((c) => !charge(code, c));
/** Each code with its broader and narrower codes: every code whose rules
 *  can change its answer. */
const LINEAGE = new Map(CODES.map((code) => [code, CODES.filter((c) => c === code || code.startsWith(`${c}.`) || c.startsWith(`${code}.`))]));
/** The split whose fallback also covers its narrower kinds. */
const SPLIT_KIND = new Map(CODES.map((code) => {
  for (let c: TaxCode | null = code; c; c = parentOf(c))
    if (SPLIT_FROM[c]?.length) return [code, c] as const;
  return [code, code] as const;
}));
const splitKind = (code: TaxCode) => SPLIT_KIND.get(code)!;
const splitSources = (code: TaxCode) => SPLIT_FROM[splitKind(code)] ?? [];
/** ... and, for a kind split from siblings (SPLIT_FROM), theirs too.
 *  A descendant shares the split parent's fallback and its date boundaries. */
const RELATED = new Map(CODES.map((code) => [code, [...new Set([
  ...LINEAGE.get(code)!, ...LINEAGE.get(splitKind(code))!, ...splitSources(code).flatMap((s) => LINEAGE.get(s)!),
])]]));

function beforeVerification(rules: RuleSet, key: string, code: TaxCode, date: string): boolean {
  const first = rules.get(`${key}|${code}`)?.[0];
  return first !== undefined && date < first.from && first.fromIs === "earliest_verified";
}

/** How the rules decide on one day. See the top of this file. */
function resolverOn(rules: RuleSet, date: string) {
  const own = (key: string, code: TaxCode) => ruleOn(rules, key, code, date);
  /** Researched only from a later day (fromIs "earliest_verified"): before
   *  it, how the code was treated isn't known, so it isn't inherited from a
   *  broader rule either. */
  const unknown = (key: string, code: TaxCode) => beforeVerification(rules, key, code, date);

  /** `key`'s own rule for `code` or its nearest broader code; "unknown"
   *  where a code on the way is researched only from a later day. */
  const inherited = (key: string, code: TaxCode): Rule | "unknown" | null => {
    for (let c: TaxCode | null = code; c; c = parentOf(c)) {
      const rule = own(key, c);
      if (rule) return rule;
      if (unknown(key, c)) return "unknown";
    }
    return null;
  };

  /** The narrower codes with a rule of their own under one of `keys`. */
  const ownKinds = (keys: string[], code: TaxCode) =>
    KINDS.get(code)!.flatMap((c) =>
      keys.flatMap((k) => {
        const rule = own(k, c);
        return rule ? [{ code: c, rule }] : [];
      }),
    );

  /** A "follows" rule as the rule it follows, with its citations added (null
   *  when that's missing); any other rule as it is. */
  const settle = (rule: Rule, code: TaxCode): Rule | null => {
    if (rule.treatment !== "follows") return rule;
    const followed = keyRule(rule.follows!, code);
    return followed && followed.treatment !== "follows" ? { ...followed, citations: [...followed.citations, ...rule.citations] } : null;
  };

  /** `broad` for `code` as `tax` decides it, unless a narrower code's own
   *  rule under one of `keys` treats it differently (Kentucky's lobbying,
   *  taxed under exempt professional services; a local tax's own rule for
   *  one kind): then conditional on which kind it is, any other kind as
   *  `broad`. A kind treated as `broad` is keeps its exceptions. */
  const withKinds = (keys: string[], tax: string, code: TaxCode, broad: Rule): Rule | null => {
    const owns = ownKinds(keys, code);
    const rule = withKindExceptions(broad, owns.filter((n) => !diverges(n.rule, broad)));
    const narrower = owns.filter((n) => diverges(n.rule, broad));
    if (!narrower.length) return rule;
    const rest = settle(rule, code);
    const kinds = narrower.map((n) => [kind(n.code), settle(n.rule, n.code), n.code] as const);
    if (!rest || kinds.some(([, r]) => !r)) return null;
    const otherCode = `${code}.other`;
    const other: Kind = isTaxCode(otherCode) ? [`${otherCode}: any other kind of ${code}`, rest, otherCode, code] : [`Any other kind of ${code}`, rest, undefined, code];
    return dependsOn(tax, code, [...(kinds as unknown as Kind[]), other], [rest, ...kinds.map(([, r]) => r!)]);
  };

  /** No rule under `keys` names `code` or a narrower code, on this day or
   *  from a later one. */
  const unnamed = (keys: string[], code: TaxCode) =>
    [code, ...NARROWER.get(code)!].every((c) => keys.every((k) => !own(k, c) && !unknown(k, c)));

  /** A kind split from siblings (SPLIT_FROM) that no rule under `keys`
   *  names: answered from those siblings' rules (`each`), as the one
   *  sibling's rule, or as fromKinds combines several, each case naming
   *  its sibling's code (the code the sale was sent as before the kind had
   *  one). Undefined for any other code, and for an added kind (an empty
   *  list), which inherits as any subcode does. */
  const fromSplit = (keys: string[], code: TaxCode, each: (source: TaxCode) => Rule | null): Rule | null | undefined => {
    const anchor = splitKind(code);
    const sources = splitSources(code);
    if (!sources.length || !unnamed(keys, anchor)) return undefined;
    const found = sources.map(each);
    if (found.some((r) => !r)) return null;
    const rules = found as Rule[];
    // The most specific key that decided a sibling decides the kind.
    const tax = keys.find((k) => rules.some((r) => r.tax === k)) ?? rules[0].tax;
    if (rules.length === 1) return { ...rules[0], tax, code };
    const combined = fromKinds(tax, code, (s) => rules[sources.indexOf(s)], sources);
    return combined && (combined.treatment === "conditional"
      ? { ...combined, summary: `Treated as ${sources.join(" or ")}, whichever it is: ${code} has no rule of its own here.` }
      : combined);
  };

  /** A broad code's rule from one rule per subcode (`each`), null where
   *  one is missing or the code has none: settled where every kind is
   *  treated alike, else conditional on which kind it is. A kind split
   *  from its siblings that `skip` says no rule names is left out: its
   *  siblings' cases already answer it; so is an added kind no rule names. */
  const fromKinds = (tax: string, code: TaxCode, each: (sub: TaxCode) => Rule | null, all: readonly TaxCode[] = kindsOf(code), skip = (_sub: TaxCode) => false): Rule | null => {
    const subs = all.filter((sub) => !skip(sub));
    if (!subs.length) return null;
    const found: Rule[] = [];
    for (const sub of subs) {
      const rule = each(sub);
      if (!rule) return null;
      found.push(rule);
    }
    const first = found[0];
    if (found.every((r) => !diverges(r, first)))
      return withDecidedExceptions(withKindExceptions(
        { tax, code, ...windowOf(found), treatment: first.treatment, ...(first.rate !== undefined ? { rate: first.rate } : {}), ...(first.rateClass ? { rateClass: first.rateClass } : {}), ...(first.base !== undefined ? { base: first.base } : {}), summary: `Every kind of ${code} is treated alike here: ${first.summary}`, conditions: [], citations: citationsOf(found) },
        found.map((r, i) => ({ code: subs[i], rule: r })),
      ));
    return dependsOn(tax, code, found.map((r, i): Kind => [kind(subs[i]), r, subs[i]]));
  };
  /** A split kind's siblings answer it, and an added kind is left out of
   *  its parent's kinds, where `keys` name it nowhere. */
  const splitCovered = (keys: string[]) => (sub: TaxCode) => SPLIT_FROM[sub] !== undefined && unnamed(keys, sub);

  /** 1. One key's rule for a code. */
  const byKey = new Map<string, Rule | null>();
  const keyRule = (key: string, code: TaxCode): Rule | null => {
    const id = `${key}|${code}`;
    if (byKey.has(id)) return byKey.get(id)!;
    const each = (sub: TaxCode) => {
      const r = keyRule(key, sub);
      return r && settle(r, sub);
    };
    const split = fromSplit([key], code, each);
    const base = split === undefined ? inherited(key, code) : null;
    // With no rule above it, the subcode as asked directly, its own
    // narrower codes included.
    const rule =
      split !== undefined
        ? split
        : base === "unknown"
          ? null
          : base
            ? withKinds([key], key, code, base)
            : fromKinds(key, code, each, undefined, splitCovered([key]));
    byKey.set(id, rule);
    return rule;
  };

  /** 2. A chain's rule for a code. */
  const byChain = new Map<string, Rule | null>();
  const chainRule = (keys: string[], code: TaxCode): Rule | null => {
    const id = `${keys.join(" ")}|${code}`;
    if (byChain.has(id)) return byChain.get(id)!;
    let rule: Rule | null = null;
    const split = fromSplit(keys, code, (source) => chainRule(keys, source));
    if (split !== undefined) {
      byChain.set(id, split);
      return split;
    }
    for (const [i, key] of keys.entries()) {
      const found = keyRule(key, code);
      // Before a one-jurisdiction rule's earliest verified day, that
      // jurisdiction's treatment isn't known: the part isn't researched,
      // rather than answered by a broader key (Boulder's food rules, verified
      // from 2026-06-01, don't fall back to Colorado's before it).
      if (!found && ownScope(key) && RELATED.get(code)!.some((c) => unknown(key, c))) break;
      if (!found) continue;
      const more = keys.slice(0, i);
      // A broad code this key answers only from its subcodes' rules, while
      // a more specific key has a rule for one of them (a local platter
      // rule): each kind answers from its own most specific rule, and the
      // result is the most specific such key's, so this part isn't grouped
      // with the parts the broader key decides alone.
      const specific = inherited(key, code) === null ? more.find((k) => ownKinds([k], code).length) : undefined;
      if (specific) rule = fromKinds(specific, code, (sub) => chainRule(keys, sub), undefined, splitCovered(keys));
      else {
        const settled = settle(found, code);
        rule = settled && more.length ? withKinds(more, key, code, settled) : settled;
      }
      break;
    }
    byChain.set(id, rule);
    return rule;
  };

  return { chainRule };
}

/** A segment's start as a lookup compares it: the day itself, or, after a
 *  rule's last day, that day and "\u0000", the first string after it, so
 *  any date string falls where ruleOn's comparisons put it. "" is before
 *  every day. */
const AFTER = "\u0000";
const shiftDay = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** A rule as compared when merging segments: itself, and how each of its
 *  cases was put together (caseWordsOf). */
const printOf = (rule: Rule | null) =>
  JSON.stringify(rule, (_k, v) => {
    const words = v && typeof v === "object" && !Array.isArray(v) ? caseWords.get(v) : undefined;
    return words ? { ...v, "#words": words } : v;
  });

/** `rule` with its own copy of each case put together from a narrower
 *  kind's rule (caseWordsOf), as when it was resolved per request: describe
 *  marks the cases it read in one request by identity (describe.ts), so no
 *  two answers share them. A rule as filed is shared, as it always was. */
function ownCases(rule: Rule | null): Rule | null {
  if (!rule?.conditions.some((k) => caseWords.has(k))) return rule;
  const copies = new Map<Condition, Condition>();
  const copy = (k: Condition) => {
    const words = caseWords.get(k);
    if (!words) return k;
    let own = copies.get(k);
    if (!own) copies.set(k, (own = { ...k })), caseWords.set(own, words);
    return own;
  };
  return { ...rule, conditions: rule.conditions.map(copy) };
}

/** A separate tax's rule with the tax's own rate on `date` wherever it says
 *  "taxable", shown as the rate it charges (special_rate), each case keeping
 *  how it was put together (caseWordsOf); for a tax charged as a fixed
 *  amount, still "taxable" (it adds nothing to the rate) with that amount.
 *  Null where it taxes the code and the tax has no rate on the date: not
 *  researched, never 0 or a part's rate. */
/** What a case `located` made says of the sale besides where the seller or
 *  buyer is: the original case's predicate, or null where nothing. It can't
 *  settle the case (the location stays open), but shows which cases of two
 *  taxes can't be one sale (combinedOf). Never serialized. */
const locatedCases = new WeakMap<Condition, Condition["resolve"] | null>();
export const locatedCaseOf = (k: Condition): Condition["resolve"] | null | undefined => locatedCases.get(k);

/** A separate tax's rule where its membership isn't settled: conditional
 *  on the location, each of its cases where the sale is in its area (a
 *  settled rule's treatment as one case) beside the case where it isn't,
 *  which owes nothing. A tax owed where the seller is asks about the
 *  seller's location; one owed at the destination, where the buyer receives
 *  it. A rule that charges nothing in any case needs no question. A settled
 *  rule's two cases are a choice; a conditional rule's are prose, since the
 *  facts that decide its cases can't say where the seller is. */
export function located(rule: Rule, sourcing: Sourcing, where: string): Rule {
  const charges = (k: Pick<Condition, "treatment">) => k.treatment === "taxable" || k.treatment === "special_rate";
  if (rule.treatment !== "conditional" && !charges(rule as Pick<Condition, "treatment">) && !rule.conditions.some(charges)) return rule;
  const [inside, outside] = sourcing === "destination"
    ? [`The buyer receives it inside ${where}`, `The buyer doesn't receive it inside ${where}`]
    : [`The sale is made at a seller location inside ${where}`, `The sale is not made at a seller location inside ${where}`];
  const summary = `${rule.summary} Owed only ${sourcing === "destination" ? "where the buyer receives it" : "on a sale made at a seller location"} inside ${where}.`;
  if (rule.treatment === "conditional") {
    const within = rule.conditions.map(({ resolve, ...k }) => {
      const c: Condition = { ...k, when: `${inside}; ${k.when}` };
      if (resolve) locatedCases.set(c, resolve);
      return c;
    });
    const beyond: Condition = { when: outside, treatment: "exempt" };
    locatedCases.set(beyond, null);
    return { ...rule, summary, conditions: [...within, beyond] };
  }
  const choice = { kind: "choice" as const, topic: "seller" as const };
  const { rate, rateClass, base, amount } = rule;
  const here: Condition = { resolve: choice, when: inside, treatment: rule.treatment as Condition["treatment"], ...(rate !== undefined ? { rate } : {}), ...(rateClass ? { rateClass } : {}), ...(base !== undefined ? { base } : {}), ...(amount ? { amount } : {}) };
  const { rate: _r, rateClass: _c, base: _b, amount: _a, ...rest } = rule;
  return { ...rest, treatment: "conditional", summary, conditions: [here, { resolve: choice, when: outside, treatment: "exempt" }] };
}

function priced(rule: Rule | null, rates: TaxRate[], date: string): Rule | null {
  if (!rule || (rule.treatment !== "taxable" && !rule.conditions.some((k) => k.treatment === "taxable"))) return rule;
  const row = rates.find((r) => r.from <= date && date <= r.to);
  if (!row) return null;
  const charged: Pick<Condition, "treatment" | "rate" | "amount"> = row.amount ? { treatment: "taxable", amount: row.amount } : { treatment: "special_rate", rate: row.rate };
  const at = (k: Condition): Condition => {
    if (k.treatment !== "taxable") return k;
    const own: Condition = { ...k, ...charged };
    const words = caseWords.get(k);
    if (words) caseWords.set(own, words);
    return own;
  };
  return { ...rule, ...(row.citation ? { citations: citationsOf([rule, { citations: [row.citation] }]) } : {}), ...(rule.treatment === "taxable" ? (charged as Pick<Rule, "treatment" | "rate" | "amount">) : {}), conditions: rule.conditions.map(at) };
}

const compiled = new WeakMap<RuleSet, CompiledRules>();

/** `rules` compiled: once per rule set, on first use. */
export function compiledOf(rules: RuleSet): CompiledRules {
  let c = compiled.get(rules);
  if (!c) compiled.set(rules, (c = compile(rules)));
  return c;
}

function compile(rules: RuleSet): CompiledRules {
  const keys = new Set([...rules.keys()].map((k) => k.slice(0, k.indexOf("|"))));
  const chainOf = (state: string, part: Pick<RatePart, "kind" | "code">) => keysFor(state, part, rules.scopes).filter((k) => keys.has(k));
  const table = new Map<string, Map<TaxCode, { starts: string[]; segments: Segment[] }>>();
  // One resolver per day asked, shared by every chain and code while the
  // table is built.
  let resolvers = new Map<string, ReturnType<typeof resolverOn>>();
  const resolver = (start: string) => resolvers.get(start) ?? resolvers.set(start, resolverOn(rules, start)).get(start)!;

  /** Every day a rule that can change `code`'s answer on `chain` starts or
   *  stops: under the chain's keys and the keys they follow, for the code,
   *  its broader codes and its narrower ones. */
  const startsOf = (chain: string[], code: TaxCode) => {
    const starts = new Set([""]);
    const seen = new Set<string>();
    const queue = [...chain];
    for (let key = queue.pop(); key !== undefined; key = queue.pop()) {
      if (seen.has(key)) continue;
      seen.add(key);
      for (const c of RELATED.get(code)!)
        for (const r of rules.get(`${key}|${c}`) ?? []) {
          starts.add(r.from);
          if (r.to) starts.add(`${r.to}${AFTER}`);
          if (r.follows) queue.push(r.follows);
        }
    }
    return [...starts].sort();
  };

  const entry = (chain: string[], code: TaxCode) => {
    const id = chain.join(" ");
    const byCode = table.get(id) ?? table.set(id, new Map()).get(id)!;
    let e = byCode.get(code);
    if (e) return e;
    const starts: string[] = [];
    const ruled: Array<Rule | null> = [];
    let last: string | undefined;
    for (const start of startsOf(chain, code)) {
      const rule = resolver(start).chainRule(chain, code);
      const print = printOf(rule);
      if (print === last) continue;
      last = print;
      starts.push(start);
      ruled.push(rule);
    }
    const segments = starts.map((start, i): Segment => {
      const next = starts[i + 1];
      return {
        ...(start ? { from: start.endsWith(AFTER) ? shiftDay(start.slice(0, -1), 1) : start } : {}),
        ...(next !== undefined ? { to: next.endsWith(AFTER) ? next.slice(0, -1) : shiftDay(next, -1) } : {}),
        rule: ruled[i],
      };
    });
    byCode.set(code, (e = { starts, segments }));
    return e;
  };

  const lookup = (chain: string[], code: TaxCode, date: string): Rule | null => {
    if (!chain.length) return null;
    const { starts, segments } = entry(chain, code);
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= date) lo = mid;
      else hi = mid - 1;
    }
    return segments[lo].rule;
  };

  // Every chain a part can ask: a state's state part and its local parts
  // (with and without a one-part key, self-collected or not), each Canadian
  // tax's, and every key a rule follows.
  const chains = new Map<string, string[]>();
  const add = (chain: string[]) => chain.length && chains.set(chain.join(" "), chain);
  // Each state's separate taxes (the registry, not the rule keys: a tax
  // answering only through a shared rule is found too), each with the keys
  // it answers to: its own, then its shared ones.
  const separate = new Map<string, Array<{ tax: string; keys: string[]; rates: TaxRate[]; sourcing: Sourcing; where?: string }>>();
  // The codes each separate-tax key has rules for.
  const codesOf = new Map<string, TaxCode[]>();
  for (const list of rules.values()) {
    const { tax, code } = list[0];
    if (parseTaxKey(tax)?.scope === "additional") codesOf.set(tax, [...(codesOf.get(tax) ?? []), code]);
  }
  for (const [tax, t] of [...(rules.separate ?? [])].sort(([a], [b]) => a.localeCompare(b))) {
    const list = separate.get(tax.slice(0, 2)) ?? separate.set(tax.slice(0, 2), []).get(tax.slice(0, 2))!;
    list.push({ tax, keys: [tax, ...t.scopes], rates: t.rates, sourcing: t.sourcing ?? "seller", where: t.area ?? t.name });
  }
  for (const key of keys) {
    const t = parseTaxKey(key);
    if (t?.scope === "additional") continue;
    if (!t?.state || t.scope === "hst" || t.scope === "provincial") add([key]);
    else {
      const s = t.state;
      add(chainOf(s, { kind: "state", code: "" }));
      add(chainOf(s, { kind: "city", code: "" }));
      for (const code of Object.keys(SELF_COLLECTED[s]?.parts ?? {})) add(chainOf(s, { kind: "city", code }));
      if (t.scope === "part") add(chainOf(s, { kind: "city", code: t.part }));
    }
  }
  // A restricted scope list can produce a chain no default part uses.
  for (const id of rules.scopes?.keys() ?? []) {
    const code = id.slice(3);
    add(chainOf(id.slice(0, 2), { kind: code.startsWith("45:") ? "state" : "city", code }));
  }
  for (const list of rules.values()) for (const r of list) if (r.follows) add([r.follows]);
  for (const chain of chains.values()) for (const code of CODES) entry(chain, code);
  resolvers = new Map();

  /** The resolver for one day a separate tax is asked on; a few days kept
   *  (a separate tax has too many keys to compile for every day ahead). */
  const days = new Map<string, ReturnType<typeof resolverOn>>();
  const daily = (date: string) => {
    let r = days.get(date);
    if (!r) {
      if (days.size >= 32) days.clear();
      days.set(date, (r = resolverOn(rules, date)));
    }
    return r;
  };

  /** A separate tax's rule for a code on a day: its keys asked as a chain
   *  (its own key, then its shared ones), as a part asks its keys, so the
   *  key with a rule in force that day decides, a narrower code's own rule
   *  makes the broad code conditional on the kind, and an unverified earlier
   *  period is unknown rather than answered by a shared key. A kind split
   *  from siblings that no key names is taxed as those siblings are, a
   *  sibling the tax has no rule for not being subject to it. */
  const additionalRule = (keys: string[], code: TaxCode, date: string): Rule | null => {
    const rule = ownCases(daily(date).chainRule(keys, code));
    const anchor = splitKind(code);
    const sources = splitSources(code);
    if (rule || !sources.length || keys.some((k) => RELATED.get(code)!.some((c) => beforeVerification(rules, k, c, date)))
      || keys.some((k) => [anchor, ...NARROWER.get(anchor)!].some((c) => ruleOn(rules, k, c, date)))) return rule;
    const each = sources.map((s) => additionalRule(keys, s, date));
    if (!each.some((r) => r)) return null;
    const first = each[0];
    if (first && each.every((r) => r && !differs(r, first) && JSON.stringify(r.conditions) === JSON.stringify(first.conditions))) return { ...first, code };
    const kinds = sources.map((s, i): Kind => [kind(s), each[i] ?? { tax: keys[0], code: s, from: "0000-01-01", fromIs: "effective", treatment: "exempt", summary: "Not subject to this tax.", conditions: [], citations: [] }, s]);
    return dependsOn(keys[0], code, kinds);
  };

  return {
    additionalFor(state, parts, code, date, areas) {
      const found: { tax: string; rule: Rule | null }[] = [];
      // A tax on the code, on a narrower code, on a broader code it
      // inherits, or, for a kind split from siblings, on those siblings.
      const above: TaxCode[] = [];
      for (let c = parentOf(code); c; c = parentOf(c)) above.push(c);
      const sources = splitSources(code);
      const reaches = (c: TaxCode) => c === code || c.startsWith(`${code}.`) || above.includes(c) || sources.includes(c);
      for (const { tax, keys: own, rates, sourcing, where } of separate.get(state) ?? []) {
        // A tax with no rule on any code that reaches this one doesn't apply.
        const ruled = own.filter((k) => codesOf.has(k));
        const near = ruled.flatMap((k) => codesOf.get(k)!.filter(reaches));
        if (!near.length) continue;
        // The address's matched geography supersedes the general rate parts;
        // without it, a tax keyed to a part is where the parts are. A missing
        // observation cannot establish that the address is outside.
        const named = parseTaxKey(tax);
        const part = named?.scope === "additional" ? named.part : "";
        const membership = areas ? areas.get(tax) ?? "unknown" : !part ? "unknown" : parts.some((p) => p.code === part) ? "inside" : "outside";
        if (membership === "outside") continue;
        const unpriced = additionalRule(ruled, code, date);
        // Before the first verified date the evidence cannot establish zero.
        const relevant = (c: TaxCode) => ruled.some((k) => beforeVerification(rules, k, c, date) || ruleOn(rules, k, c, date));
        if (!unpriced && !near.some(relevant)) continue;
        const rule = priced(unpriced, rates, date);
        // Settled where the address is inside and is where the tax is owed:
        // the destination, or the seller's own location (site=seller).
        const settled = membership === "inside" && (sourcing === "destination" || !areas?.sellerUnknown);
        const place = areas?.places?.get(tax) ?? parts.find((p) => p.code === part)?.name ?? where ?? tax;
        found.push({ tax, rule: rule && !settled ? located(rule, sourcing, place) : rule });
      }
      return found;
    },
    ruleFor: (state, part, code, date) => ownCases(lookup(chainOf(state, part), code, date)),
    chainOf,
    segments: (chain, code) => (chain.length ? entry(chain, code).segments : [{ rule: null }]),
    chains: [...chains.values()],
  };
}
