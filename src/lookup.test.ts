import { afterEach, describe, expect, it, vi } from "vitest";
const { locator, regional } = vi.hoisted(() => ({ locator: vi.fn(), regional: vi.fn() }));
vi.mock("./geocoding/index.js", () => ({ createLocator: () => locator }));
vi.mock("./regions.js", () => ({ regionsAt: regional }));
import { addressRates, type AddressRate } from "./rates/index.js";
import { lookUpRate } from "./lookup.js";

const point = { lon: -122.35, lat: 47.62, accuracy: "rooftop" as const };
const query = { state: "wa", street: "400 Broad St", city: "Seattle", date: "2026-10-22" };
const rate = { state: "WA", rate: 0.1055, stateRate: 0.065, localRate: 0.0405, parts: [], match: "street", locationIds: {} } as unknown as AddressRate;
afterEach(() => { vi.restoreAllMocks(); locator.mockReset(); regional.mockReset(); });

describe("regional lookup integration", () => {
  it("leaves unexpanded answers and street lookups unchanged", async () => {
    vi.spyOn(addressRates, "at").mockResolvedValue(rate);
    expect(await lookUpRate(query)).toBe(rate);
    expect(locator).not.toHaveBeenCalled();
    expect(regional).not.toHaveBeenCalled();
  });
  it("reuses the final refined point without invoking another geocode", async () => {
    locator.mockResolvedValueOnce({ ...point, accuracy: "interpolated" }).mockResolvedValueOnce(point);
    vi.spyOn(addressRates, "at").mockImplementation(async q => {
      await q.locate!();
      await q.locate!({ marginUnder: 30 });
      return rate;
    });
    regional.mockImplementation(async (state, date, locate) => {
      expect(state).toBe("WA");
      expect(date).toBe(query.date);
      expect(await locate()).toEqual(point);
      return { matches: [], coverage: [] };
    });
    const answer = await lookUpRate(query, { regions: true });
    expect(locator).toHaveBeenCalledTimes(2);
    expect(answer).toEqual({ ...rate, regions: { matches: [], coverage: [] } });
    expect(rate).not.toHaveProperty("regions");
  });
  it("lets the regional evaluator request placement after a street-only tax match", async () => {
    vi.spyOn(addressRates, "at").mockResolvedValue(rate);
    locator.mockResolvedValue(point);
    regional.mockImplementation(async (_state, _date, locate) => {
      expect(await locate()).toEqual(point);
      return { matches: [], coverage: [] };
    });
    expect((await lookUpRate(query, { regions: true })).rate).toBe(rate.rate);
    expect(locator).toHaveBeenCalledTimes(1);
  });
});

it("places the address for a separate tax, on-site or not, and never carries a point to another request", async () => {
  const policy = await import("./taxability/index.js");
  const geography = await import("./taxability/geography.js");
  const rules = policy.ruleSet([{
    tax:"WA:additional:example",code:"goods.general",from:"2020-01-01",fromIs:"effective",
    treatment:"special_rate",rate:0.01,summary:"Sample",conditions:[],citations:[]
  }], new Map([["WA:additional:example",{scopes:[],rates:[]}]]));
  rules.areaVersion = "batch";
  vi.spyOn(policy,"loadRules").mockResolvedValue(rules);
  const match = vi.spyOn(geography,"matchSellerAreas").mockResolvedValue(new Map([["seller",new Map()]]));
  locator.mockResolvedValueOnce(point).mockResolvedValueOnce(null);
  vi.spyOn(addressRates,"at").mockImplementationOnce(async q => { await q.locate!(); return rate; }).mockResolvedValue(rate);
  const sale = {...query,site:"seller" as const,codes:["goods.general" as const]};
  await lookUpRate(sale);
  await lookUpRate({...sale,street:"A different address"});
  // Without site=seller the address still places the tax's area (where the
  // buyer receives the sale): a fresh request locates again.
  await lookUpRate({...sale,site:undefined});
  expect(match).toHaveBeenCalledExactlyOnceWith(query.date,"batch",[expect.objectContaining({lon:point.lon,lat:point.lat})]);
  expect(locator).toHaveBeenCalledTimes(3);
});
