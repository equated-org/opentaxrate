import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inArray, sql, and, eq, like } from "drizzle-orm";
import { client, db } from "../src/db/client.js";
import { salesTaxDataReleases, taxRates, taxJurisdictions, rateBoundaries, zipAreas } from "../src/db/schema.js";
import { loadGeoState } from "../src/ingest/load.js";
import { geoRateAt } from "../src/rates/map.js";
import { PARAMS } from "../src/params.js";
import { pjNear } from "../src/ingest/states/alabama.js";
import { geometryOf } from "../src/ingest/geometry.js";

const square = (x0: number, y0: number, x1: number, y1: number) => ({
  rings: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]] as Array<Array<[number, number]>>,
  bbox: [x0, y0, x1, y1] as [number, number, number, number],
});
const rate = (type: string, code: string, rate: number) => ({ type, code, rate, startsOn: "2020-01-01", endsOn: "9999-12-31" });

// Each group loads a made-up state no other test uses.
beforeAll(async () => {
  const [{ name }] = await db.execute<{ name: string }>(sql`select current_database() as name`);
  if (!name.endsWith("_test")) throw new Error(`These tests replace rows; run them on a *_test database, not ${name}.`);
});
afterAll(() => client.end());

describe("a settled rate near a line between districts", () => {
  /**
   * A settled rate isn't a settled breakdown: an address near the line
   * between two districts with the same rate gets the rate, with the other
   * district's breakdown as an alternative, or a refusal with
   * breakdownMustAgree. Runs on a *_test database, as "XL" (a map-read state
   * no other test uses).
   */


  // About 11 m east of the line between the districts, inside a rooftop's 15 m.
  const nearLine = { lon: 1.0001, lat: 1, accuracy: "rooftop" as const };

  async function clear() {
    for (const table of [taxRates, taxJurisdictions, rateBoundaries, salesTaxDataReleases])
      await db.delete(table).where(inArray(table.state, ["XL"]));
  }

  beforeAll(async () => {
    await clear();
    await loadGeoState("XL", {
      rates: [rate("45", "99", 0.04), rate("00", "001", 0.01), rate("sd", "A", 0.005), rate("sd", "B", 0.005), rate("sd", "C", 0.01)],
      jurisdictions: [],
      shapes: [
        { kind: "county", fips: "001", name: "One", ...square(0, 0, 3, 2) },
        { kind: "district", fips: "A", name: "West District", ...square(0, 0, 1, 2) },
        { kind: "district", fips: "B", name: "East District", ...square(1, 0, 2, 2) },
        { kind: "district", fips: "C", name: "Far District", ...square(2, 0, 3, 2) },
      ],
      files: { rates: "rates-fixture", boundaries: "outlines-fixture" },
    });
  });

  afterAll(async () => {
    await clear();
  });

  describe("an address near a line with the same rate on both sides", () => {
    it("gets the rate, with the other side's jurisdictions as an alternative", async () => {
      const found = await geoRateAt("XL", nearLine, "2026-10-21");
      expect(found.rate).toBe(0.055);
      expect(found.parts.map((p) => p.code)).toContain("sd:B");
      expect(found.alternatives).toHaveLength(1);
      expect(found.alternatives[0].parts.map((p) => p.code)).toContain("sd:A");
    });

    it("has no alternatives far from any line", async () => {
      expect((await geoRateAt("XL", { ...nearLine, lon: 1.5 }, "2026-10-21")).alternatives).toEqual([]);
    });

    it("is refused with breakdownMustAgree", async () => {
      PARAMS.breakdownMustAgree = true;
      try {
        await expect(geoRateAt("XL", nearLine, "2026-10-21")).rejects.toThrow(/jurisdictions it is paid to differ/);
      } finally {
        PARAMS.breakdownMustAgree = false;
      }
    });

    it("lists a neighbour beyond the margin within breakdownMarginMetres, and never refuses there", async () => {
      // About 55 m from each line: past a rooftop's 15 m.
      const far = { ...nearLine, lon: 1.0005 };
      const given = PARAMS.breakdownMarginMetres;
      PARAMS.breakdownMarginMetres = 0;
      try {
        expect((await geoRateAt("XL", far, "2026-10-21")).alternatives).toEqual([]);
        PARAMS.breakdownMarginMetres = 100;
        expect((await geoRateAt("XL", far, "2026-10-21")).alternatives).toHaveLength(1);
        // Across the B/C line the rate differs, but only a breakdown is in
        // question this far out.
        expect((await geoRateAt("XL", { ...far, lon: 1.9995 }, "2026-10-21")).rate).toBe(0.055);
      } finally {
        PARAMS.breakdownMarginMetres = given;
      }
    });

    it("refuses a rate within outlineMarginMetres of a line", async () => {
      const far = { ...nearLine, lon: 1.9995 };
      PARAMS.outlineMarginMetres.XL = 100;
      try {
        await expect(geoRateAt("XL", far, "2026-10-21")).rejects.toThrow(/too close to tell/);
      } finally {
        delete PARAMS.outlineMarginMetres.XL;
      }
    });

    it("is still refused where the rates differ", async () => {
      await expect(geoRateAt("XL", { ...nearLine, lon: 2.0001 }, "2026-10-21")).rejects.toThrow(/too close to tell/);
    });
  });
});

