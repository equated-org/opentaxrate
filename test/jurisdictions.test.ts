/**
 * Each source's own jurisdiction ids: loaded (the Streamlined boundary
 * file's composite SER code onto its area, a source's names and ids into
 * tax_definitions beside the rates, both replaced with the next
 * load), and given to an answer's parts. Runs on a *_test database, as Vermont (Streamlined) and "XJ" (a
 * map-read state no other test uses).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inArray, like, sql } from "drizzle-orm";
import { client, db } from "../src/db/client.js";
import {
  taxSets,
  salesTaxDataReleases,
  taxRates,
  taxDefinitions,
  taxRules,
  geoAreas,
  addressRanges,
  zipRanges,
} from "../src/db/schema.js";
import { loadClassRates } from "../src/ingest/class-rates.js";
import { loadGeoState, loadSstState } from "../src/ingest/load.js";
import { loadRules } from "../src/taxability/rules/index.js";
import { describeParts } from "../src/rates/names.js";
import { geometryOf } from "../src/ingest/geometry.js";

const STATES = ["VT", "XJ"];

/** Refuses to delete anywhere but a *_test database. The cleanup calls it too:
 *  vitest runs afterAll even when beforeAll threw. */
async function clear() {
  const [{ name }] = await db.execute<{ name: string }>(sql`select current_database() as name`);
  if (!name.endsWith("_test"))
    throw new Error(`These tests replace Vermont's rows; run them on a *_test database, not ${name}.`);
  // Before the definitions: loadRules refuses a separate-tax rule whose tax is gone.
  for (const state of STATES) await db.delete(taxRules).where(like(taxRules.tax, `${state}:additional:%`));
  for (const table of [
    addressRanges,
    zipRanges,
    taxRates,
    taxDefinitions,
    taxSets,
    geoAreas,
    salesTaxDataReleases,
  ])
    await db.delete(table).where(inArray(table.state, STATES));
}

beforeAll(async () => {
  await clear();
});

afterAll(async () => {
  await clear();
  await client.end();
});

const RATES = ["50,45,50,.06,.06,.0,.0,20200101,99991231", "50,01,10675,.01,.01,.0,.0,20200101,99991231"];
const street = (ser: string, place: string) =>
  `A,20200101,99991231,100,198,B,,MAIN,ST,,,,,,BURLINGTON,05401,,,,,,${ser},50,50,007,${place},,,,`;

describe("loading a Streamlined state", () => {
  it("keys areas by their SER code and stores the jurisdictions given", async () => {
    const counts = await loadSstState({
      state: "VT",
      rates: { name: "VTR-fixture", lines: RATES },
      boundaries: { name: "VTB-fixture", lines: [street("01726", "10675"), street("", "10675"), street("01726", "10675")] },
      jurisdictions: () => [{ type: "01", code: "10675", name: "BURLINGTON", ids: { "Town Code": "035" } }],
    });
    expect(counts).toMatchObject({ rates: 2, jurisdictions: 2, streets: 3, areas: 2 });

    const schedules = await db.select().from(taxRates).where(inArray(taxRates.state, ["VT"]));
    expect(schedules.filter(r => r.class === "general")).toHaveLength(2);
    expect(schedules.filter(r => r.class === "sst_food_drug").map(r => Number(r.rate))).toEqual([0, 0]);
    const areas = await db.select().from(taxSets).where(inArray(taxSets.state, ["VT"]));
    expect(areas.map((a) => a.ids).sort((a, b) => Object.keys(a).length - Object.keys(b).length)).toEqual([
      {},
      { "Composite SER Code": "01726" },
    ]);
    expect(await db.select().from(taxDefinitions).where(inArray(taxDefinitions.state, ["VT"])).orderBy(taxDefinitions.type)).toEqual([
      { state: "VT", type: "01", code: "10675", name: "BURLINGTON", ids: { "Town Code": "035" }, file: "VTR-fixture",
        kind: "general", scopes: ["VT:local", "VT:administered", "VT"], sourcing: null },
      { state: "VT", type: "45", code: "50", name: null, ids: {}, file: "VTR-fixture",
        kind: "general", scopes: ["VT:state", "VT:administered", "VT"], sourcing: null },
    ]);
  });

  it("clears old names but keeps unnamed taxes on reload", async () => {
    await loadSstState({
      state: "VT",
      rates: { name: "VTR-fixture-2", lines: RATES },
      boundaries: { name: "VTB-fixture-2", lines: [street("", "10675")] },
    });
    const rows = await db.select().from(taxDefinitions).where(inArray(taxDefinitions.state, ["VT"]));
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row).toMatchObject({ name: null, ids: {}, kind: "general" });
  });
});

