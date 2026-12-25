/**
 * The general sales tax rate at a US street address on a date, from the
 * states' own published data, loaded into Postgres. Covers:
 *   - states with one rate everywhere, or no sales tax (statewide.ts);
 *   - the 24 Streamlined Sales Tax member states, and Missouri, from their
 *     published rate and address-range files (ingest/sst-files.ts,
 *     ingest/missouri.ts, loaded by ingest/load.ts, read by ranges.ts), with
 *     Census county and city outlines (ingest/tiger.ts) to settle a ZIP the
 *     files split;
 *   - states whose local taxes follow county, city and district lines, from
 *     each state's own rate table (ingest/states) and the address's place
 *     on the map (map.ts, geocoding);
 *   - California, from verified dated CDTFA tax-area polygons, with
 *     the official live lookup as a fallback (the current quarter only).
 * Canada's provinces and territories answer like a statewide state, from
 * their dated GST/HST and provincial rates (canada.ts). Any other state is
 * refused as unsupported. An address the data can't place
 * in one rate is refused with the rates it could be; it never gets a guess,
 * and missing data is never read as no tax.
 *
 * This is the rate on a general sale, each part with the ids the state's
 * own data gives it (names.ts), and where the state's return goes
 * (reporting.ts). Whether
 * an item is taxable and which address a sale is sourced to are the
 * caller's.
 */
import { RateError } from "../errors.js";
import { statewideRate, STATEWIDE_STATES } from "./statewide.js";
import { MAP_STATES, RANGE_FIPS } from "../coverage.js";
import { sstRateAt } from "./ranges.js";
import { generalOnly, type Breakdown, type RatePart, type RatesByType, type Trace } from "./types.js";
import { marginOf, type LocatedPoint, type Locate } from "../geocoding/types.js";
import { PARAMS } from "../params.js";
import type { StandardAddress } from "../standardize/index.js";
import type { StreetPicker } from "./streets/jev.js";
import { districtNamed, geoRateAt } from "./map.js";
import { californiaIndexedOn, californiaIndexedRate, californiaLocationIds, californiaSalesTaxService } from "./california.js";
import { marginProbes, stateLookup, stateLookupAt } from "./state-lookups.js";
import { and, desc, eq, gte, lte } from "drizzle-orm";
import { db } from "../db/client.js";
import { taxRates } from "../db/schema.js";
import { describeParts } from "./names.js";
import { reportingFor, type Reporting } from "./reporting.js";
import { quarterOf, todayIn } from "../today.js";
import { isProvince, postalCode, provinceParts, PROVINCES } from "./canada.js";

export type { LocatedPoint, RatePart, RatesByType, Reporting, Trace };
export { emptyTrace } from "./types.js";
export { STATEWIDE_STATES };

export interface AddressRateQuery {
  /** Two-letter state code. */
  state: string;
  street: string;
  city: string;
  /** Five digits, or ZIP+4. */
  zip?: string | null;
  /** Places the address on a map, for a ZIP the state's files split. Asked
   *  again only to refine a point near a deciding boundary. */
  locate?: Locate;
  /** The address in the Postal Service's form with its ZIP+4, for a range
   *  state's address its typed street doesn't place. Asked at most once. */
  standardize?: () => Promise<StandardAddress | null>;
  /** Reads a street a range state's file doesn't know as one of the ZIP's
   *  when spelling can't: Jev by default, null for spelling only. */
  pickStreet?: StreetPicker | null;
  /** Collects how the address was placed (geocoder points, the outlines
   *  tested, the deciding street range), for display. Never changes the
   *  answer. */
  trace?: Trace;
}

