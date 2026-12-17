import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { scoreTaxability } from "../src/taxability/evaluate.js";
import { ruleSet, taxabilityOf, type Rule, type TaxCode } from "../src/taxability/index.js";
import { readRuleFiles } from "../src/taxability/rules/index.js";
import { FORMS } from "../src/taxability/matrix-2026.js";
import { PRODUCTS } from "../src/taxability/matrix-products.js";
import { matrixEvidence } from "../src/taxability/matrix.js";
import { TaxabilitySchema } from "../src/api-schema.js";

const rules = ruleSet(readRuleFiles().rules as Rule[]);
const date = "2026-12-16";

describe("state product examples", () => {
  it.runIf(existsSync("artifacts/taxability-research/examples-2026-12"))("scores the local examples separately from the held-out benchmark", () => {
    const scores = scoreTaxability(rules, "artifacts/taxability-research/examples-2026-12");
    expect(scores.length).toBeGreaterThanOrEqual(184);
    expect(new Set(scores.map(s => s.case.id)).size).toBe(scores.length);
    for (const { case: c, outcome } of scores) {
      expect(c.source?.url, c.id).toMatch(/^https:\/\//);
      expect(c.source?.quote, c.id).toBeTruthy();
      // Rhode Island splits the price, so the code alone cannot settle a rate.
      const split = c.place === "RI" && c.code.endsWith("_diaper");
      expect(outcome, c.id).toBe(split ? "declined" : "right");
    }
  });

  it("keeps matrix marks separate from an amount charged", () => {
    const parts = [{ kind: "state" as const, code: "NJ", rate: 0.06625 }];
    const answer = taxabilityOf({ state: "NJ", parts }, "sst.53010", date, rules);
    expect(TaxabilitySchema.parse(answer)).toMatchObject({
      rate: null, treatment: "not_researched", matrix: { reference: 53010, mark: "taxable" },
    });
    expect(matrixEvidence("NJ", "sst.53010", "2025-12-01")).toBeUndefined();
    expect(matrixEvidence("NJ", "sst.53010", "2027-01-01")).toBeUndefined();
    expect(matrixEvidence("TX", "sst.53010", date)).toBeUndefined();
  });

  it("checks every supplemental code against every published form", () => {
    expect(Object.keys(FORMS)).toHaveLength(24);
    expect(Object.keys(PRODUCTS)).toHaveLength(248);
    for (const [state, form] of Object.entries(FORMS)) {
      const marked = [...form.taxable, ...form.exempt];
      expect(new Set(marked).size).toBe(marked.length);
      expect(marked.every(ref => Object.hasOwn(PRODUCTS, ref))).toBe(true);
      for (const [ref, [code]] of Object.entries(PRODUCTS)) {
        const mark = matrixEvidence(state, code, date)!;
        expect(mark.reference).toBe(Number(ref));
        const t = taxabilityOf({ state, parts: [{ kind: "state", code: state, rate: 0.06 }] }, code, date, rules);
        // Ohio reports percentages for support alone. The administrative
        // rule independently exempts it. Keep the checkbox evidence unset.
        if (state === "OH" && code === "sst.30430") {
          expect(mark.mark).toBe("unspecified");
          expect(t.rate).toBe(0);
        } else if (t.rate !== null) expect(t.rate > 0 ? "taxable" : "exempt", state + " " + code).toBe(mark.mark);
      }
    }
  });

  it("adds Tennessee's local digital rate once across all local parts", () => {
    const t = taxabilityOf({ state: "TN", parts: [
      { kind: "state", code: "TN", rate: 0.07 },
      { kind: "county", code: "county", rate: 0.02 },
      { kind: "city", code: "city", rate: 0.0075 },
    ] }, "digital.book", date, rules);
    expect(t.rate).toBe(0.095);
  });
});

describe("qualifications in the state definitions", () => {
  const lookup = (state: string, code: TaxCode, day = date) =>
    taxabilityOf({ state, parts: [{ kind: "state", code: state, rate: 0.06 }] }, code, day, rules);

  it("distinguishes equipment use, prescription and purchaser", () => {
    expect(lookup("KY", "sst.52020").rate).toBe(0);
    expect(lookup("KY", "sst.52020", "2026-12-15").rate).toBeNull();
    expect(lookup("NJ", "sst.52020").rate).toBe(0.06);
    expect(lookup("NJ", "sst.52020").taxes[0].rule?.conditions[0].treatment).toBe("exempt");
    expect(lookup("NJ", "sst.52190").rate).toBe(0);
    expect(lookup("RI", "sst.52010").rate).toBe(0.06);
    expect(lookup("RI", "sst.52070").rate).toBe(0);
  });

  it("asks about the South Dakota prescriber even when the payer is known", () => {
    for (const code of ["sst.52501", "sst.52507", "sst.52526"] as const) {
      const t = lookup("SD", code);
      expect(t.rate).toBeNull();
      expect(t.taxes[0].rule?.conditions.map(c => c.treatment)).toEqual(["exempt", "taxable"]);
    }
  });

  it("checks the license, delivery method and maintenance contract", () => {
    expect(lookup("IA", "sst.30050").treatment).toBe("conditional");
    expect(lookup("NJ", "sst.30050").treatment).toBe("conditional");
    expect(lookup("NJ", "sst.30060").rate).toBe(0.06);
    expect(lookup("WI", "sst.30390").rate).toBe(0);
    expect(lookup("OH", "sst.30200").rate).toBe(0.06);
    expect(lookup("OH", "sst.30300").rate).toBe(0.06);
    expect(lookup("OH", "sst.30400").rate).toBeNull();
    expect(lookup("OH", "sst.30430").rate).toBe(0);
  });
});
