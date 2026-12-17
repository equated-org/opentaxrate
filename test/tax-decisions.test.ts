import { answerKey } from "../src/cache.js";
import { TaxabilitySchema } from "../src/api-schema.js";
import { expect, it } from "vitest";
import { ruleSet, taxabilityByCode, taxabilityOf, taxabilityWithFacts, type Rule } from "../src/taxability/index.js";
import { readRuleFiles } from "../src/taxability/rules/index.js";
import { validDecisions } from "../src/taxability/decisions.js";

const rows = readRuleFiles().rules;
const rules = ruleSet(rows.map(({ file, ...rule }) => rule));
const place = (state: string) => ({
  state, parts: [{ kind: "state" as const, name: state, code: state, rate: 0.06, ids: {} }],
});
const date = "2026-12-16";

it("keeps the public answer unchanged and asks only for facts still needed", () => {
  const lookup = (facts = {}) => taxabilityWithFacts(place("CT"), "software.saas", date, rules, { facts });
  const usual = taxabilityOf(place("CT"), "software.saas", date, rules);
  expect(JSON.stringify(usual)).not.toContain('"resolve"');
  expect(lookup().answer).toMatchObject(usual);
  expect(lookup({ use: "business" }).pending[0].decision).toEqual({ kind: "facts", missing: ["businessBuyer"] });
  expect(lookup({ use: "business", businessBuyer: true }).answer.rate).toBe(0.01);
  expect(lookup({ use: "personal" }).answer.rate).toBe(0.06);
  expect(lookup({ use: "mixed" }).answer.rate).toBeNull();
  expect(() => lookup({ businessBuyer: "true" })).toThrow();
  expect(() => lookup({ rate: 0 })).toThrow();
});

it("distinguishes false from absent and respects dates and group scope", () => {
  const input = { facts: { sellerProvidesUtensils: false } };
  const nj = place("NJ");
  expect(taxabilityWithFacts(nj, "food.prepared.bakery", date, rules, input).answer.rate).toBe(0);
  expect(taxabilityWithFacts(nj, "food.prepared.bakery", date, rules).answer.rate).toBeNull();
  expect(taxabilityWithFacts(nj, "food.prepared.bakery", "2022-07-05", rules, input).answer.rate).toBeNull();
  const va = place("VA");
  const parts = [...va.parts, { ...va.parts[0], kind: "city" as const, code: "city" }];
  const sale = taxabilityWithFacts({ state: "VA", parts }, "hygiene.child_diaper", date, rules, { facts: { diaper: "disposable" } });
  expect(sale.answer.taxes.map(t => t.rate)).toEqual([0, 0.01]);
  expect(sale.answer.rate).toBe(0.01);
});

it("binds a compound choice to the dated rule and rejects stale or invented picks", () => {
  const row = rows.find(r => r.tax === "CA:GST/HST" && r.code === "alcohol" && r.treatment === "conditional")!;
  const rule = { ...row, tax: "ZZ" };
  const lookup = (choices = {}, r: Rule = rule) => taxabilityWithFacts(place("ZZ"), r.code, r.from, ruleSet([r]), { choices });
  const q = lookup().pending[0].decision;
  if (q.kind !== "choice") throw new Error(q.kind);
  const choices = { [q.id]: q.options[0].id };
  expect(lookup(choices).answer.taxes[0].treatment).toBe(rule.conditions[0].treatment);
  expect(() => lookup({ [q.id]: "exempt" })).toThrow();
  expect(() => lookup(choices, { ...rule, from: "2024-12-15" })).toThrow();
});

it("refuses calculations and never applies child facts to a compiled parent", () => {
  expect(taxabilityWithFacts(place("MA"), "clothing.other", date, rules).pending[0].decision.kind).toBe("calculation");
  const result = taxabilityWithFacts(place("OH"), "food.prepared", date, rules, { facts: { consumption: "on_premises" } });
  expect(result.pending[0].decision.kind).toBe("product");
  expect(result.answer.rate).toBeNull();
  expect(JSON.stringify(result.answer)).not.toContain('"resolve"');
});

it("rejects missing metadata, overlapping predicates and unpriced caller choices", () => {
  const c = { when: "Example", treatment: "taxable" as const };
  const a = { ...c, resolve: { kind: "facts" as const, match: [{ businessBuyer: true }] } };
  expect(validDecisions({ treatment: "conditional", conditions: [c] })).toBe(false);
  expect(validDecisions({ treatment: "conditional", conditions: [a, { ...a, resolve: { kind: "facts", match: [{ directBusinessUse: true }] } }] })).toBe(false);
  expect(validDecisions({ treatment: "conditional", conditions: [{ ...a, treatment: "special_rate" }] })).toBe(false);
});

