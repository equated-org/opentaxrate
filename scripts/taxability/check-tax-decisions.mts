import assert from "node:assert/strict";
import { caseWordsOf, compiledOf, TAX_CODES, type TaxCode } from "../../src/taxability/index.js";
import { client } from "../../src/db/client.js";
import { loadRules, readRuleFiles, ruleOn, ruleSet } from "../../src/taxability/rules/index.js";
import { decide, decisionInput, validDecisions } from "../../src/taxability/decisions.js";

const { rules } = readRuleFiles();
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
const counts = new Map<string, number>();
let branches = 0;
let probes = 0;
for (const rule of rules) {
  const conditional = rule.treatment === "conditional";
  const kind = conditional ? rule.conditions[0].resolve!.kind : rule.treatment === "follows" ? "follows" : rule.conditions.length ? "settled_with_exceptions" : "settled";
  counts.set(kind, (counts.get(kind) ?? 0) + 1);
  if (!conditional) continue;
  const key = [rule.tax, rule.code, rule.from].join("/");
  const empty = decide(rule, decisionInput.parse({}));
  assert.equal(empty.kind, kind, key);
  for (const [i, c] of rule.conditions.entries()) {
    branches++;
    const d = c.resolve!;
    const inputs = d.kind === "facts" ? d.match.map(facts => ({ facts }))
      : empty.kind === "choice" ? [{ choices: { [empty.id]: empty.options[i].id } }] : [];
    for (const input of inputs) {
      const result = decide(rule, decisionInput.parse(input));
      assert(result.kind === "matched" && result.index === i, key);
      probes++;
    }
  }
}
// A compiled conditional is either a reviewed decision or a choice
// among products. Count segments separately, since many share a rule.
const table = compiledOf(ruleSet(rules));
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
