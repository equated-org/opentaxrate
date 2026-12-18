import { createHash } from "node:crypto";
import { caseWordsOf } from "./compile.js";
import type { Rule } from "./rules/index.js";
import { both, holds, outcomePrompt, type FactMatch, type SaleFacts } from "./facts.js";
import type { OpenCases, Taxability } from "./index.js";

function labelFor(facts: FactMatch, fallback: string): string {
  if (facts.businessBuyer === true && facts.use === "business") return "Business purchase for business use";
  if (facts.use === "personal" && Object.keys(facts).length === 1) return "Personal use";
  if (typeof facts.sellerProvidesUtensils === "boolean") return facts.sellerProvidesUtensils ? "With utensils" : "Without utensils";
  if (typeof facts.consumption === "string") return { home: "At home", on_premises: "On the premises", off_premises: "Off the premises" }[facts.consumption];
  return fallback;
}

// openCasesOf uses the same pairing and order as the priced outcomes.
// Reconnect each displayed condition to its authored predicate by identity,
// never by interpreting its wording. Generated product cases have no predicate.
export function extendOutcomes(
  result: Taxability, open: OpenCases, sources: Map<number, Rule>, supplied: SaleFacts,
) {
  const groups = open.kind === "paired"
    ? open.cases.map(row => row.map((condition, i) => ({ group: open.taxes[i], condition })))
    : open.cases.flatMap((row, i) => row.map(condition => [{ group: open.taxes[i], condition }]));
  const fields = new Set<keyof SaleFacts>();
  // A narrower code with its own conditions or exceptions still
  // needs a decision. Its rates can be previews of only part of a price.
  let selectable = !groups.some(row => row.some(({ condition }) => caseWordsOf(condition)?.inner));
  const represented = new Set<number>();
  const outcomes = result.outcomes!.flatMap((outcome, i) => {
    const cases = groups[i].map(({ group, condition }) => {
      const rule = sources.get(group)!;
      const index = result.taxes[group].rule!.conditions.indexOf(condition);
      return { rule, index, resolve: rule.conditions[index].resolve };
    });
    const scope = cases.map(({ rule, index }) => [rule.tax, rule.code, rule.from, rule.to, index, rule.conditions[index].when]);
    const id = createHash("sha256").update(JSON.stringify(scope)).digest("hex").slice(0, 24);
    let matches: FactMatch[] = [{}];
    for (const { resolve } of cases) {
      if (resolve?.kind !== "facts") {
        if (resolve?.kind !== "choice" && !outcome.code) selectable = false;
        continue;
      }
      matches = matches.flatMap(previous => resolve.match.flatMap(match => {
        // Two taxes can test one number against different thresholds:
        // the paired case holds where both ranges do.
        const merged: Record<string, unknown> = { ...previous };
        for (const field of Object.keys(match) as (keyof SaleFacts)[]) {
          if (supplied[field] !== undefined && !holds(supplied[field], match[field])) return [];
          const test = previous[field] === undefined ? match[field] : both(previous[field], match[field]);
          if (test === null) return [];
          merged[field] = test;
        }
        return [merged as FactMatch];
      }));
    }
    if (!matches.length) return [];
    for (const { group } of groups[i]) represented.add(group);
    const allFacts = cases.every(c => c.resolve?.kind === "facts");
    if (!allFacts) return [{ ...outcome, id, label: outcome.when }];
    for (const match of matches) {
      for (const k of Object.keys(match) as (keyof SaleFacts)[]) if (supplied[k] === undefined && !holds(undefined, match[k])) fields.add(k);
    }
    return [{ ...outcome, id, label: matches.length === 1 ? labelFor(matches[0], outcome.when) : outcome.when,
      ...(matches.length === 1 ? { facts: matches[0] } : { anyOf: matches }) }];
  });
  // Never leave an independent preview that silently omits an open tax
  // after the supplied facts have ruled out all its alternatives.
  if (represented.size !== open.taxes.length) {
    delete result.outcomes;
    delete result.independent;
    return;
  }
  result.outcomes = outcomes;
  if (selectable && !result.independent) {
    result.question = fields.has("enterpriseSystem") ? outcomePrompt("enterpriseSystem")
      : fields.has("use") ? outcomePrompt("use")
      : fields.has("deliveryCharge") ? outcomePrompt("deliveryCharge")
      : fields.has("deliveryOptional") ? outcomePrompt("deliveryOptional")
      : [...fields].map(outcomePrompt).find(Boolean) ?? "Which description fits this sale?";
  }
}