export interface AddressRate {
  state: string;
  /** Combined rate as a decimal: 0.0725 is 7.25%. */
  rate: number;
  stateRate: number;
  localRate: number;
  /** The combined rate for each kind of sale the state's files rate apart
   *  (general from in or out of state, food and drugs from in or out of
   *  state); only `general` outside the Streamlined states. */
  byType: RatesByType;
  parts: RatePart[];
  /** How precisely the address was placed: one rate for the whole state, a
   *  street range, a ZIP+4 range, a ZIP whose ranges all share one rate, or
   *  the county and city outlines its map point falls in. */
  match: "statewide" | "street" | "zip4" | "zip5" | "map" | "zip_area" | "authority";
  /** OpenTaxRate's own key for the combination of taxes (FIPS codes, or
   *  California's tax area code); not a filing code. */
  locationCode: string | null;
  /** Whether `parts` name the jurisdictions the tax is paid to. The rate is
   *  settled either way; "uncertain" where the address could be in another
   *  combination of jurisdictions with the same total (each in
   *  `alternatives`), or the rate came from a state's lookup that doesn't
   *  name them. */
  jurisdictions: "settled" | "uncertain";
  /** The other combinations, each with the same total; empty when settled. */
  alternatives: Breakdown[];
  /** The state's own ids for the whole location, keyed by its data's column
   *  names: Washington's {"Composite SER Code": "01726"} and its DOR
   *  "Location Code" "1726" (washingtonLocationIds),
   *  Missouri's {"Jurisdiction Code": …}, California's tax area codes
   *  (californiaLocationIds). {} where the data gives none, or
   *  when the address could be in areas whose ids differ. */
  locationIds: Record<string, string>;
  /** The address's ZIP+4 ("98109-4607") where the state's address files
   *  give it: the matched street range's, or the ZIP+4 range's that
   *  answered. Null otherwise, and outside the Streamlined states. */
  zip4: string | null;
  /** Where the rate came from, for a tax line's note. */
  source: string;
  /** Who the state return goes to, the return, and filing outside it
   *  (reporting.ts); null for a state with no entry. */
  reporting: Reporting | null;
}

const MATCH_NAMES = {
  street: "street match",
  zip4: "ZIP+4 match",
  zip5: "one rate across the ZIP",
  map: "map match",
};

export const ADDRESS_RATE_STATES = [...new Set([
  ...STATEWIDE_STATES,
  ...Object.keys(RANGE_FIPS),
  ...MAP_STATES,
  "CA",
  ...Object.keys(PROVINCES),
])].sort();

/** California's state rate, the part every address shares. */
const CA_STATE_RATE = 0.0725;

export const addressRates = {
  covers: (state: string) => ADDRESS_RATE_STATES.includes(state.toUpperCase()),
  /** How a state's addresses are placed: one rate statewide, by address
   *  ranges (where a ZIP helps), or on the map. */
  method: (state: string): "statewide" | "ranges" | "map" | "authority" | null => {
    const s = state.toUpperCase();
    if (s === "CA") return "authority";
    if (STATEWIDE_STATES.includes(s) || isProvince(s)) return "statewide";
    if (RANGE_FIPS[s]) return "ranges";
    return MAP_STATES.includes(s) ? "map" : null;
  },

  /** The rate at `query` on `date` (YYYY-MM-DD), its parts named and the
   *  codes its return files them under. Throws RateError: 422 for an
   *  address that needs confirming or an unsupported state, 502 when the
   *  state's files aren't loaded. */
  async at(query: AddressRateQuery, date: string): Promise<AddressRate> {
    const { locationIds, zip4, alternatives = [], ...found } = await rateAt(query, date);
    const parts = await describeParts(found.state, found.parts, date);
    const others = await Promise.all(alternatives.map(async (a) => ({ ...a, parts: await describeParts(found.state, a.parts, date) })));
    return {
      ...found,
      parts,
      jurisdictions: others.length || found.jurisdictions === "uncertain" ? "uncertain" : "settled",
      alternatives: others,
      locationIds: locationIds ?? {},
      zip4: zip4 ?? null,
      reporting: reportingFor(found.state),
    };
  },
};

/** An engine's answer, before its parts are described; only the range
 *  engine and California have location ids, and only the range engine a
 *  ZIP+4. */
type EngineRate = Omit<AddressRate, "reporting" | "locationIds" | "zip4" | "jurisdictions" | "alternatives"> & {
  locationIds?: Record<string, string>;
  zip4?: string;
  /** Set where the parts don't name the jurisdictions at all. */
  jurisdictions?: "uncertain";
  alternatives?: Breakdown[];
};

