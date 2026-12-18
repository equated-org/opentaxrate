/** Read-only comparison of the editable package, loaded rules and active mappings. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { client, db } from "../../src/db/client.js";
import { productTaxRules, taxBoundaryLinks } from "../../src/db/schema.js";
import { RULES_DIR, readRuleFiles } from "../../src/taxability/rules/index.js";
import { copiesByUrl, sourcesRoot } from "../../src/ingest/archive.js";
import { bindings } from "../../src/taxability/geography.js";

try {
  const { rules, files } = readRuleFiles();
  const read = (file: string) => JSON.parse(readFileSync(join(RULES_DIR, file), "utf8"));
  const areas = bindings.parse(read("areas.json"));
  const version = createHash("sha256").update(JSON.stringify(areas)).digest("hex");
  const links = areas.flatMap(({ state, area, kind, ids, taxes, excluded = false }) =>
    taxes.flatMap((tax) => ids.map((region) => ({ state, area, kind, tax, region, version, excluded }))),
  );
  const taxes = new Set(links.map((l) => l.tax));
  const key = (tax: string, code: string, from: string) => [tax, code, from].join("|");
  const rows = await db.select().from(productTaxRules);
  const loaded = new Map(rows.map((r) => [key(r.tax, r.code, r.startsOn), r]));
  const archive = copiesByUrl();
  const checked = new Set<string>();
  let citations = 0,
    pinned = 0;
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
        areaVersion: taxes.has(r.tax) ? version : null,
      },
      id,
    );
    assert.equal(refs.length, r.citations.length, id);
    for (const [i, ref] of refs.entries()) {
      const digest = "sha256" in ref ? ref.sha256 : undefined;
      assert.deepEqual({ ...ref, ...r.citations[i] }, ref, id + " citation " + i);
      citations++;
      const copy = archive.get(ref.url)?.find((entry) => entry.sha256 === digest);
      assert(copy, id + " missing archived citation " + ref.url);
      if (!checked.has(copy.file)) {
        const bytes = readFileSync(join(sourcesRoot(), copy.file));
        assert.equal(createHash("sha256").update(bytes).digest("hex"), copy.sha256, copy.file);
        checked.add(copy.file);
      }
      pinned++;
    }
    loaded.delete(id);
  }
  assert.equal(loaded.size, 0, "Unexpected database rows");
  const saved = await db.select().from(taxBoundaryLinks).where(eq(taxBoundaryLinks.version, version));
  assert.equal(saved.length, links.length);
  assert.deepEqual(new Set(saved), new Set(links));
  const day = process.argv[2] ?? new Date().toISOString().slice(0, 10);
  const missing = await db.execute(sql`with shapes as (
   select state,kind,region from geo_boundaries where ${day}::date between starts_on and ends_on and region not like 'held:%'
 ) select l.tax,l.kind,l.region,count(s.region) as matches from tax_boundary_links l
 left join shapes s using(state,kind,region)
 where version=${version} and exists(select 1 from product_tax_rules r where r.tax=l.tax and r.area_version=l.version and ${day}::date between r.starts_on and r.ends_on)
 group by l.tax,l.kind,l.region having count(s.region)<>1`);
  console.log({
    files: files.length,
    rules: rules.length,
    citations,
    pinned,
    archiveFiles: checked.size,
    areas: areas.filter((a) => !a.excluded).length,
    links: saved.length,
    levies: taxes.size,
    additional: rows.filter((r) => r.areaVersion).length,
    watch: read("watch.json").length,
    day,
    missing,
  });
  assert.equal(missing.length, 0, "Unresolved active shapes");
  const expected = new Set([...files.map((f) => f.file), "areas.json", "watch.json", "read-off-scans.json"]);
  assert.deepEqual(
    readdirSync(RULES_DIR).filter((f) => f.endsWith(".json") && !expected.has(f)),
    [],
    "Unexpected policy inputs",
  );
} finally {
  await client.end();
}