describe("an Alabama-style police jurisdiction", () => {
  /**
   * An Alabama-style police jurisdiction: an unincorporated address within a
   * city's reach is refused; that reach is three miles, or a mile and a half
   * for a city with a pjnear marker (a town under 6,000). Runs on a *_test
   * database, as "XP" (a map-read state no other test uses).
   */


  // One degree of longitude at the equator is about 111 km.
  const east = (metres: number, x0: number) => ({ lon: x0 + metres / 111_320, lat: 0.5, accuracy: "rooftop" as const });

  async function clear() {
    for (const table of [taxRates, taxJurisdictions, rateBoundaries, salesTaxDataReleases])
      await db.delete(table).where(inArray(table.state, ["XP"]));
  }

  beforeAll(async () => {
    await clear();
    // Big Town (west) reaches three miles; Small Town (east) has a marker.
    await loadGeoState("XP", {
      rates: [
        rate("45", "98", 0.04),
        rate("00", "001", 0.01),
        rate("01", "00001", 0.03),
        rate("pj", "00001", 0.015),
        rate("01", "00002", 0.04),
        rate("pj", "00002", 0.02),
        rate("pjnear", "00002", 0),
      ],
      jurisdictions: [],
      shapes: [
        { kind: "county", fips: "001", name: "One", ...square(0, 0, 3, 1) },
        { kind: "place", fips: "00001", name: "Big Town", ...square(0.1, 0.4, 0.2, 0.6) },
        { kind: "place", fips: "00002", name: "Small Town", ...square(2.8, 0.4, 2.9, 0.6) },
      ],
      files: { rates: "rates-fixture", boundaries: "outlines-fixture" },
    });
  });

  afterAll(async () => {
    await clear();
  });

  describe("a police jurisdiction's reach", () => {
    it("refuses within three miles of a city without a marker", async () => {
      await expect(geoRateAt("XP", east(3_700, 0.2), "2026-11-14")).rejects.toThrow(/outside Big Town but within three miles/);
    });

    it("rates past three miles of a city without a marker", async () => {
      expect((await geoRateAt("XP", east(5_000, 0.2), "2026-11-14")).rate).toBe(0.05);
    });

    it("refuses within a mile and a half of a city with a marker", async () => {
      await expect(geoRateAt("XP", { ...east(2_000, 2.9) }, "2026-11-14")).rejects.toThrow(/outside Small Town but within a mile and a half/);
    });

    it("rates past a mile and a half of a city with a marker", async () => {
      // 781 Eudon Best Road, Ashford, AL lies 3,707 m outside the town.
      expect((await geoRateAt("XP", { ...east(-3_700, 2.8) }, "2026-11-14")).rate).toBe(0.05);
    });

    it("counts the geocode's margin against the reach", async () => {
      // 2,420 m: past 2,414 m, but not past it plus a rooftop's 15 m.
      await expect(geoRateAt("XP", east(2_420, 2.9), "2026-11-14")).rejects.toThrow(/a mile and a half/);
    });
  });

  describe("pjNear", () => {
    const head2010 = "SUMLEV,STATE,COUNTY,PLACE,COUSUB,CONCIT,PRIMGEO_FLAG,FUNCSTAT,NAME,STNAME,CENSUS2010POP";
    const head2020 = "SUMLEV,STATE,COUNTY,PLACE,COUSUB,CONCIT,PRIMGEO_FLAG,FUNCSTAT,NAME,STNAME,ESTIMATESBASE2020";
    // 300 filler towns, so the files pass the completeness check.
    const filler = () => Array.from({ length: 300 }, (_, i) => `162,01,000,9${String(i).padStart(4, "0")},00000,00000,0,A,Filler ${i} town,Alabama,100`);
    const file = (head: string, rows: string[]) => [head, ...rows, ...filler()].join("\n");

    it("marks a place under the threshold in both counts, and only a place", () => {
      const rows = pjNear(
        file(head2010, [
          "162,01,000,02836,00000,00000,0,A,Ashford town,Alabama,2148",
          "157,01,069,02836,00000,00000,1,A,Ashford town,Alabama,2148",
          "162,01,000,11111,00000,00000,0,A,Grew city,Alabama,5000",
          "162,01,000,22222,00000,00000,0,A,Big city,Alabama,9000",
          "162,01,000,33333,00000,00000,0,F,Gone town,Alabama,300",
          '162,01,000,55555,00000,00000,0,A,"Comma, Small town",Alabama,900',
        ]),
        file(head2020, [
          "162,01,000,02836,00000,00000,0,A,Ashford city,Alabama,2253",
          "162,01,000,11111,00000,00000,0,A,Grew city,Alabama,6100",
          "162,01,000,22222,00000,00000,0,A,Big city,Alabama,8000",
          "162,01,000,44444,00000,00000,0,A,New town,Alabama,400",
          '162,01,000,55555,00000,00000,0,A,"Comma, Small town",Alabama,950',
        ]),
      );
      const codes = rows.map((r) => r.name);
      expect(codes).toContain("02836");
      expect(codes).not.toContain("11111"); // could have adopted three miles
      expect(codes).not.toContain("22222");
      expect(codes).not.toContain("44444"); // no 2010 count
      expect(codes).toContain("55555"); // a quoted name's comma doesn't shift its count
      expect(rows.find((r) => r.name === "02836")).toMatchObject({ type: "pjnear", rate: 0 });
    });

    it("stops on a file missing its population column", () => {
      expect(() => pjNear(head2020, head2020)).toThrow(/CENSUS2010POP/);
    });
  });
});

