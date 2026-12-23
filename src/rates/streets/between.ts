/**
 * A house a file leaves out, placed by its neighbours. Missouri's file lists
 * many streets address by address ("213", "312"), so a house between two
 * listed ones has no range. When the nearest listed houses below and above
 * it, on the same street, side and ZIP, all fall in one area, a line between
 * them would have to cross the street twice, so the house is taken to be in
 * that area too. Neighbours far apart, or in different areas, place nothing.
 */
import { and, eq, gte, isNull, lte } from "drizzle-orm";
import { db } from "../../db/client.js";
import { addressRanges } from "../../db/schema.js";
import { parseStreet, streetVariantsOf, type StreetParts } from "../../address.js";
import { citiesInZip, normalizeCity } from "../places.js";
import { bestRows, suffixesOf, type StreetRow } from "./exact.js";

/** The widest gap between neighbours that still places a house: about two
 *  blocks of house numbers. */
const MAX_GAP = 200;

export async function betweenAreas(
  state: string,
  street: StreetParts,
  zip5: string,
  city: string,
  date: string,
): Promise<{ areaIds: number[]; below: number; above: number } | null> {
  const house = street.house;
  if (house === null) return null;
  const side = house % 2 ? "O" : "E";
  const zipCities = await citiesInZip(state, zip5, date);
  for (const variant of streetVariantsOf(street)) {
    const rows = await db
      .select()
      .from(addressRanges)
      .where(
        and(
          eq(addressRanges.state, state),
          eq(addressRanges.streetKey, variant.streetKey),
          eq(addressRanges.zip5, zip5),
          isNull(addressRanges.houseText),
          lte(addressRanges.startsOn, date),
          gte(addressRanges.endsOn, date),
        ),
      );
    if (!rows.length) continue;
    const suffixes = variant.suffix ? await suffixesOf(state, variant.streetKey, zip5, city, date) : [];
    const onSide = bestRows(rows, variant, zip5, city, zipCities, suffixes).filter(
      (r) => r.parity === "B" || r.parity === side,
    );
    return neighbours(onSide, house, MAX_GAP);
  }
  return null;
}

function neighbours(onSide: StreetRow[], house: number, maxGap = Infinity) {
  const below = onSide.filter((r) => r.houseHigh! < house);
  const above = onSide.filter((r) => r.houseLow! > house);
  if (!below.length || !above.length) return null;
  const low = Math.max(...below.map((r) => r.houseHigh!));
  const high = Math.min(...above.map((r) => r.houseLow!));
  if (high - low > maxGap) return null;
  const areas = new Set(
    [...below.filter((r) => r.houseHigh === low), ...above.filter((r) => r.houseLow === high)].map((r) => r.areaId),
  );
  return areas.size === 1 ? { areaIds: [...areas], below: low, above: high } : null;
}

export async function uniformStreetNeighbours(state: string, line: string, zip5: string, city: string, date: string) {
  const street = parseStreet(line);
  if (!street?.suffix || street.house === null || street.unit || !/^\d+\s/.test(line.trim())) return null;
  const r = addressRanges;
  const rows = await db.select().from(r).where(and(
    eq(r.state, state), eq(r.zip5, zip5), eq(r.streetKey, street.streetKey),
    lte(r.startsOn, date), gte(r.endsOn, date),
  ));
  return uniformNeighbours(rows, street, city);
}

/** A wider gap needs one unambiguous street and area across the entire
 * dated ZIP file, including both sides and any unit-specific rows. */
export function uniformNeighbours(rows: StreetRow[], street: StreetParts, city: string) {
  const { house, houseText, suffix, preDirectional, postDirectional } = street;
  if (!rows.length || !city || !suffix || house === null || houseText !== String(house) || street.unit) return null;
  const first = rows[0];
  if (rows.some(r => r.areaId !== first.areaId || normalizeCity(r.city) !== city ||
    r.suffix !== suffix || r.preDirectional !== first.preDirectional || r.postDirectional !== first.postDirectional ||
    r.houseText !== null || r.houseLow === null || r.houseHigh === null)) return null;
  if ((preDirectional && preDirectional !== first.preDirectional) ||
      (postDirectional && postDirectional !== first.postDirectional)) return null;
  const side = house % 2 ? "O" : "E";
  const onSide = rows.filter(r => !r.unitLow && !r.unitHigh && (r.parity === "B" || r.parity === side));
  if (rows.some(r => r.houseLow! <= house && house <= r.houseHigh!)) return null;
  return neighbours(onSide, house);
}
