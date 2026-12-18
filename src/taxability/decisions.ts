import { createHash } from "node:crypto";
import { z } from "zod";
import type { Condition, Rule } from "./rules/index.js";
import { both, factMatch, holds, saleFacts, type FactMatch, type SaleFacts } from "./facts.js";
export { factMatch, saleFacts, type FactMatch, type SaleFacts } from "./facts.js";

type Field = keyof SaleFacts;
const fields = (m: FactMatch) => Object.keys(m) as Field[];
// No sale passes both alternatives: they disagree on a field they share
// (two values, or two ranges with no number in common).
const disjoint = (a: FactMatch, b: FactMatch) => fields(a).some(k => b[k] !== undefined && both(a[k], b[k]) === null);

export const resolution = z.discriminatedUnion("kind", [
  // Any alternative can qualify. All fields in one alternative must match.
  z.strictObject({ kind: z.literal("facts"), match: z.array(factMatch.refine(m => fields(m).length > 0)).min(1) }),
  z.strictObject({ kind: z.literal("choice"), topic: z.enum([
    "beverage_sale", "clothing", "construction", "shipping", "food_sale", "catering", "bakery", "preparation",
    "holiday", "health_product", "rental", "service", "repair", "software", "use", "prescription", "seller", "buyer",
  ]) }),
  z.strictObject({ kind: z.literal("jurisdiction"), reason: z.enum(["local_rule", "rate_class"]) }),
  z.strictObject({ kind: z.literal("calculation"), reason: z.enum(["allocation", "basket"]) }),
  z.strictObject({ kind: z.literal("research"), reason: z.enum(["missing_rate", "statutory_scope"]) }),
]);
export type Resolution = z.infer<typeof resolution>;

/** A case the engine can price: its own rate, or the rate each part publishes for a class. */
const chargeable = (c: Condition) => c.treatment !== "special_rate" || c.rate !== undefined || c.rateClass !== undefined;

export function validDecisions(rule: Pick<Rule, "conditions" | "treatment">): boolean {
  const cases = rule.conditions;
  const previous: Array<{ match: FactMatch; outcome: string }> = [];
  // Two alternatives of different branches must disagree on some shared field, unless the
  // branches give the same answer: then it doesn't matter which of them a sale falls in.
  const apart = (c: Condition, match: FactMatch[]) => {
    const outcome = JSON.stringify([c.treatment, c.rate, c.rateClass, c.base, c.bands]);
    if (match.some(m => previous.some(p => p.outcome !== outcome && !disjoint(m, p.match)))) return false;
    previous.push(...match.map(m => ({ match: m, outcome })));
    return true;
  };
  // A settled rule's exceptions stay prose unless facts can place the sale
  // in one. Such an exception needs a rate the engine can charge, and no
  // sale may fall in two of them.
  if (rule.treatment !== "conditional") {
    return cases.every(c => !c.resolve || (c.resolve.kind === "facts"
      && chargeable(c) && apart(c, c.resolve.match)));
  }
  // Facts branches first; any others are the rest of the rule, one kind for
  // all of them (one blocker, or one choice among them), reached only when
  // the facts sent fit none of the facts branches.
  if (!cases.length || cases.some(c => !c.resolve)) return false;
  const n = factsBranches(cases);
  for (const c of cases.slice(0, n)) if (!chargeable(c) || !apart(c, (c.resolve as { match: FactMatch[] }).match)) return false;
  const rest = cases.slice(n);
  const first = rest[0]?.resolve;
  if (!first) return true;
  if (first.kind === "choice" && (rest.length < 2 || new Set(rest.map(c => c.when.trim())).size !== rest.length)) return false;
  for (const c of rest) {
    if (JSON.stringify(c.resolve) !== JSON.stringify(first)) return false;
    if (first.kind === "choice" && !chargeable(c)) return false;
  }
  return true;
}

/** How many of a rule's cases, from the first, facts decide. */
const factsBranches = (cases: Condition[]) => {
  const n = cases.findIndex(c => c.resolve?.kind !== "facts");
  return n < 0 ? cases.length : n;
};

export const decisionInput = z.strictObject({
  facts: saleFacts.default({}),
  choices: z.record(z.string(), z.string()).default({}),
});
type Input = z.output<typeof decisionInput>;
type Decision =
  | { kind: "matched"; index: number; id?: string }
  | { kind: "facts"; missing: Field[] }
  | { kind: "choice"; id: string; topic: string; options: { id: string; label: string }[] }
  | Exclude<Resolution, { kind: "facts" | "choice" }>
  | { kind: "product" | "legacy" | "unmatched" };

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 24);

// Never interpret prose or accept a caller-supplied rate. Bind a selection to
// the precise question and its outcomes, even across a data refresh.
export function decide(rule: Rule, input: Input): Decision {
  const cases = rule.conditions;
  if (!cases[0]?.resolve) return { kind: cases.some(c => c.code) ? "product" : "legacy" };
  // The facts branches first: a match settles it, a missing fact is asked.
  const n = factsBranches(cases);
  const missing = new Set<Field>();
  for (const [index, c] of cases.slice(0, n).entries()) {
    if (c.resolve?.kind !== "facts") continue;
    for (const m of c.resolve.match) {
      if (fields(m).some(k => input.facts[k] !== undefined && !holds(input.facts[k], m[k]))) continue;
      const needed = fields(m).filter(k => input.facts[k] === undefined && !holds(undefined, m[k]));
      if (!needed.length) return { kind: "matched", index };
      for (const key of needed) missing.add(key);
    }
  }
  if (missing.size) return { kind: "facts", missing: [...missing] };
  // The rest of the rule, where the facts fit no branch: its choice or its blocker.
  const rest = cases.slice(n);
  const d = rest[0]?.resolve;
  if (!d) return { kind: "unmatched" };
  if (d.kind === "choice") {
    const id = digest([rule.tax, rule.code, rule.from, rule.to, d.topic,
      rest.map(c => [c.when, c.treatment, c.rate, c.base, ...(c.bands ? [c.bands] : [])])]);
    const options = rest.map(c => ({ id: digest([id, c.when]), label: c.when }));
    const selected = input.choices[id];
    if (selected === undefined) return { kind: "choice", id, topic: d.topic, options };
    const index = options.findIndex(o => o.id === selected);
    if (index < 0) throw new Error("Unknown taxability option");
    return { kind: "matched", index: n + index, id };
  }
  return d as Exclude<Resolution, { kind: "facts" | "choice" }>;
}

/** The exception of a settled rule that the facts place the sale in: every
 *  field of one of its alternatives was sent and holds. Undefined when a
 *  field is missing without an explicit absence test or fails, and the rule's usual treatment stands. */
export function exceptionFor(rule: Pick<Rule, "conditions" | "treatment">, facts: SaleFacts): number | undefined {
  if (rule.treatment === "conditional") return undefined;
  const index = rule.conditions.findIndex(c => c.resolve?.kind === "facts"
    && c.resolve.match.some(m => fields(m).every(k => holds(facts[k], m[k]))));
  return index < 0 ? undefined : index;
}

export function shownCondition(c: Condition): Condition {
  if (!c.resolve) return c;
  const { resolve, ...shown } = c;
  return shown;
}
