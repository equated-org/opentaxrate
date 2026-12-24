/**
 * Decides whether blind-written cases can be trusted, then freezes them.
 *
 *   tsx .agent-skills/maintenance/autodiscover-product-rules/freeze.mts RUN
 *
 * Reads RUN/cases/*.jsonl (writer.md) and writes RUN/frozen/{dev,heldout}/XX.jsonl
 * in the format `pnpm bench cities` scores, with SHA256SUMS, then moves RUN/cases
 * under heldout, since it holds those answers too. One bad case refuses
 * the whole set, and a frozen folder is never overwritten. It never reads the rules:
 * a case that turns on a fact our rules ignore is a finding, not a mistake.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { requireDevPath, requireFinalRate } from "../../../scripts/tuning/city-inputs.mjs";
import { RateQuerySchema } from "../../../src/api-schema.js";
import { copiesByUrl, sourcesRoot } from "../../../src/ingest/archive.js";
import { researchDir } from "../../../src/paths.js";
import { PUBLIC_CODES } from "../../../src/taxability/codes.js";
import { parseFacts } from "../../../src/taxability/facts.js";
import { pageText, quoteOnPage } from "../../../src/taxability/fetch.js";

type Want = "taxed" | "not_taxed";
interface Levy { geoid: string; levy: string; rate: number; base?: string; amount?: number; per?: string }
export interface Written {
  state: string; date: string; code: string; facts: string; addressId: string;
  given?: Record<string, Record<string, unknown>>;
  completeBecause?: string; general?: number; labelDate?: string;
  expected: { state?: Want; local?: Want; stateRate?: number; rate?: number; leviesComplete?: boolean;
    places?: { geoid: string; treatment: Want; rate?: number }[]; levies?: Levy[] };
  sources: { url: string; quote: string; title?: string }[];
}
export interface Site {
  state: string; street: string; city: string; zip: string; lon: number; lat: number;
  regions: { geoid: string; name: string; edge: number }[];
}

/** Metres an address must be from every line it could be on the wrong side of. */
const CLEAR = 60;
const FIELDS = ["state", "date", "code", "facts", "given", "addressId", "expected", "completeBecause", "general", "labelDate", "sources"];
const EXPECTED = ["state", "local", "stateRate", "rate", "leviesComplete", "places", "levies"];
const sha = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");
const sorted = (v: unknown): unknown => Array.isArray(v) ? v.map(sorted)
  : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v;
const oneIn5 = (key: string) => parseInt(sha(key).slice(0, 8), 16) % 5 === 0;
/** The split every published-statement set uses: whole products and whole places are held out. */
export const heldOut = (state: string, code: string, primary: string) => oneIn5(`code|${state}|${code}`) || oneIn5(`place|${primary}`);