describe("loading a map-read state", () => {
  const data = (name: string | null) => ({
    rates: [
      { type: "45", code: "99", rate: 0.04, startsOn: "2020-01-01", endsOn: "9999-12-31" },
      { type: "01", code: "51000", rate: 0.035, startsOn: "2020-01-01", endsOn: "9999-12-31" },
    ],
    jurisdictions: name
      ? [{ type: "01", code: "51000", name, ids: { "Locality Code": "9454", Administered: "SELF" } }]
      : [],
    shapes: [],
    files: { rates: "taxrates.csv" },
  });

  it("stores each jurisdiction's name and ids with the rates, verbatim", async () => {
    expect(await loadGeoState("XJ", data("MONTGOMERY"))).toMatchObject({ rates: 2, jurisdictions: 2 });
    const [row] = await db.select().from(taxDefinitions).where(inArray(taxDefinitions.state, ["XJ"])).orderBy(taxDefinitions.type);
    expect(row).toEqual({
      state: "XJ",
      type: "01",
      code: "51000",
      kind: "general",
      scopes: ["XJ:local", "XJ:administered", "XJ"],
      name: "MONTGOMERY",
      ids: { "Locality Code": "9454", Administered: "SELF" },
      file: "taxrates.csv",
      sourcing: null,
    });
  });

  it("replaces them on the next load", async () => {
    await loadGeoState("XJ", data(null));
    const rows = await db.select().from(taxDefinitions).where(inArray(taxDefinitions.state, ["XJ"]));
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row).toMatchObject({ name: null, ids: {}, kind: "general" });
  });
});

it("preserves separate taxes across both ordinary reloads and reads restricted scopes", async () => {
  const extra = { type: "additional", code: "01:7:meal", kind: "additional" as const, file: "policy.json", sourcing: "seller" as const };
  await db.insert(taxDefinitions).values(STATES.map(state => ({ ...extra, state })));
  try {
    await loadSstState({
      state: "VT",
      rates: { name: "VT-R", lines: RATES },
      boundaries: { name: "VT-B", lines: [street("01726", "10675")] },
      jurisdictions: () => [{ type: "01", code: "10675", ids: {}, name: null, scopes: ["VT:local"] }],
    });
    await loadGeoState("XJ", {
      rates: [{ type: "01", code: "7", rate: 0.03, startsOn: "2020-01-01", endsOn: "9999-12-31" }],
      jurisdictions: [{ type: "01", code: "7", ids: {}, name: null, scopes: [] }],
      shapes: [], files: { rates: "fixture" },
    });
    const rows = await db.select().from(taxDefinitions).where(inArray(taxDefinitions.state, STATES));
    const additional = rows.filter(r => r.type === "additional");
    expect(additional).toHaveLength(2);
    for (const row of additional) expect(row).toMatchObject({ ...extra, scopes: [] });
    const rules = await loadRules();
    expect(rules.scopes?.get("VT:01:10675")).toEqual(["VT:local"]);
    expect(rules.scopes?.get("XJ:01:7")).toEqual([]);
  } finally {
    await clear();
  }
});

