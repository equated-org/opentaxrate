import path from "node:path";
import { researchDir } from "../paths.js";
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { scoreTaxability, casesHash } from "./evaluate.js";
import { ruleSet, taxabilityOf, taxabilityWithFacts, type Rule, type TaxCode } from "./index.js";
import { readRuleFiles } from "./rules/index.js";
import { FORMS } from "./matrix-2026.js";
import { PRODUCTS } from "./matrix-products.js";
import { matrixEvidence } from "./matrix.js";
import { TaxabilitySchema } from "../api-schema.js";
import { execFileSync } from "node:child_process";

const { rules: rows, separate } = readRuleFiles();
const rules = ruleSet(rows as Rule[], separate);
const date = "2026-12-16";
const EXAMPLES = path.join(researchDir(), "benchmarks/dev/examples-2026-12");

describe("state product examples", () => {
  it.runIf(existsSync(researchDir()))("scores the local examples separately from the held-out benchmark", async () => {
    const scores = await scoreTaxability(rules, EXAMPLES);
    expect(scores.length).toBeGreaterThanOrEqual(184);
    expect(new Set(scores.map(s => s.case.id)).size).toBe(scores.length);
    for (const { case: c, outcome } of scores) {
      expect(c.source?.url, c.id).toMatch(/^https:\/\//);
      expect(c.source?.quote, c.id).toBeTruthy();
      // Rhode Island splits the price, so the code alone cannot settle a rate.
      // Ohio exempts adult diapers sold on prescription to a Medicaid
      // recipient by a Medicaid provider, which no fact of the example says.
      const open = (c.place === "RI" && c.code.endsWith("_diaper")) || (c.place === "OH" && c.code === "hygiene.adult_diaper");
      expect(outcome, c.id).toBe(open ? "declined" : "right");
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
        } else if (t.rate !== null) {
          // A state that exempts a product from its own tax while cities and
          // counties still charge theirs (Arkansas and Georgia food) marks
          // it taxable on the form: judge those by the rate with a local
          // part, which is above zero or, where it depends on which local
          // tax the part carries (North Carolina), unsettled.
          const local = t.rate === 0 && mark.mark === "taxable"
            ? taxabilityOf({ state, parts: [{ kind: "state", code: state, rate: 0.06 }, { kind: "county", code: "000", rate: 0.01 }] }, code, date, rules).rate
            : 0;
          // Ohio marks its food rows taxable because food eaten on the
          // premises is taxed, and exempts food sold to be eaten elsewhere
          // in the row's comment: judge those by the on-premises rate.
          const onPremises = state === "OH" && t.rate === 0 && mark.mark === "taxable"
            ? taxabilityWithFacts({ state, parts: [{ kind: "state", code: state, rate: 0.06 }] }, code, date, rules, { facts: { consumption: "on_premises" } }).answer.rate
            : 0;
          expect(t.rate > 0 || local !== 0 || (onPremises ?? 0) > 0 ? "taxable" : "exempt", state + " " + code).toBe(mark.mark);
        }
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

describe("scoring the evaluation cases", () => {
  it.runIf(existsSync(researchDir()))("scores the local cases from a checkout with no database connection", () => {
    const cases = EXAMPLES;
    const gate = execFileSync(process.execPath, [
      "--import", "tsx", "src/cli.ts", "taxability", "score", "--files", "--cases", cases, "--gate",
    ], {
      encoding: "utf8",
      env: { ...process.env, DATABASE_URL: "postgres://localhost:1/unavailable" },
      timeout: 120000,
    });
    expect(gate.trim()).toBe("taxability-wrong: " + casesHash(cases));
  }, 125000);

  it("grades explicit address parts by kind and checks every local layer", async () => {
    const { scoreCase } = await import("./evaluate.js");
    const { ruleSet } = await import("./index.js");
    const rule = { tax: "ZZ", code: "goods.general", treatment: "taxable", from: "2020-01-01", fromIs: "effective", summary: "Retail sale", conditions: [], citations: [] } as const;
    const c = {
      id: "explicit", place: "ZZ", date: "2026-12-17", code: "goods.general", facts: "Retail sale",
      parts: [{kind: "state" as const, code: "45:99", rate: .06}, {kind: "county" as const, code: "00:1", rate: .01}, {kind: "city" as const, code: "01:2", rate: .02}],
      expected: { state: "taxed" as const, local: "taxed" as const },
    };
    const base = {...rule, conditions: [], citations: []};
    expect(scoreCase(c,ruleSet([base])).outcome).toBe("right");
    expect(scoreCase(c,ruleSet([base,{...base,tax:"ZZ:local:01:2",treatment:"exempt"}])).outcome).toBe("wrong");
  });
});
