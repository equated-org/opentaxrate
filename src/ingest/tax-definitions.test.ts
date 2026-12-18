import { describe, expect, it } from "vitest";
import { registerTaxes, taxKind } from "./tax-definitions.js";
import { checkedScopes } from "../taxability/scopes.js";
import { texas } from "./states/texas.js";
import { louisiana } from "./states/louisiana.js";
import { newYork } from "./states/new-york.js";
import { virginia } from "./states/virginia.js";
import { missouriRateKind } from "./missouri.js";
import { ruleSet, taxabilityOf, uniformBaseTreatment, type Rule } from "../taxability/index.js";

describe("tax registry", () => {
  it("keeps one entry across dates, even without a publisher name", () => {
    expect(registerTaxes("AZ", ["01:GE", "01:GE"], [])).toEqual([
      { type: "01", code: "GE", name: null, ids: {}, kind: "general", scopes: ["AZ:local", "AZ:administered", "AZ"] },
    ]);
    expect(checkedScopes("CO", "01", "ttr17")).toEqual(["CO:local", "CO"]);
    expect(checkedScopes("CO", "45", "08")).toEqual(["CO:state", "CO:administered", "CO"]);
  });

  it("distinguishes city, combined and auxiliary records", () => {
    expect(taxKind("x", "2227016", texas.rateKind)).toBe("general");
    expect(taxKind("x", "6123456", texas.rateKind)).toBe("combined");
    expect(taxKind("99", "123", missouriRateKind)).toBe("combined");
    expect(taxKind("01x", "123", louisiana.rateKind)).toBe("combined");
    expect(taxKind("rc", "123", louisiana.rateKind)).toBe("combined");
    expect(taxKind("00", "123", louisiana.rateKind)).toBe("general");
    expect(taxKind("00", "123", newYork.rateKind)).toBe("combined");
    expect(taxKind("01x", "123", newYork.rateKind)).toBe("combined");
    expect(taxKind("00", "123", virginia.rateKind)).toBe("combined");
    expect(registerTaxes("TX", ["x:2227016", "x:6123456"], [], texas.rateKind).map((r) => r.kind)).toEqual(["general", "combined"]);
    const addr = { type: "addr", code: "0160001|1|MAIN", name: null, ids: { district: "R01" } };
    expect(registerTaxes("IL", ["x:0160001", "addr:" + addr.code, "maybe:42", "need:x"], [addr])).toEqual([
      expect.objectContaining({ kind: "combined", code: "0160001" }),
      { ...addr, kind: "metadata", scopes: [] },
    ]);
    expect(() => registerTaxes("IL", ["additional:mpea"], [])).toThrow(/namespace/);
  });

  it("rejects wrong-state, repeated, reordered and self-collected administration keys", () => {
    for (const scopes of [["AZ"], ["CO", "CO"], ["CO", "CO:local"], ["CO:administered"]])
      expect(() => checkedScopes("CO", "01", "ttr17", scopes)).toThrow(/Invalid tax scope/);
  });

  it("honors an exact-only city, even under an otherwise uniform broad rule", () => {
    const rule: Rule = { tax: "ZZ", code: "goods.general", from: "2020-01-01", fromIs: "effective",
      treatment: "taxable", summary: "Test general rule", conditions: [], citations: [] };
    const sale = { state: "ZZ", parts: [{ kind: "city" as const, code: "01:7", rate: .03 }] };
    const rules = ruleSet([rule]);
    rules.scopes = new Map([["ZZ:01:7", []]]);
    expect(taxabilityOf(sale, rule.code, rule.from, rules)).toMatchObject({ rate: null, treatment: "not_researched" });
    expect(uniformBaseTreatment("ZZ", "local", rule.code, rule.from, rules)).toBeNull();
    const specific = ruleSet([rule, { ...rule, tax: "ZZ:local:01:7", treatment: "exempt" }]);
    specific.scopes = rules.scopes;
    expect(taxabilityOf(sale, rule.code, rule.from, specific).rate).toBe(0);
  });
});
