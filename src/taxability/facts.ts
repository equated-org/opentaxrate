import { z } from "zod";
import { parentOf, type TaxCode } from "./codes.js";
import type { Taxability } from "./index.js";
import type { RuleSet } from "./rules/index.js";

type Group = "item" | "sale" | "buyer" | "order";
type Unit = "percent" | "dollars" | "count" | "days" | "fluid_ounces";
type FieldSchema = z.ZodBoolean | z.ZodEnum | z.ZodNumber;

// Some legacy outcome prompts cover multiple fields. Preserve those prompts
// while discovery asks one question per field.
function fact<T extends FieldSchema>(group: Group, schema: T, question: string, prompt = question) {
  return { group, schema, question, prompt };
}

/** A fact that only means something for some products. Its rules may only be
 *  on those codes and the ones under them (factOutOfPlace), so a caller
 *  selling anything else is never asked it. */
function productFact<T extends FieldSchema>(codes: readonly TaxCode[], group: Group, schema: T, question: string) {
  return { ...fact(group, schema, question), codes };
}

// A number says how much; the rule holds the threshold. A percent is 0 to
// 100 (80 means 80%), never a fraction; money and counts are never negative.
const BOUNDS: Record<Unit, { min: number; max?: number; integer?: true }> = {
  percent: { min: 0, max: 100 },
  dollars: { min: 0 },
  count: { min: 0, integer: true },
  days: { min: 0 },
  fluid_ounces: { min: 0 },
};
const units = new Map<z.ZodNumber, Unit>();
function amount(unit: Unit) {
  const { min, max, integer } = BOUNDS[unit];
  let schema = z.number().min(min);
  if (max !== undefined) schema = schema.max(max);
  if (integer) schema = schema.int();
  units.set(schema, unit);
  return schema;
}

