// Rule-derived regression checks. The agency examples are scored separately.
import { caseWordsOf } from "../../src/taxability/compile.js";
import assert from "node:assert/strict";
import { settleCases, taxabilityOf, type Rule } from "../../src/taxability/index.js";
import { parseTaxKey, readRuleFiles, ruleOn, ruleSet } from "../../src/taxability/rules/index.js";
import type { RatePart } from "../../src/rates/types.js";

const { rules: rows, separate } = readRuleFiles();
const rules = ruleSet(rows, separate);
const day = (date: string, offset: number) => new Date(Date.parse(date) + offset * 86400000).toISOString().slice(0, 10);

function fixture(tax: string): { state: string; parts: RatePart[] } {
  const key = parseTaxKey(tax)!;
  const state = key.state ?? "AB";
  const local = key.scope === "local" || key.scope === "part" || key.scope === "additional";
  let code = state + (local ? ":local" : ":state");
  if (key.scope === "part" || key.scope === "additional") code = key.part;
  if (key.scope === "federal") code = "CA:GST";
  if (key.scope === "hst") code = "CA:HST";
  if (key.scope === "provincial") code = tax;
  return { state, parts: [{ kind: local ? "city" : "state", code, rate: 0.06, classRates: { restaurant: 0.015, grocery: 0.015 } }] };
}

function expectedRate(rule: Pick<Rule, "treatment" | "rate" | "rateClass" | "base">) {
  if (rule.treatment === "conditional" || (rule.treatment === "special_rate" && rule.rate === undefined && !rule.rateClass)) return null;
  const amount = rule.treatment === "taxable" ? 0.06 : rule.treatment === "special_rate" ? rule.rate ?? 0.015 : 0;
  return Math.round(amount * (rule.base ?? 1) * 1e6) / 1e6;
}

let choices = 0;
let failures = 0;
for (const row of rows) {
  const { tax, code, from, to } = row;
  const lookup = (date: string) => ruleOn(rules, tax, code, date);
  assert.notEqual(lookup(day(from, -1)), row);
  if (to) assert.notEqual(lookup(day(to, 1)), row);
  for (const date of new Set([from, to ?? from])) {
    assert.equal(lookup(date), row);
    const source = row.follows ? ruleOn(rules, row.follows, code, date) : row;
    assert(source, `Missing target of ${tax} ${code} on ${date}`);
    const expected = source.treatment;
    const rate = expectedRate(source);
    const input = fixture(tax);
    const areas = parseTaxKey(tax)?.scope === "additional" ? new Map([[tax, "inside" as const]]) : undefined;
    const answer = taxabilityOf(input, code, date, rules, areas);
    const index = parseTaxKey(tax)?.scope === "additional" ? answer.taxes.findIndex((g) => g.tax === tax) : 0;
    assert(index >= 0, `Missing ${tax} for ${code} on ${date}`);
    const actual = answer.taxes[index];
    // A narrower exception can turn a broad answer into a choice. Verify
    // that the remaining kinds still get the original treatment and rate.
    const residual = actual.rule?.conditions.find(c => caseWordsOf(c)?.residualOf === code);
    const refined = expected !== "conditional" && actual.treatment === "conditional" &&
      actual.rate === null && residual?.treatment === expected && residual.rate === source.rate &&
      residual.rateClass === source.rateClass && residual.base === source.base;
    const pass = refined || (actual.treatment === expected && actual.rate === rate);
    console.log(JSON.stringify({ tax, code, date, expected, rate, got: actual.treatment, actualRate: actual.rate, refined, pass }));
    if (!pass) failures++;
    const conditions = actual.rule?.conditions ?? [];
    assert(conditions.length >= source.conditions.length, `Missing cases for ${tax} ${code} on ${date}`);
    for (const choice of conditions) {
      const settled = settleCases(answer, input.parts, new Map([[index, choice]]));
      const target = expectedRate(choice);
      // A local special rate without a number or a class cannot be selected.
      const ok = target === null
        ? settled.taxes[index] === actual && settled.rate === answer.rate
        : settled.taxes[index].treatment === choice.treatment && settled.taxes[index].rate === target && (answer.taxes.length > 1 || settled.rate === target);
      console.log(JSON.stringify({ tax, code, date, when: choice.when, expected: choice.treatment, rate: target, actualRate: settled.taxes[index].rate, pass: ok }));
      choices++;
      if (!ok) failures++;
    }
  }
}
console.error(`${rows.length} rules, ${choices} choices, ${failures} mismatches`);
if (failures) process.exitCode = 1;
