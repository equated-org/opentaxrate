import { createHash } from "node:crypto";
import { caseWordsOf } from "./compile.js";
import type { Rule } from "./rules/index.js";
import type { SaleFacts } from "./decisions.js";
import type { OpenCases, Taxability } from "./index.js";

const questions: Partial<Record<keyof SaleFacts, string>> = {
  businessBuyer: "Is the purchaser a business?",
  primaryService: "Is the primary service data processing or information?",
  deliverySeparatelyStated: "Is the delivery charge shown separately?",
  directBusinessUse: "Is the purchase used directly in the business?",
  use: "How is the software purchased and used?",
  enterpriseSystem: "How is the software used and is it part of an enterprise system?",
  softwareDelivery: "How was the software delivered?",
  consumption: "Where will the food be consumed?",
  sellerProvidesUtensils: "Does the seller provide eating utensils?",
  diaper: "Which kind of diaper is being sold?",
  deliverySupply: "Is delivery supplied separately from the goods?",
  deliveryChargeBeforeTitle: "Was the delivery charge incurred before ownership transferred?",
  deliveryOptional: "Was delivery optional and separately stated?",
  deliveryCharge: "What does the delivery charge cover and is it separately stated?",
  rentalTaxBasis: "How does the lessor pay tax?",
  lessorPaidPurchaseTax: "Did the lessor pay tax when buying the goods?",
  programmingSeparatelyStated: "Is programming listed separately from software?",
};

function labelFor(facts: SaleFacts, fallback: string): string {
  if (facts.businessBuyer && facts.use === "business") return "Business purchase for business use";
  if (facts.use === "personal" && Object.keys(facts).length === 1) return "Personal use";
  if (facts.sellerProvidesUtensils !== undefined) return facts.sellerProvidesUtensils ? "With utensils" : "Without utensils";
  if (facts.consumption) return { home: "At home", on_premises: "On the premises", off_premises: "Off the premises" }[facts.consumption];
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
    let matches: SaleFacts[] = [{}];
    for (const { resolve } of cases) {
      if (resolve?.kind !== "facts") {
        if (resolve?.kind !== "choice" && !outcome.code) selectable = false;
        continue;
      }
      matches = matches.flatMap(previous => resolve.match.flatMap(match => {
        for (const field of Object.keys(match) as (keyof SaleFacts)[]) {
          if (supplied[field] !== undefined && supplied[field] !== match[field]) return [];
          if (previous[field] !== undefined && previous[field] !== match[field]) return [];
        }
        return [{ ...previous, ...match }];
      }));
    }
    if (!matches.length) return [];
    for (const { group } of groups[i]) represented.add(group);
    const allFacts = cases.every(c => c.resolve?.kind === "facts");
    if (!allFacts) return [{ ...outcome, id, label: outcome.when }];
    for (const match of matches) {
      for (const k of Object.keys(match) as (keyof SaleFacts)[]) if (supplied[k] === undefined) fields.add(k);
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
    result.question = fields.has("enterpriseSystem") ? questions.enterpriseSystem
      : fields.has("use") ? questions.use
      : fields.has("deliveryCharge") ? questions.deliveryCharge
      : fields.has("deliveryOptional") ? questions.deliveryOptional
      : [...fields].map(k => questions[k]).find(Boolean) ?? "Which description fits this sale?";
  }
}
