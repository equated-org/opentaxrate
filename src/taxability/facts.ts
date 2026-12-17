import { z } from "zod";
import { parentOf, type TaxCode } from "./codes.js";
import type { Taxability } from "./index.js";
import type { RuleSet } from "./rules/index.js";

type Group = "item" | "sale" | "buyer" | "order";

// Some legacy outcome prompts cover multiple fields. Preserve those prompts
// while discovery asks one question per field.
function fact<T extends z.ZodBoolean | z.ZodEnum>(group: Group, schema: T, question: string, prompt = question) {
  return { group, schema, question, prompt };
}

// The field name is also the original flat key stored in rule predicates.
// Omission is unknown. Business use means exclusively business use.
const registry = {
  use: fact("buyer", z.enum(["personal", "business", "mixed"]), "How is the software purchased and used?"),
  businessBuyer: fact("buyer", z.boolean(), "Is the purchaser a business?"),
  directBusinessUse: fact("buyer", z.boolean(), "Is the purchase used directly in the business?"),
  enterpriseSystem: fact("item", z.boolean(), "Is this part of an enterprise system?", "How is the software used and is it part of an enterprise system?"),
  primaryService: fact("item", z.enum(["data_processing_or_information", "other"]), "Is the primary service data processing or information?"),
  consumption: fact("sale", z.enum(["home", "on_premises", "off_premises"]), "Where will the food be consumed?"),
  sellerProvidesUtensils: fact("sale", z.boolean(), "Does the seller provide eating utensils?"),
  deliverySupply: fact("order", z.enum(["with_goods", "separate"]), "Is delivery supplied separately from the goods?"),
  rentalTaxBasis: fact("sale", z.enum(["receipts", "acquisition"]), "How does the lessor pay tax?"),
  deliveryOptional: fact("order", z.boolean(), "Was delivery optional?", "Was delivery optional and separately stated?"),
  deliverySeparatelyStated: fact("order", z.boolean(), "Is the delivery charge shown separately?"),
  deliveryChargeBeforeTitle: fact("order", z.boolean(), "Was the delivery charge incurred before ownership transferred?"),
  deliveryCharge: fact("order", z.enum(["transportation_only", "includes_handling_or_packing"]), "What does the delivery charge cover?", "What does the delivery charge cover and is it separately stated?"),
  diaper: fact("item", z.enum(["disposable", "reusable_cloth"]), "Which kind of diaper is being sold?"),
  lessorPaidPurchaseTax: fact("sale", z.boolean(), "Did the lessor pay tax when buying the goods?"),
  programmingSeparatelyStated: fact("order", z.boolean(), "Is programming listed separately from software?"),
  softwareDelivery: fact("item", z.enum(["physical", "download_only", "load_and_leave"]), "How was the software delivered?"),
};

export type FactField = keyof typeof registry;
const fields = Object.keys(registry) as FactField[];
const shape = Object.fromEntries(fields.map(k => [k, registry[k].schema])) as {
  [K in FactField]: typeof registry[K]["schema"];
};
export const saleFacts = z.strictObject(shape).partial();
export type SaleFacts = z.infer<typeof saleFacts>;

export function outcomePrompt(key: FactField) {
  return registry[key].prompt;
}

// Only the HTTP boundary accepts grouped names. Rules, cache keys, history
// and outcome predicates keep their existing flat representation.
function groupSchema(group: Group) {
  return z.strictObject(Object.fromEntries(fields
    .filter(field => registry[field].group === group)
    .map(field => [field, saleFacts.shape[field]]))).optional();
}

const requestFacts = saleFacts.extend({
  item: groupSchema("item"),
  sale: groupSchema("sale"),
  buyer: groupSchema("buyer"),
  order: groupSchema("order"),
});

export function parseFacts(value: unknown): SaleFacts {
  const input = requestFacts.parse(value);
  const flat: Record<string, unknown> = {};
  for (const field of fields) {
    const legacy = input[field];
    const grouped = input[registry[field].group]?.[field];
    if (legacy !== undefined && grouped !== undefined && legacy !== grouped)
      throw new Error(`Conflicting values for ${field}`);
    if (legacy !== undefined || grouped !== undefined) flat[field] = legacy ?? grouped;
  }
  return saleFacts.parse(flat);
}

function factDefinition(field: FactField) {
  const { schema, question } = registry[field];
  return schema instanceof z.ZodEnum
    ? { type: "enum" as const, values: schema.options, question }
    : { type: "boolean" as const, question };
}

export type FactDefinitions = Record<string, ReturnType<typeof factDefinition>>;

export function definitionsFor(keys: Set<FactField>): FactDefinitions {
  return Object.fromEntries(fields.filter(k => keys.has(k)).map(k => [`${registry[k].group}.${k}`, factDefinition(k)]));
}

// A product can inherit a broader rule. A child's predicates cannot settle
// its parent. Only advertise fields actually used by reviewed rules.
export function productFacts(code: TaxCode, rules: RuleSet): FactDefinitions {
  const codes = new Set<TaxCode>();
  for (let c: TaxCode | null = code; c; c = parentOf(c)) codes.add(c);
  const keys = new Set<FactField>();
  for (const rows of rules.values()) {
    if (!codes.has(rows[0].code)) continue;
    for (const rule of rows) {
      for (const { resolve } of rule.conditions) {
        if (resolve?.kind !== "facts") continue;
        for (const match of resolve.match)
          for (const field of fields) if (match[field] !== undefined) keys.add(field);
      }
    }
  }
  return definitionsFor(keys);
}

// Use only surviving alternatives. A missing rule or a manual choice must
// never turn into a question that a transaction field cannot answer.
export function addNeededFacts(item: Taxability, supplied: SaleFacts = {}) {
  if (item.treatment !== "conditional" || !item.outcomes) return;
  const keys = new Set<FactField>();
  for (const outcome of item.outcomes) {
    for (const match of outcome.anyOf ?? (outcome.facts ? [outcome.facts] : [])) {
      for (const field of fields) {
        if (match[field] !== undefined && supplied[field] === undefined) keys.add(field);
      }
    }
  }
  if (keys.size) item.neededFacts = definitionsFor(keys);
}
