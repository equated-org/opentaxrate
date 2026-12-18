import { describe, expect, it } from "vitest";
import { applyPlan, mergeRates, rateRow, type AreaRow, type PlannedTax } from "./separate-load.js";
import { TaxesFile } from "./rules/index.js";

const source = { url: "https://example.gov/hotel", quote: "The tax is 7%." };
const tax = "TX:additional:abilene-hotel";
const entries = TaxesFile.parse([{ tax, shared: ["TX:additional:lodging"], rates: [{ rate: 0.07, from: "2024-09-01", source }] }]);
const area = { state: "TX", area: "Abilene", kind: "place", ids: ["census:place:4801000"] };
const areas: AreaRow[] = [{ ...area, taxes: [tax] }, { state: "TX", area: "Abilene (not reached)", kind: "cousub", excluded: true, ids: ["census:cousub:1"], taxes: [tax] }];
const plan = (t: Partial<PlannedTax>) => new Map([[tax, { area, excluded: new Map(), rates: [], ...t }]]);

describe("loading a reviewed plan of separate taxes", () => {
  it("adds a new dated rate to the history and keeps the shared keys the plan leaves out", () => {
    const { entries: next } = applyPlan("TX", entries, areas, plan({ rates: [{ rate: 0.075, from: "2026-01-01", source }] }));
    expect(next).toEqual([{ tax, shared: ["TX:additional:lodging"], rates: [
      { rate: 0.07, from: "2024-09-01", to: "2025-12-31", source },
      { rate: 0.075, from: "2026-01-01", source },
    ] }]);
  });

  it("replaces a row with the same start, and refuses rows that would still overlap", () => {
    expect(mergeRates(tax, entries[0].rates, [{ rate: 0.08, from: "2024-09-01", source }])).toEqual([{ rate: 0.08, from: "2024-09-01", source }]);
    const closed = [{ rate: 0.07, from: "2024-09-01", to: "2026-06-30", source }];
    expect(() => mergeRates(tax, closed, [{ rate: 0.075, from: "2026-01-01", source }])).toThrow(/past the row from 2026-01-01/);
  });

  it("states the tax's exclusions as the plan lists them: one it no longer lists is removed, and said so", () => {
    const { areas: next, removed } = applyPlan("TX", entries, areas, plan({}));
    expect(next).toEqual([{ ...area, taxes: [tax] }]);
    expect(removed).toEqual([`${tax} census:cousub:1`]);
    const kept = applyPlan("TX", entries, areas, plan({ excluded: new Map([["cousub", ["census:cousub:1"]]]) }));
    expect(kept.areas).toEqual(areas);
    expect(kept.removed).toEqual([]);
  });

  it("writes a fixed amount as its own row, never as a rate", () => {
    const row = rateRow({ amount: 2.5, per: "night", from: "2021-01-01", url: source.url, quote: "$2.50" });
    expect(row).toEqual({ amount: 2.5, per: "night", from: "2021-01-01", source: { url: source.url, quote: "$2.50" } });
    expect(TaxesFile.safeParse([{ tax, rates: [row] }]).success).toBe(true);
    expect(TaxesFile.safeParse([{ tax, rates: [{ ...row, rate: 0.01 }] }]).success).toBe(false);
    expect(TaxesFile.safeParse([{ tax, rates: [{ ...row, per: undefined }] }]).success).toBe(false);
  });
});
