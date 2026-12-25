/**
 * States whose official address lookup runs on the same rate service
 * (Colorado's salestaxlookup.colorado.gov, Alaska's Remote Seller Sales Tax
 * Commission map): it gives every jurisdiction's dated rate and its
 * outline, keyed by its own place ids, and the state, county or borough,
 * city and every district an address falls in are added.
 *
 * The service is shared across states and numbers new districts anywhere,
 * so a state's jurisdictions are found by asking which hold points across
 * it: a coarse grid over the state, and a few points inside each Census
 * place, where small districts sit, on top of the ids already loaded. The
 * service answers about one point a second, so four batches run at once.
 *
 * Rates are read as of each half-year since 2024, today, and the next
 * January 1 or July 1, when most changes start: the service publishes them
 * weeks ahead, and ends the old rate the day before, so without them a city
 * would lose its rate on that day. Coverage starts 2024-01-01. Outlines are
 * read on the same days, and the day one
 * changed between two of them is found by halving the span, so each
 * outline is loaded with the days it was in force.
 *
 * Each jurisdiction keeps the service's name, placeId and placeTypeId.
 */
import { latestTigerFiles } from "../downloads.js";
import { contains, readTigerZip } from "../tiger.js";
import { STATE_FIPS } from "../../coverage.js";
import { and, eq } from "drizzle-orm";
import { db } from "../../db/client.js";
import { taxRates } from "../../db/schema.js";
import { ringsOf, bboxOf, shiftDay } from "./sources.js";
import { archiveResponse } from "../archive.js";
import { createHash } from "node:crypto";
import placeOwnership from "../ttr-place-ownership.json" with { type: "json" };
import datedCorrections from "../ttr-rate-overrides.json" with { type: "json" };
import { applyDatedRateCorrections } from "../rate-overrides.js";
import type { GeoRateRow, GeoState, GeoStateData, JurisdictionRow } from "./index.js";

const FIRST = "2024-01-01";
/** The service's place ids are plain numbers, which could equal a Census
 *  FIPS code; prefixed, they can't be mistaken for one. */
const CODE_PREFIX = "ttr";
/** Degrees from a state's bounding box within which a point may find a
 *  neighbouring state's districts. */
const BORDER = 0.1;

interface Service {
  state: string;
  /** The state's name as the service writes its state-wide rate. */
  name: string;
  host: string;
  /** Ids known to be the state's, found even where the grids miss. */
  knownIds: number[];
  bounds: { west: number; east: number; south: number; north: number };
  /** The state-wide grid's spacing, in degrees. */
  step: number;
  /** Points a side, at most, of the grid inside each Census place. */
  townGrid: number;
}
const KINDS: Record<string, "county" | "place" | "district"> = { "3": "county", "4": "place", "5": "district" };
const TYPES: Record<string, string> = { "2": "45", "3": "00", "4": "01", "5": "d" };

/** Counties and municipalities belong to one state; districts can cross a
 *  state line. Only observations that always name another state establish
 *  that a local jurisdiction is foreign. An omitted state is inconclusive. */
export function recordPlaceStates(foreign: Map<number, boolean>, ids: number[], states: string[], ownState: string) {
  const foreignObservation = states.length > 0 && !states.includes(ownState);
  for (const id of ids) foreign.set(id, (foreign.get(id) ?? true) && foreignObservation);
}

/** A service place can be observed alongside a neighbouring state's name
 *  even when the legal jurisdiction is exclusively elsewhere. Only use an
 *  independently researched owner when all three publisher identifiers still
 *  match. Cross-border jurisdictions can have several owners. */
type PlaceOwnership = Pick<(typeof placeOwnership)[number], "placeId" | "placeTypeId" | "name" | "states">;
export function sourceOwnerIsForeign(state: string, placeId: string, placeTypeId: string, name: string | undefined,
    owners: readonly PlaceOwnership[] = placeOwnership): boolean {
  return owners.some(owner => owner.placeId === placeId && owner.placeTypeId === placeTypeId
    && owner.name === name && !owner.states.includes(state));
}

/** Colorado: 2.9% state, county, city (state-collected or home rule, which
 *  taxes its own base) and districts such as RTD and the cultural
 *  facilities district. Its first 555 place ids are its own. */
