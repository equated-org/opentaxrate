import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { addressRates, type RatePart } from "../src/rates/index.js";

// Simulate missing tax-area coverage without Postgres. Use the real CDTFA
// response parser, with both HTTP endpoints served by the fixture below.
vi.mock("../src/rates/names.js", () => ({ describeParts: (_: string, parts: RatePart[]) => parts }));
vi.mock(import("../src/rates/california.js"), async (original) => ({
  ...await original(),
  californiaIndexedOn: async () => false,
}));

const address = { state: "CA", street: "1 Test Street", city: "Fixture", zip: "99999" };
const response = () => Response.json({
  taxRateInfo: [{ rate: 0.0775, tac: "19034D900000" }],
  geocodeInfo: { matchCodes: ["Good"], confidence: "High", calcMethod: "Rooftop" },
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-01T07:59:59Z")); // December 31 in California
  vi.stubGlobal("fetch", vi.fn(async () => response()));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each(["2026-12-30", "2027-01-01"])("declines %s before either undated CDTFA request", async (date) => {
  await expect(addressRates.at(address, date)).rejects.toMatchObject({ status: 422 });
  const locate = vi.fn();
  await expect(addressRates.at({ ...address, zip: null, locate }, date)).rejects.toMatchObject({ status: 422 });
  expect(locate).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it("allows the live rate for California's current day even when UTC has rolled over", async () => {
  const result = await addressRates.at(address, "2026-12-31");
  expect(result).toMatchObject({
    match: "authority",
    rate: 0.0775,
    locationIds: { "Tax Area Code": "19034D900000", "Local Tax Area Code": "19034" },
    source: "CDTFA lookup for tax area 19034D900000 on 2026-12-31",
  });
});

it("declines a point lookup spanning California midnight", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => {
    vi.setSystemTime(new Date("2027-01-01T08:00:00Z"));
    return response();
  }));
  const locate = async () => ({ lon: -119.5, lat: 38.5, accuracy: "rooftop" as const });
  await expect(addressRates.at({ ...address, zip: null, locate }, "2026-12-31"))
    .rejects.toMatchObject({ status: 422, message: expect.stringContaining("2026-12-31") });
  expect(fetch).toHaveBeenCalled();
});