describe("outlines as dated editions", () => {
  /**
   * Outlines as dated editions: a new edition of a source ends the outlines it
   * changes or drops instead of replacing them, so a lookup on a past date
   * reads the lines in force then; and an address inside an outline whose
   * rate is on record only from a later date is refused for an earlier one.
   * Runs on a *_test database, as "XK" (a map-read state no other test uses).
   */


  const RATES = [
    { type: "45", code: "99", rate: 0.04, startsOn: "2020-01-01", endsOn: "9999-12-31" },
    { type: "00", code: "001", rate: 0.01, startsOn: "2020-01-01", endsOn: "9999-12-31" },
    { type: "01", code: "51000", rate: 0.02, startsOn: "2020-01-01", endsOn: "9999-12-31" },
    // On record only from 2025-09-01, the day the source first lists rates
    // like it, as a district a loader knows only from a current list.
    { type: "sd", code: "D1", rate: 0.005, startsOn: "2025-09-01", endsOn: "9999-12-31" },
  ];
  const edition = (from: string, city: ReturnType<typeof square>, district: boolean) => ({
    rates: RATES,
    jurisdictions: [],
    shapes: [
      { kind: "county" as const, fips: "001", name: "One", ...square(0, 0, 2, 2) },
      { kind: "place" as const, fips: "51000", name: "Town", ...city },
      ...(district ? [{ kind: "district" as const, fips: "D1", name: "Library District", ...square(1, 1.2, 2, 2) }] : []),
    ],
    files: { rates: "rates-fixture", boundaries: `outlines ${from}` },
    boundariesFrom: from,
    ratesFirstListed: "2025-09-01",
  });
  const at = (lon: number, lat: number) => ({ lon, lat, accuracy: "rooftop" as const });
  const rows = () =>
    db.select({ kind: rateBoundaries.kind, fips: rateBoundaries.fips, startsOn: rateBoundaries.startsOn, endsOn: rateBoundaries.endsOn })
      .from(rateBoundaries).where(eq(rateBoundaries.state, "XK"))
      .orderBy(rateBoundaries.kind, rateBoundaries.fips, rateBoundaries.startsOn);

  async function clear() {
    for (const table of [taxRates, taxJurisdictions, rateBoundaries, salesTaxDataReleases])
      await db.delete(table).where(inArray(table.state, ["XK"]));
  }

  beforeAll(async () => {
    await clear();
    await loadGeoState("XK", edition("2024-01-01", square(0, 0, 1, 1), true));
    // The town annexes land to its east; the district's outline is dropped.
    await loadGeoState("XK", edition("2026-07-01", square(0, 0, 1.5, 1), false));
  });

  afterAll(async () => {
    await clear();
  });

  describe("loading a new edition of a state's outlines", () => {
    it("ends the outlines it changes or drops, and keeps the unchanged ones whole", async () => {
      expect(await rows()).toEqual([
        { kind: "county", fips: "001", startsOn: "0001-01-01", endsOn: "9999-12-31" },
        { kind: "district", fips: "D1", startsOn: "0001-01-01", endsOn: "2026-06-30" },
        { kind: "place", fips: "51000", startsOn: "0001-01-01", endsOn: "2026-06-30" },
        { kind: "place", fips: "51000", startsOn: "2026-07-01", endsOn: "9999-12-31" },
      ]);
    });

    it("leaves the same rows when the same edition is loaded again", async () => {
      const before = await rows();
      await loadGeoState("XK", edition("2026-07-01", square(0, 0, 1.5, 1), false));
      expect(await rows()).toEqual(before);
    });

    it("starts a changed outline on the reloaded edition's day, replacing the open row from that day", async () => {
      await loadGeoState("XK", edition("2026-07-01", square(0, 0, 1.6, 1), false));
      const places = (await rows()).filter((r) => r.kind === "place");
      expect(places).toEqual([
        { kind: "place", fips: "51000", startsOn: "0001-01-01", endsOn: "2026-06-30" },
        { kind: "place", fips: "51000", startsOn: "2026-07-01", endsOn: "9999-12-31" },
      ]);
      await loadGeoState("XK", edition("2026-07-01", square(0, 0, 1.5, 1), false));
    });
  });

  describe("a lookup on a date", () => {
    it("reads the outlines in force on it", async () => {
      expect((await geoRateAt("XK", at(1.25, 0.5), "2026-08-01")).rate).toBe(0.07);
      expect((await geoRateAt("XK", at(1.25, 0.5), "2025-06-01")).rate).toBe(0.05);
    });

    it("refuses inside an outline whose rate is on record only from a later date", async () => {
      await expect(geoRateAt("XK", at(1.5, 1.6), "2025-06-01")).rejects.toThrow(/on record only from 2025-09-01/);
      expect((await geoRateAt("XK", at(1.5, 1.6), "2025-10-01")).rate).toBe(0.055);
    });

    it("takes a later rate's start as the publisher's where its source doesn't say otherwise", async () => {
      await loadGeoState("XK", { ...edition("2026-07-01", square(0, 0, 1.5, 1), false), ratesFirstListed: undefined });
      try {
        // Before a new district's first rate, it levied nothing.
        expect((await geoRateAt("XK", at(1.5, 1.6), "2025-06-01")).rate).toBe(0.05);
      } finally {
        await loadGeoState("XK", edition("2026-07-01", square(0, 0, 1.5, 1), false));
      }
    });

    it("counts no outline after its edition ends", async () => {
      // The district's outline ended 2026-06-30: after it, nothing says the
      // address is in it.
      expect((await geoRateAt("XK", at(1.5, 1.6), "2026-08-01")).rate).toBe(0.05);
      const [district] = await db.select().from(rateBoundaries)
        .where(and(eq(rateBoundaries.state, "XK"), eq(rateBoundaries.fips, "D1")));
      expect(district.endsOn).toBe("2026-06-30");
    });
  });
});