export const colorado = ttrState({
  state: "CO",
  name: "Colorado",
  host: "https://salestaxlookup.colorado.gov",
  knownIds: Array.from({ length: 555 }, (_, i) => i + 1),
  bounds: { west: -109.06, east: -102.04, south: 36.99, north: 41.01 },
  step: 0.2,
  townGrid: 3,
});

/** Alaska: no state tax; boroughs and cities, some with seasonal rates the
 *  service dates. Only the Commission's member jurisdictions are in it. */
export const alaska = ttrState({
  state: "AK",
  name: "Alaska",
  host: "https://alaska.atr.avalara.com",
  knownIds: [],
  bounds: { west: -179.2, east: -129.9, south: 51.2, north: 71.4 },
  step: 0.5,
  townGrid: 3,
});

function ttrState(service: Service): GeoState {
  return {
    state: service.state,
    fetch: (dir) => fetchState(service, dir),
  };
}

/** Only Alaska has a documented zero rate when the service omits its state row. */
export function ensureStateRate(state: string, rates: GeoRateRow[], today: string) {
  const statewide = rates.filter((r) => r.type === "45");
  if (!statewide.length && state === "AK") {
    rates.push({ type: "45", code: state, rate: 0, startsOn: FIRST, endsOn: "9999-12-31" });
    return;
  }
  if (!statewide.some((r) => r.startsOn <= today && today <= r.endsOn) ||
      statewide.some((r) => !Number.isFinite(r.rate) || (state === "CO" && r.rate <= 0)))
    throw new Error(`${state} rate service returned no valid statewide rate for ${today}`);
}

/** The first January 1 or July 1 after a day. */
export function nextHalfYear(day: string): string {
  const year = Number(day.slice(0, 4));
  return day < `${year}-07-01` ? `${year}-07-01` : `${year + 1}-01-01`;
}

