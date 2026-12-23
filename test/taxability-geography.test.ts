import { sql } from "drizzle-orm";
import { db } from "../src/db/client.js";
import { expect, it } from "vitest";
import { matchSellerAreas, installAreaLinks } from "../src/taxability/geography.js";
import { ruleSet as rulesOf, taxabilityOf, uniformBaseTreatment, type Rule } from "../src/taxability/index.js";

// Registers every separate tax among the rules, as areas.json would.
const ruleSet = (rules: Rule[]) =>
  rulesOf(rules, new Map(rules.filter((r) => r.tax.includes(":additional:")).map((r) => [r.tax, { scopes: [], rates: [] }])));

const day = "2026-12-17";
const code = "food.prepared.dine_in";
const tax = "ZZ:additional:01:7:meal";
const base: Rule = {
  tax: "ZZ",
  code,
  from: "2020-01-01",
  fromIs: "effective",
  treatment: "taxable",
  summary: "Test sale",
  citations: [],
  conditions: [],
};
const extra: Rule = { ...base, tax, treatment: "special_rate", rate: 0.01 };
const sale = {
  state: "ZZ",
  parts: [
    { kind: "state" as const, code: "45:00", rate: 0.05 },
    { kind: "county" as const, code: "00:100", rate: 0.02 },
    { kind: "city" as const, code: "01:7", rate: 0.03 },
  ],
};

it.each([
  ["exempt", undefined, 0.08],
  ["special_rate", 0.005, 0.085],
  ["taxable", undefined, 0.11],
] as const)("applies %s to the city part and stacks the separate tax once", (treatment, rate, expected) => {
  const city: Rule = { ...base, tax: "ZZ:local:01:7", treatment, rate };
  const rules = ruleSet([base, city, extra]);
  expect(taxabilityOf(sale, code, day, rules, new Map([[tax, "inside"]])).rate).toBe(expected);
});

it.each([
  ["inside", 0.11],
  ["outside", 0.1],
  ["unknown", null],
] as const)("uses a polygon without a matching sales tax code (%s)", (status, expected) => {
  const meal = { ...extra, tax: "ZZ:additional:meal" };
  const rules = ruleSet([base, meal]);
  expect(taxabilityOf(sale, code, day, rules, new Map([[meal.tax, status]])).rate).toBe(expected);
  expect(taxabilityOf(sale, code, day, rules).rate).toBeNull();
});

it("uses seller membership independently of the destination and refuses missing evidence", () => {
  const rules = ruleSet([base, extra]);
  expect(taxabilityOf(sale, code, day, rules, new Map([[tax, "outside"]])).rate).toBe(0.1);
  expect(taxabilityOf(sale, code, day, rules, new Map()).rate).toBeNull();
  expect(taxabilityOf({ ...sale, parts: sale.parts.slice(0, 1) }, code, day, rules, new Map([[tax, "inside"]])).rate).toBe(0.06);
});

it("installs a geography mapping larger than the PostgreSQL parameter limit", async () => {
  await db.transaction(async (tx) => {
    await tx.execute(sql`create temp table tax_areas (like public.tax_areas including all) on commit drop`);
    const areas = [{ state: "ZZ", area: "test", kind: "district" as const,
      ids: Array.from({ length: 10_000 }, (_, i) => `custom:${i}`), taxes: [tax] }];
    const version = await installAreaLinks(areas, tx);
    expect(await installAreaLinks(areas, tx)).toBe(version);
    const [saved] = await tx.execute(sql`select count(*)::int as count from tax_areas where version=${version}`);
    expect(saved.count).toBe(10_000);
  });
});

it("unions overlapping outlines, preserves uncertainty on edges and detects missing editions", async () => {
  await db.transaction(async (tx) => {
    await tx.execute(sql`create temp table geo_areas (like public.geo_areas including all) on commit drop`);
    await tx.execute(sql`create temp table tax_areas (like public.tax_areas including all) on commit drop`);
    await tx.execute(sql`insert into geo_areas
      (purpose,region,state,kind,name,starts_on,ends_on,source,sha256,attributes,geom)
      select 'reference',id,'ZZ','district','test',${day},${day},'fixture','fixture','{}',st_multi(st_makeenvelope(0,40,1,41,4326))
      from (values ('custom:a'),('custom:b')) as r(id)`);
    const version = await installAreaLinks([{ state: "ZZ", area: "test", kind: "district", ids: ["custom:a", "custom:b"], taxes: [tax] }], tx);
    const sites = [0.5, 1.00001, 2].map((lon, i) => ({ id: String(i), state: "ZZ", lat: 40.5, lon, margin: 20 }));
    // Midpoint of a long horizontal edge. A great-circle arc would lie over 100 m north.
    sites.push({ id: "edge", state: "ZZ", lon: 0.5, lat: 41, margin: 20 });
    const hits = await matchSellerAreas(day, version, sites, tx);
    expect([...hits.values()].map((m) => m.get(tax))).toEqual(["inside", "unknown", "outside", "unknown"]);
    expect(hits.get("0")?.size).toBe(1);
    // An exception takes precedence over the surrounding district. Without
    // the exception's outline an inside result is no longer conclusive.
    const include = { state: "ZZ", area: "test", kind: "district" as const, ids: ["custom:a"], taxes: [tax] };
    const excluded = await installAreaLinks([include, { ...include, ids: ["custom:b"], excluded: true }], tx);
    const partial = await installAreaLinks([include, { ...include, ids: ["custom:missing"], excluded: true }], tx);
    const except = await matchSellerAreas(day, excluded, sites, tx);
    expect(except.get("0")?.get(tax)).toBe("outside");
    expect(except.get("edge")?.get(tax)).toBe("unknown");
    const incomplete = await matchSellerAreas(day, partial, sites, tx);
    expect(incomplete.get("0")?.get(tax)).toBe("unknown");
    expect(incomplete.get("2")?.get(tax)).toBe("outside");
    const missing = await matchSellerAreas("2026-12-18", version, sites, tx);
    expect(missing.get("2")?.get(tax)).toBe("unknown");
  });
});

