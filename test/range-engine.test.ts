import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, inArray, sql, like } from "drizzle-orm";
import { client, db } from "../src/db/client.js";
import { taxSets, salesTaxDataReleases, taxRates, taxDefinitions, taxRules, geoAreas, addressRanges, zipRanges, sourceSnapshots } from "../src/db/schema.js";
import { fetchRangePolygons, loadRangePolygons, readRangePolygons } from "../src/ingest/range-polygons.js";
import { geometryOf } from "../src/ingest/geometry.js";
import { sstRateAt } from "../src/rates/ranges.js";
import { rateAreas } from "../src/rates/area-rates.js";
import { RANGE_POLYGON_SOURCES, isBuiltArea } from "../src/range-polygon-sources.js";
import { loadEvidence } from "../src/ingest/supplemental.js";
import { indexVerifiedPolygons, combination } from "../src/ingest/verify-polygons.js";
import { californiaIndexedRate } from "../src/rates/california.js";
import { indexedTaxAreas, indexedOutcome } from "../src/rates/range-polygons.js";
import { addressRates, emptyTrace } from "../src/rates/index.js";
import { RateError } from "../src/errors.js";
import { PARAMS } from "../src/params.js";

beforeAll(async () => {
  const [{ name }] = await db.execute<{ name: string }>(sql`select current_database() as name`);
  if (!name.endsWith("_test")) throw new Error(`These tests replace rows; run them on a *_test database, not ${name}.`);
});
afterAll(() => client.end());