it("matches any complete alternative without filling in an omitted field", () => {
  const lookup = (facts = {}) => taxabilityWithFacts(place("IL"), "delivery.taxable_goods", date, rules, { facts });
  expect(lookup({ deliveryOptional: false }).answer.rate).toBe(0.06);
  expect(lookup({ deliverySeparatelyStated: false }).answer.rate).toBe(0.06);
  expect(lookup({ deliveryOptional: true }).answer.rate).toBeNull();
  expect(lookup({ deliveryOptional: true, deliverySeparatelyStated: true }).answer.rate).toBe(0);
});

it("keeps a class gap and a legacy rule open", () => {
  const part = { kind: "district" as const, code: "x:0605000", rate: 0.0225,
    classCases: { grocery: [{ when: "High", rate: 0.0025 }, { when: "Low", rate: 0 }] } };
  const il = taxabilityWithFacts({ state: "IL", parts: [part] }, "food.grocery", date, rules);
  expect(il.answer.rate).toBeNull();
  expect(il.pending[0].decision).toEqual({ kind: "jurisdiction", reason: "rate_class" });
  const row = rows.find(r => r.tax === "CT" && r.code === "software.saas" && r.treatment === "conditional")!;
  const old = ruleSet([{ ...row, conditions: row.conditions.map(({ resolve, ...c }) => c) }]);
  const result = taxabilityWithFacts(place("CT"), row.code, date, old, { facts: { use: "personal" } });
  expect(result.answer.rate).toBeNull();
  expect(result.pending[0].decision.kind).toBe("legacy");
});

it("keeps an unresearched part open when another part matches", () => {
  const va = place("VA");
  const parts = [...va.parts, { ...va.parts[0], kind: "city" as const, code: "city" }];
  const stateOnly = ruleSet(rows.filter(r => r.tax === "VA:state" && r.code === "hygiene.child_diaper"));
  const result = taxabilityWithFacts({ state: "VA", parts }, "hygiene.child_diaper", date, stateOnly, { facts: { diaper: "disposable" } });
  expect(result.answer.taxes[0].rate).toBe(0);
  expect(result.answer.treatment).toBe("not_researched");
  expect(result.answer.rate).toBeNull();
});

it("exposes the priced alternatives and round-trips their facts", () => {
  const lookup = (facts = {}) => taxabilityByCode(place("CT"), ["software.saas"], date, rules, facts)["software.saas"];
  const answer = lookup();
  expect(TaxabilitySchema.parse(answer)).toEqual(answer);
  expect(answer.question).toBe("How is the software purchased and used?");
  expect(answer.outcomes).toMatchObject([
    { id: expect.any(String), label: "Business purchase for business use", facts: { businessBuyer: true, use: "business" }, rate: 0.01 },
    { id: expect.any(String), label: "Personal use", facts: { use: "personal" }, rate: 0.06 },
  ]);
  for (const option of answer.outcomes!) {
    const selected = lookup(option.facts);
    expect(selected.rate).toBe(option.rate);
    expect(selected.question).toBeUndefined();
    expect(selected.outcomes).toBeUndefined();
  }
  expect(lookup({ use: "business" }).question).toBe("Is the purchaser a business?");
  expect(lookup({ use: "business" }).outcomes).toEqual([answer.outcomes![0]]);
  expect(lookup({ use: "mixed" }).outcomes).toBeUndefined();
});

it("distinguishes alternatives from required fields and pairs state and local cases", () => {
  const delivery = (facts = {}) => taxabilityByCode(place("IL"), ["delivery.taxable_goods"], date, rules, facts)["delivery.taxable_goods"];
  const [first] = delivery().outcomes!;
  expect(first.anyOf).toEqual([{ deliveryOptional: false }, { deliverySeparatelyStated: false }]);
  expect(first.facts).toBeUndefined();
  for (const option of first.anyOf!) expect(delivery(option).rate).toBe(first.rate);
  const va = place("VA");
  const parts = [...va.parts, { ...va.parts[0], kind: "city" as const, code: "city" }];
  const diapers = taxabilityByCode({ state: "VA", parts }, ["hygiene.child_diaper"], date, rules)["hygiene.child_diaper"];
  expect(diapers.outcomes).toMatchObject([{ facts: { diaper: "disposable" }, rate: 0.01 }, { facts: { diaper: "reusable_cloth" }, rate: 0.12 }]);
});

