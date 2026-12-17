import { expect, it } from "vitest";
import { ruleSet, taxabilityOf, type Rule, type TaxCode } from "../src/taxability/index.js";
import { readRuleFiles } from "../src/taxability/rules/index.js";

const rules = ruleSet(readRuleFiles().rules as Rule[]);

function rate(state: "WY" | "WV", code: TaxCode, date: string) {
  return taxabilityOf({
    state,
    parts: [
      { kind: "state", name: state, code: state === "WY" ? "45:56" : "45:54", rate: state === "WY" ? 0.04 : 0.06, ids: {} },
      { kind: "city", name: "Example City", code: "01:city", rate: 0.01, ids: {} },
    ],
  }, code, date, rules).rate;
}

it("West Virginia reduced the grocery rate in stages while the example city kept its 1% until exemption", () => {
  expect(rate("WV", "food.grocery", "2008-06-30")).toBeNull();
  expect(rate("WV", "food.grocery", "2008-07-01")).toBeCloseTo(0.04);
  expect(rate("WV", "food.grocery", "2011-12-31")).toBeCloseTo(0.04);
  expect(rate("WV", "food.grocery", "2012-01-01")).toBeCloseTo(0.03);
  expect(rate("WV", "food.grocery", "2012-06-30")).toBeCloseTo(0.03);
  expect(rate("WV", "food.grocery", "2012-07-01")).toBeCloseTo(0.02);
  expect(rate("WV", "food.grocery", "2013-06-30")).toBeCloseTo(0.02);
  expect(rate("WV", "food.grocery", "2013-07-01")).toBe(0);
});

it.each(["2025-08-01", "2026-06-15", "2026-07-31", "2026-08-01"])("Wyoming state and local product rules on %s", (date) => {
  for (const code of ["food.candy", "food.soft_drink", "food.prepared.bakery", "software.custom", "software.custom.modification", "construction.real_property"] as const)
    expect(rate("WY", code, date), code).toBe(0);
  for (const code of ["goods.general", "food.prepared.hot", "food.prepared.dine_in", "food.catering", "food.prepared.sandwich", "software.prewritten"] as const)
    expect(rate("WY", code, date), code).toBeCloseTo(0.05);
});

it("Wyoming leaves earlier unsupported sales unresolved", () => {
  expect(rate("WY", "food.candy", "2025-07-31")).toBeNull();
  expect(rate("WY", "software.saas", "2026-06-15")).toBeNull();
});