async function rateAt(query: AddressRateQuery, date: string): Promise<EngineRate> {
  const state = query.state.toUpperCase();
  if (isProvince(state)) {
    const parts = provinceParts(state, date, query.zip);
    const rate = Math.round(parts.reduce((sum, p) => sum + p.rate, 0) * 1e6) / 1e6;
    return { state, rate, stateRate: rate, localRate: 0, byType: generalOnly(rate), parts, match: "statewide",
      locationCode: state, source: `${parts.map((p) => p.name).join(" and ")} rates for ${PROVINCES[state].name} from the CRA and the province, on ${date}` };
  }
  if (query.zip && postalCode(query.zip))
    throw new RateError(`${query.zip} is a Canadian postal code, not a ZIP code in ${state}. Check the address.`, 422);
  const statewide = statewideRate(state, date, query.city);
  if (statewide && "refused" in statewide) throw new RateError(statewide.refused, 422);
  // A statewide state whose local taxes are read from the map (Montana's
  // resort areas): placed, its outlines decide; not placed, it takes the
  // statewide rate unless its city is named for one of those areas.
  const local = statewide && MAP_STATES.includes(state);
  const placed = local && query.locate ? await query.locate() : null;
  if (local) {
    const area = await districtNamed(state, query.city, date);
    if (area === "unloaded") throw new RateError(`This service hasn't loaded ${state}'s local tax areas.`, 502);
    // Named for an area with no outline, the map can't say whether the
    // address is in it; named for one with an outline, only the map can.
    if (area && (!area.outlined || !placed))
      throw new RateError(
        area.outlined
          ? `${query.city} charges its own local tax, and this address couldn't be placed on the map to tell whether it is inside it. Confirm the rate with ${query.city}.`
          : `${query.city} charges its own local tax and publishes no outline of where it applies. Confirm the rate with ${query.city}.`,
        422,
      );
  }
  if (statewide && !placed) {
    return {
      state,
      rate: statewide.rate,
      stateRate: statewide.rate,
      localRate: 0,
      byType: generalOnly(statewide.rate),
      parts: [{ kind: "state", code: state, rate: statewide.rate }],
      match: "statewide",
      locationCode: state,
      source: `${state} statewide rate from ${statewide.from}`,
    };
  }
  if (state === "CA") return california(query, date);
  // The state's own lookup (STATE_LOOKUPS names the states that may be
  // asked: each call goes to a live service the state runs). With
  // stateLookupAs "tiebreak" it answers only an address the loaded data
  // declines; "first" asks it before the loaded data. Missouri is always a
  // tiebreak: its loaded data answers most addresses with their parts.
  const lookup = stateLookup(state);
  const tiebreak = state === "MO" || PARAMS.stateLookupAs !== "first";
  const official = async (): Promise<EngineRate | null> => {
    // The lookup answers at the map point only when the rate is the same
    // across its uncertainty margin: it is read at the point and four edges
    // of its margin, so only a point sure enough that no town could hide
    // between them is asked.
    const ask = async (p: LocatedPoint) =>
      lookup && marginOf(p) <= PARAMS.lookupMaxMarginMetres ? stateLookupAt(lookup, p, date) : null;
    let point = lookup && query.locate ? await query.locate() : null;
    let looked = point ? await ask(point) : null;
    // Two rates across the margin, or too wide a margin, may only mean the
    // point is too vague: ask once for a sharper one, as the map does near a
    // line.
    if (lookup && point && looked === null && query.locate && PARAMS.lookupSharpen) {
      const sharper = await query.locate({ marginUnder: marginOf(point) });
      if (sharper && marginOf(sharper) < marginOf(point)) {
        point = sharper;
        looked = await ask(sharper);
      }
    }
    if (!(lookup && point && looked !== null)) return null;
    const stateRate = await loadedStateRate(state, date);
    const localRate = Math.round((looked - stateRate) * 1e6) / 1e6;
    return {
      state,
      rate: looked,
      stateRate,
      localRate,
      byType: generalOnly(looked),
      parts: [
        { kind: "state", code: state, rate: stateRate },
        ...(localRate ? [{ kind: "district" as const, code: `${state}:lookup`, rate: localRate }] : []),
      ],
      match: "authority",
      locationCode: null,
      // One local part for every local tax: the lookup names none.
      jurisdictions: "uncertain",
      source: `${lookup.name}, at the address's map point on ${date}${point.placedBy?.length ? `; placed by ${point.placedBy.join(", ")}` : ""}`,
    };
  };
  const loaded = async (): Promise<EngineRate> => {
    if (MAP_STATES.includes(state)) {
      const found = await geoRateAt(
        state,
        query.locate ?? null,
        date,
        query.street,
        query.trace,
        { zip: query.zip, city: query.city },
      );
      const stateRate = found.parts.find((p) => p.kind === "state")!.rate;
      return {
        state,
        rate: found.rate,
        stateRate,
        localRate: Math.round((found.rate - stateRate) * 1e6) / 1e6,
        byType: generalOnly(found.rate),
        parts: found.parts,
        match: found.wholeZip ? "zip_area" : "map",
        locationCode: found.locationCode,
        alternatives: found.alternatives,
        source: found.wholeZip
          ? `${state} rate table ${found.files.join(" + ")}, on ${date}: no geocoder placed the address, and every part of ZIP ${found.wholeZip}'s Census area has this rate`
          : `${state} rate table ${found.files.join(" + ")}, by the address's place on the map on ${date}${found.placedBy?.length ? `; placed by ${found.placedBy.join(", ")}` : ""}`,
      };
    }
    if (!RANGE_FIPS[state])
      throw new RateError(
        `OpenTaxRate has no address rates for ${state} yet.`,
        422,
        undefined,
        "UNSUPPORTED_STATE",
      );
    return rangeRate(query, state, date);
  };
  if (lookup && !tiebreak) {
    const found = await official();
    if (found) return found;
  }
  try {
    return await loaded();
  } catch (error) {
    // Declined, or the state's data not loaded: the state's own lookup may
    // settle it at the map point; if it can't either, the refusal stands.
    if (!lookup || !tiebreak || !(error instanceof RateError) || ![422, 502].includes(error.status)) throw error;
    const found = await official();
    if (found) return found;
    throw error;
  }
}

