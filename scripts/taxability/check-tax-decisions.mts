import assert from "node:assert/strict";
import { caseWordsOf, compiledOf, TAX_CODES, type TaxCode } from "../../src/taxability/index.js";
import { differs } from "../../src/taxability/compile.js";
import { client } from "../../src/db/client.js";
import { loadRules, readRuleFiles, ruleOn, ruleSet } from "../../src/taxability/rules/index.js";
import { decide, decisionInput, exceptionFor, validDecisions } from "../../src/taxability/decisions.js";
import { definitionsFor, isAbsent, type Among, type FactField, type Range } from "../../src/taxability/facts.js";

const { rules, separate } = readRuleFiles();
if (process.argv.includes("--loaded")) {
  try {
    const loaded = await loadRules();
    assert.equal([...loaded.values()].flat().length, rules.length);
    for (const row of rules) {
      const stored = ruleOn(loaded, row.tax, row.code, row.from);
      assert.deepEqual(stored?.conditions, row.conditions, `Stored conditions differ for ${row.tax} ${row.code} ${row.from}`);
    }
  } finally {
    await client.end();
  }
}
const OPTIONS = (field: string) => {
  const d = Object.values(definitionsFor(new Set([field as FactField])))[0];
  return d?.type === "enum" ? d.values : [];
};
// A value that passes one field's test: the value itself, one of a list,
// one outside an excluded list, or a number in its range.
const inside = (field: string, test: unknown) => {
  if (isAbsent(test)) return undefined;
  if (typeof test !== "object" || test === null) return test;
  if ("in" in test) return (test as Among & { in: string[] }).in[0];
  if ("not" in test) return OPTIONS(field).find(v => !(test as { not: string[] }).not.includes(v));
  const { lt, lte, gt, gte } = test as Range;
  const low = gte ?? gt, high = lte ?? lt;
  return gte ?? lte ?? (low !== undefined && high !== undefined ? (low + high) / 2 : gt !== undefined ? gt + 1 : lt! - 1);
};
/** The values worth trying for one field against `tests` (its tests in a
 *  rule): every listed value or option, true and false, or each number
 *  bound and either side of it. */
const candidates = (field: string, tests: unknown[]): unknown[] => {
  const d = Object.values(definitionsFor(new Set([field as FactField])))[0];
  const omitted = tests.some(isAbsent) ? [undefined] : [];
  if (d?.type === "boolean") return [...omitted, true, false];
  if (d?.type === "enum") return [...omitted, ...d.values];
  const bounds = tests.flatMap((t) => (typeof t === "object" && t ? Object.values(t as Range) : [t])).filter((n): n is number => typeof n === "number");
  return [...omitted, ...[...new Set([0, ...bounds.flatMap((b) => [b - 1, b, b + 1])])].filter((n) => n >= 0)];
};
/** A full set of the facts a rule's facts branches test that fits none of
 *  them, or null where every combination tried fits one. */
function outside(rule: (typeof rules)[number]): Record<string, unknown> | null {
  const tests = new Map<string, unknown[]>();
  for (const c of rule.conditions) if (c.resolve?.kind === "facts") for (const m of c.resolve.match) for (const [k, v] of Object.entries(m)) tests.set(k, [...(tests.get(k) ?? []), v]);
  const fields = [...tests.keys()];
  const values = fields.map((f) => candidates(f, tests.get(f)!));
  for (let i = 0; i < 4096; i++) {
    let n = i;
    const facts: Record<string, unknown> = {};
    for (const [j, f] of fields.entries()) {
      facts[f] = values[j][n % values[j].length];
      n = Math.floor(n / values[j].length);
    }
    if (n > 0) return null;
    const d = decide(rule, decisionInput.parse({ facts }));
    if (d.kind !== "matched" && d.kind !== "facts") return facts;
  }
  return null;
}
const counts = new Map<string, number>();
let branches = 0;
let probes = 0;
for (const rule of rules) {
  const conditional = rule.treatment === "conditional";
  const kind = conditional ? rule.conditions[0].resolve!.kind : rule.treatment === "follows" ? "follows" : rule.conditions.length ? "settled_with_exceptions" : "settled";
  counts.set(kind, (counts.get(kind) ?? 0) + 1);
  const key = [rule.tax, rule.code, rule.from].join("/");
  // A settled rule's exception decided by facts: its facts place the sale in it.
  if (!conditional) {
    for (const [i, c] of rule.conditions.entries()) {
      if (c.resolve?.kind !== "facts") continue;
      branches++;
      for (const match of c.resolve.match) {
        // An earlier exception with the same answer may take it first.
        const got = exceptionFor(rule, Object.fromEntries(Object.entries(match).map(([k, v]) => [k, inside(k, v)])));
        assert(got !== undefined && !differs(rule.conditions[got], c), `${key}: exception ${i} isn't reached by its own facts`);
        probes++;
      }
    }
    continue;
  }
  const empty = decide(rule, decisionInput.parse({}));
  if (kind !== "facts" || empty.kind !== "matched") assert.equal(empty.kind, kind, key);
  // A facts rule ending in a rest (a choice or a blocker): facts that fit
  // no branch reach it, and each of its choices is taken.
  const n = rule.conditions.findIndex((c) => c.resolve!.kind !== "facts");
  const restFacts = kind === "facts" && n > 0 ? outside(rule) : undefined;
  if (kind === "facts" && n > 0) assert(restFacts, `${key}: no facts reach the rest of its cases`);
  const reached = restFacts ? decide(rule, decisionInput.parse({ facts: restFacts })) : empty;
  if (restFacts) assert.equal(reached.kind, rule.conditions[n].resolve!.kind, key);
  for (const [i, c] of rule.conditions.entries()) {
    branches++;
    const d = c.resolve!;
    const inputs = d.kind === "facts" ? d.match.map(match => ({ facts: Object.fromEntries(Object.entries(match).map(([k, v]) => [k, inside(k, v)])) }))
      : reached.kind === "choice" ? [{ ...(restFacts ? { facts: restFacts } : {}), choices: { [reached.id]: reached.options[i - (restFacts ? n : 0)].id } }] : [];
    for (const input of inputs) {
      const result = decide(rule, decisionInput.parse(input));
      assert(result.kind === "matched" && result.index === i, key);
      probes++;
    }
  }
}
// A compiled conditional is either a reviewed decision or a choice
// among products. Count segments separately, since many share a rule.
const table = compiledOf(ruleSet(rules, separate));
const compiled = { product: 0, authored: 0 };
for (const chain of table.chains) {
  for (const code of Object.keys(TAX_CODES) as TaxCode[]) {
    for (const { rule } of table.segments(chain, code)) {
      if (rule?.treatment !== "conditional") continue;
      if (rule.conditions.length && rule.conditions.every(c => caseWordsOf(c) && !c.resolve)) compiled.product++;
      else {
        assert(validDecisions(rule), `Unclassified compiled rule ${chain} ${code} ${rule.from}`);
        compiled.authored++;
      }
    }
  }
}
console.log(JSON.stringify({ rules: rules.length, counts: Object.fromEntries(counts), branches, probes, compiled }));
