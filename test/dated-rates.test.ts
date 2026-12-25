import { describe, expect, it, vi } from "vitest";
import type { GeoRateRow } from "../src/ingest/states/index.js";
import type { Table } from "../src/ingest/states/tables.js";
import { florida } from "../src/ingest/states/florida.js";
import { idaho } from "../src/ingest/states/idaho.js";
import { resortRates } from "../src/ingest/states/montana.js";
import { ensureStateRate, nextHalfYear, recordPlaceStates, sourceOwnerIsForeign } from "../src/ingest/states/ttr.js";
import { statewideRate } from "../src/rates/statewide.js";
import { ruleSet, taxabilityOf, type Rule } from "../src/taxability/index.js";
import { readRuleFiles } from "../src/taxability/rules/index.js";

// Exercise the dated Census tables before matching names to TIGER files.
vi.mock("../src/ingest/states/tables.js", () => ({
  stateTable: (_state: string, load: () => Table) => ({ fetch: load }),
}));

const { rules: rows, separate } = readRuleFiles();
const rules = ruleSet(rows as Rule[], separate);
const on = (table: Table, date: string) =>
  table.locals.filter((r) => r.from <= date && (!r.to || r.to >= date));
const resort = (code: string, date: string) =>
  resortRates(code, true).filter((r) => r.startsOn <= date && r.endsOn >= date);

describe("dated state and local rates", () => {
  it("uses DC notices 2013-05 and 2018-04 at the effective dates", () => {
    expect(statewideRate("DC", "2013-09-30")).toHaveProperty("refused");
    expect(statewideRate("DC", "2013-10-01")).toMatchObject({ rate: 0.0575 });
    expect(statewideRate("DC", "2018-09-30")).toMatchObject({ rate: 0.0575 });
    expect(statewideRate("DC", "2018-10-01")).toMatchObject({ rate: 0.06 });
    expect(statewideRate("DC", "2027-09-30")).toMatchObject({ rate: 0.06 });
    expect(statewideRate("DC", "2027-10-01")).toMatchObject({ rate: 0.07 });
  });

  it("changes four Florida surtaxes at the start of 2027 and preserves both earlier forms", async () => {
    const table = await florida.fetch() as unknown as Table;
    const local = (day: string) => Object.fromEntries(on(table, day).map((r) => [r.name, r.rate]));
    const before = local("2026-12-31");
    expect(local("2025-12-31")).toEqual({ ...before, Martin: 0.01, "Palm Beach": 0.01 });
    expect(on(table, "2027-01-01")).toHaveLength(65);
    expect(local("2027-01-01")).toEqual({ ...before, Broward: 0.0125, Gadsden: 0.02, Gilchrist: 0.02, Gulf: 0.015 });
    expect(table.stateRates).toEqual([{ from: "2025-01-01", to: "2027-12-31", rate: 0.06 }]);
  });

  it("renews Cascade retail for five years and exempts only the city part on groceries", async () => {
    const table = await idaho.fetch() as unknown as Table;
    expect(on(table, "2027-01-01")).toContainEqual(expect.objectContaining({ name: "Cascade", rate: 0.01, to: "2031-12-31" }));
    const groceries = (code: string, date: string) => taxabilityOf({ state: "ID", parts: [
      { kind: "state", code: "45:16", rate: 0.06 },
      { kind: "city", code, rate: 0.01 },
    ] }, "food.grocery", date, rules);
    expect(groceries("01:13150", "2026-12-31")).toMatchObject({ rate: 0.07, treatment: "taxable" });
    expect(groceries("01:13150", "2027-01-01").rate).toBe(0.06);
    expect(groceries("01:other", "2027-01-01").treatment).toBe("conditional");
  });

  it("stops a Colorado refresh with missing, stale or zero state data", () => {
    const rates: GeoRateRow[] = [];
    const today = "2026-12-16";
    expect(() => ensureStateRate("CO", rates, today)).toThrow(/statewide/);
    ensureStateRate("AK", rates, today);
    expect(rates).toMatchObject([{ code: "AK", rate: 0 }]);
    const co = { ...rates[0], code: "CO" };
    expect(() => ensureStateRate("CO", [co], today)).toThrow(/statewide/);
    expect(() => ensureStateRate("CO", [{ ...co, rate: 0.029, endsOn: "2026-12-15" }], today)).toThrow(/statewide/);
    expect(() => ensureStateRate("CO", [{ ...co, rate: 0.029 }], today)).not.toThrow();
  });

  it("only identifies a jurisdiction as foreign when every observation names another state", () => {
    const foreign = new Map<number, boolean>();
    recordPlaceStates(foreign, [1, 2, 3, 4], ["Neighbour"], "Own");
    recordPlaceStates(foreign, [2], ["Own"], "Own");
    recordPlaceStates(foreign, [3], ["Neighbour", "Own"], "Own");
    recordPlaceStates(foreign, [4, 5], [], "Own");
    recordPlaceStates(foreign, [1, 2, 3, 4, 5], ["Neighbour"], "Own");
    expect([...foreign]).toEqual([[1, true], [2, false], [3, false], [4, false], [5, false]]);
  });

  it("uses researched exclusive ownership only when the publisher's identifiers still agree", () => {
    const owners = [{ placeId: "12", placeTypeId: "5", name: "A district", states: ["AA", "BB"] }];
    expect(sourceOwnerIsForeign("CC", "12", "5", "A district", owners)).toBe(true);
    expect(sourceOwnerIsForeign("AA", "12", "5", "A district", owners)).toBe(false);
    expect(sourceOwnerIsForeign("CC", "12", "4", "A district", owners)).toBe(false);
    expect(sourceOwnerIsForeign("CC", "12", "5", "A different district", owners)).toBe(false);
    expect(sourceOwnerIsForeign("CC", "13", "5", "A district", owners)).toBe(false);
  });
});

