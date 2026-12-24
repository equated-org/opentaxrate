import { describe, expect, it } from "vitest";
import { correctRoadRange, roadRangesOf } from "./road-range-corrections.js";
import sources from "./road-range-sources.json" with { type: "json" };
import type { BoundaryRow, RateRow } from "./sst-files.js";

type StreetRow = Extract<BoundaryRow, { kind: "street" }>;
const original: StreetRow = {
  kind: "street", street: "EXAMPLE LN", streetKey: "EXAMPLE", preDirectional: "", suffix: "LN", postDirectional: "",
  zip5: "05673", plus4: "1234", city: "EXAMPLE", parity: "B", houseLow: 1, houseHigh: 99, houseText: null,
  unitLow: null, unitHigh: null, startsOn: "2024-01-01", endsOn: "9999-12-31", area: { county: null, place: null, districts: "", ids: {} },
};
const feature = {
  PRIMARYNAME: "EXAMPLE LN", VCGI_TWNNM: "Example", VCGI_TGID: "5002399999", DateUpdate: Date.parse("2022-05-20"),
  FromAddr_L: 71, ToAddr_L: 71, Parity_L: "O", IncMuni_L: "Example", PostCode_L: "05673",
  FromAddr_R: 72, ToAddr_R: 52, Parity_R: "E", IncMuni_R: "Example", PostCode_R: "05673",
};
const rate: RateRow = { type: "01", code: "99999", rate: .01, rateInterstate: .01, foodDrugRate: null, foodDrugRateInterstate: null, startsOn: "2026-07-01", endsOn: "9999-12-31" };
const rules = new Map([[rate.code, [rate]]]);
const roads = (features: typeof feature[]) => roadRangesOf("VT", sources[0], features);
const at = (rows: BoundaryRow[], house: number, date: string) => rows.filter((r): r is StreetRow => r.kind === "street" && r.startsOn <= date && date <= r.endsOn && r.houseLow! <= house && house <= r.houseHigh! && (r.parity === "B" || (house % 2 ? "O" : "E") === r.parity));

describe("road range corrections", () => {
  it("splits only the proven sides and dates, preserving every original address", () => {
    const rows = correctRoadRange(original, roads([feature]), rules);
    for (const date of ["2024-01-01", "2026-06-30", "2026-07-01", "2026-12-18", "9999-12-31"])
      for (let house = 1; house <= 99; house++) {
        const found = at(rows, house, date);
        expect(found).toHaveLength(1);
        const confirmed = date >= "2026-07-01" && ((house >= 52 && house <= 72 && house % 2 === 0) || house === 71);
        expect(found[0].area.place).toBe(confirmed ? rate.code : null);
        expect(found[0].plus4).toBe(original.plus4);
      }
  });

  it("does not change an interval where the road sides name different municipalities", () => {
    const conflict = { ...feature, VCGI_TWNNM: "Other", VCGI_TGID: "5002388888", IncMuni_R: "Other", FromAddr_R: 60, ToAddr_R: 64, FromAddr_L: 0, ToAddr_L: 0 };
    const rows = correctRoadRange(original, roads([feature, conflict]), rules);
    expect(at(rows, 52, "2026-12-18")[0].area.place).toBe(rate.code);
    expect(at(rows, 60, "2026-12-18")[0].area.place).toBeNull();
    expect(at(rows, 66, "2026-12-18")[0].area.place).toBe(rate.code);
    const unconfirmed = { ...feature, IncMuni_R: "Other", IncMuni_L: "Other" };
    expect(correctRoadRange(original, roads([unconfirmed]), rules)).toEqual([original]);
  });

  it("respects evidence dates and leaves already-current ranges and other tax areas alone", () => {
    const later = { ...feature, DateUpdate: Date.parse("2026-08-01") };
    const rows = correctRoadRange(original, roads([later]), rules);
    expect(at(rows, 52, "2026-07-15")[0].area.place).toBeNull();
    expect(at(rows, 52, "2026-08-01")[0].area.place).toBe(rate.code);
    const current = { ...original, startsOn: "2026-07-01" };
    expect(correctRoadRange(current, roads([feature]), rules)).toEqual([current]);
    const district = { ...original, area: { ...original.area, districts: "63:12345" } };
    expect(correctRoadRange(district, roads([feature]), rules)).toEqual([district]);
  });

  it("moves a range out of a town the road data says it is not in, from the road's date", () => {
    const taxed = { ...original, area: { ...original.area, place: "61675" } };
    const untaxed = correctRoadRange(taxed, roads([feature]), new Map());
    for (let house = 1; house <= 99; house++) {
      const outside = (house >= 52 && house <= 72 && house % 2 === 0) || house === 71;
      expect(at(untaxed, house, "2026-12-18").map((r) => r.area.place)).toEqual([outside ? null : "61675"]);
    }
    // The town it is in has its own tax from July 2026.
    const own = correctRoadRange(taxed, roads([{ ...feature, DateUpdate: Date.parse("2025-03-01") }]), rules);
    expect(["2025-02-28", "2025-03-01", "2026-06-30", "2026-07-01"].map((d) => at(own, 52, d).map((r) => r.area.place))).toEqual([["61675"], [null], [null], [rate.code]]);
  });

  it("keeps the boundary file's town where the road data agrees, conflicts, or is disputed", () => {
    const same = { ...original, area: { ...original.area, place: "99999" } };
    expect(correctRoadRange(same, roads([feature]), rules)).toEqual([same]);
    const taxed = { ...original, area: { ...original.area, place: "61675" } };
    expect(correctRoadRange(taxed, roads([{ ...feature, IncMuni_R: "Other", IncMuni_L: "Other" }]), rules)).toEqual([taxed]);
    const cobble = { ...taxed, street: "COBBLE RD", streetKey: "COBBLE", suffix: "RD", zip5: "05753", houseLow: 601, houseHigh: 699 };
    const segment = { ...feature, PRIMARYNAME: "COBBLE RD", PostCode_L: "05753", PostCode_R: "05753", FromAddr_L: 601, ToAddr_L: 699, FromAddr_R: 602, ToAddr_R: 698 };
    expect(correctRoadRange(cobble, roads([segment]), rules)).toEqual([cobble]);
  });
});
