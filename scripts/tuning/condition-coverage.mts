import { decide } from "../../src/taxability/decisions.js";
import { givenFacts, type TaxabilityCase } from "../../src/taxability/evaluate.js";
import type { Rule } from "../../src/taxability/rules/index.js";

type Example = Pick<TaxabilityCase, "given"> & { sources?: { url?: string; quote?: string }[] };

// Replay the inputs against the report date's filed state rules. This is a
// reachability check, independent of address resolution and assertion scoring.
export function conditionCoverage(examples: Example[], rules: Rule[]) {
  const inputs = examples.map(c => givenFacts(c));
  const valid = inputs.filter(x => !x.rejected.length && !x.unsupported.length);
  const signatures = new Set(valid.map(x => JSON.stringify(Object.entries(x.facts).sort(([a], [b]) => a.localeCompare(b)))));
  const branches = rules.filter(rule => rule.treatment === "conditional").map(rule => {
    const counts = rule.conditions.map(() => 0);
    const pending: Record<string, number> = {};
    for (const { facts } of valid) {
      const result = decide(rule, { facts, choices: {} });
      if (result.kind === "matched") counts[result.index]++;
      else pending[result.kind] = (pending[result.kind] ?? 0) + 1;
    }
    return {
      tax: rule.tax, code: rule.code, pending,
      facts: rule.conditions.flatMap((c, index) => c.resolve?.kind === "facts"
        ? [{ index, fields: [...new Set(c.resolve.match.flatMap(m => Object.keys(m)))].sort(), hits: counts[index] }] : []),
    };
  });
  return {
    cases: examples.length,
    withFacts: valid.filter(x => Object.keys(x.facts).length > 0).length,
    invalidOrUnsupported: inputs.length - valid.length,
    distinctInputs: signatures.size,
    withCitation: examples.filter(c => c.sources?.some(s => s.url && s.quote)).length,
    branches,
  };
}