it("isolates cached facts and normalizes field order", () => {
  const q = { state: "CT", street: "", city: "", date, codes: ["software.saas" as const] };
  const key = answerKey({ ...q, facts: { use: "business", businessBuyer: true } }, []);
  expect(key).toBe(answerKey({ ...q, facts: { businessBuyer: true, use: "business" } }, []));
  expect(key).not.toBe(answerKey({ ...q, facts: { use: "personal" } }, []));
  expect(key).not.toBe(answerKey(q, []));
});

it("requires separately stated transportation for the Nevada delivery exemption", () => {
  const lookup = (facts = {}) => taxabilityByCode(place("NV"), ["delivery.taxable_goods"], date, rules, facts)["delivery.taxable_goods"];
  const transport = { deliveryCharge: "transportation_only" };
  expect(lookup(transport).rate).toBeNull();
  expect(lookup({ ...transport, deliverySeparatelyStated: false }).rate).toBeNull();
  expect(lookup({ ...transport, deliverySeparatelyStated: true }).rate).toBe(0);
  expect(lookup({ deliveryCharge: "includes_handling_or_packing" }).rate).toBe(0.06);
  expect(lookup().outcomes![0].facts).toEqual({ ...transport, deliverySeparatelyStated: true });
});

it("does not offer portions of a clothing price as a single selection", () => {
  const broad = taxabilityByCode(place("MA"), ["clothing"], date, rules).clothing;
  expect(broad.rate).toBeNull();
  expect(broad.outcomes?.filter(o => o.code === "clothing.other").length).toBeGreaterThan(1);
  expect(broad.question).toBeUndefined();
});

it("accepts narrower facts already covered by the dated rule", () => {
  for (const code of ["food.prepared.hot", "food.prepared.bakery"] as const) {
    const result = taxabilityWithFacts(place("OH"), code, date, rules, { facts: { consumption: "home" } });
    expect(result.answer.rate).toBe(0);
  }
  const personal = { facts: { use: "personal" as const } };
  expect(taxabilityWithFacts(place("MD"), "software.saas", "2025-06-30", rules, personal).answer.rate).toBe(0.06);
  expect(taxabilityWithFacts(place("MD"), "software.saas", "2025-07-01", rules, personal).answer.rate).toBeNull();
});

it("never drops a required tax from independent previews after a fact excludes all its cases", () => {
  const row = rows.find(r => r.tax === "CT" && r.code === "software.saas" && r.treatment === "conditional")!;
  const local: Rule = { ...row, tax: "CT:local", conditions: [
    { when: "Small seller", treatment: "exempt", resolve: { kind: "choice", topic: "service" } },
    { when: "Large seller", treatment: "taxable", resolve: { kind: "choice", topic: "service" } },
  ] };
  const ct = place("CT");
  const parts = [...ct.parts, { ...ct.parts[0], kind: "city" as const, code: "city" }];
  const set = ruleSet([row, local]);
  const input = { state: "CT", parts };
  expect(taxabilityWithFacts(input, row.code, date, set).answer.independent).toBe(true);
  const mixed = taxabilityWithFacts(input, row.code, date, set, { facts: { use: "mixed" } }).answer;
  expect(mixed.rate).toBeNull();
  expect(mixed.outcomes).toBeUndefined();
  expect(mixed.independent).toBeUndefined();
});

it("keeps Chicago restaurant eligibility separate from the MPEA district", () => {
  const restaurant = "IL:additional:x:0160001:restaurant";
  const mpea = "IL:additional:x:0160001:mpea";
  const meal = "food.prepared.dine_in";
  const site = {
    ...place("IL"),
    taxAreas: new Map([[restaurant, "inside"], [mpea, "inside"]] as const),
  };
  const { pending } = taxabilityWithFacts(site, meal, date, rules);
  const question = pending.find(p => p.decision.kind === "choice")?.decision;
  if (question?.kind !== "choice") throw new Error("Missing restaurant question");
  const selected = { choices: { [question.id]: question.options[0].id } };
  const result = taxabilityWithFacts(site, meal, date, rules, selected);
  expect(result.answer.taxes.find(t => t.tax === restaurant)?.rate).toBe(0.005);
  expect(result.pending).toMatchObject([{ decision: { kind: "jurisdiction", reason: "local_rule" } }]);
  expect(result.answer.rate).toBeNull();
  const outside = { ...site, taxAreas: new Map([[restaurant, "outside"], [mpea, "outside"]] as const) };
  expect(taxabilityWithFacts(outside, meal, date, rules).answer.taxes.map(t => t.tax)).toEqual(["IL"]);
  expect(() => taxabilityWithFacts(outside, meal, date, rules, selected)).toThrow("Unknown taxability question");
});
