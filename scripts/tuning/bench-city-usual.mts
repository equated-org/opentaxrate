/** Benchmark-only alternatives to refusing an unsettled sale. The actual
 * lookup and its score are unchanged. Every priced candidate uses the
 * existing evaluator, with the supplied facts held fixed. */
import { caseWordsOf, compiledOf, isTaxCode, openCasesOf, settleCases, taxabilityWithFacts,
  type Condition, type Rule, type RuleSet, type Taxability, type TaxCode } from "../../src/taxability/index.js";
import { definitionsFor, holds, isAbsent, saleFacts, type FactField, type FactMatch, type SaleFacts } from "../../src/taxability/facts.js";

type Sale = Parameters<typeof taxabilityWithFacts>[0];
type Evaluation = ReturnType<typeof taxabilityWithFacts>;
type Annotation = Pick<Rule, "tax" | "code" | "from"> & { when: string };
export type Annotations = Map<string, string>;
const key = (r: Pick<Rule, "tax" | "code" | "from">) => JSON.stringify([r.tax, r.code, r.from]);

export function usualAnnotations(rows: Annotation[], rules: RuleSet): Annotations {
  const byKey = new Map([...rules.values()].flat().map(r => [key(r), r]));
  const named = new Map<string, string>();
  for (const row of rows) {
    const id = key(row), rule = byKey.get(id);
    if (named.has(id)) throw Error(`More than one ordinary case for ${id}`);
    if (rule?.treatment !== "conditional" || !rule.conditions.some(c => c.when === row.when && (c.resolve?.kind === "facts" || c.resolve?.kind === "choice"))) {
      console.warn(`Ordinary case annotation no longer matches ${id}: ${row.when}`);
      continue;
    }
    named.set(id, row.when);
  }
  return named;
}

export function usualRuleCoverage(rules: RuleSet, named: Annotations) {
  const rows = [...rules.values()].flat();
  const conditional = rows.filter(r => r.treatment === "conditional");
  const unresolved = conditional.filter(r => !named.has(key(r))).length;
  return { total: rows.length, conditional: conditional.length, named: conditional.length - unresolved,
    unresolved, follows: rows.filter(r => r.treatment === "follows").length };
}

/** The original rule for each group, before it was reduced to a shown rule
 * (which omits predicates). The evaluator's first part stands for its group. */
function rulesFor(sale: Sale, code: TaxCode, date: string, rules: RuleSet, answer: Taxability): (Rule | null)[] {
  const compiled = compiledOf(rules);
  const additional = new Map(compiled.additionalFor(sale.state, sale.parts, code, date, sale.taxAreas).map(g => [g.tax, g.rule]));
  return answer.taxes.map(g => {
    const part = sale.parts.find(p => p.code === g.parts[0]);
    return part ? compiled.ruleFor(sale.state, part, code, date) : additional.get(g.tax) ?? null;
  });
}

const matchesSupplied = (m: FactMatch, facts: SaleFacts) => Object.entries(m).every(([k, v]) =>
  facts[k as FactField] === undefined || holds(facts[k as FactField], v));

/** An ordinary choice must name a single concrete value for each added fact.
 * A numeric range or multi-value enum does not name an ordinary value. */
function ordinaryFacts(condition: Condition, facts: SaleFacts): SaleFacts | null {
  if (condition.resolve?.kind !== "facts") return null;
  const viable = condition.resolve.match.filter(m => matchesSupplied(m, facts));
  const concrete = viable.map(m => Object.fromEntries(Object.entries(m).filter(([k, test]) => facts[k as FactField] === undefined && !isAbsent(test))));
  if (!concrete.length || concrete.some(m => Object.values(m).some(v => typeof v === "object"))) return null;
  const unique = new Map(concrete.map(m => [JSON.stringify(m), m]));
  return unique.size === 1 ? saleFacts.parse([...unique.values()][0]) : null;
}

