import { expect, it } from "vitest";
import { ruleSet, taxabilityOf, taxabilityWithFacts, type Rule } from "../src/taxability/index.js";
import { readRuleFiles } from "../src/taxability/rules/index.js";
import { validDecisions } from "../src/taxability/decisions.js";

const rows = readRuleFiles().rules;
const rules = ruleSet(rows);
const place = (state: string) => ({
  state, parts: [{ kind: "state" as const, name: state, code: state, rate: 0.06, ids: {} }],
});
const date = "2026-12-16";

it("keeps the public answer unchanged and asks only for facts still needed", () => {
  const lookup = (facts = {}) => taxabilityWithFacts(place("CT"), "software.saas", date, rules, { facts });
  const usual = taxabilityOf(place("CT"), "software.saas", date, rules);
  expect(JSON.stringify(usual)).not.toContain('"resolve"');
  expect(lookup().answer).toEqual(usual);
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
