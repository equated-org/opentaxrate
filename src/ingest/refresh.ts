/**
 * Brings OpenTaxRate's data up to date, state by state:
 *   1. each Streamlined member's newest rate and boundary files;
 *   2. Missouri's rate and address-range files, in the same layout;
 *   3. each map-read state's rate table and its own outlines, then the
 *      class rates (class-rates.ts) read from the same files, and Utah's
 *      from its rate chart;
 *   4. the streets in each ZIP of the map-read states, from TIGER address
 *      features;
 *   5. the Census Bureau's newest county, city and town outlines for all of
 *      them;
 *   6. the Census Bureau's ZIP areas reaching into the map-read states;
 *   7. the supplemental tax-area polygons (supplemental.ts), then verifies
 *      them against the dated rate files (verify-polygons.ts).
 * A file already loaded is skipped unless `force`; a map-read state is
 * fetched again every run, since its sources don't name versions alike.
 */
import { and, eq, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { salesTaxDataReleases, geoAreas, rateArea, zipAreas, zipStreetNames } from "../db/schema.js";
import { latestSstFiles, latestTigerAddressFiles, latestTigerFiles, sstFileLines, ZIP_AREA_FILE, zipAreaFile } from "./downloads.js";
import { loadZipAreas, statesWithoutZipAreas } from "./zip-areas.js";
import { loadStreetNames } from "./street-names.js";
import { GEO_STATES } from "./states/index.js";
import { refreshClassRates } from "./class-rates.js";
import { loadGeoState, loadSstState, loadTigerShapes } from "./load.js";
import { loadRoadRanges } from "./road-range-corrections.js";
import { pointRangeEdition } from "./point-range-overrides.js";
import { fetchRangePolygons, loadRangePolygons } from "./range-polygons.js";
import { RANGE_POLYGON_SOURCES, type RangePolygonState } from "../range-polygon-sources.js";
import { missouriFiles } from "./missouri.js";
import { RANGE_FIPS, STATE_FIPS } from "../coverage.js";
import { refreshSupplemental } from "./supplemental.js";
import { indexVerifiedPolygons } from "./verify-polygons.js";

export interface RefreshOptions {
  /** Two-letter codes; every state when empty. */
  states?: string[];
  /** A folder of already-downloaded files to read before the web. */
  dir?: string;
  force?: boolean;
  log?: (line: string) => void;
}

export async function refreshAddressRates({ states = [], dir, force = false, log = console.log }: RefreshOptions = {}) {
  const wanted = (state: string) => !states.length || states.includes(state);
  const seconds = (started: number) => `${Math.round((Date.now() - started) / 1000)}s`;
  const ranges = (counts: { rates: number; jurisdictions: number; areas: number; streets: number; zips: number }) =>
    `${counts.rates} rates, ${counts.jurisdictions ? `${counts.jurisdictions} jurisdictions, ` : ""}${counts.areas} areas, ${counts.streets} street ranges, ${counts.zips} ZIP ranges`;

  const files = await latestSstFiles(dir);
  const loaded = new Map(
    (await db.select().from(salesTaxDataReleases)).map((r) => [`${r.state}:${r.kind}`, r.file]),
  );
  for (const state of [...new Set(files.map((f) => f.state))].sort()) {
    if (!wanted(state)) continue;
    const rates = files.find((f) => f.state === state && f.kind === "rates");
    const boundaries = files.find((f) => f.state === state && f.kind === "boundaries");
    if (!rates || !boundaries) {
      log(`${state}: missing its ${rates ? "boundary" : "rate"} file`);
      continue;
    }
    const roads = await loadRoadRanges(state, dir);
    const points = pointRangeEdition(state);
    const boundaryName = [boundaries.name, roads?.source, points?.name].filter(Boolean).join(" + ");
    if (!force && loaded.get(`${state}:rates`) === rates.name && loaded.get(`${state}:boundaries`) === boundaryName) {
      log(`${state}: ${rates.name} + ${boundaryName} already loaded`);
      continue;
    }
    const started = Date.now();
    const counts = await loadSstState({
      state,
      rates: { name: rates.name, lines: sstFileLines(rates) },
      boundaries: { name: boundaryName, lines: sstFileLines(boundaries) },
      roadRanges: roads?.ranges,
      pointRanges: points,
    });
    log(`${state}: ${rates.name} + ${boundaryName} → ${ranges(counts)} in ${seconds(started)}`);
  }

  if (wanted("MO")) {
    const started = Date.now();
    const mo = await missouriFiles(dir);
    log(`MO: ${mo.rates.name} + ${mo.boundaries.name} → ${ranges(await loadSstState(mo))} in ${seconds(started)}`);
  }

  for (const geo of GEO_STATES) {
    if (!wanted(geo.state)) continue;
    const started = Date.now();
    const data = await geo.fetch(dir);
    const counts = await loadGeoState(geo.state, data, geo.rateKind);
    const from = [data.files.rates, data.files.boundaries].filter(Boolean).join(" + ");
    log(`${geo.state}: ${from} → ${counts.rates} rates, ${counts.jurisdictions} jurisdictions, ${counts.shapes} outlines in ${seconds(started)}`);
  }

  // Rates for classes of sale, beside the general rates just loaded.
  await refreshClassRates({ states, dir, log });

  // Range states keep their dated rates and address ranges. Extra tax
  // polygons can resolve a ZIP split that Census county/city outlines cannot.
  for (const state of Object.keys(RANGE_POLYGON_SOURCES) as RangePolygonState[]) {
    if (!wanted(state)) continue;
    const source = RANGE_POLYGON_SOURCES[state];
    const existing = await db.select({ file: geoAreas.source }).from(geoAreas)
      .where(and(
        rateArea,
        eq(geoAreas.state, state),
        eq(geoAreas.source, source.file),
      )).limit(1);
    if (!force && existing.length) {
      log(`${state}: ${source.file} already loaded`);
      continue;
    }
    const started = Date.now();
    const count = await loadRangePolygons(state, await fetchRangePolygons(state, dir));
    log(`${state}: ${source.file} → ${count} tax outlines in ${seconds(started)}`);
    if (state === "MO") log("MO: MSDIS polygon updates discontinued; archived boundaries, current rates from DOR workbooks");
  }

  // The streets in each ZIP of the map-read states, for telling a typo from
  // another street; a TIGER year already loaded, with its directions, is
  // kept.
  const namesLoaded = new Set(
    (await db.selectDistinct({ state: zipStreetNames.state, file: zipStreetNames.file }).from(zipStreetNames)
      .where(sql`cardinality(${zipStreetNames.directions}) > 0`)).map(
      (r) => `${r.state}:${r.file}`,
    ),
  );
  for (const geo of GEO_STATES) {
    if (!wanted(geo.state)) continue;
    const year = (await latestTigerAddressFiles(STATE_FIPS[geo.state], dir)).year;
    if (!force && namesLoaded.has(`${geo.state}:tl_${year}_${STATE_FIPS[geo.state]}_addrfeat`)) {
      log(`${geo.state}: TIGER ${year} street names already loaded`);
      continue;
    }
    const started = Date.now();
    await loadStreetNames(geo.state, dir, (line) => log(`${line} in ${seconds(started)}`));
  }

  const shapeStates = [...Object.keys(RANGE_FIPS), ...GEO_STATES.map((g) => g.state)].filter(wanted);
  const loadedShapes = new Set(
    (await db.selectDistinct({ state: geoAreas.state, file: geoAreas.source }).from(geoAreas).where(rateArea)).map(
      (r) => `${r.state}:${r.file}`,
    ),
  );
  for (const file of await latestTigerFiles(shapeStates.map((s) => STATE_FIPS[s]), dir)) {
    const forStates =
      file.kind === "county" ? shapeStates : shapeStates.filter((s) => file.name.includes(`_${STATE_FIPS[s]}_`));
    if (!force && forStates.every((s) => loadedShapes.has(`${s}:${file.name}`))) {
      log(`${file.name} already loaded`);
      continue;
    }
    const count = await loadTigerShapes({ kind: file.kind, name: file.name, bytes: await file.bytes() }, forStates);
    log(`${file.name}: ${count} outlines`);
  }

  // Kept for every map-read state at once, whichever were asked for: one
  // national file, and an area can reach into two states. Which areas are
  // kept depends on the counties loaded, so not until all of them are.
  const geoStates = GEO_STATES.map((g) => g.state);
  const counties = new Set(
    (await db.selectDistinct({ state: geoAreas.state }).from(geoAreas).where(and(rateArea, eq(geoAreas.kind, "county")))).map((r) => r.state),
  );
  const missing = geoStates.filter((s) => !counties.has(s));
  const [zipLoaded] = await db.select({ file: zipAreas.file }).from(zipAreas).limit(1);
  if (missing.length) log(`${ZIP_AREA_FILE}: waits for county outlines in ${missing.join(", ")}`);
  else if (!force && zipLoaded?.file === ZIP_AREA_FILE && !(await statesWithoutZipAreas(geoStates)).length)
    log(`${ZIP_AREA_FILE} already loaded`);
  else {
    const started = Date.now();
    const kept = await loadZipAreas({ name: ZIP_AREA_FILE, bytes: await zipAreaFile(dir) }, geoStates);
    log(`${ZIP_AREA_FILE}: ${kept} ZIP areas in map-read states in ${seconds(started)}`);
  }

  // Acquisition evidence is versioned separately from approved lookup data.
  // Transaction rules are deliberately excluded: the partial research
  // inventory is not nationwide calculation support.
  await refreshSupplemental({ states, dir, log });
  await indexVerifiedPolygons({ states, log });
}