/** Every problem with the cases, and the finished cases when there are none. */
export function check(written: Written[], pool: Map<string, Site>, quoted: (url: string, quote: string) => boolean) {
  const problems: string[] = [];
  const answers = new Map<string, string>();
  const cases = written.flatMap((w, i) => {
    const no = (why: string) => void problems.push(`case ${i + 1} (${w.state} ${w.code} ${w.addressId}): ${why}`);
    const site = pool.get(w.addressId);
    if (!site || site.state !== w.state) return no("address not in the pool for this state"), [];
    if (site.regions.some((r) => r.edge < CLEAR)) no(`address within ${CLEAR} m of a boundary`);
    if (!w.facts?.trim()) no("facts are empty");
    if (!/^\d{4}-\d\d-\d\d$/.test(w.date ?? "")) no("date");
    for (const k of Object.keys(w)) if (!FIELDS.includes(k)) no(`unknown field ${k}`);
    for (const k of Object.keys(w.expected ?? {})) if (!EXPECTED.includes(k)) no(`unknown field expected.${k}`);
    if (!w.sources?.length) no("no source");
    for (const s of w.sources ?? []) if (!s.url || !s.quote?.trim() || !quoted(s.url, s.quote)) no(`quote not on a filed copy of ${s.url}`);
      else if (!/\s/.test(s.quote.trim())) no(`one word settles nothing: "${s.quote}"`);

    // What a caller could really send: the API must accept the request as it stands.
    if (!(PUBLIC_CODES as readonly string[]).includes(w.code)) no("not a public product code");
    const { street, city, zip } = site;
    const query = RateQuerySchema.safeParse({ state: w.state, street, city, zip: zip || undefined, date: w.date, code: w.code, site: "seller", facts: JSON.stringify(w.given ?? {}) });
    if (!query.success) no(`the API refuses the request: ${query.error.issues.map((x) => x.path.join(".")).join(", ")}`);
    try { parseFacts(w.given ?? {}); } catch { no("the API refuses these facts"); }

    const e = w.expected ?? {};
    const names = new Map([...site.regions.map((r) => [r.geoid, r.name] as const), [`state:${w.state}`, w.state] as const]);
    if (e.state === undefined && e.local === undefined && e.rate === undefined && !e.places?.length && !e.levies?.length) no("expects nothing");
    for (const t of [e.state, e.local, ...(e.places ?? []).map((p) => p.treatment)]) if (t !== undefined && t !== "taxed" && t !== "not_taxed") no(`treatment ${t}`);
    for (const x of [...(e.places ?? []), ...(e.levies ?? [])]) if (!names.has(x.geoid)) no(`the address isn't in ${x.geoid}`);
    for (const r of [e.stateRate, e.rate, ...(e.places ?? []).map((p) => p.rate), ...(e.levies ?? []).map((l) => l.rate)])
      if (r !== undefined && !(r >= 0 && r < 1)) no(`rate ${r}: write 6% as 0.06`);
    for (const l of e.levies ?? []) {
      if (!l.levy || typeof l.rate !== "number" || !["on_top", "included"].includes(l.base ?? "")) no("a levy needs levy, rate and base");
      if ((l.amount === undefined) !== (l.per === undefined)) no("a fixed charge needs amount and per");
    }
    if (e.leviesComplete && (!w.completeBecause?.trim() || !e.levies)) no("leviesComplete needs completeBecause, and levies ([] for none)");

    const key = JSON.stringify(sorted([w.state, w.date, w.code, w.given ?? {}, w.addressId]));
    const answer = JSON.stringify(sorted(e));
    if (answers.has(key)) no(answers.get(key) === answer ? "written twice" : "the same request has two answers");
    answers.set(key, answer);

    const primary = (site.regions.find((r) => !r.geoid.startsWith("county:")) ?? site.regions[0]).geoid;
    const { addressId, ...rest } = w;
    const { regions, state: _, ...address } = site;
    const done = {
      ...rest, id: `${w.state}-${sha(key).slice(0, 16)}`, general: w.general ?? null,
      address: { id: addressId, ...address }, regions: regions.map(({ geoid, name }) => ({ geoid, name })), primary,
      split: heldOut(w.state, w.code, primary) ? "heldout" as const : "dev" as const,
      expected: { ...e, ...(e.places ? { places: e.places.map((p) => ({ ...p, name: names.get(p.geoid)! })) } : {}), ...(e.levies ? { levies: e.levies.map((l) => ({ ...l, name: names.get(l.geoid)! })) } : {}) },
    };
    if (e.rate !== undefined) try { requireFinalRate(done); } catch { no("a combined rate needs leviesComplete, and general with a labelDate equal to date"); }
    return [done];
  });
  return { problems, cases };
}
type Case = ReturnType<typeof check>["cases"][number];

/** Local taxes these cases expect with nothing to show they stop at the boundary, or at the product. */
export function untested(cases: Case[]) {
  const due = (c: Case, geoid: string, levy: string) => (c.expected.levies ?? []).some((l) => l.geoid === geoid && l.levy === levy && (l.rate > 0 || l.amount));
  const taxes = new Map(cases.flatMap((c) => (c.expected.levies ?? []).filter((l) => !l.geoid.startsWith("state:") && due(c, l.geoid, l.levy))
    .map((l) => [`${c.state} ${l.geoid} ${l.levy}`, { state: c.state, geoid: l.geoid, levy: l.levy }] as const)));
  return [...taxes].flatMap(([name, t]) => {
    const same = cases.filter((c) => c.state === t.state && c.expected.leviesComplete);
    const inside = (c: Case) => c.regions.some((r) => r.geoid === t.geoid);
    const codes = new Set(cases.filter((c) => due(c, t.geoid, t.levy)).map((c) => c.code));
    return [
      ...(same.some((c) => !inside(c) && codes.has(c.code)) ? [] : [`${name}: no case for the same product outside it`]),
      ...(same.some((c) => inside(c) && !due(c, t.geoid, t.levy)) ? [] : [`${name}: no case inside it that it doesn't reach`]),
    ];
  });
}

/** Rates no quote of the case shows as a percentage or decimal: a slip, or a source that writes them another way. */
export function unseenRates(cases: Case[]) {
  return cases.flatMap((c) => {
    const text = c.sources.map((s) => s.quote).join(" ").toLowerCase(), numbers = new Set((text.match(/\d*\.?\d+/g) ?? []).map(Number));
    const words = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
    const shown = (r: number) => [r, Math.round(r * 1e8) / 1e6].some((n) => numbers.has(n) || (words[n] && text.includes(`${words[n]} percent`)));
    return [c.expected.stateRate, ...(c.expected.places ?? []).map((p) => p.rate), ...(c.expected.levies ?? []).map((l) => l.rate)]
      .filter((r): r is number => !!r && !shown(r)).map((r) => `${c.id} ${c.code}: ${Math.round(r * 1e6) / 1e4}%`);
  });
}

function* csv(text: string): Generator<Record<string, string>> {
  let head: string[] | undefined, row: string[] = [], at = 0;
  while (at < text.length) {
    let cell: string;
    if (text[at] === '"') {
      let end = at + 1;
      while ((end = text.indexOf('"', end)) >= 0 && text[end + 1] === '"') end += 2;
      if (end < 0) throw Error("Unclosed quote in the address pool");
      cell = text.slice(at + 1, end).replaceAll('""', '"');
      at = end + 1;
    } else {
      const end = /[,\r\n]|$/g;
      end.lastIndex = at;
      const stop = end.exec(text)!.index;
      cell = text.slice(at, stop);
      at = stop;
    }
    row.push(cell);
    if (text[at] === ",") { at++; if (at < text.length) continue; row.push(""); }
    if (text[at] === "\r") at++;
    at++;
    if (!head) head = row;
    else yield Object.fromEntries(head.map((h, i) => [h, row[i] ?? ""]));
    row = [];
  }
}