/** Washington's ids with DOR's four-digit location code added, the one its
 *  lookup and the Combined Excise Tax Return use: the Streamlined file pads
 *  it to five digits ("01726" is location code 1726). Unchanged without a
 *  five-digit Composite SER Code. */
export function washingtonLocationIds(ids: Record<string, string>): Record<string, string> {
  const loc = /^0(\d{4})$/.exec(ids["Composite SER Code"] ?? "")?.[1];
  return loc ? { ...ids, "Location Code": loc } : ids;
}

async function rangeRate(query: AddressRateQuery, state: string, date: string): Promise<EngineRate> {
  const found = await sstRateAt({ ...query, state }, date);
  const stateRate = found.parts.find((p) => p.kind === "state")!.rate;
  return {
    state,
    rate: found.rate,
    stateRate,
    localRate: Math.round((found.rate - stateRate) * 1e6) / 1e6,
    byType: found.byType,
    parts: found.parts,
    match: found.match,
    locationCode: found.locationCode,
    locationIds: state === "WA" ? washingtonLocationIds(found.locationIds) : found.locationIds,
    zip4: found.zip4,
    alternatives: found.alternatives,
    source: `${state === "MO" ? "Missouri DOR" : "Streamlined Sales Tax"} files ${found.files.join(" + ")}, ${MATCH_NAMES[found.match]} on ${date}${found.note ? `; ${found.note}` : ""}`,
  };
}

// CDTFA's address and point APIs accept no sale date and answer for today.
// California's rates and tax areas change only on the first day of a
// quarter, so today's answer holds for the quarter. Check both ends of the
// live lookup, in California time, in case it crosses into the next one.
function requireCaliforniaQuarter(date: string, at: Date) {
  if (quarterOf(date) !== quarterOf(todayIn("CA", at)))
    throw RateError.address(
      "DATE_UNAVAILABLE",
      `No verified California tax area settles this address on ${date}. CDTFA's live lookup only covers the current quarter.`,
    );
}

/** California uses a verified dated polygon first. Its official live
 *  fallback knows only the current quarter's rate. The lookup
 *  needs a ZIP; without one the address's map point is asked first, then
 *  the ZIP its standardized form gives. */
