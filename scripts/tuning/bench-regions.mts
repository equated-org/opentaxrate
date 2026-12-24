/** Source-backed checks. Never read the authored rules to build an expectation. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path, { join } from "node:path";
import { researchDir } from "../../src/paths.js";
import { unzipSync } from "fflate";
import { sql } from "drizzle-orm";
import { client, db } from "../../src/db/client.js";
import { copiesByUrl, sourcesRoot } from "../../src/ingest/archive.js";
import { isProvince } from "../../src/rates/canada.js";
import { loadCases, scoreAnswer, scoreCases, type TaxabilityCase } from "../../src/taxability/evaluate.js";
import { pageText, quoteOnPage } from "../../src/taxability/fetch.js";
import { matchSellerAreas, type Site } from "../../src/taxability/geography.js";
import { loadRules, taxabilityOf } from "../../src/taxability/index.js";

const root = path.join(researchDir(), "benchmarks/suites/regions");
const archive = copiesByUrl();
const texts = new Map<string, string>();
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
function evidence(url: string, quote: string) {
  assert(quote.trim());
  for (const copy of archive.get(url) ?? []) {
    if (!texts.has(copy.sha256)) {
      const bytes = readFileSync(join(sourcesRoot(), copy.file));
      assert.equal(sha(bytes), copy.sha256);
      texts.set(copy.sha256, pageText(bytes, { layout: true }) ?? "");
    }
    if (quoteOnPage(texts.get(copy.sha256)!, quote)) return copy.sha256;
  }
  return null;
}

function agencyCases() {
  const verified: { c: TaxabilityCase; pins: string[] }[] = [];
  const unverified: string[] = [];
  for (const dir of ["benchmarks/agency/evals", "benchmarks/dev/examples-followup", "benchmarks/dev/local-layer-cases", "benchmarks/dev/examples-2026-12", "benchmarks/suites/additional-taxes/cases", "benchmarks/suites/additional-taxes/components"]) {
    for (const c of loadCases(path.join(researchDir(), dir))) {
      const refs = [...(c.source ? [c.source] : []), ...(c.sources ?? [])];
      const pins = refs.map((s) => s.quote && evidence(s.url, s.quote));
      if (!pins.length || !pins.every(Boolean)) unverified.push(dir + "/" + c.id);
      else verified.push({ c, pins: pins as string[] });
    }
  }
  return { verified, unverified };
}

const date = "2026-12-17";
const tax = "NC:additional:00:183:prepared-food";
const url = "https://s3.us-west-1.amazonaws.com/wakegov.com.if-us-west-1/s3fs-public/documents/2025-06/PFB_Coupon_0.pdf";
const law = "https://www.ncleg.gov/enactedlegislation/sessionlaws/html/1991-1992/sl1991-594.html";
function wakeCases() {
  // One ordinary taxable dine-in sale at the seller's premises, no exemptions.
  // Only Wake's increment is scored. Other counties may charge their own taxes.
  const coupon = evidence(url, "Prepared Food & Beverage Tax due (Multiply Line 4 by 0.01)");
  const scope = evidence(law, "for consumption on or off the premises by any retailer within the county");
  assert(coupon && scope, "Missing Wake County evidence");
  const folder = join(root, "sources");
  const points = new Map<string, Site & { source: string; objectid: number; county: string; expected: number }>();
  const conflicts = new Set<string>();
  for (const file of readdirSync(folder)
    .filter((f) => /^nc-\d+\.json$/.test(f))
    .sort()) {
    const bytes = readFileSync(join(folder, file));
    const [digest, endpoint] = readFileSync(join(folder, file.replace(".json", ".meta")), "utf8").split(" ");
    assert.equal(sha(bytes), digest);
    assert(endpoint.startsWith("https://services.gis.nc.gov/secure/rest/services/AddressNC/NC1Map_Addresses/FeatureServer/0/query?"));
    const data = JSON.parse(bytes.toString());
    assert.equal(data.spatialReference.wkid, 4326);
    for (const { attributes: a, geometry: g } of data.features) {
      const id = [g.x, g.y].join("/");
      if (
        !a.st_address ||
        !a.county ||
        !a.countyfips ||
        (a.county === "WAKE") !== (a.countyfips === "183") ||
        (points.has(id) && points.get(id)!.county !== a.county)
      )
        conflicts.add(id);
      points.set(id, {
        id,
        source: file,
        objectid: a.objectid,
        county: a.county,
        state: "NC",
        lon: g.x,
        lat: g.y,
        margin: 25,
        expected: a.county === "WAKE" ? 0.01 : 0,
      });
    }
  }
  for (const id of conflicts) points.delete(id);
  return { cases: [...points.values()], conflicts: conflicts.size, coupon, scope };
}

// Pair the existing agency scenarios with independently published place
// points. Keep their original rate parts, sale facts and expected totals.
const towns: Record<string, string> = {
  "extra-IN-carmel": "Carmel city",
  "extra-IN-marion": "Indianapolis city (balance)",
  "extra-MD-ocean": "Ocean City town",
  "extra-MN-st-cloud": "St. Cloud city",
  "extra-MS-booneville": "Booneville city",
  "extra-MO-kc": "Kansas City city",
  "extra-SC-charleston": "Charleston city",
  "extra-VA-fairfax": "Reston CDP",
  "extra-OR-ashland": "Ashland city",
};
function mealSites(cases: TaxabilityCase[]) {
  const url = "https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2025_Gazetteer/2025_Gaz_place_national.zip";
  const copy = archive.get(url)?.[0];
  assert(copy, url);
  const bytes = readFileSync(join(sourcesRoot(), copy.file));
  assert.equal(sha(bytes), copy.sha256);
  const [txt] = Object.values(unzipSync(bytes, { filter: (f) => f.name.endsWith(".txt") }));
  const places = Buffer.from(txt)
    .toString()
    .trim()
    .split(/\r?\n/)
    .map((l) => l.split("|"));
  const header = places.shift()!.map((field) => field.trim());
  const latitude = header.indexOf("INTPTLAT");
  const longitude = header.indexOf("INTPTLONG");
  assert(latitude >= 0 && longitude >= 0, header.join("|"));
  const sites = cases
    .filter((c) => Object.hasOwn(towns, c.id))
    .map((c) => {
      assert(c.date === date && c.parts);
      const matches = places.filter((r) => r[0] === c.place && r[4] === towns[c.id]);
      assert.equal(matches.length, 1, c.id);
      const point = matches[0];
      const lat = Number(point[latitude]);
      const lon = Number(point[longitude]);
      assert(lat > 0 && lat <= 90 && lon < 0 && lon >= -180, c.id);
      return {
        id: c.id,
        state: c.place,
        lat,
        lon,
        margin: 25,
        source: copy.sha256,
        geoid: point[1],
      };
    });
  assert.equal(sites.length, Object.keys(towns).length);
  return sites;
}

async function run() {
  const wake = wakeCases();
  const { verified, unverified } = agencyCases();
  assert(wake.cases.length >= 10000, "Restore the complete AddressNC development sample");
  assert(verified.length && !unverified.length, "Unverified cases: " + unverified.join(", "));
  const rules = await loadRules();
  assert(rules.areaVersion);
  const results: object[] = [];
  const totals: Record<string, Record<string, number>> = {};
  function record(set: string, status: string, row: object) {
    const counts = (totals[set] ??= {});
    counts[status] = (counts[status] ?? 0) + 1;
    results.push({ set, status, ...row });
  }
  const scored = await scoreCases(verified.map(v => v.c), rules);
  for (const [i, { c, pins }] of verified.entries()) {
    const { got, outcome } = scored[i];
    const country = isProvince(c.place) ? "Canada" : "US";
    record(c.seller ? "Seller districts" : c.id.startsWith("extra-") ? "Additional code-only" : country, outcome, {
      id: c.id,
      place: c.place,
      code: c.code,
      date: c.date,
      expected: c.expected,
      got,
      pins,
    });
  }
  const sites = mealSites(verified.map((v) => v.c));
  const memberships = await matchSellerAreas(date, rules.areaVersion, sites);
  for (const site of sites) {
    const { c, pins } = verified.find((v) => v.c.id === site.id)!;
    const parts = c.parts!;
    assert(c.code === "food.prepared.dine_in");
    const t = taxabilityOf({ state: c.place, parts }, c.code, c.date, rules, memberships.get(site.id));
    record("On-site meals", scoreAnswer(c, parts, t).outcome, {
      ...site,
      expected: c.expected,
      actual: t.rate,
      code: c.code,
      date,
      pins,
    });
  }
  // Distance is used for reporting only. AddressNC supplies the county independently.
  const distances = await db.execute<{ id: string; metres: number }>(sql`
    select p.id,st_distance(st_boundary(b.geom)::geography,st_setsrid(st_point(p.lon,p.lat),4326)::geography) metres
    from jsonb_to_recordset(${JSON.stringify(wake.cases)}::jsonb) p(id text,lon float8,lat float8)
    join geo_areas b on b.purpose='rate' and b.state='NC' and b.kind='county' and b.region='183'
      and ${date}::date between b.starts_on and b.ends_on`);
  const distance = new Map(distances.map((r) => [r.id, r.metres]));
  assert.equal(distance.size, wake.cases.length);
  const hits = await matchSellerAreas(date, rules.areaVersion, wake.cases);
  for (const p of wake.cases) {
    const metres = distance.get(p.id)!;
    const membership = hits.get(p.id)!;
    const answer = taxabilityOf(
      { state: "NC", parts: [{ kind: "state", code: "45:37", rate: 0.04 }] },
      "food.prepared.dine_in",
      date,
      rules,
      membership,
    );
    const found = answer.taxes.find((g) => g.tax === tax);
    const actual = !membership.has(tax) ? null : found ? found.rate : 0;
    const status = actual === null ? "declined" : actual === p.expected ? "right" : "wrong";
    record("Wake " + (metres <= 25 ? "0-25m" : metres <= 100 ? "25-100m" : "over 100m"), status, {
      ...p,
      metres,
      actual,
      code: "food.prepared.dine_in",
      date,
      tax,
    });
  }
  const summary = {
    date,
    totals,
    unverified,
    wake: { locations: wake.cases.length, conflicts: wake.conflicts, coupon: wake.coupon, scope: wake.scope, url, law },
  };
  writeFileSync(join(root, "checks.jsonl"), results.map((r) => JSON.stringify(r)).join("\n") + "\n");
  writeFileSync(join(root, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
  console.log(totals, { unverified: unverified.length, locations: wake.cases.length, conflicts: wake.conflicts });
}
try {
  await run();
} finally {
  await client.end();
}