// The field name is also the original flat key stored in rule predicates.
// Omission is unknown. Business use means exclusively business use.
// A field describes the sale, never a named city, state, tax or law: one
// place's threshold is a number here, and its rule holds the comparison.
const registry = {
  use: fact("buyer", z.enum(["personal", "business", "mixed"]), "Will the purchase be used only for personal purposes, only for business, or both?"),
  businessBuyer: fact("buyer", z.boolean(), "Is the purchaser a business?"),
  directBusinessUse: fact("buyer", z.boolean(), "Is the purchase used directly in the customer's business operations?"),
  exemptStatus: fact("buyer", z.enum(["none", "disabled_individual"]), "Is the buyer a person with a disability or buying on their behalf (disabled individual), or neither (none)?"),
  enterpriseSystem: fact("item", z.boolean(), "Is the software part of an integrated business-wide software system?", "How is the software used, and is it part of an integrated business-wide software system?"),
  primaryService: fact("item", z.enum(["data_processing_or_information", "other"]), "Is the main service processing data or providing information to the customer, or something else?"),
  heated: fact("item", z.boolean(), "Is it sold hot, or heated by the seller?"),
  preparation: fact("item", z.enum(["as_packaged", "cut_or_repackaged", "combined_by_seller", "cooked_by_seller"]), "Was the food sold in its existing package, cut or repackaged, made by combining ingredients, or cooked by the seller?"),
  needsCooking: fact("item", z.boolean(), "Does the buyer have to cook it before eating?"),
  servings: fact("item", amount("count"), "How many servings or pieces are sold together for one price?"),
  unitPrice: fact("item", amount("dollars"), "What is the price of one item, pair or other unit sold, in dollars?"),
  prescriptionRequired: fact("item", z.boolean(), "Can this drug legally be dispensed only on a prescription from a qualified health professional?"),
  prescription: fact("item", z.boolean(), "Is it sold on a licensed practitioner's prescription?"),
  sweetened: fact("item", z.boolean(), "Does the drink contain a natural or artificial sweetener?"),
  abv: fact("item", amount("percent"), "What is its alcohol by volume, in percent?"),
  alcoholKind: fact("item", z.enum(["beer", "wine", "spirits"]), "Is the drink beer, wine or spirits (a mixed drink is spirits)?"),
  carbonated: fact("item", z.boolean(), "Is the drink carbonated?"),
  containsMilk: fact("item", z.boolean(), "Does the drink contain milk or a milk substitute?"),
  foodKind: fact("item", z.enum(["candy", "soft_drink", "snack", "supplement", "staple", "other"]), "Is the food candy, a soft drink, a snack, a dietary supplement, a grocery staple or something else?"),
  containerOunces: fact("item", amount("fluid_ounces"), "How many fluid ounces does one container hold?"),
  packaging: fact("item", z.enum(["sealed_by_maker", "packed_ahead_by_seller", "packed_at_sale", "self_serve", "dispensed"]),
    "How is it packaged when sold: sealed by the maker, packed ahead by the seller, packed for this sale, taken by the customer from a self-serve bar, or dispensed into a cup or glass?"),
  groceryForm: fact("item", z.boolean(), "Is it sold in the form, quantity and packaging a grocery store ordinarily sells it (a pint of ice cream, a sealed carton, a dozen bagels)?"),
  buildingPart: fact("item", z.enum(["structure", "plumbing_electrical", "mechanical_equipment", "appliance", "fixture", "machinery"]),
    "What part of the building is the work on: the structure (walls, roof, windows, floors), plumbing or electrical lines, mechanical equipment (heating and cooling, a furnace, a water heater, an elevator), an appliance, a fixture, or machinery?"),
  paymentProgram: fact("order", z.enum(["none", "medicaid", "medicare", "snap", "wic"]), "Is the sale paid for through Medicaid, Medicare, SNAP or WIC benefits?"),
  goodsShare: fact("order", amount("percent"), "What percent of the total charge is for goods, parts, software or digital products handed over to the buyer (0 if none)?"),
  contractType: fact("order", z.enum(["lump_sum", "time_and_materials", "sale_and_install"]),
    "Is the job priced as one agreed total (lump sum), by time and materials, or as a retailer's sale of goods with installation?"),
  attachedToRealProperty: fact("item", z.boolean(), "Is it installed so that it becomes part of a building or land?"),
  consumption: fact("sale", z.enum(["home", "on_premises", "off_premises"]), "Will the customer eat or drink it at home, at the seller's location, or elsewhere away from the seller?"),
  // amusement: a place charging admission (not a park, marina or
  // campground), or a concession selling inside one. licensed_professional
  // includes a health practitioner furnishing to their own patient. vending
  // includes an unattended micro market. deli: a delicatessen, on its own or
  // in a store; each rule says whether it counts as an eating place.
  // government: a government body as the seller (a buyer's is exemptStatus).
  sellerType: fact("sale", z.enum([
    "grocery", "convenience_store", "deli", "restaurant", "bar", "bakery", "caterer", "vending", "pharmacy", "liquor_store",
    "producer", "lodging", "amusement", "vehicle_rental", "private_club", "licensed_professional", "government", "other",
  ]), "What kind of business is the seller? Producer means the maker of the product; amusement includes a venue charging admission or a concession there; vending includes unattended markets."),
  sellerSnapRetailer: fact("sale", z.boolean(), "Is the seller authorized to accept SNAP food benefits?"),
  sellerPreparedFoodShare: fact("sale", amount("percent"), "What percentage of the seller's sales revenue comes from prepared food?"),
  sellerAnnualSales: fact("sale", amount("dollars"), "What are the seller's annual sales, in dollars?"),
  sellerRooms: fact("sale", amount("count"), "How many rooms does the lodging seller have available?"),
  soldBy: fact("sale", z.enum(["item", "weight_or_volume"]), "Is it sold by the item, or by weight or volume?"),
  sellerProvidesUtensils: fact("sale", z.boolean(), "Does the seller provide eating utensils, handed over or packaged with the food?"),
  utensilsAvailable: fact("sale", z.boolean(), "Does the seller make eating utensils available for customers to take (a self-serve napkin, fork or straw station)?"),
  sellerSellsMeals: fact("sale", z.boolean(), "Does the business, or the separate department making this sale, also sell meals or drinks for immediate consumption?"),
  sellerHasSeating: fact("sale", z.boolean(), "Does the seller provide tables, seats or another place to eat?"),
  rentalDays: fact("sale", amount("days"), "How many days is the rental or stay?"),
  propertyType: fact("sale", z.enum(["residential", "commercial"]), "Is the property residential or commercial?"),
  workType: fact("sale", z.enum(["new_construction", "improvement", "repair", "maintenance", "fabrication"]), "Is the work new construction, an improvement, a repair, routine maintenance, or fabrication (making goods, or altering them into a new or different item)?"),
  stayType: fact("sale", z.enum(["transient", "permanent_resident"]), "Is the customer staying as a temporary guest (transient), or living there as their permanent home?"),
  deliverySupply: fact("order", z.enum(["with_goods", "separate"]), "Is delivery part of the sale of the goods, or sold as a separate service?"),
  rentalTaxBasis: fact("sale", z.enum(["receipts", "acquisition"]), "Does the rental company pay tax on the rental payments received (receipts) or on its purchase cost of the rented item (acquisition)?"),
  deliveryOptional: fact("order", z.boolean(), "Was delivery optional?", "Was delivery optional and separately stated?"),
  deliverySeparatelyStated: fact("order", z.boolean(), "Is the delivery charge shown separately?"),
  deliveryChargeBeforeTitle: fact("order", z.boolean(), "Was the delivery charge incurred before the buyer became the owner of the goods?"),
  deliveryCharge: fact("order", z.enum(["transportation_only", "includes_handling_or_packing"]), "What does the delivery charge cover?", "What does the delivery charge cover and is it separately stated?"),
  deliveryMethod: fact("order", z.enum(["common_carrier", "mail", "seller_vehicle", "third_party_platform", "pickup"]), "Is the order delivered by a shipping company or courier (common carrier), postal mail, the seller's vehicle, a third-party delivery platform, or picked up by the buyer?"),
  deliveryChargeBasis: fact("order", z.enum(["actual_cost", "flat_or_marked_up"]), "Is the delivery charge the actual cost, or a flat or marked-up amount?"),
  laborSeparatelyStated: fact("order", z.boolean(), "Is labor shown separately from parts or materials?"),
  serviceChargeOptional: fact("order", z.boolean(), "May the customer decline the service charge?"),
  serviceChargeToStaff: fact("order", z.boolean(), "Is the entire mandatory service charge or gratuity passed on to the employees who serve the customer?"),
  diaper: fact("item", z.enum(["disposable", "reusable_cloth"]), "Which kind of diaper is being sold?"),
  lessorPaidPurchaseTax: fact("sale", z.boolean(), "Did the lessor pay tax when buying the goods?"),
  programmingSeparatelyStated: fact("order", z.boolean(), "Is the charge for programming listed separately from the software charge?"),
  softwareDelivery: fact("item", z.enum(["physical", "download_only", "load_and_leave"]), "Was the software delivered on physical media, downloaded electronically, or installed by the seller without leaving physical media with the customer (load and leave)?"),
  workedOn: productFact(["service.goods"], "item",
    z.enum(["clothing", "other_textile", "motor_vehicle", "aircraft", "boat", "bicycle", "appliance", "electronics", "jewelry_or_watch", "furniture", "machinery", "other"]),
    "What kind of thing is being repaired, cleaned or worked on? Motor vehicle is one made for public roads (a car, truck or motorcycle); an off-road vehicle or a trailer is other. Other textile is curtains, bedding and the like; appliance is a household appliance; electronics includes computers and televisions; machinery is business or industrial equipment."),
  portion: productFact(["food.prepared.bakery", "food.prepared.salad", "food.candy", "food.snack", "food.soft_drink"], "item",
    z.enum(["single", "several_singles", "whole_loaf_pie_or_cake", "other_larger_item"]),
    "Is the item one portion for one person (a cookie, a slice, a small bag), several such portions sold together (six bagels, a box or bouquet of cookies), a whole loaf, pie or cake, or another larger item to share (a torte, a family-size bag, a quart of salad)?"),
  sellerFleetSize: productFact(["travel.vehicle"], "sale", amount("count"), "How many vehicles of its own, or that it leases, does the seller have available to rent out? Cars other owners list through the seller (car sharing) don't count."),
  usedInProduction: productFact(["clothing.work_safety", "rental"], "buyer", z.boolean(),
    "Will the buyer use it directly in making or processing goods for sale, or in mining, farming or running a utility (worn by production workers, or equipment on the production line)?"),
  sellerAlcoholLicense: productFact(["alcohol", "food.prepared"], "sale", z.enum(["none", "beer", "beer_and_wine", "full"]),
    "What may the seller serve under its alcohol license: nothing (no license), beer only, beer and wine, or all drinks including spirits?"),
};

