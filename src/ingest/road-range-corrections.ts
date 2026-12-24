/** Municipal road ranges supplement a stale sales-tax boundary range when
 * the other official publisher identifies its street, side, numbers and
 * municipality, and the tax-rate file establishes a newer local levy.
 * They also move a range out of a town whose tax the boundary file gives it
 * when the road data places it in another: Vermont's file gives a mailing
 * city's tax to addresses in the towns around it. The road data's town is
 * believed only where the segment's own address side and the state's town map
 * agree (roadRangesOf) and the Census town outlines don't contradict them
 * (each source's `disputed` ranges, checked 2026-12-24: 1,888 of 1,895 agreed).
 * Corrections are made when loading the boundary files, with their dates
 * and address intervals preserved. */
import { createHash } from "node:crypto";
import { parseStreet } from "../address.js";
import { STATE_FIPS } from "../coverage.js";
import { fetchText, shiftDay } from "./states/sources.js";
import type { BoundaryRow, RateRow } from "./sst-files.js";
import sources from "./road-range-sources.json" with { type: "json" };

type StreetRow = Extract<BoundaryRow, { kind: "street" }>;
type Parity = "O" | "E";
interface RoadRange {
  low: number;
  high: number;
  parity: Parity | "B";
  /** Null for a side whose publisher cannot identify the town unambiguously. */
  place: string | null;
  county: string | null;
  updated: string | null;
}
export type RoadRanges = ReadonlyMap<string, RoadRange[]>;

const keyOf = (zip: string, street: Pick<StreetRow, "streetKey" | "preDirectional" | "suffix" | "postDirectional">) =>
  [zip, street.streetKey, street.preDirectional, street.suffix, street.postDirectional].join("|");
const townName = (s: unknown) => String(s ?? "").trim().toUpperCase().replace(/\s+/g, " ");

/** The configured source's road-side intervals. A segment's town GEOID may
 * describe only one side; require the side's own municipality to agree. */
export function roadRangesOf(state: string, source: (typeof sources)[number], features: Record<string, unknown>[]): RoadRanges {
  const ranges = new Map<string, RoadRange[]>();
  for (const f of features) {
    const street = parseStreet(`1 ${String(f[source.street] ?? "")}`);
    if (!street?.streetKey) continue;
    const geoid = String(f[source.geoid] ?? "");
    const updatedAt = Number(f[source.updated]);
    const updated = Number.isFinite(updatedAt) && updatedAt > 0 && Number.isFinite(new Date(updatedAt).getTime())
      ? new Date(updatedAt).toISOString().slice(0, 10) : null;
    for (const side of source.sides) {
      const low = Number(f[side.low]), high = Number(f[side.high]), zip = String(f[side.zip] ?? "");
      const parity = f[side.parity];
      if (!Number.isSafeInteger(low) || !Number.isSafeInteger(high) || low <= 0 || high <= 0 || !/^\d{5}$/.test(zip) || (parity !== "O" && parity !== "E" && parity !== "B")) continue;
      const town = townName(f[side.town]);
      const confirmed = Boolean(town && town === townName(f[source.town]) && /^\d{10}$/.test(geoid) && geoid.startsWith(STATE_FIPS[state]) && updated);
      const key = keyOf(zip, street);
      const disputed = source.disputed.some((d) => d.zip === zip && keyOf(zip, parseStreet(`1 ${d.street}`)!) === key && d.low <= Math.max(low, high) && d.high >= Math.min(low, high));
      const list = ranges.get(key) ?? ranges.set(key, []).get(key)!;
      list.push({ low: Math.min(low, high), high: Math.max(low, high), parity, place: confirmed && !disputed ? geoid.slice(-5) : null, county: confirmed && !disputed ? geoid.slice(2, 5) : null, updated });
    }
  }
  return ranges;
}

/** Read all the official road attributes in stable object-id order. Every
 * response is archived by fetchText, including the count, and can be replayed
 * from saved source files. A changing/incomplete page set fails the refresh. */
export async function loadRoadRanges(state: string, dir?: string): Promise<{ source: string; ranges: RoadRanges } | null> {
  const source = sources.find((s) => s.state === state);
  if (!source) return null;
  const query = (params: Record<string, string>) => `${source.url}/query?${new URLSearchParams({ where: "1=1", f: "json", ...params })}`;
  const name = `road-ranges-${state}`;
  const countText = await fetchText(query({ returnCountOnly: "true" }), dir, `${name}-count.json`);
  const { count } = JSON.parse(countText) as { count?: number };
  if (!Number.isSafeInteger(count) || !count || count < 0) throw new Error(`${source.url}: no road feature count`);
  const fields = [source.id, source.street, source.town, source.geoid, source.updated, ...source.sides.flatMap(Object.values)].join(",");
  const features: Record<string, unknown>[] = [];
  const ids = new Set<unknown>();
  const digest = createHash("sha256").update(countText);
  const pageSize = 2000;
  for (let offset = 0; offset < count; offset += pageSize) {
    const url = query({ outFields: fields, returnGeometry: "false", orderByFields: source.id, resultOffset: String(offset), resultRecordCount: String(pageSize) });
    const text = await fetchText(url, dir, `${name}-${offset}.json`);
    const page = JSON.parse(text) as { features?: Array<{ attributes: Record<string, unknown> }>; error?: { message: string } };
    if (page.error || page.features?.length !== Math.min(pageSize, count - offset)) throw new Error(`${source.url}: incomplete road page ${offset}`);
    for (const { attributes } of page.features) {
      const id = attributes[source.id];
      if (id === undefined || ids.has(id)) throw new Error(`${source.url}: duplicate or missing road id`);
      ids.add(id);
      features.push(attributes);
    }
    digest.update("\n").update(text);
  }
  return { source: `${source.url} (${digest.digest("hex").slice(0, 12)})`, ranges: roadRangesOf(state, source, features) };
}

