import { describe, expect, it, vi } from "vitest";
import { applyDatedRateCorrections, type DatedRateCorrection } from "../src/ingest/rate-overrides.js";
import type { GeoRateRow } from "../src/ingest/states/index.js";

const original = { type: "01", code: "123", rate: 0.04, startsOn: "2020-01-01", endsOn: "2029-12-31" };
const correction: DatedRateCorrection = {
  type: original.type, code: original.code, previous: original,
  periods: [
    { rate: 0, startsOn: "2028-01-01", endsOn: "2028-03-31" },
    { rate: 0.06, startsOn: "2028-04-01", endsOn: "2028-09-30" },
    { rate: 0, startsOn: "2028-10-01", endsOn: "2029-03-31" },
  ],
  citations: [{ title: "Published ordinance", url: "https://example.gov/ordinance", quote: "Dated seasonal tax." }],
};

describe("published rate schedules", () => {
  it("splits the matching obsolete period at exact dates, including zero-rate seasons", () => {
    const other: GeoRateRow = { ...original, code: "456" };
    const rows = applyDatedRateCorrections([other, original], [correction]);
    expect(rows[0]).toEqual(other);
    expect(rows.slice(1).map(({ rate, startsOn, endsOn }) => [rate, startsOn, endsOn])).toEqual([
      [0.04, "2020-01-01", "2027-12-31"],
      [0, "2028-01-01", "2028-03-31"],
      [0.06, "2028-04-01", "2028-09-30"],
      [0, "2028-10-01", "2029-03-31"],
      [0.04, "2029-04-01", "2029-12-31"],
    ]);
    expect(rows[2].source).toContain("https://example.gov/ordinance");
    const warn = vi.fn();
    expect(applyDatedRateCorrections(rows, [correction], warn)).toEqual(rows);
    expect(warn).not.toHaveBeenCalled();
  });

  it("keeps a changed publisher row or an incomplete schedule for review", () => {
    const warn = vi.fn();
    for (const newer of [{ ...original, rate: 0.05 }, { ...original, endsOn: "2028-05-31" }, { ...original, startsOn: "2028-02-01" }]) {
      expect(applyDatedRateCorrections([newer], [correction], warn)).toEqual([newer]);
    }
    expect(warn).toHaveBeenCalledTimes(3);
  });
});
