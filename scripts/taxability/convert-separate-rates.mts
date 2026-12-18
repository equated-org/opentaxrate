/**
 * Moves a separate tax's fixed rate out of its rules and into taxes.json
 * (one dated rate per tax, loaded as tax_rates rows of class "additional"),
 * leaving each rule to say only what is taxed: "taxable" at the tax's own
 * rate. Re-runnable: a converted rule has no rate left to move, and rates
 * already in taxes.json are kept and checked against the rules.
 *
 *   npx tsx scripts/taxability/convert-separate-rates.mts [RULES_DIR] [--check]
 *
 * A rule moves when its only rate is one fixed rate: special_rate at R with
 * no case or only exempt cases, or conditional with every case exempt or
 * special_rate at the same R. Its rate rows are dated by the rule's from/to;
 * rules of one tax at one rate merge into one row where their dates meet.
 * Everything else stays a rule with its own rates, and is counted: a tax
 * whose rules charge different rates on one day (2% on meals, 3% on rooms),
 * cases at different rates, a rate with a share of the charge (base) or a
 * class rate. Only the "XX:additional:*" rows of the rule files are
 * rewritten; every other row keeps its exact bytes.
 */
import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { RULE_FILE, RULES_DIR, TaxesFile, parseTaxKey, type TaxEntry } from "../../src/taxability/rules/index.js";

const args = process.argv.slice(2);
const dir = path.resolve(args.find((a) => !a.startsWith("--")) ?? RULES_DIR);
const check = args.includes("--check");

type Case = { treatment: string; rate?: number; rateClass?: string; base?: number };
type Row = Case & { tax: string; code: string; from: string; to?: string; conditions: Case[]; citations: Array<{ url: string; quote?: string }> };

/** The [start, end) offsets of each element of a file's top-level array. */
function elements(text: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  let depth = 0;
  let start = -1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      for (i++; text[i] !== '"'; i++) if (text[i] === "\\") i++;
      continue;
    }
    if (ch === "{" || ch === "[") {
      if (depth === 1 && ch === "{") start = i;
      depth++;
    } else if (ch === "}" || ch === "]") {
      depth--;
      if (depth === 1 && ch === "}") spans.push([start, i + 1]);
    }
  }
  return spans;
}

/** The one rate a rule charges, or why it has none to move. */
function fixedRate(r: Row): number | "taxable" | "none" | "base" | "class" | "several" {
  const all = [r, ...r.conditions];
  if (all.some((k) => k.rateClass)) return "class";
  if (all.some((k) => k.base !== undefined && k.treatment === "special_rate")) return "base";
  const rates = new Set(all.flatMap((k) => (k.treatment === "special_rate" && k.rate !== undefined ? [k.rate] : [])));
  // Taxable already: at the tax's own rate, beside no stated one.
  if (all.some((k) => k.treatment === "taxable")) return rates.size ? "several" : "taxable";
  if (rates.size === 0) return "none";
  return rates.size === 1 ? [...rates][0] : "several";
}

const pct = (rate: number) => `${+(rate * 100).toFixed(4)}`;
const sourceOf = (r: Row, rate: number) => {
  const said = r.citations.find((c) => c.quote && (c.quote.includes(`${pct(rate)}%`) || c.quote.includes(`${pct(rate)} percent`)));
  const c = said ?? r.citations[0];
  return { url: c.url, ...(c.quote ? { quote: c.quote } : {}) };
};
const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const END = "9999-12-31";

// Every separate-tax rule, where it is.
const files = readdirSync(dir).filter((f) => RULE_FILE.test(f)).sort();
const texts = new Map(files.map((f) => [f, readFileSync(path.join(dir, f), "utf8")]));
const found: Array<{ file: string; span: [number, number]; row: Row; rate: ReturnType<typeof fixedRate> }> = [];
for (const [file, text] of texts) {
  for (const span of elements(text)) {
    const row = JSON.parse(text.slice(...span)) as Row;
    if (parseTaxKey(row.tax)?.scope === "additional") found.push({ file, span, row, rate: fixedRate(row) });
  }
}

const taxesPath = path.join(dir, "taxes.json");
const entries: TaxEntry[] = existsSync(taxesPath) ? TaxesFile.parse(JSON.parse(readFileSync(taxesPath, "utf8"))) : [];
const byTax = new Map(entries.map((e) => [e.tax, e]));

// A tax's rows move only where every rate its rules (and taxes.json) charge
// on a day agrees: one rate per tax per day.
const spans = new Map<string, Array<{ from: string; to: string; rate: number }>>();
for (const e of entries) spans.set(e.tax, e.rates.map((r) => ({ from: r.from, to: r.to ?? END, rate: r.rate ?? NaN })));
for (const f of found)
  if (typeof f.rate === "number") spans.set(f.row.tax, [...(spans.get(f.row.tax) ?? []), { from: f.row.from, to: f.row.to ?? END, rate: f.rate }]);