async function california(query: AddressRateQuery, date: string): Promise<EngineRate> {
  // With no tax area indexed for the date, the address isn't placed for
  // one; the official lookup below needs only the address.
  let point = query.locate && (await californiaIndexedOn(date)) ? await query.locate() : null;
  let local = point ? await californiaIndexedRate(point, date, query.trace) : null;
  if (local?.status === "near_edge" && point && query.locate) {
    point = (await query.locate({ marginUnder: marginOf(point) })) ?? point;
    local = await californiaIndexedRate(point, date, query.trace);
  }
  // Held, conflicting or still too near a line, the indexed areas can't
  // answer; nor can a smaller total. CDTFA's own lookup is asked instead.
  if (local?.status === "verified") {
    const districtRate = Math.round((local.rate - CA_STATE_RATE) * 1e6) / 1e6;
    return { state: "CA", rate: local.rate, stateRate: CA_STATE_RATE, localRate: districtRate,
      byType: generalOnly(local.rate), parts: [
        { kind: "state", code: "CA", rate: CA_STATE_RATE },
        { kind: "district", code: `tac:${local.code}`, rate: districtRate },
      ], match: "map", locationCode: local.code, locationIds: californiaLocationIds(local.code),
      source: `CDTFA indexed tax area ${local.code}, ${local.file}, on ${date}` };
  }

  requireCaliforniaQuarter(date, new Date());
  const byAddress = (zip: string) =>
    californiaSalesTaxService.lookup({ street: query.street, city: query.city, zip });
  // CDTFA's rate at the address's map point, and at the edges of that
  // point's margin past its 50 m buffer, taken only if every one is the same
  // single area; null when they aren't, or the address can't be placed.
  const atMapPoint = async () => {
    point ??= query.locate ? await query.locate() : null;
    if (!point) return null;
    const areas = await Promise.all(marginProbes(point, 50).map((p) => californiaSalesTaxService.atPoint(p.lon, p.lat)));
    const tacs = new Set(areas.flatMap((a) => (a && a.length === 1 ? [a[0].tac] : ["?"])));
    if (tacs.size !== 1 || tacs.has("?")) return null;
    return {
      rate: areas[0]![0].rate,
      locationCode: areas[0]![0].tac,
      locationCodeType: "ca_cdtfa_tax_area" as const,
      lookedUpAt: new Date().toISOString(),
      source: `the address's map point${point.placedBy?.length ? `, placed by ${point.placedBy.join(", ")}` : ""}`,
    };
  };
  const found = query.zip
    ? await byAddress(query.zip).catch(async (error) => {
        // CDTFA's own address match wasn't confident: ask at the map point.
        if (!(error instanceof RateError) || error.status !== 422) throw error;
        const placed = await atMapPoint();
        if (!placed) throw error;
        return placed;
      })
    : ((await atMapPoint()) ??
      (await (async () => {
        const standard = query.standardize ? await query.standardize() : null;
        if (!standard?.zip5)
          throw new RateError(
            "California's lookup needs the address's ZIP code, and this address couldn't be placed in one tax area without it. Add the ZIP.",
            422,
          );
        return byAddress(standard.zip5);
      })()));
  requireCaliforniaQuarter(date, new Date(found.lookedUpAt));
  return {
    state: "CA",
    rate: found.rate,
    stateRate: CA_STATE_RATE,
    localRate: Math.round((found.rate - CA_STATE_RATE) * 1e6) / 1e6,
    byType: generalOnly(found.rate),
    parts: [
      { kind: "state", code: "CA", rate: CA_STATE_RATE },
      { kind: "district", code: `tac:${found.locationCode}`, rate: Math.round((found.rate - CA_STATE_RATE) * 1e6) / 1e6 },
    ],
    match: "authority",
    locationCode: found.locationCode,
    locationIds: californiaLocationIds(found.locationCode),
    source: `CDTFA lookup for tax area ${found.locationCode} on ${date}`,
  };
}

/** The state's own rate on the date, from its loaded rate table (Alaska: 0). */
async function loadedStateRate(state: string, date: string): Promise<number> {
  const [row] = await db
    .select({ rate: taxRates.rate })
    .from(taxRates)
    .where(
      and(
        eq(taxRates.state, state), eq(taxRates.class, "general"),
        eq(taxRates.type, "45"),
        lte(taxRates.startsOn, date),
        gte(taxRates.endsOn, date),
      ),
    )
    .orderBy(desc(taxRates.startsOn))
    .limit(1);
  if (!row) throw new RateError(`This service hasn't loaded ${state}'s state rate.`, 502);
  return Number(row.rate);
}