describe("polygons loaded for range states", () => {
  const states = ["MO", "UT"];
  const square = (left: number, right: number): Array<Array<[number, number]>> =>
    [[[left, 41], [right, 41], [right, 42], [left, 42], [left, 41]]];
  const polygon = (state: string, kind: "county" | "place" | "district", key: string, left: number, right: number) =>
    ({ kind, fips: `rp:${state}:${key}`, name: key, rings: square(left, right) });
  const mo = [polygon("MO", "county", "COU:019", 0, 3), polygon("MO", "place", "MUN:15670", 0, 2),
    polygon("MO", "district", "CID:CID00120", 1, 2)];
  const ut = [polygon("UT", "district", "043:58070:22030", 0, 1), polygon("UT", "district", "043:98043:22040", 1, 2)];
  const rate = (state: string, type: string, code: string, value: number) =>
    ({ state, type, code, rate: String(value), startsOn: "2020-01-01", endsOn: "9999-12-31" });
  async function clear() {
    // Before the definitions: loadRules refuses a separate-tax rule whose tax is gone.
    for (const state of states) await db.delete(taxRules).where(like(taxRules.tax, `${state}:additional:%`));
    for (const table of [addressRanges, zipRanges, taxSets, taxRates,
      taxDefinitions, geoAreas, salesTaxDataReleases])
      await db.delete(table).where(inArray(table.state, states));
  }
  beforeEach(async () => {
    await clear();
    for (const state of states) await db.insert(salesTaxDataReleases).values([
      { state, kind: "rates", file: "dated rates", rows: 3 }, { state, kind: "boundaries", file: "ranges", rows: 2 },
    ]);
    await db.insert(taxSets).values([
      { id: 29900001, state: "MO", county: "019", place: "15670", districts: "99:15670-019-000", ids: { "Jurisdiction Code": "15670-019-000" } },
      { id: 29900002, state: "MO", county: "019", place: "15670", districts: "99:15670-019-010", ids: { "Jurisdiction Code": "15670-019-010" } },
      { id: 49900001, state: "UT", county: "043", place: "58070", districts: "" },
      { id: 49900002, state: "UT", county: "043", place: "98043", districts: "" },
    ]);
    await db.insert(taxDefinitions).values([
      { state: "MO", type: "99", code: "15670-019-000", file: "dated rates", ids: { "Jurisdiction Code": "15670-019-000" } },
      { state: "MO", type: "99", code: "15670-019-010", file: "dated rates", ids: { "Jurisdiction Code": "15670-019-010", "District Code 1": "CID00120" } },
    ]);
    await db.insert(taxRates).values([
      rate("MO", "45", "29", .04225), rate("MO", "99", "15670-019-000", .0375), rate("MO", "99", "15670-019-010", .0475),
      { ...rate("MO", "45", "29", .015), class: "sst_food_drug", rateInterstate: ".012" },
      { ...rate("MO", "45", "29", .09), class: "restaurant", startsOn: "2024-01-01" },
      { ...rate("MO", "99", "15670-019-000", 0), class: "sst_food_drug" },
      rate("UT", "45", "49", .0485), rate("UT", "00", "043", .028), rate("UT", "01", "58070", .019), rate("UT", "01", "98043", .015),
    ]);
    await db.insert(zipRanges).values([29900001, 29900002, 49900001, 49900002].map((areaId) => ({
      state: areaId < 40000000 ? "MO" : "UT", areaId, zip5: "99999", plus4Low: 0, plus4High: 9999, kind: "zip4" as const,
      startsOn: "2020-01-01", endsOn: "9999-12-31",
    })));
    await loadRangePolygons("MO", mo);
    await loadRangePolygons("UT", ut);
  });
  afterAll(async () => { await clear(); });
  const lookup = (state: string, lon: number, date = "2026-10-21", trace = emptyTrace()) => sstRateAt({
    state, street: "123 Missing Street", city: "Town", zip: "99999", trace,
    locate: async () => ({ lon, lat: 41.5, accuracy: "rooftop" }),
  }, date);

  describe("indexed tax polygons for range states", () => {
    it("resolves both the base area and a special district using dated workbook rates", async () => {
      const base = await lookup("MO", .5);
      expect(base.rate).toBe(.07975);
      expect(base.parts[0].byType).toEqual({ general: .04225, generalInterstate: null, foodDrug: .015, foodDrugInterstate: .012 });
      expect(base.byType).toEqual({ general: .07975, generalInterstate: null, foodDrug: .015, foodDrugInterstate: null });
      expect((await lookup("MO", 1.5)).byType.foodDrug).toBeNull();
      expect(base.locationIds).toEqual({ "Jurisdiction Code": "15670-019-000" });
      expect(base.files).toContain(RANGE_POLYGON_SOURCES.MO.file);
      expect((await lookup("MO", 1.5)).rate).toBe(.08975);
    });
    it("declines when tax polygons and an automatically looked-up ZIP+4 disagree (outlinesOverZip4 off)", async () => {
      await db.delete(zipRanges).where(eq(zipRanges.state, "MO"));
      await db.insert(zipRanges).values([29900001, 29900002].map((areaId, i) => ({
        state: "MO", areaId, zip5: "99999", plus4Low: i ? 5000 : 0, plus4High: i ? 9999 : 4999,
        kind: "zip4" as const, startsOn: "2020-01-01", endsOn: "9999-12-31",
      })));
      // The outlines may be stale (Missouri's are a 2023 archive), so the
      // conflict is left to the state's own lookup.
      await expect(sstRateAt({ state: "MO", street: "123 Missing Street", city: "Town", zip: "99999",
        locate: async () => ({ lon: .5, lat: 41.5, accuracy: "rooftop" }),
        standardize: async () => ({ street: "123 Missing Street", city: "Town", state: "MO", zip5: "99999", plus4: "5000", exact: true, source: "fixture" }),
      }, "2026-10-21")).rejects.toMatchObject({ status: 422, message: expect.stringContaining("isn't confirmed") });
    });
    it("does not interpret a missing district polygon as zero tax", async () => {
      await db.delete(geoAreas).where(and(eq(geoAreas.state, "MO"), eq(geoAreas.region, "rp:MO:CID:CID00120")));
      await expect(lookup("MO", .5)).rejects.toMatchObject({ status: 422 });
    });
    it("requires workbook district identifiers rather than guessing a code", async () => {
      await db.delete(taxDefinitions).where(eq(taxDefinitions.state, "MO"));
      await expect(lookup("MO", .5)).rejects.toMatchObject({ status: 422 });
    });
    it("maps the Utah zone to the SST area, ignoring the layer's undated rate", async () => {
      const result = await lookup("UT", .5);
      expect(result.rate).toBe(.0955);
      expect(result.files).toContain(RANGE_POLYGON_SOURCES.UT.file);
      expect(result.parts.some((p) => p.code === "01:58070")).toBe(true);
    });
    it("declines a placement whose uncertainty crosses a tax-zone boundary", async () => {
      await expect(lookup("UT", .99999)).rejects.toMatchObject({ status: 422 });
    });
    it("does not project the boundary snapshot onto an earlier date", async () => {
      await expect(lookup("UT", .5, "2025-10-21")).rejects.toMatchObject({ status: 422 });
    });
    it("does not use archived polygons to overrule a published street range", async () => {
      await db.insert(addressRanges).values({ state: "MO", streetKey: "MISSING", street: "MISSING ST", suffix: "ST",
        city: "TOWN", zip5: "99999", houseLow: 100, houseHigh: 198, parity: "B", areaId: 29900001,
        startsOn: "2020-01-01", endsOn: "9999-12-31" });
      expect((await lookup("MO", 1.5)).rate).toBe(.07975);
    });
    it("retains Census shapes when replacing a polygon snapshot", async () => {
      await db.insert(geoAreas).values({ state: "MO", kind: "county", region: "019", name: "Boone", geom: geometryOf(square(0, 3)), source: "tl_fixture" });
      await loadRangePolygons("MO", mo);
      expect(await db.select().from(geoAreas).where(and(eq(geoAreas.state, "MO"), eq(geoAreas.source, "tl_fixture")))).toHaveLength(1);
      expect(await db.select().from(geoAreas).where(eq(geoAreas.state, "MO"))).toHaveLength(4);
    });
    it("rejects an incomplete layer download before it can replace indexed shapes", async () => {
      const directory = await mkdtemp(path.join(tmpdir(), "otr-range-polygons-"));
      vi.stubEnv("OPENTAXRATE_DOWNLOAD_DIR", directory);
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ objectIds: [1, 2], objectIdFieldName: "OBJECTID" }))));
      try { await expect(fetchRangePolygons("MO")).rejects.toThrow("incomplete polygon batch"); }
      finally { vi.unstubAllGlobals(); vi.unstubAllEnvs(); await rm(directory, { recursive: true, force: true }); }
    });
  });

  describe("source polygon parsing", () => {
    it("retains crosswalk ids and excludes rate attributes", () => {
      const parsed = readRangePolygons("MO", [{ properties: { JURISDICTION_TYPE: "CID", JURISDICTION_ID: "CID00120", JURISDICTION_NAME: "District", SALES_TAX: 99 }, geometry: { type: "Polygon", coordinates: square(0, 1) } }]);
      expect(parsed[0].fips).toBe("rp:MO:CID:CID00120");
      expect(parsed[0]).not.toHaveProperty("rate");
    });
  });
});

