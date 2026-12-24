import { expect, it } from "vitest";
import { check, heldOut, readPool, unseenRates, untested, type Site, type Written } from "./freeze.mjs";

const region = (geoid: string, name: string, edge = 500) => ({ geoid, name, edge });
const site = (over: Partial<Site> = {}): Site => ({ state: "IL", street: "1 Main St", city: "Chicago", zip: "60606", lon: -87.6, lat: 41.8,
  regions: [region("county:17031", "Cook County"), region("place:1714000", "Chicago city")], ...over });
const pool = new Map([
  ["in", site()],
  ["edge", site({ regions: [region("county:17031", "Cook County", 12)] })],
  ["out", site({ city: "Aurora", regions: [region("county:17089", "Kane County"), region("place:1703012", "Aurora city")] })],
]);
const sale = (over: Partial<Written> = {}): Written => ({ state: "IL", date: "2026-12-18", code: "food.prepared.dine_in", facts: "A restaurant serves lunch.",
  given: { sale: { sellerType: "restaurant" } }, addressId: "in", expected: { state: "taxed" }, sources: [{ url: "https://example.gov", quote: "Meals are taxed." }], ...over });
const levy = { geoid: "place:1714000", levy: "restaurant tax", rate: 0.005, base: "on_top" };
const run = (...cases: Written[]) => check(cases, pool, (_, quote) => quote === "Meals are taxed.");
const why = (over: Partial<Written>) => run(sale(over)).problems.map((p) => p.replace(/^.*?\): /, ""));

it("fills in the address, its places and the split, in the scorer's format", () => {
  const { problems, cases: [c] } = run(sale({ expected: { state: "taxed", levies: [levy] } }));
  expect(problems).toEqual([]);
  expect(c).toMatchObject({ primary: "place:1714000", general: null, address: { id: "in", street: "1 Main St" },
    regions: [{ geoid: "county:17031", name: "Cook County" }, { geoid: "place:1714000", name: "Chicago city" }],
    expected: { levies: [{ ...levy, name: "Chicago city" }] } });
  expect(c.split).toBe(heldOut("IL", "food.prepared.dine_in", "place:1714000") ? "heldout" : "dev");
  expect(c.address).not.toHaveProperty("regions");
});

it("refuses a case that can't be trusted", () => {
  expect(why({ sources: [{ url: "https://example.gov", quote: "Made up." }] })).toEqual(["quote not on a filed copy of https://example.gov"]);
  expect(why({ sources: [] })).toEqual(["no source"]);
  expect(why({ addressId: "edge" })).toEqual(["address within 60 m of a boundary"]);
  expect(why({ addressId: "nowhere" })).toEqual(["address not in the pool for this state"]);
  expect(why({ expected: {} })).toEqual(["expects nothing"]);
  expect(why({ expected: { levies: [{ ...levy, geoid: "place:1703012" }] } })).toEqual(["the address isn't in place:1703012"]);
  expect(why({ expected: { levies: [{ ...levy, rate: 6 }] } })).toEqual(["rate 6: write 6% as 0.06"]);
  expect(why({ expected: { state: "taxed", leviesComplete: true } })).toEqual(["leviesComplete needs completeBecause, and levies ([] for none)"]);
  expect(why({ expected: { state: "taxed", levysComplete: true } as never })).toEqual(["unknown field expected.levysComplete"]);
  expect(why({ missingFacts: ["price"] } as never)).toEqual(["unknown field missingFacts"]);
  expect(why({ expected: { rate: 0.1 } })).toEqual(["a combined rate needs leviesComplete, and general with a labelDate equal to date"]);
});

it("refuses only requests the API refuses, not facts our rules ignore", () => {
  expect(why({ code: "food.sandwich" })).toContain("not a public product code");
  expect(why({ given: { sale: { sellerType: "spaceport" } } })).toContain("the API refuses these facts");
  expect(why({ code: "goods.general", given: { buyer: { use: "personal" } } })).toEqual([]);
});

it("refuses one request with two answers, whatever order its facts are in", () => {
  const facts = { sellerType: "restaurant", consumption: "on_premises" }, turned = { consumption: "on_premises", sellerType: "restaurant" };
  expect(run(sale({ given: { sale: facts } }), sale({ given: { sale: turned }, expected: { state: "not_taxed" } })).problems[0]).toContain("two answers");
});

it("names local taxes never tested outside their place or on another product", () => {
  const complete = { leviesComplete: true, levies: [] }, completeBecause = "The register lists every one.";
  const taxed = sale({ completeBecause, expected: { state: "taxed", ...complete, levies: [levy] } });
  expect(untested(run(taxed).cases)).toHaveLength(2);
  const outside = sale({ addressId: "out", completeBecause, expected: { state: "taxed", ...complete } });
  const other = sale({ code: "goods.general", given: {}, completeBecause, expected: { state: "taxed", ...complete } });
  expect(untested(run(taxed, outside, other).cases)).toEqual([]);
});

it("points out a rate the quotes don't show", () => {
  const at = (rate: number, quote: string) => unseenRates(check([sale({ expected: { levies: [{ ...levy, rate }] }, sources: [{ url: "https://example.gov", quote }] })], pool, () => true).cases).length;
  expect([at(0.03, "a tax of 3% applies"), at(0.03, "at the rate of three percent"), at(0.0625, "rate is .0625 of receipts"), at(0.005, "as of 2020: .5%")]).toEqual([0, 0, 0, 0]);
  expect(at(0.07, "a tax of 3% applies")).toBe(1);
});

it("reads quoted pool rows and keeps only governments", () => {
  const regions = JSON.stringify([
    { region: "census:county:08031", kind: "county", class: "H6", name: "Denver County", edge: 900 },
    { region: "census:place:0820000", kind: "place", class: "C1", name: "Denver city", edge: 80 },
    { region: "census:cousub:0803191007", kind: "cousub", class: "Z5", name: "Denver CCD", edge: 3 },
  ]).replaceAll('"', '""');
  const row = (id: string, near: string) => `${id},CO,"1 Main St, Unit 2",Denver,80202,-104.9,39.7,"${regions}",${near}`;
  const read = readPool(`id,state,street,city,zip,lon,lat,regions,near\r\n${row("0123456789abcdefXYZ", "")}\n${row("near", "census:place:1")}`, new Set(["0123456789abcdef", "near"]));
  expect(read.get("0123456789abcdef")).toEqual({ state: "CO", street: "1 Main St, Unit 2", city: "Denver", zip: "80202", lon: -104.9, lat: 39.7,
    regions: [region("county:08031", "Denver County", 900), region("place:0820000", "Denver city", 80)] });
  expect(read.get("near")!.regions.every((r) => r.edge === 0)).toBe(true);
});