it("names the state, not the county matched, for a tax on the whole state", async () => {
  await db.transaction(async (tx) => {
    await tx.execute(sql`create temp table geo_areas (like public.geo_areas including all) on commit drop`);
    await tx.execute(sql`create temp table tax_areas (like public.tax_areas including all) on commit drop`);
    await tx.execute(sql`insert into geo_areas
      (purpose,region,state,kind,name,starts_on,ends_on,source,sha256,attributes,geom)
      values ('reference','custom:a','OR','county','Multnomah County',${day},${day},'fixture','fixture','{}',st_multi(st_makeenvelope(0,40,1,41,4326)))`);
    const named = async (area: string) => {
      const version = await installAreaLinks([{ state: "OR", area, kind: "county", ids: ["custom:a"], taxes: ["OR:additional:test"] }], tx);
      return (await matchSellerAreas(day, version, [{ id: "p", state: "OR", lat: 40.5, lon: 0.5, margin: 20 }], tx)).get("p")!.places?.get("OR:additional:test");
    };
    for (const area of ["Oregon (statewide)", "Oregon statewide", "Oregon", "oregon"]) expect(await named(area)).toBe("Oregon");
    expect(await named("Oregon counties")).toBe("Multnomah County");
  });
});

it("proves the base independently of location only if every applicable chain agrees", () => {
  const exempt = { ...base, treatment: "exempt" as const };
  const rules = ruleSet([exempt, extra]);
  expect(uniformBaseTreatment("ZZ", "local", code, day, rules)).toBe("exempt");
  // The base exemption cannot suppress an independently imposed charge.
  expect(taxabilityOf(sale, code, day, rules, new Map()).rate).toBeNull();
  const mixed = ruleSet([exempt, { ...base, tax: "ZZ:local:01:7" }]);
  expect(uniformBaseTreatment("ZZ", "state", code, day, mixed)).toBe("exempt");
  expect(uniformBaseTreatment("ZZ", "local", code, day, mixed)).toBeNull();
  expect(uniformBaseTreatment("ZZ", "local", code, "2019-01-01", rules)).toBeNull();
  expect(uniformBaseTreatment("ZZ", "local", code, day, ruleSet([{ ...base, treatment: "conditional" }]))).toBeNull();
});

it("keeps a reference outline out of rate lookups and rate refreshes", async () => {
  // Rate reads and deletes name purpose 'rate'. Roll back even when an assertion fails.
  const done = new Error("rollback fixture");
  await expect(db.transaction(async (tx) => {
    await tx.execute(sql`insert into geo_areas
      (purpose,state,kind,region,name,source,sha256,attributes,geom)
      values ('reference','ZZ','district','custom:fixture','Reference','publisher','digest','{}',
        st_multi(st_makeenvelope(0,40,1,41,4326)))`);
    await tx.execute(sql`insert into geo_areas (state,kind,region,name,source,geom)
      values ('ZZ','district','fixture','Rate','rates',st_multi(st_makeenvelope(0,40,1,41,4326)))`);
    const rates = await tx.execute(sql`select region as fips from geo_areas
      where purpose='rate' and state='ZZ' and region in ('fixture','custom:fixture')`);
    expect([...rates]).toEqual([{ fips: "fixture" }]);
    await tx.execute(sql`delete from geo_areas where purpose='rate' and state='ZZ'
      and region in ('fixture','custom:fixture')`);
    const remaining = await tx.execute(sql`select region,purpose from geo_areas
      where state='ZZ' and region in ('fixture','custom:fixture')`);
    expect([...remaining]).toEqual([{ region: "custom:fixture", purpose: "reference" }]);
    throw done;
  })).rejects.toBe(done);
});