describe("indexed polygons", () => {
  const ids: string[] = [];
  const rings: Array<Array<[number,number]>> = [[[-120,38],[-119,38],[-119,39],[-120,39],[-120,38]]];
  const point = { lon:-119.5,lat:38.5,accuracy:'rooftop' as const };
  const stamp = Date.parse('2026-10-01T00:00:00Z');
  const source = {state:'CA',url:'https://example.test/FeatureServer/0',role:'tax-area' as const,note:'fixture'};
  beforeAll(async()=>{
    const current = await loadEvidence({...source,id:'ca-tax-areas'},[{id:'current',attributes:{RATE:.0875,DateStamp:stamp},rings}],{quarter:'2026Q4'});
    ids.push(current.id);
    const archive = await loadEvidence({...source,id:'ca-tax-history'},[{id:'tac',attributes:{RATE:.0875,TAC_txt:'TEST-TAC',DateStamp:stamp,START_DATE:stamp},rings}],{quarter:'2026Q4'});
    ids.push(archive.id);
    await indexVerifiedPolygons({states:['CA'],log:()=>{}});
  });
  afterAll(async()=>{
    vi.unstubAllGlobals();
    await db.delete(taxSets).where(and(eq(taxSets.state,'CA'),eq(taxSets.districts,'tac:TEST-TAC')));
    await db.delete(geoAreas).where(and(eq(geoAreas.state,'CA'),like(geoAreas.region,'held:ca-tax-history:%')));
    await db.delete(taxRates).where(and(eq(taxRates.state,'CA'),eq(taxRates.code,'TEST-TAC')));
    await db.delete(taxDefinitions).where(and(eq(taxDefinitions.state,'CA'),eq(taxDefinitions.code,'TEST-TAC')));
    await db.delete(taxSets).where(eq(taxSets.state,'ZZ'));
    if(ids.length) await db.delete(sourceSnapshots).where(inArray(sourceSnapshots.id,ids));
   
  });
  describe('verified polygons in existing lookup tables',()=>{
    it('serves a dated CA rate offline from the ordinary shapes/rates',async()=>{
      const fetch = vi.fn(async()=>{throw new Error('Unexpected network access');});
      vi.stubGlobal('fetch',fetch);
      const trace = emptyTrace();
      const rate = await addressRates.at({state:'CA',street:'1 Test Street',city:'Fixture',zip:'99999',locate:async()=>point,trace},'2026-10-21');
      expect(rate.rate).toBe(.0875);
      // The deciding outline is traced for display.
      expect(trace.outlines.find(o=>o.name==='CDTFA tax area TEST-TAC')).toMatchObject({kind:'district',fips:expect.stringMatching(/^area:69\d{5}:2026-10-01$/),inside:true,levies:true});
      expect(rate.locationCode).toBe('TEST-TAC');
      // Not CDTFA's shape (five digits first), so no codes are read from it.
      expect(rate.locationIds).toEqual({});
      expect(rate.match).toBe('map');
      expect(rate.parts.map(p=>[p.code,p.rate])).toEqual([['CA',.0725],['tac:TEST-TAC',.015]]);
      expect(rate.source).toMatch(/^CDTFA indexed tax area TEST-TAC, ca-tax-history /);
      expect(fetch).not.toHaveBeenCalled();
      vi.unstubAllGlobals();
    });
    it('keeps date bounds and uncertainty checks',async()=>{
      expect(await californiaIndexedRate(point,'2027-01-01')).toBeNull();
      expect(await californiaIndexedRate({...point,lon:-119.00001},'2026-10-21')).toEqual({status:'near_edge',held:false});
    });
    it('reruns safely and keeps raw evidence out of lookup dependencies',async()=>{
      await indexVerifiedPolygons({states:['CA'],log:()=>{}});
      expect((await db.select().from(geoAreas).where(and(eq(geoAreas.state,'CA'),eq(geoAreas.name,'CDTFA tax area TEST-TAC'))))).toHaveLength(1);
      // The tax area is an ordinary area built by verification, its district the TAC.
      expect(await db.select().from(taxSets).where(and(eq(taxSets.state,'CA'),eq(taxSets.districts,'tac:TEST-TAC')))).toHaveLength(1);
      // Removing downloaded evidence doesn't remove verified ordinary-table data.
      const [current] = await db.select().from(sourceSnapshots).where(eq(sourceSnapshots.id,ids[0]));
      await db.delete(sourceSnapshots).where(eq(sourceSnapshots.id,current.id));
      expect(await californiaIndexedRate(point,'2026-10-21')).toMatchObject({status:'verified',rate:.0875});
      const next = await loadEvidence({...source,id:'ca-tax-areas'},[{id:'current',attributes:{RATE:.09,DateStamp:stamp},rings}],{quarter:'2026Q4'});
      ids.push(next.id);
      // Replacement is validated at ingestion, not by every request.
      // The disagreeing layer holds the area: unresolved, not merely absent.
      await indexVerifiedPolygons({states:['CA'],log:()=>{}});
      expect(await californiaIndexedRate(point,'2026-10-21')).toEqual({status:'unresolved'});
    });
    it('narrows candidates and automatically removes polygons when areas are rebuilt',async()=>{
      const id=99099999;
      await db.insert(taxSets).values({id,state:'ZZ',districts:''});
      await db.execute(sql`insert into geo_areas(state,kind,region,name,geom,source,area_id,starts_on,ends_on)
      values('ZZ','district','area:fixture','fixture',st_multi(st_geomfromtext('POLYGON((-120 38,-119 38,-119 39,-120 39,-120 38))',4326)),'fixture',${id},'2026-10-01','2026-12-31')`);
      expect(await indexedTaxAreas('ZZ',[id],point,'2026-10-21')).toMatchObject({status:'verified',areas:[id]});
      expect(await indexedTaxAreas('ZZ',[123],point,'2026-10-21')).toMatchObject({status:'verified',areas:[]});
      expect(await indexedTaxAreas('ZZ',[id],point,'2027-01-01')).toBeNull();
      expect(await indexedTaxAreas('ZZ',[id],{...point,lon:-119.00001},'2026-10-21')).toMatchObject({status:'near_edge',held:false});
      await db.delete(taxSets).where(eq(taxSets.id,id));
      expect(await indexedTaxAreas('ZZ',[id],point,'2026-10-21')).toBeNull();
    });
    it('asks neither geocoder nor live service for an uncovered past California date',async()=>{
      const fetch = vi.fn();
      vi.stubGlobal('fetch',fetch);
      const locate = vi.fn(async()=>point);
      await expect(addressRates.at({state:'CA',street:'1 Test Street',city:'Fixture',zip:'99999',locate},'2022-01-02'))
        .rejects.toMatchObject({status:422});
      expect(locate).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
      vi.unstubAllGlobals();
    });
  });
});

