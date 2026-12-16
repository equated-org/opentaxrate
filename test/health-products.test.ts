import { describe, expect, it } from "vitest";
import { ruleSet, taxabilityOf, type Rule, type TaxCode } from "../src/taxability/index.js";
import { readRuleFiles } from "../src/taxability/rules/index.js";

const rules = ruleSet(readRuleFiles().rules as Rule[]);
const date = "2026-12-16";

describe("Virginia Tax Bulletins 19-8 and 22-12", () => {
  // The locality part includes a regional component on general merchandise.
  const sale = { state: "VA", parts: [
    { kind: "state" as const, code: "45:51", rate: 0.043 },
    { kind: "county" as const, code: "00:810", rate: 0.017 },
  ] };
  const result = (code: TaxCode, day = date) => taxabilityOf(sale, code, day, rules);

  it.each(["hygiene.child_diaper", "hygiene.adult_diaper"] as const)("distinguishes reusable and disposable %s", (code) => {
    const diapers = result(code);
    expect(diapers.rate).toBeNull();
    expect(diapers.outcomes?.map((o) => [o.when, o.rate])).toEqual([
      ["Disposable diapers", 0.01], ["Reusable cloth diapers", 0.06],
    ]);
    expect(result(code, "2022-12-31").outcomes?.map((o) => o.rate)).toEqual([0.025, 0.06]);
  });

  it.each(["hygiene.menstrual", "sst.51176"] as const)("applies the correct state and local split for %s", (code) => {
    expect(result(code, "2019-12-31").treatment).toBe("not_researched");
    expect(result(code, "2020-01-01").rate).toBe(0.025);
    expect(result(code, "2023-01-01").taxes.map((t) => t.rate)).toEqual([0, 0.01]);
    expect(result(code).rate).toBe(0.01);
  });
});

describe("Illinois qualifying medicines and medical appliances", () => {
  const sale = { state: "IL", parts: [
    { kind: "state" as const, code: "45:17", rate: 0.0625 },
    { kind: "district" as const, code: "x:example", rate: 0.04, classRates: { grocery: 0.0225 } },
  ] };
  it.each(["health.rx", "health.insulin", "health.insulin_rx", "sst.51140", "sst.54190", "sst.54200"] as const)(
    "reports the 1% state rate for %s without reusing the local grocery rate", (code) => {
      const result = taxabilityOf(sale, code, date, rules);
      expect(result.taxes.map((t) => t.rate)).toEqual([0.01, null]);
      expect(result.treatment).toBe("not_researched");
      expect(result.rate).toBeNull();
    },
  );

  it("asks whether the OTC product has a qualifying medicinal claim", () => {
    const state = { ...sale, parts: sale.parts.slice(0, 1) };
    const result = taxabilityOf(state, "health.otc", date, rules);
    expect(result.treatment).toBe("conditional");
    expect(result.outcomes?.map((o) => o.rate)).toEqual([0.01, 0.0625]);
  });
});
