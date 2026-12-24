import { createHash } from "node:crypto";
import { caseWordsOf, locatedCaseOf } from "./compile.js";
import type { Rule } from "./rules/index.js";
import { both, holds, outcomePrompt, type FactMatch, type SaleFacts } from "./facts.js";
import { MOST_OUTCOMES, round, type ChargedAmount, type CombinedTotal, type OpenCases, type Outcome, type Taxability } from "./index.js";

function labelFor(facts: FactMatch, fallback: string): string {
  if (facts.businessBuyer === true && facts.use === "business") return "Business purchase for business use";
  if (facts.use === "personal" && Object.keys(facts).length === 1) return "Personal use";
  if (typeof facts.sellerProvidesUtensils === "boolean") return facts.sellerProvidesUtensils ? "With utensils" : "Without utensils";
  if (typeof facts.consumption === "string") return { home: "At home", on_premises: "On the premises", off_premises: "Off the premises" }[facts.consumption];
  return fallback;
}

/** Every way one case of each kind can hold in the same sale: the two sides'
 *  facts together, without the pairs that contradict. */
const together = (a: FactMatch[], b: FactMatch[]): FactMatch[] => a.flatMap(x => b.flatMap(y => {
  const merged: Record<string, unknown> = { ...x };
  for (const field of Object.keys(y) as (keyof SaleFacts)[]) {
    const test = x[field] === undefined ? y[field] : both(x[field], y[field]);
    if (test === null) return [];
    merged[field] = test;
  }
  return [merged as FactMatch];
}));

/** An outcome of an independent answer, with the facts it needs; null where
 *  its case is prose, so it can't be checked against another tax's. */
interface Checked { outcome: Outcome; matches: FactMatch[] | null }

/** The whole sale's possible totals on an independent answer, highest
 *  first: one case of each open tax, never two whose facts contradict. A
 *  tax's cases that charge alike share one total. None where a case is
 *  prose that can't be checked, two open taxes share a key, or there are too
 *  many: a total no sale can come to is worse than none. Where the seller
 *  or buyer is isn't checked between taxes. */
function combinedOf(result: Taxability, checked: Checked[]): CombinedTotal[] | undefined {
  const open = result.taxes.filter(t => t.treatment === "conditional").map(t => t.tax);
  if (open.length < 2 || new Set(open).size !== open.length || checked.some(c => !c.matches)) return undefined;
  const fixed = result.taxes.reduce((sum, t) => sum + (t.rate ?? 0), 0);
  type Way = { rate: number; own: ChargedAmount[]; key: string; picks: string[]; matches: FactMatch[] };
  let ways: Way[] = [{ rate: fixed, own: [], key: "", picks: [], matches: [{}] }];
  for (const tax of open) {
    const cases = checked.filter(c => c.outcome.tax === tax);
    ways = ways.flatMap(way => cases.flatMap(({ outcome, matches }) => {
      const held = together(way.matches, matches!);
      if (!held.length) return [];
      const own = (outcome.amounts ?? []).filter(a => a.tax === tax);
      const share = outcome.rate - fixed;
      const when = outcome.when.startsWith(`${tax}: `) ? outcome.when.slice(tax.length + 2) : outcome.when;
      return [{ rate: way.rate + share, own: [...way.own, ...own], key: `${way.key}|${round(share)} ${JSON.stringify(own)}`, picks: [...way.picks, when], matches: held }];
    }));
  }
  const settled = (checked[0].outcome.amounts ?? []).filter(a => !open.includes(a.tax));
  const totals = new Map<string, CombinedTotal>();
  for (const way of ways) {
    const amounts = [...settled, ...way.own];
    const total = totals.get(way.key) ?? { rate: round(way.rate), ...(amounts.length ? { amounts } : {}), cases: open.map(tax => ({ tax, when: [] })) };
    way.picks.forEach((when, i) => { if (!total.cases[i].when.includes(when)) total.cases[i].when.push(when); });
    totals.set(way.key, total);
  }
  if (!totals.size || totals.size > MOST_OUTCOMES) return undefined;
  return [...totals.values()].sort((a, b) => b.rate - a.rate);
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
  const checked: Checked[] = [];
  const outcomes = result.outcomes!.flatMap((outcome, i) => {
    const cases = groups[i].map(({ group, condition }) => {
      const rule = sources.get(group)!;
      const index = result.taxes[group].rule!.conditions.indexOf(condition);
      return { rule, index, resolve: rule.conditions[index].resolve, located: locatedCaseOf(rule.conditions[index]) };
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
    if (result.independent) {
      const [{ resolve, located }] = cases;
      const known = resolve?.kind === "facts" ? matches
        : resolve?.kind === "choice" && resolve.topic === "seller" ? [{}]
        : located === null ? [{}]
        : located?.kind === "facts" ? located.match.filter(m => (Object.keys(m) as (keyof SaleFacts)[]).every(k => supplied[k] === undefined || holds(supplied[k], m[k])))
        : null;
      checked.push({ outcome, matches: known as FactMatch[] | null });
    }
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
  const combined = result.independent && combinedOf(result, checked);
  if (combined) result.combined = combined;
  if (selectable && !result.independent) {
    result.question = fields.has("enterpriseSystem") ? outcomePrompt("enterpriseSystem")
      : fields.has("use") ? outcomePrompt("use")
      : fields.has("deliveryCharge") ? outcomePrompt("deliveryCharge")
      : fields.has("deliveryOptional") ? outcomePrompt("deliveryOptional")
      : [...fields].map(outcomePrompt).find(Boolean) ?? "Which description fits this sale?";
  }
}
