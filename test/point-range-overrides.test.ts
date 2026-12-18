import { describe, expect, it } from "vitest";
import { supplementalPointRanges } from "../src/ingest/point-range-overrides.js";
import type { Area, BoundaryRow } from "../src/ingest/sst-files.js";
const area = (county: string): Area => ({ county, place: null, districts: "", ids: {} });
const zip: BoundaryRow = {kind: "zip5", zip5: "12345", plus4Low: 0, plus4High: 9999, startsOn: "2026-01-01", endsOn: "2026-12-31", area: area("001")};
const review = { name: "official points", points: [{address: "42 N 800 W # 2", street: "N 800 W", zip5: "12345", from: "2026-05-01", to: "2026-12-31", area: area("003")}] };

describe("reviewed address-point supplements", () => {
  it("preserves the exact house and unit and only covers the publisher's missing county dates", () => {
    const newCounty = {...zip, area: area("003"), startsOn: "2026-09-01"};
    const rows = supplementalPointRanges(review, [zip, newCounty], () => true);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({houseLow: null, houseHigh: null, houseText: "42", unitLow: "2", unitHigh: "2", startsOn: "2026-05-01", endsOn: "2026-08-31", city: "", area: area("003")});
  });
  it("requires an independently published ZIP and an existing area", () => {
    expect(supplementalPointRanges(review, [], () => true)).toEqual([]);
    expect(supplementalPointRanges(review, [zip], () => false)).toEqual([]);
  });
});