export function readPool(text: string, wanted: Set<string>, pool = new Map<string, Site>()) {
  for (const r of csv(text)) {
    const id = r.id.slice(0, 16);
    if (!wanted.has(id) || pool.has(id) || !r.regions) continue;
    // Governments only: a census-designated place or county division levies nothing.
    // `near` names a line the address is too close to call.
    const regions = (JSON.parse(r.regions) as { region: string; kind: string; class?: string; name: string; edge?: number }[])
      .filter((g) => g.kind === "county" || g.class?.startsWith("C") || (g.kind === "cousub" && g.class?.startsWith("T")))
      .map((g) => ({ geoid: g.region.replace("census:", ""), name: g.name, edge: r.near ? 0 : g.edge ?? 0 }));
    if (regions.length) pool.set(id, { state: r.state, street: r.street, city: r.city, zip: r.zip, lon: Number(r.lon), lat: Number(r.lat), regions });
  }
  return pool;
}

function main(run: string) {
  requireDevPath(run);
  const frozen = join(run, "frozen");
  if (existsSync(frozen)) throw Error(`${frozen} exists. Use a new run folder; frozen cases never change.`);
  const files = readdirSync(join(run, "cases")).filter((f) => f.endsWith(".jsonl")).sort();
  const written = files.flatMap((f) => readFileSync(join(run, "cases", f), "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l) as Written));
  if (!written.length) throw Error(`No cases in ${join(run, "cases")}`);

  const wanted = new Set(written.map((w) => w.addressId)), pool = new Map<string, Site>();
  for (const f of ["placed.csv", "found-placed.csv"]) readPool(readFileSync(join(researchDir(), "benchmarks/suites/city-eval", "addresses", f), "utf8"), wanted, pool);

  const archive = copiesByUrl(), texts = new Map<string, string>(), seen = new Map<string, boolean>();
  const quoted = (url: string, quote: string) => {
    const key = JSON.stringify([url, quote]);
    if (!seen.has(key)) seen.set(key, [false, true].some((layout) => (archive.get(url) ?? []).some((c) => {
      const id = `${c.sha256}${layout}`;
      if (!texts.has(id)) {
        const bytes = readFileSync(join(sourcesRoot(), c.file));
        if (sha(bytes) !== c.sha256) throw Error(`The archived copy changed: ${c.file}`);
        texts.set(id, pageText(bytes, { layout }) ?? "");
      }
      return quoteOnPage(texts.get(id)!, quote);
    })));
    return seen.get(key)!;
  };

  const { problems, cases } = check(written, pool, quoted);
  if (problems.length) {
    writeFileSync(join(run, "problems.txt"), problems.join("\n") + "\n");
    console.error(`Nothing frozen: ${problems.length} problems (problems.txt)\n  ${problems.slice(0, 20).join("\n  ")}`);
    process.exitCode = 1;
    return;
  }
  const out = `${frozen}.partial`, sums: string[] = [];
  for (const split of ["dev", "heldout"] as const) {
    mkdirSync(join(out, split), { recursive: true });
    for (const state of [...new Set(cases.map((c) => c.state))].sort()) {
      const rows = cases.filter((c) => c.split === split && c.state === state);
      if (!rows.length) continue;
      const text = rows.map((c) => JSON.stringify(c)).join("\n") + "\n";
      writeFileSync(join(out, split, `${state}.jsonl`), text);
      sums.push(`${sha(text)}  ${split}/${state}.jsonl`);
    }
  }
  writeFileSync(join(out, "SHA256SUMS"), sums.join("\n") + "\n");
  renameSync(join(run, "cases"), join(out, "heldout", "written"));
  renameSync(out, frozen);
  const dev = cases.filter((c) => c.split === "dev"), gaps = untested(dev), unseen = unseenRates(dev);
  const sales = new Set(dev.map((c) => JSON.stringify(sorted([c.state, c.code, c.given ?? {}]))));
  console.log(`Frozen: ${dev.length} dev cases (${sales.size} distinct sales, ${new Set(dev.map((c) => c.primary)).size} places), ${cases.length - dev.length} held out`);
  if (dev.length < cases.length - dev.length) console.log("Most cases are held out by place or product. Cover more places or products to have something to score.");
  if (unseen.length) console.log(`Rates not visible in their quotes, check each by eye (${unseen.length}):\n  ${unseen.slice(0, 20).join("\n  ")}`);
  if (gaps.length) console.log(`Local taxes not fully tested (${gaps.length}):\n  ${gaps.slice(0, 20).join("\n  ")}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error("Usage: tsx .agent-skills/maintenance/autodiscover-product-rules/freeze.mts RUN");
  main(process.argv[2]);
}