describe("describing an answer's parts", () => {
  beforeAll(async () => {
    await loadGeoState("XJ", {
      rates: [
        { type: "45", code: "99", rate: 0.04, startsOn: "2020-01-01", endsOn: "9999-12-31" },
        { type: "00", code: "101", rate: 0.025, startsOn: "2020-01-01", endsOn: "9999-12-31" },
        { type: "kx", code: "2227016>3227999", rate: 0.01, startsOn: "2020-01-01", endsOn: "9999-12-31" },
      ],
      jurisdictions: [
        { type: "00", code: "101", name: "MONTGOMERY COUNTY", ids: { "Locality Code": "7051", Administered: "SELF" } },
        { type: "kx", code: "2227016>3227999", name: "Austin MTA", ids: { TAID: "3227999", Transit_Type: "MTA" } },
      ],
      shapes: [],
      files: { rates: "taxrates.csv" },
    });
    // A Census outline for a part the source doesn't name.
    await db.insert(geoAreas).values({
      state: "XJ",
      kind: "place",
      region: "63000",
      name: "Seattle",
      geom: geometryOf([[[0, 0], [1, 0], [1, 1], [0, 0]]]),
      source: "tl_fixture",
    });
  });

  it("gives each part its row's name and ids, keyed by the whole type:code", async () => {
    const parts = await describeParts("XJ", [
      { kind: "state", code: "45:99", rate: 0.04 },
      { kind: "county", name: "Montgomery County", code: "00:101", rate: 0.025 },
      { kind: "district", code: "kx:2227016>3227999", rate: 0.01 },
    ]);
    expect(parts).toEqual([
      { kind: "state", name: "XJ", code: "45:99", rate: 0.04, ids: {} },
      { kind: "county", name: "MONTGOMERY COUNTY", code: "00:101", rate: 0.025, ids: { "Locality Code": "7051", Administered: "SELF" } },
      { kind: "district", name: "Austin MTA", code: "kx:2227016>3227999", rate: 0.01, ids: { TAID: "3227999", Transit_Type: "MTA" } },
    ]);
  });

  it("requires one nonempty class per dated key and condition", async () => {
    const row = { state: "XJ", type: "01", code: "check", rate: ".02", startsOn: "2026-01-01", endsOn: "2026-12-31" };
    const [stored] = await db.insert(taxRates).values(row).returning();
    expect(stored).toMatchObject({ class: "general", appliesWhen: "" });
    await expect(db.insert(taxRates).values({ ...row, class: "general", rate: ".03" })).rejects.toMatchObject({ code: "23505" });
    await expect(db.insert(taxRates).values({ ...row, class: "" })).rejects.toMatchObject({ code: "23514" });
    await expect(db.insert(taxRates).values({ ...row, class: "grocery", endsOn: "2025-12-31" })).rejects.toMatchObject({ code: "23514" });
  });

  it("refreshes product classes without replacing general or Streamlined schedules", async () => {
    const span = { type: "01", code: "split", startsOn: "2020-01-01", endsOn: "9999-12-31" };
    const state = "XJ";
    await db.insert(taxRates).values([
      { state, ...span, rate: ".06" },
      { state, ...span, class: "sst_food_drug", rate: ".04" },
    ]);
    const loaded = { ratesFile: "sample", rates: [{ ...span, rate: .06 }] };
    const parts = [{ code: "01:split", kind: "city" as const, rate: .06 }];
    await loadClassRates(state, [{ ...span, class: "grocery", rate: .01, source: "sample" }], loaded);
    expect((await describeParts(state, parts, "2026-11-03"))[0].classRates).toEqual({ grocery: .01 });
    await loadClassRates(state, [], loaded);
    expect((await describeParts(state, parts, "2026-11-03"))[0].classRates).toBeUndefined();
    const rows = await db.select().from(taxRates).where(inArray(taxRates.state, [state]));
    expect(rows.filter(r => r.code === "split").map(r => r.class).sort()).toEqual(["general", "sst_food_drug"]);
  });

  it("gives each part its class rates in force on the date, and none where it has none", async () => {
    const row = { state: "XJ", type: "01", code: "63000", source: "fixture" };
    await db.insert(taxRates).values([
      { ...row, class: "restaurant", rate: "0.039000", startsOn: "2020-01-01", endsOn: "2025-12-31" },
      { ...row, class: "restaurant", rate: "0.041000", startsOn: "2026-01-01", endsOn: "9999-12-31" },
      { ...row, class: "grocery", rate: "0.025000", startsOn: "2020-01-01", endsOn: "9999-12-31" },
    ]);
    const parts: Parameters<typeof describeParts>[1] = [
      { kind: "city", code: "01:63000", rate: 0.0405 },
      { kind: "county", code: "00:101", rate: 0.025 },
    ];
    const [city, county] = await describeParts("XJ", parts, "2026-06-01");
    expect(city.classRates).toEqual({ restaurant: 0.041, grocery: 0.025 });
    expect(county.classRates).toBeUndefined();
    expect((await describeParts("XJ", parts, "2024-06-01"))[0].classRates).toEqual({ restaurant: 0.039, grocery: 0.025 });
    // Without a date, as the general rate needs none, no class rates.
    expect((await describeParts("XJ", parts))[0].classRates).toBeUndefined();
  });

  it("gives a part whose class rate turns on a case its cases, in place of one rate", async () => {
    const row = { state: "XJ", type: "x", code: "0605000", class: "grocery", startsOn: "2026-01-01", endsOn: "9999-12-31", source: "fixture" };
    await db.insert(taxRates).values([
      { ...row, rate: "0.002500", appliesWhen: "Liable for the district's tax" },
      { ...row, rate: "0.000000", appliesWhen: "Not liable for it" },
    ]);
    const [part] = await describeParts("XJ", [{ kind: "district", code: "x:0605000", rate: 0.0225 }], "2026-11-03");
    expect(part.classRates).toBeUndefined();
    expect(part.classCases).toEqual({ grocery: [{ when: "Liable for the district's tax", rate: 0.0025 }, { when: "Not liable for it", rate: 0 }] });
  });

  it("names a part with no row from its outline, with no ids", async () => {
    const [city, other] = await describeParts("XJ", [
      { kind: "city", code: "01:63000", rate: 0.0405 },
      { kind: "district", code: "63:31000", rate: 0.01 },
    ]);
    expect(city).toMatchObject({ name: "Seattle", ids: {} });
    expect(other).toMatchObject({ name: null, ids: {} });
  });
});
