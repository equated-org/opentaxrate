import { expect, it } from "vitest";
import { conditionCoverage } from "./condition-coverage.mjs";
import type { Rule } from "../../src/taxability/rules/index.js";

const rule = {
  tax: "GA", code: "food.vending", treatment: "conditional",
  conditions: [false, true].map(heated => ({
    when: String(heated), treatment: heated ? "taxable" : "exempt",
    resolve: { kind: "facts", match: [{ heated }] },
  })),
} as Rule;

it("distinguishes false, omitted, unsupported and rejected facts and counts repeated probes once per signature", () => {
  const cold = { given: { item: { heated: false } } };
  const r = conditionCoverage([cold, cold, {}, { given: { item: { heated: "false" } } },
    { given: { item: { unknown: true } } }, { given: { item: { heated: true } }, sources: [{ url: "x", quote: "y" }] }], [rule]);
  expect(r).toMatchObject({ cases: 6, withFacts: 3, distinctInputs: 3, invalidOrUnsupported: 2, withCitation: 1 });
  expect(r.branches[0].facts.map(f => f.hits)).toEqual([2, 1]);
  expect(r.branches[0].pending).toEqual({ facts: 1 });
});

it("keeps untested branches visible even with no examples", () => {
  expect(conditionCoverage([], [rule]).branches[0].facts.map(f => f.hits)).toEqual([0, 0]);
});