function ordinary(sale: Sale, code: TaxCode, date: string, rules: RuleSet, initial: Evaluation, facts: SaleFacts, named: Annotations): Taxability | null {
  let asked = initial;
  let choices: Record<string, string> = {};
  for (let step = 0; step < 32; step++) {
    if (asked.answer.rate !== null) return asked.answer;
    if (asked.pending.some(p => p.decision.kind === "product")) {
      const other = `${code}.other`;
      if (!isTaxCode(other)) return null;
      code = other;
      choices = {};
      asked = taxabilityWithFacts(sale, code, date, rules, { facts });
      continue;
    }
    const raw = rulesFor(sale, code, date, rules, asked.answer);
    const added: SaleFacts = {};
    const picked: Record<string, string> = {};
    for (const { decision, group } of asked.pending) {
      const rule = raw[group];
      const when = rule && named.get(key(rule));
      const condition = rule?.conditions.find(c => c.when === when);
      if (!condition) continue;
      if (decision.kind === "facts") {
        const next = ordinaryFacts(condition, facts);
        if (!next) continue;
        for (const [k, v] of Object.entries(next))
          if (added[k as FactField] !== undefined && added[k as FactField] !== v) return null;
        Object.assign(added, next);
      } else if (decision.kind === "choice") {
        const option = decision.options.find(o => o.label === when);
        if (option) picked[decision.id] = option.id;
      }
    }
    // Facts can move a different pending group into or out of its rest choice.
    // Take facts before selecting any prose choice.
    if (Object.keys(added).length) facts = { ...facts, ...added };
    else if (Object.keys(picked).length) choices = { ...choices, ...picked };
    else return null;
    asked = taxabilityWithFacts(sale, code, date, rules, { facts, choices });
  }
  return null;
}

const fields = Object.keys(saleFacts.shape) as FactField[];
const definitions = Object.values(definitionsFor(new Set(fields)));
const catalog = new Map(fields.map((field, i) => [field, definitions[i]]));

/** A representative of every truth-vector over the field's predicates.
 * For numeric fields, all endpoints and a value in each open interval
 * are enough when the sale's price does not itself vary the rate. */
function valuesFor(field: FactField, raw: (Rule | null)[]): NonNullable<SaleFacts[FactField]>[] {
  const tests = raw.flatMap(rule => rule?.conditions.flatMap(c => c.resolve?.kind === "facts"
    ? c.resolve.match.flatMap(m => m[field] === undefined ? [] : [m[field]]) : []) ?? []);
  const d = catalog.get(field)!;
  let values: NonNullable<SaleFacts[FactField]>[];
  if (d.type === "boolean") values = [true, false];
  else if (d.type === "enum") values = d.values as NonNullable<SaleFacts[FactField]>[];
  else {
    const bounds = [...new Set([d.min, ...(d.max === undefined ? [] : [d.max]),
      ...tests.flatMap(test => typeof test === "object" ? Object.values(test).filter((v): v is number => typeof v === "number") : [])])].sort((a, b) => a - b);
    const numeric = bounds.flatMap((b, i) => [b, ...(i + 1 < bounds.length ? [(b + bounds[i + 1]) / 2] : [b + 1])]);
    values = (d.integer ? numeric.flatMap(n => [Math.floor(n), Math.ceil(n)]) : numeric)
      .filter(n => n >= d.min && (d.max === undefined || n <= d.max));
  }
  return [...new Map(values.map(v => [tests.map(t => holds(v, t)).join(","), v])).values()];
}

/** Missing unit price in an amount band makes its rate depend continuously
 * on an unprovided value. A point chosen for a threshold probe would not
 * establish the extent of that band. */
const hasPriceBand = (raw: (Rule | null)[]) => raw.some(r => r?.conditions.some(c => c.bands?.some(b => b.above !== undefined || b.upTo !== undefined)));

interface Exposure {
  min: number | null;
  max: number | null;
  complete: boolean;
  highest: Taxability | null;
}