describe("an unplaced address in a ZIP that outlines cross", () => {
  /**
   * An address no geocoder places, in a ZIP that rated outlines cross: with
   * zipSameTotal, it gets the rate when every piece of the ZIP's widened area
   * has the same total, with the largest piece's jurisdictions and the others'
   * as alternatives. Runs on a *_test database, as "XZ" (a map-read state no
   * other test uses), with ZIPs 998xx.
   */



  async function clear() {
    for (const table of [taxRates, taxJurisdictions, rateBoundaries, salesTaxDataReleases])
      await db.delete(table).where(inArray(table.state, ["XZ"]));
    await db.delete(zipAreas).where(like(zipAreas.zip5, "998%"));
  }

  beforeAll(async () => {
    await clear();
    // West Town (lon 0-1) adds 2%; East Town (lon 1-2) adds 1% and sits in
    // district D, which adds 1%: 6% either side of lon 1. East of lon 2 the
    // county alone: 4%.
    await loadGeoState("XZ", {
      rates: [rate("45", "97", 0.04), rate("01", "00001", 0.02), rate("01", "00002", 0.01), rate("sd", "D", 0.01), rate("sd", "T", 0.01)],
      jurisdictions: [],
      shapes: [
        { kind: "county", fips: "001", name: "One", ...square(0, 0, 3, 1) },
        { kind: "place", fips: "00001", name: "West Town", ...square(0, 0, 1, 1) },
        { kind: "place", fips: "00002", name: "East Town", ...square(1, 0, 2, 1) },
        { kind: "district", fips: "D", name: "District D", ...square(1, 0, 2, 1) },
        // About 20 m square, in West Town north of ZIP 99801's area.
        { kind: "district", fips: "T", name: "Tiny District", ...square(0.8, 0.85, 0.80018, 0.85018) },
      ],
      files: { rates: "rates-fixture", boundaries: "outlines-fixture" },
    });
    const zipArea = (zip5: string, lon0: number, lon1: number) => ({ zip5, geom: geometryOf(square(lon0, 0.4, lon1, 0.6).rings), file: "fixture" });
    await db.insert(zipAreas).values([
      zipArea("99801", 0.7, 1.2), // across West and East Town: 6% both sides, mostly West
      zipArea("99802", 1.7, 2.2), // across East Town and the county alone: 6% or 4%
      { zip5: "99803", geom: geometryOf(square(0.7, 0.75, 1.2, 0.9).rings), file: "fixture" }, // as 99801, with Tiny District
    ]);
  });

  afterAll(async () => {
    await clear();
  });

  const unplaced = (zip: string) => geoRateAt("XZ", null, "2026-11-14", undefined, undefined, { zip });

  describe("a ZIP that rated outlines cross", () => {
    it("is refused with zipSameTotal off", async () => {
      PARAMS.zipSameTotal = false;
      try {
        await expect(unplaced("99801")).rejects.toThrow(/couldn't be placed/);
      } finally {
        PARAMS.zipSameTotal = true;
      }
    });

    it("gets the rate where every piece has the same total, the largest piece's parts first", async () => {
      PARAMS.zipSameTotal = true;
      try {
        const found = await unplaced("99801");
        expect(found.rate).toBeCloseTo(0.06, 9);
        expect(found.wholeZip).toBe("99801");
        expect(found.parts.map((p) => p.code)).toContain("01:00001");
        expect(found.alternatives).toHaveLength(1);
        expect(found.alternatives[0].parts.map((p) => p.code)).toContain("sd:D");
      } finally {
        PARAMS.zipSameTotal = true;
      }
    });

    it("is refused where the pieces' totals differ, or breakdowns must agree", async () => {
      PARAMS.zipSameTotal = true;
      try {
        await expect(unplaced("99802")).rejects.toThrow(/couldn't be placed/);
        // Tiny District's piece is under the sliver size, but it is a small
        // outline, not a gap between neighbours: kept, and 7% there refuses.
        await expect(unplaced("99803")).rejects.toThrow(/couldn't be placed/);
        PARAMS.breakdownMustAgree = true;
        await expect(unplaced("99801")).rejects.toThrow(/couldn't be placed/);
      } finally {
        PARAMS.breakdownMustAgree = false;
      }
    });
  });
});