export type FactField = keyof typeof registry;
const fields = Object.keys(registry) as FactField[];
const shape = Object.fromEntries(fields.map(k => [k, registry[k].schema])) as {
  [K in FactField]: typeof registry[K]["schema"];
};
export const saleFacts = z.strictObject(shape).partial();
export type SaleFacts = z.infer<typeof saleFacts>;

/** How a rule tests a number: one bound, or a lower and an upper one. */
export interface Range { lt?: number; lte?: number; gt?: number; gte?: number }

// Null when no number can satisfy the bounds.
function span(r: Range) {
  const low = r.gt !== undefined ? { at: r.gt, open: true } : { at: r.gte ?? -Infinity, open: false };
  const high = r.lt !== undefined ? { at: r.lt, open: true } : { at: r.lte ?? Infinity, open: false };
  return low.at < high.at || (low.at === high.at && !low.open && !high.open) ? { low, high } : null;
}

const range = z.strictObject({ lt: z.number(), lte: z.number(), gt: z.number(), gte: z.number() }).partial()
  .refine(r => Object.keys(r).length > 0, "a range needs a bound")
  .refine(r => (r.lt === undefined || r.lte === undefined) && (r.gt === undefined || r.gte === undefined), "one lower and one upper bound at most")
  .refine(r => span(r) !== null, "no number is in this range");