function exposure(sale: Sale, initialCode: TaxCode, date: string, rules: RuleSet, initial: Evaluation, given: SaleFacts, each?: (t: Taxability) => void): Exposure {
  let min: number | null = null, max: number | null = null, highest: Taxability | null = null;
  let complete = true;
  let visits = 0;
  const seen = new Set<string>();
  const limit = 4096;
  const record = (t: Taxability) => {
    if (t.rate === null) { complete = false; return; }
    each?.(t);
    min = min === null ? t.rate : Math.min(min, t.rate);
    if (max === null || t.rate > max) { max = t.rate; highest = t; }
  };
  function visit(code: TaxCode, facts: SaleFacts, choices: Record<string, string>, asked: Evaluation, omitted = new Set<FactField>()) {
    if (++visits > limit) { complete = false; return; }
    const signature = JSON.stringify([code, facts, choices, [...omitted].sort()]);
    if (seen.has(signature)) return;
    seen.add(signature);
    if (asked.answer.rate !== null) { record(asked.answer); return; }
    const product = asked.pending.filter(p => p.decision.kind === "product");
    if (product.length) {
      const kinds = new Set<TaxCode>();
      for (const { group } of product) for (const c of asked.answer.taxes[group].rule?.conditions ?? []) {
        if (c.code && isTaxCode(c.code) && c.code !== code) kinds.add(c.code);
        else if (caseWordsOf(c)?.residualOf) complete = false;
      }
      if (!kinds.size) complete = false;
      for (const kind of kinds) visit(kind, facts, {}, taxabilityWithFacts(sale, kind, date, rules, { facts }), omitted);
      return;
    }
    const needed = asked.pending.flatMap(p => p.decision.kind === "facts" ? p.decision.missing : []);
    const missing = new Set(needed.filter(field => !omitted.has(field)));
    if (missing.size) {
      const raw = rulesFor(sale, code, date, rules, asked.answer);
      if (missing.has("unitPrice") && hasPriceBand(raw)) { complete = false; return; }
      const [field, values] = [...missing].map(k => [k, valuesFor(k, raw)] as const).sort((a, b) => a[1].length - b[1].length)[0];
      if (!values.length || facts[field] !== undefined) { complete = false; return; }
      for (const v of values) {
        const next = { ...facts, [field]: v };
        visit(code, next, choices, taxabilityWithFacts(sale, code, date, rules, { facts: next, choices }), omitted);
      }
      const testsOmission = raw.some(rule => rule?.conditions.some(c => c.resolve?.kind === "facts" && c.resolve.match.some(m => isAbsent(m[field]))));
      if (testsOmission) visit(code, facts, choices, asked, new Set([...omitted, field]));
      return;
    }
    // An exploratory omission that still leaves a required field open is
    // not a complete rule case. The supplied-value branches cover its rates.
    if (needed.length && needed.every(field => omitted.has(field))) return;
    const choice = asked.pending.find(p => p.decision.kind === "choice")?.decision;
    if (choice?.kind === "choice") {
      for (const option of choice.options) {
        const next = { ...choices, [choice.id]: option.id };
        visit(code, facts, next, taxabilityWithFacts(sale, code, date, rules, { facts, choices: next }), omitted);
      }
      return;
    }
    // Class-rate cases are the publisher's separately priced alternatives.
    // Other jurisdiction, calculation, research and missing-rate questions
    // cannot be priced as hypothetical choices.
    if (asked.pending.length && asked.pending.every(p => p.decision.kind === "jurisdiction" && p.decision.reason === "rate_class")) {
      const open = openCasesOf(asked.answer);
      if (!open || asked.answer.taxes.some(t => t.treatment === "not_researched")) { complete = false; return; }
      if (open.kind === "paired") {
        for (const row of open.cases) record(settleCases(asked.answer, sale.parts, new Map(open.taxes.map((g, i) => [g, row[i]]))));
      } else {
        const choose = (i: number, picked: Map<number, Condition>) => {
          if (++visits > limit) { complete = false; return; }
          if (i === open.taxes.length) { record(settleCases(asked.answer, sale.parts, picked)); return; }
          for (const condition of open.cases[i]) choose(i + 1, new Map([...picked, [open.taxes[i], condition]]));
        };
        choose(0, new Map());
      }
      return;
    }
    complete = false;
  }
  visit(initialCode, given, {}, initial);
  return { min, max, complete: complete && max !== null, highest };
}

export function measureUsual(sale: Sale, code: TaxCode, date: string, rules: RuleSet, facts: SaleFacts, asked: Evaluation, named: Annotations,
  /** Called with every answer the open sale can still settle to. */ each?: (t: Taxability) => void) {
  const usual = ordinary(sale, code, date, rules, asked, facts, named);
  const { highest, min, max, complete } = exposure(sale, code, date, rules, asked, facts, each);
  return { usual, highest: usual ? null : highest, range: { min, max, complete } };
}
