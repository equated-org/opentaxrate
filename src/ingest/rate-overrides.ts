import type { GeoRateRow } from "./states/index.js";
import { shiftDay } from "./states/sources.js";

type Period = Pick<GeoRateRow, "startsOn" | "endsOn" | "rate">;

export interface DatedRateCorrection {
  type: string;
  code: string;
  previous: Period;
  periods: Period[];
  citations: Array<{ title: string; url: string; quote: string }>;
}

const overlaps = (a: Period, b: Period) => a.startsOn <= b.endsOn && b.startsOn <= a.endsOn;
const samePeriod = (a: Period, b: Period) =>
  a.startsOn === b.startsOn && a.endsOn === b.endsOn && a.rate === b.rate;

/** Apply an independently published dated schedule to a publisher row
 *  whose full original period is known. A newer, conflicting publisher
 *  edition or a gap in the original schedule needs review. */
export function applyDatedRateCorrections(rates: GeoRateRow[], corrections: DatedRateCorrection[], warn = console.warn): GeoRateRow[] {
  let result = rates;
  for (const correction of corrections) {
    const { type, code, previous, periods, citations } = correction;
    const sorted = [...periods].sort((a, b) => a.startsOn.localeCompare(b.startsOn));
    if (!sorted.length || !citations.length || sorted.some((p, i) =>
      p.startsOn > p.endsOn || !Number.isFinite(p.rate) || p.rate < 0 || p.rate > 1
      || (i > 0 && overlaps(sorted[i - 1], p)))) {
      throw new Error(`Invalid published rate correction for ${type}:${code}`);
    }
    const rows = result.filter(r => r.type === type && r.code === code);
    const covered = sorted.every(p => {
      let next = p.startsOn;
      for (const row of rows.filter(r => overlaps(r, p)).sort((a, b) => a.startsOn.localeCompare(b.startsOn))) {
        if (row.startsOn > next || (!samePeriod(row, previous) && row.rate !== p.rate)) return false;
        next = shiftDay(row.endsOn < p.endsOn ? row.endsOn : p.endsOn, 1);
      }
      return next > p.endsOn;
    });
    if (!covered) {
      warn(`Published rate correction for ${type}:${code} needs review: publisher period has changed or is missing`);
      continue;
    }
    const source = `Published schedule: ${citations.map(c => c.url).join(" ")}`;
    // Split the original row once around each dated change. Leave a
    // publisher row that already agrees untouched, including its source.
    result = result.flatMap(row => {
      if (row.type !== type || row.code !== code || !samePeriod(row, previous)) return [row];
      let pending = [row];
      for (const period of sorted) {
        pending = pending.flatMap(r => {
          if (!overlaps(r, period) || r.rate === period.rate) return [r];
          const startsOn = r.startsOn > period.startsOn ? r.startsOn : period.startsOn;
          const endsOn = r.endsOn < period.endsOn ? r.endsOn : period.endsOn;
          return [
            ...(r.startsOn < startsOn ? [{ ...r, endsOn: shiftDay(startsOn, -1) }] : []),
            { ...r, startsOn, endsOn, rate: period.rate, source },
            ...(endsOn < r.endsOn ? [{ ...r, startsOn: shiftDay(endsOn, 1) }] : []),
          ];
        });
      }
      return pending;
    });
  }
  return result;
}