async function fetchState(service: Service, dir?: string): Promise<GeoStateData> {
    const post = (path: string, body: unknown) => request(service.host, path, body);
    const today = new Date().toISOString().slice(0, 10);
    const stored = await db
      .selectDistinct({ code: taxRates.code })
      .from(taxRates)
      .where(and(eq(taxRates.state, service.state), eq(taxRates.class, "general")));
    const ahead = nextHalfYear(today);
    // Found as of the coming half-year, so a district that starts then is too;
    // one that ends before it is already among the stored ids.
    const discovered = await discoverIds(service, ahead, dir);
    const placeIds = [
      ...new Set([
        ...service.knownIds,
        ...stored.map((r) => Number(r.code.replace(CODE_PREFIX, ""))).filter(Number.isInteger),
        ...discovered.ids,
      ]),
    ];
    const dates = [today, ahead];
    for (let d = new Date(`${FIRST}T00:00:00Z`); d.toISOString().slice(0, 10) < today; d.setUTCMonth(d.getUTCMonth() + 6))
      dates.push(d.toISOString().slice(0, 10));

    const found = new Map<string, GeoRateRow>();
    const kindOf = new Map<string, string>();
    const nameOf = new Map<string, string>();
    const read = async (date: string) => {
      const body = (await post("rates.byPlace", { placeIds, date, taxTypeFilter: 2, taxTypeIds: [1] })) as {
        places: Record<string, { rates: Array<{ placeId: string; name: string; placeTypeId: string; value: number; effDate: string; endDate: string }> }>;
      };
      for (const { rates } of Object.values(body.places))
        for (const r of rates) {
          const type = TYPES[r.placeTypeId];
          if (!type) continue;
          // Points near a border find the neighbouring member state too; its
          // state-wide rate is not this state's.
          if (type === "45" && r.name !== service.name) continue;
          kindOf.set(r.placeId, r.placeTypeId);
          nameOf.set(r.placeId, r.name);
          found.set(`${r.placeId}|${r.effDate}|${r.value}`, {
            type,
            code: type === "45" ? r.placeId : `${CODE_PREFIX}${r.placeId}`,
            rate: r.value,
            startsOn: type === "45" && r.effDate < FIRST ? FIRST : r.effDate,
            endsOn: r.endDate,
          });
        }
    };
    for (const date of dates) await read(date);
    // A rate that held only between two of those days (Skagway's 3% for
    // March 2024, between joining and its summer rate) is found by reading
    // the day after each one ends, until no gap is left.
    const asked = new Set(dates);
    for (let round = 0; round < 4; round++) {
      const gaps = new Set<string>();
      for (const r of found.values()) {
        const next = shiftDay(r.endsOn, 1);
        if (next > ahead || next < FIRST || asked.has(next)) continue;
        const id = r.code;
        if (![...found.values()].some((o) => o.code === id && o.startsOn === next)) gaps.add(next);
      }
      if (!gaps.size) break;
      for (const date of gaps) {
        asked.add(date);
        await read(date);
      }
    }
    // The state's own rate starts coverage on the first day read.
    const rates = [...found.values()].map((r) =>
      r.type === "45" ? { ...r, startsOn: r.startsOn < FIRST ? FIRST : r.startsOn } : r,
    );

    ensureStateRate(service.state, rates, today);
    const shapes: GeoStateData["shapes"] = [];
    const ids = [...kindOf].filter(([, t]) => KINDS[t]).map(([id]) => Number(id));
    // Each outline as the service draws it on a day, kept by a hash of its
    // GeoJSON (null where it draws none).
    const drawnOn = new Map<string, Map<string, string | null>>();
    const geojsonOf = new Map<string, string>();
    // An outline the service can't draw fails its batch; it is split until
    // that one is found and left out (the map then refuses its addresses).
    const outlines = async (batch: number[], date: string): Promise<void> => {
      let body: { shapes: Record<string, string | null> };
      try {
        body = (await post("places.shapes.map", { placeIds: batch, date })) as typeof body;
      } catch (error) {
        if (!/answered 500/.test((error as Error).message)) throw error;
        if (batch.length === 1) {
          if (date === today) console.warn(`${service.state}: no outline for place ${batch[0]}`);
          return void drawnOn.set(String(batch[0]), (drawnOn.get(String(batch[0])) ?? new Map()).set(date, null));
        }
        await outlines(batch.slice(0, Math.ceil(batch.length / 2)), date);
        await outlines(batch.slice(Math.ceil(batch.length / 2)), date);
        return;
      }
      for (const id of batch.map(String)) {
        const geojson = body.shapes[id] ?? null;
        const hash = geojson && createHash("sha256").update(geojson).digest("hex");
        if (hash) geojsonOf.set(hash, geojson);
        drawnOn.set(id, (drawnOn.get(id) ?? new Map()).set(date, hash));
      }
    };
    const readOutlines = async (which: number[], date: string) => {
      for (let i = 0; i < which.length; i += 15) await outlines(which.slice(i, i + 15), date);
    };
    // The service dates its outlines: each is read on every day the rates
    // were first read, and where one differs between two of those days, the
    // day it changed is found by halving the span (a Lochbuie annexation
    // between 2024-07-01 and 2025-01-01).
    const snapshots = [...new Set(dates)].sort();
    for (const date of snapshots) await readOutlines(ids, date);
    const hashOn = (id: number, date: string) => drawnOn.get(String(id))?.get(date) ?? null;
    const bisect = async (changed: number[], from: string, to: string): Promise<void> => {
      if (!changed.length || shiftDay(from, 1) === to) return;
      const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
      const middle = shiftDay(from, Math.floor(days / 2));
      await readOutlines(changed, middle);
      await bisect(changed.filter((id) => hashOn(id, from) !== hashOn(id, middle)), from, middle);
      await bisect(changed.filter((id) => hashOn(id, middle) !== hashOn(id, to)), middle, to);
    };
    for (let i = 1; i < snapshots.length; i++)
      await bisect(ids.filter((id) => hashOn(id, snapshots[i - 1]) !== hashOn(id, snapshots[i])), snapshots[i - 1], snapshots[i]);
    // Each run of days with one drawing is one dated outline; the first
    // stands for every day before the first read as well.
    for (const id of ids.map(String)) {
      const days = [...(drawnOn.get(id) ?? new Map<string, string | null>())].sort(([a], [b]) => a.localeCompare(b));
      for (let i = 0; i < days.length; i++) {
        const [start, hash] = days[i];
        if (i > 0 && days[i - 1][1] === hash) continue;
        let next = i + 1;
        while (next < days.length && days[next][1] === hash) next++;
        if (!hash) continue;
        const rings = ringsOf(JSON.parse(geojsonOf.get(hash)!));
        if (!rings.length) continue;
        shapes.push({
          kind: KINDS[kindOf.get(id)!], fips: `${CODE_PREFIX}${id}`, name: nameOf.get(id) ?? id, rings, bbox: bboxOf(rings),
          ...(i > 0 ? { startsOn: start } : {}),
          ...(next < days.length ? { endsOn: shiftDay(days[next][0], -1) } : {}),
        });
      }
    }
    // A district the service rates but can't draw would otherwise be left
    // out without a word (Upper Pine River Fire Protection District, 1% in
    // and around Bayfield from July 2026). Each county and city it was found
    // with marks it as maybe there, so an address in them is refused with
    // both rates rather than given the lower one.
    const outside = new Set([...discovered.foreign].filter(([id, onlyForeign]) =>
      onlyForeign && ["3", "4"].includes(kindOf.get(String(id)) ?? ""),
    ).map(([id]) => `${CODE_PREFIX}${id}`));
    for (const [id, kind] of kindOf)
      if (sourceOwnerIsForeign(service.state, id, kind, nameOf.get(id))) outside.add(`${CODE_PREFIX}${id}`);
    const localShapes = shapes.filter((shape) => !outside.has(shape.fips));
    const researched = datedCorrections.filter(c => c.state === service.state
      && kindOf.get(c.placeId) === c.placeTypeId && nameOf.get(c.placeId) === c.name);
    const localRates = applyDatedRateCorrections(rates.filter(rate => !outside.has(rate.code)), researched);
    const drawn = new Set(localShapes.map((s) => s.fips));
    for (const [id, kind] of kindOf) {
      if (kind !== "5" || drawn.has(`${CODE_PREFIX}${id}`)) continue;
      for (const near of discovered.near.get(Number(id)) ?? []) {
        if (!drawn.has(`${CODE_PREFIX}${near}`) || !["3", "4"].includes(kindOf.get(String(near)) ?? "")) continue;
        for (const r of [...localRates])
          if (r.code === `${CODE_PREFIX}${id}` && r.rate > 0)
            localRates.push({ ...r, type: "maybe", code: `${CODE_PREFIX}${near}` });
      }
    }
    // A "maybe" row is a refusal, not the place it's keyed by.
    const jurisdictions = new Map<string, JurisdictionRow>();
    for (const r of localRates) {
      if (r.type === "maybe") continue;
      const id = r.code.replace(CODE_PREFIX, "");
      if (!kindOf.has(id)) continue;
      jurisdictions.set(`${r.type}:${r.code}`, {
        type: r.type,
        code: r.code,
        name: nameOf.get(id) ?? null,
        ids: { placeId: id, placeTypeId: kindOf.get(id)! },
      });
    }
    return {
      rates: localRates,
      jurisdictions: [...jurisdictions.values()],
      shapes: localShapes,
      files: {
        rates: `${service.state} rate service ${new URL(service.host).host} ${FIRST} to ${today}`,
        boundaries: `${service.state} rate service outlines ${today}`,
      },
    };
}

