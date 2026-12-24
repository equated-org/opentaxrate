/** Geographic regression checks. Run with pnpm taxability:geo. No changes to live rate tables. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import path, { join } from "node:path";
import { researchDir } from "../../src/paths.js";
import { unzipSync } from "fflate";
import { lookUpRate } from "../../src/lookup.js";
import { sql } from "drizzle-orm";
import { db, client } from "../../src/db/client.js";
import { copiesByUrl, sourcesRoot } from "../../src/ingest/archive.js";
import { matchSellerAreas, type Site } from "../../src/taxability/geography.js";
import { loadRules, isTaxCode, taxabilityOf, type TaxCode, type Rule } from "../../src/taxability/index.js";
import { loadCases, scoreCases } from "../../src/taxability/evaluate.js";
import { readRuleFiles, readTaxFiles } from "../../src/taxability/rules/index.js";
import { pageText, quoteOnPage } from "../../src/taxability/fetch.js";
import type { RatePart } from "../../src/rates/types.js";

const date = "2026-12-17";
const dir = path.join(researchDir(), "analysis/geography");
const categories: TaxCode[] = [
  "food.prepared.dine_in",
  "food.prepared.cold_restaurant",
  "food.prepared.hot",
  "food.soft_drink",
  "food.candy",
  "food.grocery",
  "alcohol.on_premises",
  "goods.general",
  "travel.lodging",
  "travel.parking",
  "travel.vehicle",
  "rental",
];
const copies = copiesByUrl();
const census = (path: string) => {
  const url = "https://www2.census.gov/geo/" + path;
  const copy = copies.get(url)?.[0];
  assert(copy, "Missing archived " + url);
  return readFileSync(join(sourcesRoot(), copy.file));
};
const save = (file: string, rows: unknown) => writeFileSync(join(dir, file), JSON.stringify(rows, null, 2) + "\n");

async function run() {
  mkdirSync(dir, { recursive: true });
  const { rules: all, separate } = readRuleFiles();
  const areas = readTaxFiles().areas;
  // A mapped tax's rules: under its own key or a shared key it lists.
  const keysOf = (tax: string) => [tax, ...(separate.get(tax)?.scopes ?? [])];
  const selected = new Set([...separate.keys()].flatMap(keysOf));
  const mapped: Rule[] = all.filter((r) => selected.has(r.tax));
  for (const tax of separate.keys())
    assert(
      mapped.some((r) => keysOf(tax).includes(r.tax)),
      "Unresolved rule " + tax,
    );
  // Require the actual source bytes and quoted passage for each mapped rule.
  const cache = new Map<string, string>();
  const pins = new Map<string, string>();
  for (const r of mapped)
    for (const c of r.citations) {
      const held = copies.get(c.url)?.find((copy) => {
        if (!cache.has(copy.sha256)) {
          const bytes = readFileSync(join(sourcesRoot(), copy.file));
          assert.equal(createHash("sha256").update(bytes).digest("hex"), copy.sha256);
          cache.set(copy.sha256, pageText(bytes, { layout: true }) ?? "");
        }
        return c.quote && quoteOnPage(cache.get(copy.sha256)!, c.quote);
      });
      assert(held, "Missing evidence for " + c.url + " " + c.quote);
      pins.set(c.url, held.sha256);
      c.sha256 = held.sha256;
    }
  const version = createHash("sha256").update(JSON.stringify(areas)).digest("hex");
  const rules = await loadRules();
  assert.equal(rules.areaVersion, version, "Ingest the selected policy package before testing");
  const links = await db.execute(sql`
    with shapes as (
      select state,kind,region,source from geo_areas where ${date}::date between starts_on and ends_on and region not like 'held:%'
    )
    select l.tax,l.area,l.kind,l.excluded,l.region,s.source from tax_areas l
    left join shapes s on (s.state,s.kind,s.region)=(l.state,l.kind,l.region)
    where l.version=${version} order by l.tax,l.kind,l.region`);
  save("links.json",links);
  assert.equal(links.length, areas.reduce((n,a)=>n+a.ids.length*a.taxes.length,0));
  assert(links.every(l=>l.source),"Missing dated shape, see links.json");
  save("reviewed.json", { date, version, areas, rules: mapped });
  const zip = census("docs/maps-data/data/gazetteer/2025_Gazetteer/2025_Gaz_place_national.zip");
  const [file] = Object.values(unzipSync(zip, { filter: (f) => f.name.endsWith(".txt") }));
  const places = Buffer.from(file)
    .toString()
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => {
      const [state, id, , , name, , status, , , , , lat, lon] = line.split("|");
      return { id, name, state, status, lat: Number(lat), lon: Number(lon), margin: 25 };
    })
    .filter((p) => !["PR", "DC", "GU", "AS", "MP", "VI"].includes(p.state));
  const states = new Set(places.map((p) => p.state));
  assert.equal(states.size, 50);
  if (process.argv.length > 2) {
    const [mode, state, street, city, zip, code] = process.argv.slice(2);
    assert(mode === "--on-site" && state && street && city && zip && isTaxCode(code), "Expected --on-site STATE STREET CITY ZIP CODE");
    assert(
      mapped.some((r) => r.tax.startsWith(state + ":") && r.code === code),
      "Unreviewed state or product",
    );
    const result = await lookUpRate({ state, street, city, zip, date, codes: [code], site: "seller" });
    console.log(JSON.stringify({ scope: "Pilot rules only. Other local taxes may be missing.", date, taxability: result.taxability }, null, 2));
    return;
  }
  const sites: Site[] = places;
  const observations = await matchSellerAreas(date, version, sites);
  const tests = JSON.parse(readFileSync(join(dir, "examples-input.json"), "utf8")) as {
    id: string;
    site: string;
    code: string;
    parts: RatePart[];
    tax: string;
    increment: number | null;
    total?: number;
    source: string;
  }[];
  assert(tests.length > 0);
  const results = tests.map((test) => {
    const site = sites.find((p) => p.id === test.site);
    assert(site && isTaxCode(test.code) && pins.has(test.source), test.id);
    assert(
      mapped.some((r) => r.tax === test.tax && r.citations.some((c) => c.url === test.source)),
      test.id,
    );
    const t = taxabilityOf({ state: site.state, parts: test.parts }, test.code, date, rules, observations.get(site.id));
    const group = t.taxes.find((g) => g.tax === test.tax);
    const increment = group ? group.rate : 0;
    const pass =
      increment === test.increment &&
      (test.total === undefined || t.rate === test.total) &&
      (test.increment !== null || group?.treatment === "conditional");
    return { ...test, pass, sourceHash: pins.get(test.source), actual: increment, rate: t.rate };
  });
  const districts = await scoreCases(loadCases().filter(c => c.seller), rules);
  save("districts.json", districts);
  const active = mapped.filter(r => r.from <= date && (!r.to || r.to >= date));
  const coverage = active.map(rule => {
    const cases = districts.filter(({ case: c }) => c.code === rule.code && c.expected.district?.tax === rule.tax &&
      c.date >= rule.from && (!rule.to || c.date <= rule.to));
    const count = (status: string) => cases.filter(({ case: c }) => c.expected.district?.membership === status).length;
    const bindings = areas.filter(a => a.taxes.includes(rule.tax));
    return {
      tax: rule.tax, code: rule.code, from: rule.from,
      regions: bindings.flatMap(a => a.ids.map(id => (a.excluded ? "-" : "") + id)),
      decisions: [...new Set(rule.conditions.map(c => c.resolve?.kind))],
      inside: count("inside"), outside: count("outside"), unknown: count("unknown"),
      totals: cases.filter(({ case: c }) => c.expected.rate !== undefined).length,
      failures: cases.filter(c => c.outcome !== "right").map(c => c.case.id),
      sources: [...new Set(rule.citations.map(c => c.url))],
    };
  });
  save("district-coverage.json", coverage);
  for (const result of districts) assert.equal(result.outcome, "right", result.case.id + ": " + result.got);
  for (const r of active) if (!categories.includes(r.code)) categories.push(r.code);
  save("examples.json", results);
  // An inventory of candidate taxes, never an assertion that an unmapped city has no tax.
  const inventory = ["state\tgeoid\tname\tstatus\tlat\tlon\tcode\tinside\tunknown"];
  let matches = 0,
    uncertain = 0,
    controls = 0;
  for (const p of places) {
    const membership = observations.get(p.id)!;
    for (const code of categories) {
      const keys = mapped.filter((r) => r.code === code && r.from <= date && (!r.to || r.to >= date) && membership.has(r.tax)).map((r) => r.tax);
      const inside = keys.filter((k) => membership.get(k) === "inside");
      const unknown = keys.filter((k) => membership.get(k) === "unknown");
      // Mechanical regression check, not an independent source of legal expectations.
      const t = taxabilityOf({ state: p.state, parts: [{ kind: "state", code: p.state + ":state", rate: 0 }] }, code, date, rules, membership);
      const actual = t.taxes.filter((g) => g.tax.includes(":additional:")).map((g) => g.tax);
      assert.deepEqual(actual.sort(), [...inside, ...unknown].sort(), p.id + " " + code);
      if (!inside.length && !unknown.length && membership.size) controls++;
      if (inside.length) matches++;
      if (unknown.length) uncertain++;
      inventory.push([p.state, p.id, p.name, p.status, p.lat, p.lon, code, inside.join(","), unknown.join(",")].join("\t"));
    }
  }
  writeFileSync(join(dir, "coverage.tsv"), inventory.join("\n") + "\n");
  const failed = results.filter((r) => !r.pass);
  const summary = {
    date,
    states: states.size,
    places: places.length,
    categories: categories.length,
    probes: inventory.length - 1,
    matches,
    uncertain,
    controls,
    mappedRules: mapped.length,
    links: links.length,
    taxes: separate.size,
    areas: areas.filter(a=>!a.excluded).length,
    sources: pins.size,
    examples: results.length,
    sellerCases: districts.length,
    activeRules: coverage.length,
    withBothSides: coverage.filter(r => r.inside && r.outside).length,
    withEdge: coverage.filter(r => r.unknown).length,
    withTotal: coverage.filter(r => r.totals).length,
    failed: failed.map((t) => t.id),
  };
  save("summary.json", summary);
  console.log(summary);
  if (failed.length) process.exitCode = 1;
}
try {
  await run();
} finally {
  await client.end();
}
