import { expect, it } from "vitest";
import { ruleSet, taxabilityWithFacts, type Rule } from "../../src/taxability/index.js";
import { measureUsual, usualAnnotations } from "./bench-city-usual.mjs";

const date = "2026-12-18";
const base: Rule = {
  tax: "ZZ", code: "clothing", from: "2020-01-01", fromIs: "effective", summary: "Fixture",
  treatment: "conditional", citations: [], conditions: [],
};
const sale = { state: "ZZ", parts: [{ kind: "state" as const, code: "45:0", rate: 0.06 }] };

it("uses a named ordinary fact and otherwise scores only the highest priced case", () => {
  const row: Rule = { ...base, conditions: [
    { when: "Ordinary retail sale", treatment: "taxable", resolve: { kind: "facts", match: [{ prescription: false }] } },
    { when: "Prescription", treatment: "exempt", resolve: { kind: "facts", match: [{ prescription: true }] } },
  ] };
  const rules = ruleSet([row]);
  const asked = taxabilityWithFacts(sale, "clothing", date, rules);
  expect(asked.answer.rate).toBeNull();
  const none = measureUsual(sale, "clothing", date, rules, {}, asked, new Map());
  expect(none.usual).toBeNull();
  expect(none.highest?.rate).toBe(0.06);
  expect(none.range).toEqual({ min: 0, max: 0.06, complete: true });
  const named = usualAnnotations([{ tax: row.tax, code: row.code, from: row.from, when: row.conditions[0].when }], rules);
  const usual = measureUsual(sale, "clothing", date, rules, {}, asked, named);
  expect(usual.usual?.rate).toBe(0.06);
  expect(usual.highest).toBeNull();
});

it("takes the explicit residual product for the usual case", () => {
  const rules = ruleSet([
    { ...base, code: "travel.parking", treatment: "taxable" },
    { ...base, code: "travel.parking.residential", treatment: "exempt" },
  ]);
  const asked = taxabilityWithFacts(sale, "travel.parking", date, rules);
  expect(asked.answer.rate).toBeNull();
  const measured = measureUsual(sale, "travel.parking", date, rules, {}, asked, new Map());
  expect(measured.usual?.rate).toBe(0.06);
  expect(measured.range).toEqual({ min: 0, max: 0.06, complete: true });
});

it("does not combine contradictory fact cases across tax parts", () => {
  const rules = ruleSet([
    { ...base, tax: "ZZ:state", conditions: [
      { when: "Prescription", treatment: "taxable", resolve: { kind: "facts", match: [{ prescription: true }] } },
      { when: "No prescription", treatment: "exempt", resolve: { kind: "facts", match: [{ prescription: false }] } },
    ] },
    { ...base, tax: "ZZ:local", conditions: [
      { when: "Prescription", treatment: "exempt", resolve: { kind: "facts", match: [{ prescription: true }] } },
      { when: "No prescription", treatment: "taxable", resolve: { kind: "facts", match: [{ prescription: false }] } },
    ] },
  ]);
  const address = { ...sale, parts: [...sale.parts, { kind: "city" as const, code: "01:0", rate: 0.04 }] };
  const asked = taxabilityWithFacts(address, "clothing", date, rules);
  const measured = measureUsual(address, "clothing", date, rules, {}, asked, new Map());
  expect(measured.range).toEqual({ min: 0.04, max: 0.06, complete: true });
  expect(measured.highest?.rate).toBe(0.06);
});

it("leaves a missing-rate blocker without a default or range", () => {
  const rules = ruleSet([{ ...base, conditions: [{ when: "Rate unresearched", treatment: "taxable", resolve: { kind: "research", reason: "missing_rate" } }] }]);
  const asked = taxabilityWithFacts(sale, "clothing", date, rules);
  const measured = measureUsual(sale, "clothing", date, rules, {}, asked, new Map());
  expect(measured.usual).toBeNull();
  expect(measured.highest).toBeNull();
  expect(measured.range).toEqual({ min: null, max: null, complete: false });
});
