/**
 * The dated rate of each already identified area in a range state: the
 * state's row, then the county's, city's and each district's general rate
 * on the date, stacked into one total with its parts. Takes area ids, never
 * an address, and calls no locator, so street resolution (ranges.ts) and
 * polygon verification (ingest/verify-polygons.ts) price an area the same
 * way. Hides the food schedule pairing, the later-start rule where spans
 * overlap, the fallback to district types for a code filed under another
 * type, vendor-only taxes and rounding.
 */
import { alias } from "drizzle-orm/pg-core";
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { db } from "../db/client.js";
import { taxSets, taxRates } from "../db/schema.js";
import { RateError } from "../errors.js";
import { WHOLE_CODE_TYPE } from "../coverage.js";
import { PARAMS } from "../params.js";
import { sumByType, type RatePart, type RatesByType } from "./types.js";

const NOT_DISTRICTS = ["00", "01", "45"];
/** Each area's combined rate on `date`, with its parts. A jurisdiction with
 *  no rate on the date charges none. Some states file a place or district
 *  under a different type in the two files, so a code not found under its
 *  own type is looked up among the district types. */
export async function rateAreas(
  state: string,
  fips: string,
  areaIds: number[],
  date: string,
) {
  const areas = await db
    .select()
    .from(taxSets)
    .where(inArray(taxSets.id, areaIds));
  const codes = new Set([fips]);
  for (const a of areas) {
    if (a.county) codes.add(a.county);
    if (a.place) codes.add(a.place);
    for (const d of districtsOf(a.districts)) codes.add(d.code);
  }
  // Pair the exact source span. Where general spans overlap, a later
  // blank food schedule must not inherit an older span's percentage.
  const food = alias(taxRates, "food");
  const rateRows = await db
    .select({
      type: taxRates.type, code: taxRates.code, rate: taxRates.rate,
      rateInterstate: taxRates.rateInterstate,
      foodDrugRate: food.rate, foodDrugRateInterstate: food.rateInterstate,
    })
    .from(taxRates)
    .leftJoin(food, and(
      eq(food.state, taxRates.state), eq(food.type, taxRates.type), eq(food.code, taxRates.code),
      eq(food.class, "sst_food_drug"), eq(food.appliesWhen, ""),
      eq(food.startsOn, taxRates.startsOn), eq(food.endsOn, taxRates.endsOn),
    ))
    .where(
      and(
        eq(taxRates.state, state), eq(taxRates.class, "general"),
        inArray(taxRates.code, [...codes]),
        lte(taxRates.startsOn, date),
        gte(taxRates.endsOn, date),
      ),
    )
    .orderBy(taxRates.startsOn);
  // A later start wins where a file overlaps two spans.
  const rates = new Map(rateRows.map((r) => [`${r.type}:${r.code}`, r]));
  const find = (type: string, code: string) => {
    const own = rates.get(`${type}:${code}`);
    if (own) return own;
    return [...rateRows]
      .reverse()
      .find((r) => r.code === code && !NOT_DISTRICTS.includes(r.type));
  };

  const stateRate = rates.get(`45:${fips}`);
  if (!stateRate)
    throw new RateError(
      `The ${state} rate file has no state rate on ${date}.`,
      502,
    );
  return areas.map((a) => {
    const parts: RatePart[] = [
      { kind: "state", code: `45:${fips}`, rate: Number(stateRate.rate), byType: byTypeOf(stateRate) },
    ];
    const districts = districtsOf(a.districts);
    // Taxes only vendors located in the area collect (vendorOnlyTaxes):
    // left out of the rate on a sale delivered here, and named in the note.
    const vendorOnly: Array<{ code: string; rate: number }> = [];
    const add = (kind: RatePart["kind"], type: string, code: string) => {
      // Only a city or district may be filed under another type, and never
      // as one of the area's own districts, which count on their own.
      const row =
        kind === "county"
          ? rates.get(`${type}:${code}`)
          : (rates.get(`${type}:${code}`) ??
            (kind === "city" && districts.some((d) => d.code === code) ? undefined : find(type, code)));
      if (row && PARAMS.vendorOnlyTaxes.includes(`${state}:${row.type}`)) {
        vendorOnly.push({ code: `${row.type}:${code}`, rate: Number(row.rate) });
        return;
      }
      if (row && !parts.some((p) => p.code === `${row.type}:${code}`))
        parts.push({ kind, code: `${row.type}:${code}`, rate: Number(row.rate), byType: byTypeOf(row) });
      // A Missouri code is the address's whole local rate; none on the date
      // is missing data, not no tax.
      else if (!row && type === WHOLE_CODE_TYPE)
        throw new RateError(
          `The loaded ${state} rates don't cover jurisdiction ${code} on ${date}.`,
          422,
        );
    };
    if (a.county) add("county", "00", a.county);
    if (a.place) add("city", "01", a.place);
    for (const d of districts) add("district", d.type, d.code);
    return {
      areaId: a.id,
      vendorOnly,
      rate: round(parts.reduce((sum, p) => sum + p.rate, 0)),
      byType: sumByType(parts.map((p) => p.byType!)),
      parts,
      locationIds: a.ids,
      locationCode: [
        fips,
        a.county ?? "000",
        a.place ?? "00000",
        ...districtsOf(a.districts).map((d) => d.code),
      ].join("-"),
    };
  });
}

function byTypeOf(row: {
  rate: string; rateInterstate: string | null;
  foodDrugRate: string | null; foodDrugRateInterstate: string | null;
}): RatesByType {
  const optional = (r: string | null) => (r === null ? null : Number(r));
  return {
    general: Number(row.rate),
    generalInterstate: optional(row.rateInterstate),
    foodDrug: optional(row.foodDrugRate),
    foodDrugInterstate: optional(row.foodDrugRateInterstate),
  };
}

function districtsOf(districts: string) {
  return districts
    .split(" ")
    .filter(Boolean)
    .map((d) => {
      const [type, code] = d.split(":");
      return { type, code };
    });
}

const round = (n: number) => Math.round(n * 1e6) / 1e6;
