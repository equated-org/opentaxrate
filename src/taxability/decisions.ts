import { createHash } from "node:crypto";
import { z } from "zod";
import type { Condition, Rule } from "./rules/index.js";

// Omission is unknown. Business use means exclusively business use.
export const saleFacts = z.strictObject({
  use: z.enum(["personal", "business", "mixed"]),
  businessBuyer: z.boolean(),
  directBusinessUse: z.boolean(),
  enterpriseSystem: z.boolean(),
  primaryService: z.enum(["data_processing_or_information", "other"]),
  consumption: z.enum(["home", "on_premises", "off_premises"]),
  sellerProvidesUtensils: z.boolean(),
  deliverySupply: z.enum(["with_goods", "separate"]),
  rentalTaxBasis: z.enum(["receipts", "acquisition"]),
  deliveryOptional: z.boolean(),
  deliverySeparatelyStated: z.boolean(),
  deliveryChargeBeforeTitle: z.boolean(),
  deliveryCharge: z.enum(["transportation_only", "includes_handling_or_packing"]),
  diaper: z.enum(["disposable", "reusable_cloth"]),
  lessorPaidPurchaseTax: z.boolean(),
  programmingSeparatelyStated: z.boolean(),
  softwareDelivery: z.enum(["physical", "download_only", "load_and_leave"]),
}).partial();

export type SaleFacts = z.infer<typeof saleFacts>;
type Field = keyof SaleFacts;
const fields = (m: SaleFacts) => Object.keys(m) as Field[];

export const resolution = z.discriminatedUnion("kind", [
  // Any alternative can qualify. All fields in one alternative must match.
  z.strictObject({ kind: z.literal("facts"), match: z.array(saleFacts.refine(m => fields(m).length > 0)).min(1) }),
  z.strictObject({ kind: z.literal("choice"), topic: z.enum([
    "beverage_sale", "clothing", "construction", "shipping", "food_sale", "catering", "bakery", "preparation",
    "holiday", "health_product", "rental", "service", "repair", "software", "use", "prescription",
  ]) }),
  z.strictObject({ kind: z.literal("jurisdiction"), reason: z.enum(["local_rule", "rate_class"]) }),
  z.strictObject({ kind: z.literal("calculation"), reason: z.enum(["allocation", "basket"]) }),
  z.strictObject({ kind: z.literal("research"), reason: z.enum(["missing_rate", "statutory_scope"]) }),
]);
export type Resolution = z.infer<typeof resolution>;

export function validDecisions(rule: Pick<Rule, "conditions" | "treatment">): boolean {
  const cases = rule.conditions;
  if (rule.treatment !== "conditional") return cases.every(c => !c.resolve);
  const first = cases[0]?.resolve;
  if (!first) return false;
  if (first.kind === "choice" && (cases.length < 2 || new Set(cases.map(c => c.when.trim())).size !== cases.length)) return false;
  const previous: SaleFacts[] = [];
  for (const c of cases) {
    const d = c.resolve;
    if (!d || d.kind !== first.kind) return false;
    if ((d.kind === "facts" || d.kind === "choice") && c.treatment === "special_rate" && c.rate === undefined) return false;
    if (d.kind === "facts") {
      // Every pair of alternatives across branches must disagree on some shared field.
      if (d.match.some(m => previous.some(p => !fields(m).some(k => p[k] !== undefined && p[k] !== m[k])))) return false;
      previous.push(...d.match);
    } else if (JSON.stringify(d) !== JSON.stringify(first)) return false;
  }
  return true;
}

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
  const d = cases[0]?.resolve;
  if (!d) return { kind: cases.some(c => c.code) ? "product" : "legacy" };
  if (d.kind === "choice") {
    const id = digest([rule.tax, rule.code, rule.from, rule.to, d.topic,
      cases.map(c => [c.when, c.treatment, c.rate, c.base])]);
    const options = cases.map(c => ({ id: digest([id, c.when]), label: c.when }));
    const selected = input.choices[id];
    if (selected === undefined) return { kind: "choice", id, topic: d.topic, options };
    const index = options.findIndex(o => o.id === selected);
    if (index < 0) throw new Error("Unknown taxability option");
    return { kind: "matched", index, id };
  }
  if (d.kind !== "facts") return d;
  const missing = new Set<Field>();
  for (const [index, c] of cases.entries()) {
    if (c.resolve?.kind !== "facts") continue;
    for (const m of c.resolve.match) {
      if (fields(m).some(k => input.facts[k] !== undefined && input.facts[k] !== m[k])) continue;
      const needed = fields(m).filter(k => input.facts[k] === undefined);
      if (!needed.length) return { kind: "matched", index };
      for (const key of needed) missing.add(key);
    }
  }
  return missing.size ? { kind: "facts", missing: [...missing] } : { kind: "unmatched" };
}

export function shownCondition(c: Condition): Condition {
  if (!c.resolve) return c;
  const { resolve, ...shown } = c;
  return shown;
}
