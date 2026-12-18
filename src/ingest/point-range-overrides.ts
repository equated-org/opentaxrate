/** Official address points can establish an address's area where a publisher
 *  omits that county from its ZIP. Each reviewed point is exact, dated and
 *  backed by a tax area already present in the publisher's boundary file. */
import { createHash } from "node:crypto";
import { parseStreet } from "../address.js";
import type { Area, BoundaryRow } from "./sst-files.js";
import { shiftDay } from "./states/sources.js";
import editions from "./point-range-overrides.json" with { type: "json" };

interface ReviewedPoint {
  address: string;
  street: string;
  zip5: string;
  from: string;
  to: string;
  area: Area;
}
export interface PointRangeEdition {
  name: string;
  points: ReviewedPoint[];
}
export function pointRangeEdition(state: string): PointRangeEdition | undefined {
  const edition = editions.find(e => e.state === state);
  if (!edition) return undefined;
  const digest = createHash("sha256").update(JSON.stringify(edition)).digest("hex").slice(0, 12);
  return { name: `${edition.name} (${digest})`, points: edition.points };
}

type Period = Pick<BoundaryRow, "startsOn" | "endsOn">;
type StreetRow = Extract<BoundaryRow, { kind: "street" }>;
const overlaps = (a: Period, b: Period) => a.startsOn <= b.endsOn && b.startsOn <= a.endsOn;

/** Preserve the publisher's periods for any county the ZIP already covers.
 *  Never create a new tax set or substitute a point for a published street. */
export function supplementalPointRanges(edition: PointRangeEdition, published: BoundaryRow[], areaExists: (area: Area) => boolean): StreetRow[] {
  const byZip = new Map<string, BoundaryRow[]>();
  for (const row of published) {
    const group = byZip.get(row.zip5) ?? [];
    group.push(row);
    byZip.set(row.zip5, group);
  }
  const result: StreetRow[] = [];
  for (const point of edition.points) {
    const street = parseStreet(point.address);
    if (!street?.houseText || !street.streetKey || !areaExists(point.area)) continue;
    const rows = byZip.get(point.zip5) ?? [];
    let periods: Period[] = [{ startsOn: point.from, endsOn: point.to }];
    if (point.from > point.to) throw new Error(`Invalid reviewed point period for ${point.zip5} ${point.address}`);
    // The ZIP must have independently published coverage, so these exact
    // points cannot by themselves make a previously unknown ZIP uniform.
    if (!rows.some(r => r.kind !== "street" && r.startsOn <= point.from && r.endsOn >= point.to)) continue;
    for (const row of rows) {
      const exactStreet = row.kind === "street" && row.streetKey === street.streetKey &&
        (row.houseText === street.houseText || (street.house !== null && row.houseLow !== null && row.houseHigh !== null &&
          row.houseLow <= street.house && street.house <= row.houseHigh));
      if (!exactStreet && (row.kind === "street" || row.area.county !== point.area.county)) continue;
      periods = periods.flatMap(period => !overlaps(period, row) ? [period] : [
        ...(period.startsOn < row.startsOn ? [{ ...period, endsOn: shiftDay(row.startsOn, -1) }] : []),
        ...(period.endsOn > row.endsOn ? [{ ...period, startsOn: shiftDay(row.endsOn, 1) }] : []),
      ]);
      if (!periods.length) break;
    }
    for (const period of periods) result.push({
      kind: "street", ...period, area: point.area, zip5: point.zip5,
      street: point.street, streetKey: street.streetKey, preDirectional: street.preDirectional,
      suffix: street.suffix, postDirectional: street.postDirectional,
      // A point is an exact literal house number, never an interpolatable
      // number interval. Its source confirms a ZIP, not its entire city list.
      houseLow: null, houseHigh: null, houseText: street.houseText, parity: "B",
      unitLow: street.unit, unitHigh: street.unit, city: "", plus4: null,
    });
  }
  return result;
}
