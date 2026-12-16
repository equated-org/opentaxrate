import { describe, expect, it } from "vitest";
import type { RatePart } from "../src/rates/types.js";
import { ruleSet, taxabilityOf, type Rule, type TaxCode } from "../src/taxability/index.js";
import { readRuleFiles } from "../src/taxability/rules/index.js";
import { SELF_COLLECTED } from "../src/taxability/self-collected.js";

const rules = ruleSet(readRuleFiles().rules as Rule[]);
const date = "2026-12-16";
const sale = (state: string, rate: number, code: TaxCode, local?: RatePart, day = date) =>
  taxabilityOf({ state, parts: [{ kind: "state", code: state, rate }, ...(local ? [local] : [])] }, code, day, rules);

describe("item distinctions from state publications", () => {
  it("Texas 96-280 distinguishes a one-ounce bag of chips from a six-pack of them", () => {
    const t = sale("TX", 0.0625, "food.snack", { kind: "city", code: "city", rate: 0.02 });
    expect(t).toMatchObject({ treatment: "conditional", rate: null });
    expect(t.outcomes).toEqual(expect.arrayContaining([
      { when: expect.stringContaining("under 2.5 ounces"), rate: 0.0825 },
      { when: expect.stringContaining("multipack"), rate: 0 },
      { when: expect.stringContaining("vending machine"), rate: 0.0825 },
    ]));
    expect(sale("TX", 0.0625, "food.grocery").rate).toBe(0);
  });

  it("includes a retailer's separately stated Texas card charge on a taxable purchase", () => {
    const city: RatePart = { kind: "city", code: "city", rate: 0.02 };
    expect(sale("TX", 0.0625, "fee.card", city).rate).toBe(0.0825);
    expect(sale("TX", 0.0625, "fee.card", city, "2024-06-30").rate).toBeNull();
  });

  it("distinguishes exempt Texas water from medicine and supplement labeling cases", () => {
    expect(sale("TX", 0.0625, "food.water").rate).toBe(0);
    expect(sale("TX", 0.0625, "health.otc").outcomes).toEqual([
      { when: expect.stringContaining("FDA-compliant Drug Facts"), rate: 0 },
      { when: expect.stringContaining("no Drug Facts"), rate: 0.0625 },
    ]);
    expect(sale("TX", 0.0625, "food.supplement").outcomes).toEqual([
      { when: expect.stringContaining("Supplement Facts"), rate: 0 },
      { when: expect.stringContaining("containing CBD"), rate: 0.0625 },
    ]);
  });

  it("Florida DR-46NT distinguishes a pint or box of novelties from a quart tub", () => {
    const t = sale("FL", 0.06, "food.ice_cream");
    expect(t).toMatchObject({ treatment: "conditional", rate: null });
    expect(t.outcomes).toEqual([
      { when: expect.stringContaining("larger than one pint"), rate: 0 },
      { when: expect.stringContaining("multipack"), rate: 0.06 },
    ]);
    expect(sale("FL", 0.06, "food.ice_cream", undefined, "2025-11-30").treatment).toBe("not_researched");
  });

  it("Pennsylvania REV-717 exempts unheated grocery tea, while soda is taxable", () => {
    expect(sale("PA", 0.06, "food.tea").rate).toBe(0);
    expect(sale("PA", 0.06, "food.soft_drink").rate).toBe(0.06);
    expect(sale("TX", 0.0625, "food.tea").outcomes?.map((o) => o.rate)).toEqual([0.0625, 0]);
    expect(sale("FL", 0.06, "food.tea").outcomes?.map((o) => o.rate)).toEqual([0, 0.06]);
  });

  it("uses the New York TB-ST-65 cutoff for a 60% juice drink and taxes sparkling juice", () => {
    expect(sale("NY", 0.04, "food.juice").outcomes).toEqual([
      { when: expect.stringContaining("Carbonated, or less than 70%"), rate: 0.04 },
      { when: expect.stringContaining("Noncarbonated with 70%"), rate: 0 },
    ]);
    expect(sale("TX", 0.0625, "food.juice").rate).toBe(0);
  });

  it("applies the Illinois grocery class only for sweets that require refrigeration", () => {
    const local: RatePart = { kind: "city", code: "location", rate: 0.04, classRates: { grocery: 0.015 } };
    expect(sale("IL", 0.0625, "food.refrigerated_confection", local).rate).toBe(0.015);
    expect(sale("IL", 0.0625, "food.candy", local).rate).toBe(0.1025);
    expect(sale("IL", 0.0625, "food.refrigerated_confection", { ...local, classRates: undefined }).rate).toBeNull();
  });

  it.each([
    ["00:047", 0.04875, 0], // Kings County, NYC
    ["00:001", 0.04, 0.04], // Albany County
    ["00:017", 0.04, 0], // Chenango County outside Norwich
    ["01x:53979", 0.04, 0.04], // Norwich replaces Chenango County
  ] as const)("applies New York Publication 718-C to %s from March 2025", (code, rate, below) => {
    const part: RatePart = { kind: code.startsWith("00:") ? "county" : "city", code, rate };
    const full = Math.round((rate + 0.04) * 1e6) / 1e6;
    for (const kind of ["clothing.other", "clothing.equipment"] as const) {
      const t = sale("NY", 0.04, kind, part, "2025-03-01");
      expect(t.outcomes?.map((o) => o.rate)).toEqual([below, full, full]);
    }
    expect(sale("NY", 0.04, "clothing.accessories", part).rate).toBe(full);
    expect(new Set(sale("NY", 0.04, "clothing", part).outcomes?.map((o) => o.rate))).toEqual(new Set([below, full]));
  });

  it("keeps the state dining rule out of Colorado self-collected cities without a researched override", () => {
    for (const code of Object.keys(SELF_COLLECTED.CO.parts)) {
      const city: RatePart = { kind: "city", code, rate: 0.02 };
      for (const item of ["food.prepared.dine_in", "food.prepared.hot", "food.catering"] as const) {
        const t = sale("CO", 0.029, item, city);
        expect(t.taxes[0].tax).toBe("CO:administered");
        const local = t.taxes.find((g) => g.parts.includes(code))!;
        if (local.rule) expect(local.tax).toBe(`CO:local:${code}`);
        else expect(t).toMatchObject({ treatment: "not_researched", rate: null });
      }
    }
  });
});