const differing = new Set<string>();
for (const [tax, list] of spans)
  for (const a of list) for (const b of list) if (a.rate !== b.rate && a.from <= b.to && b.from <= a.to) differing.add(tax);

const counts: Record<string, number> = {};
const count = (bucket: string) => (counts[bucket] = (counts[bucket] ?? 0) + 1);
const special = { moved: 0, kept: 0 };
const moved = new Map<string, Array<{ from: string; to: string; rate: number; row: Row }>>();
const rewritten = new Map<string, Array<{ span: [number, number]; text: string }>>();
for (const f of found) {
  const r = f.row;
  const wasSpecial = r.treatment === "special_rate";
  let bucket: string;
  if (f.rate === "taxable") bucket = "already taxable at the tax's own rate";
  else if (typeof f.rate !== "number")
    bucket = { none: "kept: no rate (exempt cases only)", base: "kept: a rate on a share of the charge (base)", class: "kept: a class rate", several: "kept: cases at different rates" }[f.rate];
  else if (differing.has(r.tax)) bucket = "kept: the tax charges different rates by product on one day";
  else if (byTax.get(r.tax)?.rates.some((x) => x.amount !== undefined)) bucket = "kept: the tax is charged as a fixed amount";
  else {
    bucket = wasSpecial ? (r.conditions.length ? "moved: fixed rate with exempt exceptions" : "moved: plain fixed rate") : "moved: conditional, one rate across its cases";
    moved.set(r.tax, [...(moved.get(r.tax) ?? []), { from: r.from, to: r.to ?? END, rate: f.rate, row: r }]);
    const own = (k: Case) => {
      if (k.treatment !== "special_rate") return k;
      const { rate: _rate, ...rest } = k;
      return { ...rest, treatment: "taxable" };
    };
    const next = { ...own(r), conditions: r.conditions.map(own) };
    const text = texts.get(f.file)!;
    const indent = text.slice(text.lastIndexOf("\n", f.span[0]) + 1, f.span[0]);
    rewritten.set(f.file, [...(rewritten.get(f.file) ?? []), { span: f.span, text: JSON.stringify(next, null, 2).replace(/\n/g, `\n${indent}`) }]);
  }
  count(bucket);
  if (wasSpecial) special[bucket.startsWith("moved") ? "moved" : "kept"]++;
}

// The rates: taxes.json's, plus each moved rule's span, merged where one
// rate's dates meet or overlap.
for (const [tax, list] of moved) {
  const entry = byTax.get(tax) ?? { tax, rates: [] };
  const rows = [...entry.rates.map((r) => ({ from: r.from, to: r.to ?? END, rate: r.rate, source: r.source })),
    ...list.map((m) => ({ from: m.from, to: m.to, rate: m.rate, source: sourceOf(m.row, m.rate) }))].sort((a, b) => a.from.localeCompare(b.from));
  const merged: typeof rows = [];
  for (const r of rows) {
    const last = merged.at(-1);
    if (last && last.rate === r.rate && (last.to === END || nextDay(last.to) >= r.from)) {
      if (last.to !== END && (r.to === END || r.to > last.to)) last.to = r.to;
    } else merged.push({ ...r });
  }
  entry.rates = merged.map((r) => ({ rate: r.rate, from: r.from, ...(r.to === END ? {} : { to: r.to }), source: r.source }));
  byTax.set(tax, entry);
}

const summary = {
  rules: found.length,
  taxes: new Set(found.map((f) => f.row.tax)).size,
  specialRateRules: special.moved + special.kept,
  specialRateMoved: special.moved,
  specialRateKept: special.kept,
  buckets: counts,
  differingTaxes: [...differing].sort(),
  taxesWithRates: [...byTax.values()].filter((e) => e.rates.length).length,
  rateRows: [...byTax.values()].reduce((n, e) => n + e.rates.length, 0),
};
console.log(JSON.stringify(summary, null, 2));
if (check) process.exit(0);

for (const [file, edits] of rewritten) {
  let text = texts.get(file)!;
  for (const e of [...edits].sort((a, b) => b.span[0] - a.span[0])) text = text.slice(0, e.span[0]) + e.text + text.slice(e.span[1]);
  writeFileSync(path.join(dir, file), text);
}
const out = [...byTax.values()].sort((a, b) => a.tax.localeCompare(b.tax)).map((e) => ({ tax: e.tax, ...(e.shared?.length ? { shared: e.shared } : {}), rates: e.rates }));
TaxesFile.parse(out);
writeFileSync(taxesPath, JSON.stringify(out, null, 2) + "\n");
console.log(`Rewrote ${[...rewritten.values()].reduce((n, e) => n + e.length, 0)} rules in ${rewritten.size} files; taxes.json has ${out.length} taxes.`);