describe("Montana resort taxes", () => {
  it("uses the town's 4% rate for a West Yellowstone meal without extending the state exemption to the town", () => {
    expect(resort("WEST_YELLOWSTONE", "2019-12-31")).toMatchObject([{ rate: 0.03 }]);
    expect(resort("WEST_YELLOWSTONE", "2020-01-01")).toMatchObject([{ rate: 0.04 }]);
    const date = "2026-12-16";
    const [row] = resort("WEST_YELLOWSTONE", date);
    // This seller is in West Yellowstone, outside the separate Columbia Falls tax.
    const sale = { state: "MT", taxAreas: new Map([["MT:additional:columbia-falls-resort", "outside" as const]]), parts: [
      { kind: "state" as const, code: "45:30", rate: 0 },
      { kind: "district" as const, code: `${row.type}:${row.code}`, rate: row.rate },
    ] };
    expect(taxabilityOf(sale, "food.prepared.dine_in", date, rules).rate).toBe(0.04);
    expect(taxabilityOf(sale, "goods.general", date, rules)).toMatchObject({ rate: null, treatment: "not_researched" });
    expect(taxabilityOf({ ...sale, parts: sale.parts.slice(0, 1) }, "goods.general", date, rules).rate).toBe(0);
  });

  it("loads only verified periods and marks missing local data as a refusal", () => {
    expect(resort("RED_LODGE", "2020-07-08")).toMatchObject([{ type: "no" }]);
    expect(resort("RED_LODGE", "2026-12-16")).toMatchObject([{ rate: 0.04 }]);
    expect(resort("BIG_SKY", "2020-07-01")).toMatchObject([{ rate: 0.04 }]);
    expect(resort("BIG_SKY", "2032-06-01")).toMatchObject([{ type: "no" }]);
    expect(resort("WHITEFISH", "2026-12-16")).toMatchObject([{ rate: 0.03 }]);
    expect(resort("UNVERIFIED", "2026-12-16")).toMatchObject([{ type: "no" }]);
    expect(resortRates("WHITEFISH", false)).toMatchObject([{ type: "no" }]);
  });

  it("respects Gardiner's rate change and its two extra months from 2026", () => {
    expect(resort("GARDINER", "2020-06-01")).toMatchObject([{ rate: 0.03 }]);
    expect(resort("GARDINER", "2021-06-01")).toMatchObject([{ rate: 0.04 }]);
    expect(resort("GARDINER", "2025-05-01")).toEqual([]);
    expect(resort("GARDINER", "2025-10-01")).toEqual([]);
    expect(resort("GARDINER", "2026-05-01")).toMatchObject([{ rate: 0.04 }]);
    expect(resort("GARDINER", "2026-10-31")).toMatchObject([{ rate: 0.04 }]);
    expect(resort("GARDINER", "2026-11-01")).toEqual([]);
  });
});

describe("the rate service's next half-year", () => {
  it("is the first January 1 or July 1 after the run day", () => {
    expect(nextHalfYear("2026-12-25")).toBe("2027-01-01");
    expect(nextHalfYear("2027-01-01")).toBe("2027-07-01");
    expect(nextHalfYear("2027-06-30")).toBe("2027-07-01");
    expect(nextHalfYear("2027-07-01")).toBe("2028-01-01");
  });
});