/** Align a numeric interval to the requested street side. */
function sideBounds(low: number, high: number, parity: Parity): [number, number] | null {
  const odd = parity === "O" ? 1 : 0;
  const first = low % 2 === odd ? low : low + 1;
  const last = high % 2 === odd ? high : high - 1;
  return first <= last ? [first, last] : null;
}

/** A road segment's possibly newer date and the state's dated levy together
 * establish a correction span. Leave the original area outside that span.
 * The new-area rule only covers a newly introduced local tax, not an older
 * tax allegedly missing from an already current boundary range. */
function dateRanges(row: StreetRow, road: RoadRange, rates: RateRow[]): StreetRow[] {
  if (!road.place || !road.updated || (row.area.county && row.area.county !== road.county)) return [row];
  const sorted = [...rates].sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  if (sorted.some((r, i) => (i > 0 && sorted[i - 1].endsOn >= r.startsOn) || (r.rate > 0 && r.startsOn <= row.startsOn && row.startsOn <= r.endsOn))) return [row];
  let start = row.startsOn;
  const output: StreetRow[] = [];
  for (const r of sorted) {
    if (r.rate <= 0 || r.startsOn <= row.startsOn) continue;
    const from = [r.startsOn, road.updated, start].sort().at(-1)!;
    const to = r.endsOn < row.endsOn ? r.endsOn : row.endsOn;
    if (from > to) continue;
    if (start < from) output.push({ ...row, startsOn: start, endsOn: shiftDay(from, -1) });
    output.push({ ...row, startsOn: from, endsOn: to, area: { ...row.area, place: road.place } });
    if (to === row.endsOn) return output;
    start = shiftDay(to, 1);
  }
  output.push({ ...row, startsOn: start });
  return output;
}

/** A range the boundary file places in a town the road data says it is not in:
 * from the segment's date, the road data's town where that town has a tax in
 * force, else no town. Earlier dates keep the boundary file's town. */
function movedRanges(row: StreetRow, road: RoadRange, rates: RateRow[]): StreetRow[] {
  if (!road.place || !road.updated || road.place === row.area.place || (row.area.county && row.area.county !== road.county)) return [row];
  const from = road.updated > row.startsOn ? road.updated : row.startsOn;
  if (from > row.endsOn) return [row];
  const output: StreetRow[] = from > row.startsOn ? [{ ...row, endsOn: shiftDay(from, -1) }] : [];
  const span = (startsOn: string, endsOn: string, place: string | null) => output.push({ ...row, startsOn, endsOn, area: { ...row.area, place } });
  let start = from;
  for (const r of [...rates].sort((a, b) => a.startsOn.localeCompare(b.startsOn))) {
    if (r.rate <= 0 || r.endsOn < start || r.startsOn > row.endsOn) continue;
    if (r.startsOn > start) span(start, shiftDay(r.startsOn, -1), null);
    const begins = r.startsOn > start ? r.startsOn : start;
    const ends = r.endsOn < row.endsOn ? r.endsOn : row.endsOn;
    span(begins, ends, road.place);
    if (ends === row.endsOn) return output;
    start = shiftDay(ends, 1);
  }
  span(start, row.endsOn, null);
  return output;
}

/** Partition the original interval by side and each published road's limits.
 * An unknown or conflicting municipal claim keeps the original boundary.
 * No other tax set component is changed. */
export function correctRoadRange(row: BoundaryRow, roads: RoadRanges, localRates: ReadonlyMap<string, RateRow[]>): BoundaryRow[] {
  if (row.kind !== "street" || row.houseText !== null || row.houseLow === null || row.houseHigh === null || row.area.districts || Object.keys(row.area.ids).length || !["O", "E", "B"].includes(row.parity)) return [row];
  const claims = roads.get(keyOf(row.zip5, row));
  if (!claims?.length) return [row];
  const output: StreetRow[] = [];
  const sides: Parity[] = row.parity === "B" ? ["O", "E"] : [row.parity as Parity];
  for (const parity of sides) {
    const bounds = sideBounds(row.houseLow, row.houseHigh, parity);
    if (!bounds) continue;
    const [low, high] = bounds;
    const segments = claims.flatMap((claim) => {
      if (claim.parity !== parity && claim.parity !== "B") return [];
      const overlap = sideBounds(Math.max(low, claim.low), Math.min(high, claim.high), parity);
      return overlap ? [{ ...claim, low: overlap[0], high: overlap[1] }] : [];
    });
    const cuts = [...new Set([low, high + 2, ...segments.flatMap((s) => [s.low, s.high + 2])])].sort((a, b) => a - b);
    for (let i = 0; i + 1 < cuts.length; i++) {
      const piece = { ...row, houseLow: cuts[i], houseHigh: cuts[i + 1] - 2, parity };
      const covering = segments.filter((s) => s.low <= piece.houseLow && s.high >= piece.houseHigh);
      const places = new Set(covering.map((s) => s.place));
      if (places.size !== 1 || !covering[0]?.place || covering.some((s) => !s.updated || s.county !== covering[0].county)) {
        output.push(piece);
        continue;
      }
      const latest = covering.reduce((a, b) => a.updated! > b.updated! ? a : b);
      output.push(...(row.area.place ? movedRanges : dateRanges)(piece, latest, localRates.get(latest.place!) ?? []));
    }
  }
  return output.some((r) => r.area.place !== row.area.place) ? output : [row];
}