/** How a rule tests an enum beyond one value: any of the values listed, or
 *  any value but those listed ("any other seller", which stays true when the
 *  field gains a value). */
export type Among = { in: string[] } | { not: string[] };

/** An authored fallback scoped to omission of an existing fact. The caller
 * satisfies this predicate by omitting the field. */
export type Absent = { absent: true };
export const isAbsent = (test: unknown): test is Absent => typeof test === "object" && test !== null && "absent" in test && test.absent === true;
const absent = z.strictObject({ absent: z.literal(true) });

/** One alternative of a rule's facts: every field named must hold. A
 *  boolean is its value; an enum is its value or a set of them; a number is
 *  a range, since the rule holds the threshold and the caller sends the
 *  amount. An explicit absence test passes when the field was omitted. */
export type FactMatch = { [K in FactField]?: Absent | (NonNullable<SaleFacts[K]> extends number ? Range
  : NonNullable<SaleFacts[K]> extends string ? SaleFacts[K] | Among : SaleFacts[K]) };
export const factMatch = z.strictObject(Object.fromEntries(fields.map(k => {
  const schema: FieldSchema = registry[k].schema;
  if (schema instanceof z.ZodNumber) return [k, z.union([range, absent])];
  if (!(schema instanceof z.ZodEnum)) return [k, z.union([schema, absent])];
  const distinct = (list: unknown[]) => new Set(list).size === list.length;
  return [k, z.union([schema, absent,
    z.strictObject({ in: z.array(schema).min(2).refine(distinct, "a value is listed twice") }),
    z.strictObject({ not: z.array(schema).min(1).refine(distinct, "a value is listed twice") })])];
}))).partial() as unknown as z.ZodType<FactMatch>;

const isAmong = (test: unknown): test is Among => typeof test === "object" && test !== null && ("in" in test || "not" in test);
const isRange = (test: unknown): test is Range => typeof test === "object" && test !== null && !isAmong(test) && !isAbsent(test);
/** An enum test as the values it takes, or the values it leaves out. */
const among = (test: unknown): Among => (isAmong(test) ? test : { in: [test as string] });

