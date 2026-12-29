/** Read-only comparison of the editable package, loaded rules and active mappings. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { client, db } from "../../src/db/client.js";
import { GEO_STATES } from "../../src/ingest/states/index.js";
import { missouriRateKind } from "../../src/ingest/missouri.js";
import { taxKind } from "../../src/ingest/tax-definitions.js";
import { checkedScopes } from "../../src/taxability/scopes.js";
import { taxRules, taxAreas, taxDefinitions, taxRates } from "../../src/db/schema.js";
import { RULES_DIR, fileRate, parseTaxKey, perOf, rateCitation, storedCitation, readRuleFiles, readTaxFiles } from "../../src/taxability/rules/index.js";
import { markLink } from "../../src/evidence-text.js";
import { copiesByUrl, sourcesRoot } from "../../src/ingest/archive.js";

try {
  const { rules, files, separate } = readRuleFiles();
  const read = (file: string) => JSON.parse(readFileSync(join(RULES_DIR, file), "utf8"));
  const { areas, entries } = readTaxFiles();
  const version = createHash("sha256").update(JSON.stringify(areas)).digest("hex");
  const links = areas.flatMap(({ state, area, kind, ids, taxes, excluded = false }) =>
    taxes.flatMap((tax) => ids.map((region) => ({ state, area, kind, tax, region, version, excluded }))),
  );
  const taxes = new Set(links.map((l) => l.tax));
  const registered = new Map<string, string[]>();
  const ordinary = new Map<string, string>();
  for (const row of await db.select().from(taxDefinitions)) {
    const { state, type, code, scopes } = row;
    const id = `${state}:${type}:${code}`;
    if (row.kind === "additional") registered.set(id, scopes);
    else if (row.kind !== "metadata") {
      checkedScopes(state, type, code, scopes);
      ordinary.set(id, row.kind);
    }
  }
  assert.deepEqual(new Set(registered.keys()), taxes, "Separate taxes and mapped taxes disagree");
  for (const [tax, t] of separate) assert.deepEqual(registered.get(tax), t.scopes, "Shared keys differ for " + tax);
  // Each separate tax's rates, as taxes.json gives them.
  // A fixed amount is its dollars and its "per <unit>" (storedRate).
  const rateKey = (tax: string, from: string, to: string, value: number, per: string) => [tax, from, to, value, per].join("|");
  const storedRates = await db.select().from(taxRates).where(and(eq(taxRates.class, "additional"), eq(taxRates.type, "additional")));
  assert.deepEqual(
    new Set(storedRates.map((r) => rateKey(`${r.state}:additional:${r.code}`, r.startsOn, r.endsOn, Number(r.rate), r.appliesWhen))),
    new Set(entries.flatMap((e) => e.rates.map((r) => rateKey(e.tax, r.from, r.to ?? "9999-12-31", r.amount ?? r.rate!, perOf(fileRate(r)))))),
    "Separate-tax rates differ from taxes.json",
  );
  const rates = await db.selectDistinct({ state: taxRates.state, type: taxRates.type, code: taxRates.code }).from(taxRates).where(eq(taxRates.class, "general"));
  const kinds = new Map(GEO_STATES.map(s => [s.state, s.rateKind]));
  kinds.set("MO", missouriRateKind);
  // Supplemental tax areas are registered by verify-polygons outside GEO_STATES.
  kinds.set("CA", type => type === "tac" ? "combined" : undefined);
  for (const { state, type, code } of rates) {
    const id = `${state}:${type}:${code}`;
    assert.equal(ordinary.get(id) ?? "metadata", taxKind(type, code, kinds.get(state)), "Wrong or missing registry entry " + id);
    ordinary.delete(id);
  }
  assert.equal(ordinary.size, 0, "Orphaned ordinary registry entries");
  const key = (tax: string, code: string, from: string) => [tax, code, from].join("|");
  const rows = await db.select().from(taxRules);
  const loaded = new Map(rows.map((r) => [key(r.tax, r.code, r.startsOn), r]));
  const archive = copiesByUrl();
  const checked = new Set<string>();
  let citations = 0,
    pinned = 0;
  function checkCitation(ref: { url: string; quote?: string; archived?: string; sha256?: string }, expected: object, id: string) {
    assert.deepEqual({ ...ref, ...expected }, ref, id);
    citations++;
    const copy = archive.get(ref.url)?.find(entry => entry.sha256 === ref.sha256);
    assert(copy, id + " missing archived citation " + ref.url);
    assert(ref.archived, id + " missing archive link");
    if (ref.quote) assert.equal(ref.archived, markLink(copy.sha256, ref.quote), id);
    if (!checked.has(copy.file)) {
      const bytes = readFileSync(join(sourcesRoot(), copy.file));
      assert.equal(createHash("sha256").update(bytes).digest("hex"), copy.sha256, copy.file);
      checked.add(copy.file);
    }
    pinned++;
  }
  const expectedRates = new Map(entries.flatMap(e => e.rates.map(r => [
    rateKey(e.tax, r.from, r.to ?? "9999-12-31", r.amount ?? r.rate!, perOf(fileRate(r))), rateCitation(e.tax, r),
  ] as const)));
  for (const r of storedRates) {
    const id = rateKey(`${r.state}:additional:${r.code}`, r.startsOn, r.endsOn, Number(r.rate), r.appliesWhen);
    const ref = storedCitation(r.source);
    assert(ref, id + " missing rate citation");
    checkCitation(ref, expectedRates.get(id)!, id);
  }
  for (const r of rules) {
    const id = key(r.tax, r.code, r.from);
    const row = loaded.get(id);
    assert(row, "Missing rule " + id);
    const { citations: refs, ...rest } = row;
    assert.deepEqual(
      rest,
      {
        tax: r.tax,
        code: r.code,
        startsOn: r.from,
        endsOn: r.to ?? "9999-12-31",
        fromIs: r.fromIs,
        treatment: r.treatment,
        rate: r.rate ?? null,
        rateClass: r.rateClass ?? null,
        base: r.base ?? null,
        follows: r.follows ?? null,
        summary: r.summary,
        conditions: r.conditions,
        notes: r.notes ?? null,
        file: r.file,
        areaVersion: parseTaxKey(r.tax)?.scope === "additional" ? version : null,
      },
      id,
    );
    assert.equal(refs.length, r.citations.length, id);
    for (const [i, ref] of refs.entries()) {
      checkCitation(ref, r.citations[i], id + " citation " + i);
    }
    loaded.delete(id);
  }
  assert.equal(loaded.size, 0, "Unexpected database rows");
  const saved = await db.select().from(taxAreas).where(eq(taxAreas.version, version));
  assert.equal(saved.length, links.length);
  assert.deepEqual(new Set(saved), new Set(links));
  const day = process.argv[2] ?? new Date().toISOString().slice(0, 10);
  // The taxes with a rule in force, found once: asking per area link took minutes.
  const missing = await db.execute(sql`with shapes as materialized (
   select state,kind,region from geo_areas where ${day}::date between starts_on and ends_on and region not like 'held:%'
 ), keys as materialized (
   select key, tax from (select state||':additional:'||code as key, scopes from tax_definitions where type='additional') t,
     unnest(array_append(t.scopes, t.key)) as tax
 ), active as materialized (
   select distinct key from keys join tax_rules r using(tax) where r.area_version=${version} and ${day}::date between r.starts_on and r.ends_on
 ) select l.tax,l.kind,l.region,count(s.region) as matches from tax_areas l
 join active on active.key=l.tax
 left join shapes s using(state,kind,region)
 where version=${version}
 group by l.tax,l.kind,l.region having count(s.region)<>1`);
  console.log({
    files: files.length,
    rules: rules.length,
    citations,
    pinned,
    archiveFiles: checked.size,
    areas: areas.filter((a) => !a.excluded).length,
    links: saved.length,
    separateTaxes: taxes.size,
    separateRates: storedRates.length,
    additional: rows.filter((r) => r.areaVersion).length,
    watch: read("watch.json").length,
    day,
    missing,
  });
  assert.equal(missing.length, 0, "Unresolved active shapes");
  // local-base-research.json is not loaded: check-code-coverage validates it and verifies its quotes.
  const expected = new Set([...files.map((f) => f.file), "areas.json", "taxes.json", "watch.json", "read-off-scans.json", "local-base-research.json"]);
  assert.deepEqual(
    readdirSync(RULES_DIR).filter((f) => f.endsWith(".json") && !expected.has(f)),
    [],
    "Unexpected policy inputs",
  );
} finally {
  await client.end();
}