describe("verified tax areas and held coverage", () => {
  /**
   * Verified tax areas and held coverage, through the whole range engine
   * with a synthetic Minnesota: state
   * and county make 7%, a special district makes 9%, and no boundary-file area
   * includes the district. Held, 7% must never be the answer; complete and
   * dated, 9% must be.
   */


  const span = { startsOn: '2026-10-01', endsOn: '2026-12-31' };
  // Loader-numbered ids, below the block built areas use.
  const A = 27000901, B = 27000902;
  const source = { id: 'mn-tax-areas', state: 'MN', url: 'https://example.test/mn_2026Q4/FeatureServer/0' };
  const square = (x0: number, y0: number, x1: number, y1: number): Array<Array<[number, number]>> =>
    [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]];
  const base = { taxst: '27', StFrmal: '6.875%', taxcty: '109', CtyFrmal: '0.125%', TotalFrmal: '7%' };
  const district = { ...base, taxsp01: '99001', Spec01Frmal: '2%', TotalFrmal: '9%' };
  const features = [
    { id: 'base', attributes: base, rings: square(-120, 38, -119.8, 39) },
    { id: 'district', attributes: district, rings: square(-119.8, 38.2, -119.2, 38.8) },
  ];
  const at = { district: { lon: -119.5, lat: 38.5 }, base: { lon: -119.9, lat: 38.5 },
    none: { lon: -119.1, lat: 38.9 }, nearDistrict: { lon: -119.80005, lat: 38.5 } };
  const snapshots: string[] = [];

  const rate = (where: { lon: number; lat: number }, date = '2026-10-21', trace = emptyTrace()) =>
    addressRates.at({ state: 'MN', street: '1 Fixture Road', city: 'Fixture', zip: '55999', pickStreet: null,
      locate: async () => ({ ...where, accuracy: 'rooftop' }), trace }, date);
  const declined = async (where: { lon: number; lat: number }, date?: string) => {
    const error = await rate(where, date).then(() => null, (e) => e);
    expect(error).toBeInstanceOf(RateError);
    return (error as RateError).message;
  };
  const index = () => indexVerifiedPolygons({ states: ['MN'], log: () => {} });
  const evidence = async (list = features) => snapshots.push((await loadEvidence(source, list, { quarter: '2026Q4' })).id);
  const shapes = () => db.select({ fips: geoAreas.region, areaId: geoAreas.areaId, startsOn: geoAreas.startsOn })
    .from(geoAreas).where(and(eq(geoAreas.state, 'MN'), sql`${geoAreas.source} not like 'tl\\_%'`));
  const builtAreas = async () => (await db.select({ id: taxSets.id }).from(taxSets).where(eq(taxSets.state, 'MN')))
    .map((a) => a.id).filter(isBuiltArea);
  const setDistrictRate = async (startsOn: string | null) => {
    await db.delete(taxRates).where(and(eq(taxRates.state, 'MN'), eq(taxRates.code, '99001')));
    if (startsOn) await db.insert(taxRates).values({ state: 'MN', type: '63', code: '99001', rate: '.02', startsOn, endsOn: span.endsOn });
  };
  const releases = () => db.insert(salesTaxDataReleases).values([
    { state: 'MN', kind: 'rates', file: 'MN-fixture-rates', rows: 4 }, { state: 'MN', kind: 'boundaries', file: 'MN-fixture-boundaries', rows: 2 },
  ]).onConflictDoNothing();
  const areas = async () => {
    await db.insert(taxSets).values([{ id: A, state: 'MN', county: '109', districts: '' }, { id: B, state: 'MN', county: '111', districts: '' }]).onConflictDoNothing();
    await db.delete(zipRanges).where(eq(zipRanges.state, 'MN'));
    await db.insert(zipRanges).values([A, B].map((areaId) => ({ state: 'MN', zip5: '55999', plus4Low: 0, plus4High: 9999, kind: 'zip5', areaId, ...span })));
  };

  async function clean() {
    await db.delete(geoAreas).where(eq(geoAreas.state, 'MN'));
    await db.delete(zipRanges).where(eq(zipRanges.state, 'MN'));
    await db.delete(taxSets).where(eq(taxSets.state, 'MN'));
    await db.delete(taxRates).where(eq(taxRates.state, 'MN'));
    await db.delete(salesTaxDataReleases).where(eq(salesTaxDataReleases.state, 'MN'));
    await db.delete(sourceSnapshots).where(eq(sourceSnapshots.source, 'mn-tax-areas'));
  }

  beforeAll(async () => {
    await clean();
  });
  beforeEach(async () => {
    await clean();
    await db.insert(taxRates).values([
      { state: 'MN', type: '45', code: '27', rate: '.06875', ...span },
      { state: 'MN', type: '00', code: '109', rate: '.00125', ...span },
      { state: 'MN', type: '00', code: '111', rate: '.00625', ...span },
    ]);
    await releases();
    await areas();
    // Census county outlines: the ordinary map's fallback.
    for (const [fips, x] of [['109', -120], ['111', -119]] as const)
      await db.execute(sql`insert into geo_areas(state,kind,region,name,geom,source)
      values('MN','county',${fips},${`County ${fips}`},st_multi(st_geomfromtext(${`POLYGON((${x} 38,${x + 1} 38,${x + 1} 39,${x} 39,${x} 38))`},4326)),'tl_fixture')`);
  });
  afterAll(async () => {
    await clean();
   
  });

  describe('a district no boundary-file area includes', () => {
    it('is never answered with the smaller total while its rate is unverified', async () => {
      await evidence();
      await index();
      expect((await shapes()).map((s) => s.fips).sort()).toEqual([`area:${A}:2026-10-01`, 'held:mn-tax-areas:district:2026-10-01']);
      expect(await declined(at.district)).toMatch(/couldn't verify/);
      // Too near held coverage to tell, even after asking for a sharper point.
      expect(await declined(at.nearDistrict)).toMatch(/couldn't verify/);
      // Elsewhere the verified area and the ordinary map still answer.
      expect((await rate(at.base)).rate).toBe(0.07);
      expect((await rate(at.none)).rate).toBe(0.07);
    });

    it('answers the complete rate once every component is dated, with the deciding outline', async () => {
      await setDistrictRate(span.startsOn);
      await evidence();
      await index();
      const built = await builtAreas();
      expect(built).toHaveLength(1);
      // Not among ZIP 55999's candidates, and still reachable.
      const trace = emptyTrace();
      const found = await rate(at.district, '2026-10-21', trace);
      expect(found.rate).toBe(0.09);
      expect(found.match).toBe('map');
      expect(found.source).toContain('mn-tax-areas');
      expect(trace.outlines.find((o) => o.fips === `area:${built[0]}:2026-10-01`)).toMatchObject({ kind: 'district', inside: true, levies: true });
      expect((await shapes()).some((s) => s.fips.startsWith('held:'))).toBe(false);
    });

    it('splits at the district rate effective date', async () => {
      await setDistrictRate('2026-11-15');
      await evidence();
      await index();
      const held = (await shapes()).filter((s) => s.fips.startsWith('held:'));
      expect(held.map((s) => s.startsOn)).toEqual(['2026-10-01']);
      expect(await declined(at.district, '2026-11-14')).toMatch(/couldn't verify/);
      expect((await rate(at.district, '2026-11-15')).rate).toBe(0.09);
    });

    it('reuses its area across features and reruns, and drops it with its outline', async () => {
      await setDistrictRate(span.startsOn);
      await evidence([...features, { id: 'district-2', attributes: district, rings: square(-119.8, 38.85, -119.2, 38.95) }]);
      await index();
      await index();
      const built = await builtAreas();
      expect(built).toHaveLength(1);
      expect((await shapes()).filter((s) => s.areaId === built[0])).toHaveLength(1);
      // The district leaves the source: no orphaned combination stays.
      await evidence([features[0]]);
      await index();
      expect(await builtAreas()).toEqual([]);
    });

    it('keeps held coverage through an area rebuild and a source that cannot be validated', async () => {
      await evidence();
      await index();
      // The loader replaces a state's areas: their outlines go by cascade, held coverage stays.
      await db.delete(taxSets).where(eq(taxSets.state, 'MN'));
      expect((await shapes()).filter((s) => s.fips.startsWith('held:'))).toHaveLength(1);
      expect((await shapes()).some((s) => s.fips.startsWith('area:'))).toBe(false);
      // No release loaded: nothing can be validated, and nothing indexed is dropped.
      await db.delete(salesTaxDataReleases).where(eq(salesTaxDataReleases.state, 'MN'));
      const [result] = await index();
      expect(String(result.reason)).toMatch(/previously indexed data retained/);
      expect((await shapes()).filter((s) => s.fips.startsWith('held:'))).toHaveLength(1);
      // Rebuilt and reindexed, the verified area returns; the district stays held.
      await releases();
      await areas();
      await index();
      expect((await rate(at.base)).rate).toBe(0.07);
      expect(await declined(at.district)).toMatch(/couldn't verify/);
    });
  });

  describe('indexed outcome', () => {
    const row = (fips: string, area: number | null, inside: boolean, edge: number) => ({ fips, areaId: area, file: 'f', inside, edgeMetres: edge });
    it('lets held coverage outrank a verified outline it overlaps', () => {
      expect(indexedOutcome([row('area:1:x', 1, true, 500), row('held:s:f:x', null, true, 400)], [1], 15)?.status).toBe('unresolved');
      expect(indexedOutcome([row('area:1:x', 1, true, 500), row('held:s:f:x', null, false, 10)], [1], 15)).toMatchObject({ status: 'near_edge', held: true });
      expect(indexedOutcome([row('area:1:x', 1, true, 500), row('held:s:f:x', null, false, 40)], [1], 15)).toMatchObject({ status: 'verified', areas: [1] });
    });
    it('keeps the ordinary paths where no coverage reaches the point', () => {
      expect(indexedOutcome([], [1], 15)).toBeNull();
      expect(indexedOutcome([row('area:1:x', 1, false, 400)], [1], 15)).toBeNull();
      expect(indexedOutcome([row('area:1:x', 1, true, 10)], [1], 15)).toMatchObject({ status: 'near_edge', held: false });
    });
    it('reaches built areas a ZIP does not list, but not other unlisted areas', () => {
      expect(indexedOutcome([row('area:x', 27900001, true, 500)], [5], 15)).toMatchObject({ areas: [27900001] });
      expect(indexedOutcome([row('area:x', 27000007, true, 500)], [5], 15)).toMatchObject({ areas: [] });
    });
  });

  describe('combination', () => {
    const rates = new Map([['45:27', .06875], ['00:109', .00125], ['63:99001', .02]]);
    it('builds an area only from complete, dated components', () => {
      expect(combination(new Map([['45:27', .06875], ['00:109', .00125], ['63:99001', .02]]), rates, '27'))
        .toEqual({ county: '109', place: null, districts: '63:99001' });
      // A component missing from the rate file, or at another rate, isn't inferred.
      expect(combination(new Map([['45:27', .06875], ['63:99002', .02]]), rates, '27')).toBeNull();
      expect(combination(new Map([['45:27', .06875], ['63:99001', .025]]), rates, '27')).toBeNull();
      expect(combination(new Map([['00:109', .00125]]), rates, '27')).toBeNull();
    });
  });

  it('consults nothing before ingestion', async () => {
    expect(await indexedTaxAreas('MN', [A], { ...at.district, accuracy: 'rooftop' }, '2026-10-21')).toBeNull();
    expect(await db.select().from(geoAreas).where(and(eq(geoAreas.state, 'MN'), like(geoAreas.region, 'held:%')))).toEqual([]);
    expect(await db.select().from(sourceSnapshots).where(inArray(sourceSnapshots.id, snapshots))).toEqual([]);
  });
});

describe("vendor-only taxes", () => {
  /**
   * Taxes only vendors located in their area collect (vendorOnlyTaxes):
   * Wyoming's resort districts are left out of the rate on a sale delivered
   * there, so a Jackson ZIP that holds Teton Village has one rate. Runs on a
   * *_test database, as "XW" (a Wyoming-like state no other test uses).
   */


  const rate = (type: string, code: string, value: number) =>
    ({ state: "XW", type, code, rate: String(value), startsOn: "2020-01-01", endsOn: "9999-12-31" });

  async function clear() {
    for (const table of [taxRates, taxSets]) await db.delete(table).where(inArray(table.state, ["XW"]));
  }

  const given = PARAMS.vendorOnlyTaxes;

  beforeAll(async () => {
    PARAMS.vendorOnlyTaxes = ["XW:69"];
    await clear();
    await db.insert(taxRates).values([rate("45", "98", 0.04), rate("00", "039", 0.03), rate("69", "02290", 0.02)]);
    // Teton County, and Teton Village's resort district within it.
    await db.insert(taxSets).values([
      { id: 98000001, state: "XW", county: "039", place: null, districts: "" },
      { id: 98000002, state: "XW", county: "039", place: "02290", districts: "" },
    ]);
  });

  afterAll(async () => {
    PARAMS.vendorOnlyTaxes = given;
    await clear();
   
  });

  describe("a tax only vendors located in its district collect", () => {
    it("is left out of the delivered rate, and named", async () => {
      const [county, village] = await rateAreas("XW", "98", [98000001, 98000002], "2026-10-21");
      expect(county.rate).toBe(0.07);
      expect(village.rate).toBe(0.07);
      expect(village.vendorOnly).toEqual([{ code: "69:02290", rate: 0.02 }]);
    });

    it("is added when the setting doesn't name it", async () => {
      PARAMS.vendorOnlyTaxes = [];
      try {
        const [, village] = await rateAreas("XW", "98", [98000001, 98000002], "2026-10-21");
        expect(village.rate).toBe(0.09);
      } finally {
        PARAMS.vendorOnlyTaxes = ["XW:69"];
      }
    });
  });
});