/** Whether a supplied value passes one field's test. */
export function holds(value: SaleFacts[FactField], test: FactMatch[FactField]): boolean {
  if (isAbsent(test)) return value === undefined;
  if (isAmong(test)) return typeof value === "string" && ("in" in test ? test.in.includes(value) : !test.not.includes(value));
  if (!isRange(test)) return value === test;
  if (typeof value !== "number") return false;
  return (test.lt === undefined || value < test.lt) && (test.lte === undefined || value <= test.lte)
    && (test.gt === undefined || value > test.gt) && (test.gte === undefined || value >= test.gte);
}

/** Both tests of one field at once: the value they share, or the range
 *  where two ranges overlap; null where nothing passes both. */
export function both<K extends FactField>(a: FactMatch[K], b: FactMatch[K]): FactMatch[K] | null {
  if (isAbsent(a) || isAbsent(b)) return isAbsent(a) && isAbsent(b) ? a : null;
  if (isAmong(a) || isAmong(b)) {
    // Two sets of one enum: what both take, or what either leaves out.
    const x = among(a), y = among(b);
    if ("not" in x && "not" in y) return { not: [...new Set([...x.not, ...y.not])] } as FactMatch[K];
    const [taken, left] = "in" in x ? [x.in, y] : [(y as { in: string[] }).in, x];
    const shared = taken.filter(v => ("in" in left ? left.in.includes(v) : !left.not.includes(v)));
    return (shared.length > 1 ? { in: shared } : shared.length ? shared[0] : null) as FactMatch[K] | null;
  }
  if (!isRange(a) || !isRange(b)) return a === b ? a : null;
  const x = span(a), y = span(b);
  if (!x || !y) return null;
  const low = x.low.at > y.low.at || (x.low.at === y.low.at && x.low.open) ? x.low : y.low;
  const high = x.high.at < y.high.at || (x.high.at === y.high.at && x.high.open) ? x.high : y.high;
  const merged: Range = {
    ...(low.at === -Infinity ? {} : low.open ? { gt: low.at } : { gte: low.at }),
    ...(high.at === Infinity ? {} : high.open ? { lt: high.at } : { lte: high.at }),
  };
  return span(merged) ? merged as FactMatch[K] : null;
}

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
  const { schema, question }: { schema: FieldSchema; question: string } = registry[field];
  if (schema instanceof z.ZodEnum) return { type: "enum" as const, values: schema.options as string[], question };
  if (schema instanceof z.ZodNumber) {
    const unit = units.get(schema)!;
    const { min, max, integer } = BOUNDS[unit];
    return { type: "number" as const, unit, min, ...(max !== undefined ? { max } : {}), ...(integer ? { integer } : {}), question };
  }
  return { type: "boolean" as const, question };
}

/** Whether a rule on `code` may not test `field`: the field belongs to other products. */
export function factOutOfPlace(field: FactField, code: TaxCode): boolean {
  const entry = registry[field] as { codes?: readonly TaxCode[] };
  if (!entry.codes) return false;
  for (let c: TaxCode | null = code; c; c = parentOf(c)) if (entry.codes.includes(c)) return false;
  return true;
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
  // A settled rule's exceptions count too: a fact that puts the sale in one changes its answer.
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
export function addNeededFacts(item: Taxability, supplied: SaleFacts = {}, unpriced: FactField[] = []) {
  if (item.treatment !== "conditional") return;
  // Price bands cannot be shown as priced alternatives before the caller
  // supplies the price, but the decision can still identify missing facts.
  const keys = new Set<FactField>(item.outcomes ? [] : unpriced);
  for (const outcome of item.outcomes ?? []) {
    for (const match of outcome.anyOf ?? (outcome.facts ? [outcome.facts] : [])) {
      for (const field of fields) {
        if (match[field] !== undefined && supplied[field] === undefined) keys.add(field);
      }
    }
  }
  if (keys.size) item.neededFacts = definitionsFor(keys);
}
