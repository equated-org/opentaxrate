import { scoreCase } from "../src/taxability/evaluate.js";
import { expect, it } from "vitest";
import { ruleSet, taxabilityOf, type Rule, type TaxCode } from "../src/taxability/index.js";
import { readRuleFiles } from "../src/taxability/rules/index.js";

const rules = ruleSet(readRuleFiles().rules as Rule[]);

function juneau(code: TaxCode, date = "2025-11-20", local = "00:ttr686") {
  const parts = [
    { kind: "state", code: "45:595", rate: 0, name: "Alaska", ids: {} },
    { kind: "county", code: local, rate: 0.05, name: "Borough", ids: {} },
  ] as const;
  return taxabilityOf({ state: "AK", parts: [...parts] }, code, date, rules);
}

it("limits Juneau's essential food exemption by date, locality and seller", () => {
  expect(juneau("food.grocery").rate).toBe(0);
  expect(juneau("food.grocery", "2025-11-19").rate).toBeNull();
  expect(juneau("food.grocery", "2025-11-20", "00:ttr680").rate).toBeNull();
  expect(juneau("food.prepared.dine_in").rate).toBe(0.05);
  expect(juneau("food.prepared.cold_restaurant").rate).toBe(0.05);
  expect(juneau("food.prepared.sandwich").rate).toBeNull();
  expect(juneau("food.candy").rate).toBeNull();
});

it.each([
  ["01:ttr292", 0.0375, 0.0665],
  ["01:ttr93", 0.0435, 0.0725],
  ["01:ttr241", 0.0346, null],
] as const)("checks the home-rule city separately for restaurant meals in %s", (code, rate, expected) => {
  const parts = [
    { kind: "state", code: "45:1", rate: 0.029, name: "Colorado", ids: {} },
    { kind: "city", code, rate, name: "City", ids: {} },
  ] as const;
  for (const meal of ["food.prepared.hot", "food.prepared.dine_in", "food.prepared.cold_restaurant"] as const) {
    expect(taxabilityOf({ state: "CO", parts: [...parts] }, meal, "2026-12-16", rules).rate).toBe(expected);
  }
});

it("scores only the municipality named in a local example", () => {
  const grocery = { id: "milk", place: "AK", date: "2026-12-16", code: "food.grocery", facts: "Milk for home", expected: { local: "not_taxed" } } as const;
  expect(scoreCase({ ...grocery, localCode: "00:ttr686" }, rules).outcome).toBe("right");
  expect(scoreCase({ ...grocery, localCode: "00:ttr680" }, rules).outcome).toBe("not_researched");
  expect(scoreCase(grocery, rules).outcome).toBe("not_researched");
  expect(() => scoreCase({ ...grocery, localCode: "AK:state" }, rules)).toThrow("Invalid local code");
});