/** Every place id holding a point of the state's grid or its towns' grids. */
async function discoverIds(service: Service, snapshot: string, dir?: string) {
  const { bounds, state, host } = service;
  const points: Array<[number, number]> = [];
  const grid = (west: number, south: number, east: number, north: number, step: number) => {
    for (let lat = south; lat <= north; lat += step)
      for (let lng = west; lng <= east; lng += step) points.push([lat, lng]);
  };
  const fips = STATE_FIPS[state];
  const files = await latestTigerFiles([fips], dir);
  // The state-wide grid keeps only points on land in the state.
  const [countyFile] = files.filter((f) => f.kind === "county");
  const counties = readTigerZip(await countyFile.bytes(), "county", new Set([fips]));
  grid(bounds.west, bounds.south, bounds.east, bounds.north, service.step);
  const onLand = points.filter(([lat, lng]) =>
    counties.some((c) => lng >= c.bbox[0] && lng <= c.bbox[2] && lat >= c.bbox[1] && lat <= c.bbox[3] && contains(c, { lon: lng, lat })),
  );
  points.length = 0;
  points.push(...onLand);
  const [places] = files.filter((f) => f.kind === "place");
  for (const p of readTigerZip(await places.bytes(), "place", new Set([fips]))) {
    const [w, s, e, n] = p.bbox;
    grid(w, s, e, n, Math.max(0.02, (e - w) / service.townGrid, (n - s) / service.townGrid));
    points.push([(s + n) / 2, (w + e) / 2]);
  }
  // A point outside every state fails its whole batch, so a failing batch
  // is split until the point is found and dropped.
  const ids = new Set<number>();
  const foreign = new Map<number, boolean>();
  // The places each one was found with, for a district with no outline.
  const near = new Map<number, Set<number>>();
  const ask = async (batch: Array<[number, number]>): Promise<void> => {
    let body: { places: Array<{ pinpoint?: { lat: number; lng: number }; results?: Array<{ placeId: string; name: string; type: string }> }> };
    try {
      body = (await request(host, "places.pinpoints", {
        queries: batch.map(([lat, lng]) => `${lat}, ${lng}`),
        pinpoints: batch.map(([lat, lng]) => ({ lat, lng, valid: true })),
        snapshot,
      })) as typeof body;
    } catch (error) {
      // The service fails a whole batch on a point outside every state with a
      // server error, and times out on a batch too slow for it; both are
      // split. Anything else is a real failure.
      const message = (error as Error).message;
      if (!/answered 50[04]/.test(message)) throw error;
      if (batch.length === 1) {
        if (/answered 504/.test(message)) throw error;
        return;
      }
      const half = Math.ceil(batch.length / 2);
      await ask(batch.slice(0, half));
      await ask(batch.slice(half));
      return;
    }
    for (const place of body.places) {
      const found = (place.results ?? []).map((r) => Number(r.placeId));
      // Only a point in this state alone, and away from its border, says
      // which of its places a district lies in; near a border the service
      // finds the neighbour's districts too (New Mexico's remainder of San
      // Juan County along Colorado's southern line).
      const states = (place.results ?? []).filter((r) => r.type === "State").map((r) => r.name);
      recordPlaceStates(foreign, found, states, service.name);
      const at = place.pinpoint;
      const inland =
        !at ||
        (at.lat - bounds.south > BORDER && bounds.north - at.lat > BORDER && at.lng - bounds.west > BORDER && bounds.east - at.lng > BORDER);
      const ours = states.length === 1 && states[0] === service.name && inland;
      for (const id of found) {
        ids.add(id);
        if (!ours) continue;
        const with_ = near.get(id) ?? new Set<number>();
        for (const other of found) if (other !== id) with_.add(other);
        near.set(id, with_);
      }
    }
  };
  const batches: Array<Array<[number, number]>> = [];
  for (let i = 0; i < points.length; i += 50) batches.push(points.slice(i, i + 50));
  const workers = Array.from({ length: 4 }, async () => {
    for (let batch = batches.shift(); batch; batch = batches.shift()) await ask(batch);
  });
  await Promise.all(workers);
  return { ids, near, foreign };
}

/** One call to the service, tried three times when its gateway times out
 *  under load. */
async function request(host: string, path: string, body: unknown): Promise<unknown> {
  const json = JSON.stringify(body);
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(`${host}/api/v1/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: host, Referer: `${host}/` },
      body: json,
      signal: AbortSignal.timeout(180_000),
    }).catch((error: Error) => error);
    if (!(response instanceof Error) && response.ok) {
      const text = await response.text();
      await archiveResponse({ url: `${host}/api/v1/${path}`, method: "POST", body: json }, text, `${path}.json`);
      return JSON.parse(text);
    }
    const status = response instanceof Error ? response.message : response.status;
    // Only a gateway that timed out or dropped the call is worth asking again.
    const transient = response instanceof Error || [502, 503, 504].includes(response.status);
    if (attempt === 3 || !transient) throw new Error(`${host} ${path} answered ${status}`);
    await new Promise((resolve) => setTimeout(resolve, attempt * 5_000));
  }
}
