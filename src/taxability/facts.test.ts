import { afterAll, expect, it, vi } from "vitest";
import { AddressRateSchema, ProductDetailSchema } from "../api-schema.js";
import { app } from "../server.js";
import { isPublicCode, TAX_CODES } from "./codes.js";
import { definitionsFor, parseFacts, saleFacts, type FactField } from "./facts.js";
import { PRODUCTS } from "./matrix-products.js";
import { loadRules, ruleSet } from "./rules/index.js";

const { key, log } = vi.hoisted(() => {
  const key = "otr_master_" + "ab".repeat(24);
  vi.stubEnv("OPENTAXRATE_MASTER_KEYS", "products=" + key);
  return { key, log: vi.fn() };
});
afterAll(() => vi.unstubAllEnvs());
vi.mock("../requests.js", async importOriginal => ({
  ...await importOriginal<typeof import("../requests.js")>(),
  cachedAnswer: async () => undefined,
  logRequest: log,
}));

vi.mock("./rules/index.js", async importOriginal => ({
  ...await importOriginal<typeof import("./rules/index.js")>(),
  loadRules: vi.fn(),
}));

// DC has a statewide rate, so only the rule store needs a fixture.
vi.mocked(loadRules).mockResolvedValue(ruleSet([{
  tax: "DC", code: "software.saas", from: "2020-01-01", fromIs: "effective",
  summary: "Example software rule", citations: [], treatment: "conditional",
  conditions: [
    { when: "Personal", treatment: "taxable", resolve: { kind: "facts", match: [{ use: "personal" }] } },
    { when: "Business", treatment: "exempt", resolve: { kind: "facts", match: [{ use: "business", businessBuyer: true }] } },
  ],
}]));

const url = "/v1/rate?state=DC&street=1350+Pennsylvania+Ave+NW&city=Washington&date=2026-12-16";
const saas = url + "&code=software.saas";
const facts = (value: unknown) => "&facts=" + encodeURIComponent(JSON.stringify(value));
async function get(path: string) {
  const res = await app.request(path);
  expect(res.status).toBe(200);
  return res.json();
}

it("lists only named codes, keeps their SST references and still answers for an sst code", async () => {
  const products: Array<{ code: string; description: string; sstReference: number | null }> = await get("/v1/products");
  expect(products.map(p => p.code)).toEqual(Object.keys(TAX_CODES).filter(isPublicCode));
  for (const p of products) expect(p.description, p.code).not.toMatch(/Streamlined definition/);
  const named = Object.entries(PRODUCTS).filter(([, [code]]) => isPublicCode(code));
  expect(products.filter(p => p.sstReference !== null)).toHaveLength(named.length);
  for (const [ref, [code]] of named)
    expect(products.find(p => p.code === code)?.sstReference).toBe(Number(ref));
  expect(await get("/v1/products/hygiene.child_diaper")).toMatchObject({ sstReference: 20011, description: "Children's diapers." });
  expect((await get("/v1/products/sst.52080")).sstReference).toBe(52080);
  expect(products.some(p => p.code === "hygiene.oral")).toBe(false);
  expect((await get("/v1/products/hygiene.oral")).sstReference).toBe(51300);
  // A raw row code production accepted before its row got a named code.
  expect(await get("/v1/products/sst.51300")).toMatchObject({ code: "sst.51300", sstReference: 51300 });
  expect((await get("/v1/products/travel.parking")).subcodes).not.toContain("travel.parking.residential");
  expect((await get("/v1/products/software.prewritten")).sstReference).toBeNull();
  expect((await get("/v1/products/food.prepared")).subcodes).toContain("food.prepared.hot");
  expect((await app.request("/v1/products/toString")).status).toBe(400);
});

it("accepts every published value through either spelling, including false", () => {
  const all = definitionsFor(new Set(Object.keys(saleFacts.shape) as FactField[]));
  expect(Object.keys(all)).toHaveLength(Object.keys(saleFacts.shape).length);
  for (const [path, definition] of Object.entries(all)) {
    const [group, key] = path.split(".");
    // A number's bounds are values too: 0 must survive both spellings.
    const values = definition.type === "enum" ? definition.values
      : definition.type === "number" ? [definition.min, definition.max ?? 1000] : [true, false];
    for (const value of values) {
      const flat = { [key]: value };
      const nested = { [group]: flat };
      expect(parseFacts(flat)).toEqual(flat);
      expect(parseFacts(nested)).toEqual(flat);
      expect(parseFacts({ ...flat, ...nested })).toEqual(flat);
    }
  }
});

it("offers typed facts only when requested and only for remaining alternatives", async () => {
  const product = ProductDetailSchema.parse(await get("/v1/products/software.saas"));
  expect(product.facts).toEqual({
    "buyer.use": { type: "enum", values: ["personal", "business", "mixed"], question: expect.any(String) },
    "buyer.businessBuyer": { type: "boolean", question: expect.any(String) },
  });
  const previous = await get(saas);
  const expanded = await get(saas + "&include=facts");
  expect(AddressRateSchema.parse(expanded)).toEqual(expanded);
  const item = expanded.taxability["software.saas"];
  expect(item.neededFacts).toEqual(product.facts);
  delete item.neededFacts;
  expect(expanded).toEqual(previous);
  const partial = await get(saas + "&include=facts" + facts({ buyer: { use: "business" } }));
  expect(Object.keys(partial.taxability["software.saas"].neededFacts)).toEqual(["buyer.businessBuyer"]);
  const legacy = await get(saas + facts({ use: "business", businessBuyer: true }));
  const grouped = await get(saas + "&include=facts" + facts({ buyer: { use: "business", businessBuyer: true } }));
  expect(grouped).toEqual(legacy);
  expect(grouped.taxability["software.saas"].rate).toBe(0);
});

it("retains the original product keys on multi-code requests", async () => {
  const codes = ["goods.general", "delivery.taxable_goods", "delivery.exempt_goods"];
  const answer = await get(url + "&code=" + codes.join(","));
  expect(Object.keys(answer.taxability)).toEqual(codes);
  expect(JSON.stringify(answer)).not.toContain("neededFacts");
});

it("takes a number within its bounds and nothing else for a number field", () => {
  expect(parseFacts({ sale: { sellerPreparedFoodShare: 80 }, item: { unitPrice: 109.99, servings: 6, abv: 0 } }))
    .toEqual({ sellerPreparedFoodShare: 80, unitPrice: 109.99, servings: 6, abv: 0 });
  expect(parseFacts({ sellerPreparedFoodShare: 100, sellerAnnualSales: 2_500_000, sellerRooms: 0, rentalDays: 0.5 }))
    .toEqual({ sellerPreparedFoodShare: 100, sellerAnnualSales: 2_500_000, sellerRooms: 0, rentalDays: 0.5 });
  expect(() => parseFacts({ abv: 0, item: { abv: 5 } })).toThrow("Conflicting");
  for (const bad of [
    { sellerPreparedFoodShare: 100.1 }, { sellerPreparedFoodShare: -1 }, { sellerPreparedFoodShare: "80" },
    { sellerPreparedFoodShare: { gt: 50 } }, { sellerPreparedFoodShare: true }, { sellerPreparedFoodShare: null },
    { abv: 101 }, { unitPrice: -0.01 }, { sellerAnnualSales: -1 }, { rentalDays: -1 },
    { servings: 1.5 }, { servings: -1 }, { sellerRooms: 49.5 },
    { sale: { unitPrice: 5 } }, { item: { sellerRooms: 5 } },
  ]) expect(() => parseFacts(bad), JSON.stringify(bad)).toThrow();
  expect(() => parseFacts(JSON.parse('{"unitPrice":1e999}'))).toThrow();
  expect(definitionsFor(new Set<FactField>(["sellerPreparedFoodShare", "unitPrice", "servings"]))).toEqual({
    "item.servings": { type: "number", unit: "count", min: 0, integer: true, question: expect.any(String) },
    "item.unitPrice": { type: "number", unit: "dollars", min: 0, question: expect.any(String) },
    "sale.sellerPreparedFoodShare": { type: "number", unit: "percent", min: 0, max: 100, question: expect.any(String) },
  });
});

it("describes the sale in general terms: no field names a city, state or law", () => {
  expect(Object.keys(saleFacts.shape).filter(k => /chicago|illinois|mpea|michigan|mpls|giants|minneapolis/i.test(k))).toEqual([]);
  for (const gone of ["chicagoPlaceForEating", "illinoisRetailTaxable", "mpeaReceiptsOverHalf", "lakeMichiganRoundTrip",
    "mplsFoodSeller", "mplsWineZoneExemption", "publicLivePerformance", "giantsRidgeFoodSeller"])
    expect(() => parseFacts({ [gone]: true }), gone).toThrow();
});

it("refuses conflicting, misplaced and invalid facts", async () => {
  for (const bad of [
    { use: "mixed", buyer: { use: "personal" } }, { item: { use: "personal" } },
    { buyer: { use: "private" } }, { buyer: { businessBuyer: "false" } }, { sale: null },
    { buyer: { unknown: true } }, { "buyer.use": "personal" },
    { sale: { sellerPreparedFoodShare: 101 } }, { sale: { sellerPreparedFoodShare: "80" } }, { sale: { mplsFoodSeller: true } },
  ]) expect((await app.request(saas + facts(bad))).status).toBe(400);
  expect((await app.request(saas + facts({ sale: { sellerPreparedFoodShare: 80 } }))).status).toBe(200);
});

it("keeps flat and grouped keyed requests interchangeable in history and separates opt-in responses", async () => {
  const headers = { "x-api-key": key };
  const flat = facts({ use: "business" });
  const nested = facts({ buyer: { use: "business" } });
  for (const query of [flat, nested, nested + "&include=facts"]) {
    expect((await app.request(saas + query, { headers })).status).toBe(200);
  }
  const [a, b, expanded] = log.mock.calls.map(([, entry]) => entry);
  expect(a.answerKey).toBe(b.answerKey);
  expect(a.query).toEqual(b.query);
  expect(a.response).toEqual(b.response);
  expect(expanded.answerKey).not.toBe(a.answerKey);
  expect(expanded.response.taxability["software.saas"].neededFacts["buyer.businessBuyer"].type).toBe("boolean");
});

it("publishes the discovery contract in OpenAPI", async () => {
  const spec = await get("/v1/openapi.json");
  expect(spec.paths["/v1/products"].get.responses["200"]).toBeDefined();
  expect(spec.paths["/v1/products/{code}"].get.responses["200"]).toBeDefined();
  expect(spec.components.schemas.FactDefinitions.additionalProperties).toBeDefined();
  expect(spec.components.schemas.Taxability.properties.neededFacts).toBeDefined();
});

it("tests an enum by one value, by any of several, or by any but some", async () => {
  const { both, factMatch, holds } = await import("./facts.js");
  const { validDecisions } = await import("./decisions.js");
  expect(holds("bar", { in: ["restaurant", "bar"] })).toBe(true);
  expect(holds("grocery", { in: ["restaurant", "bar"] })).toBe(false);
  expect(holds("grocery", { not: ["restaurant", "bar"] })).toBe(true);
  expect(holds("bar", { not: ["restaurant", "bar"] })).toBe(false);
  // An unknown value never passes "any other".
  expect(holds(undefined, { not: ["restaurant"] })).toBe(false);
  // What two tests share: nothing, one value, several, or what either leaves out.
  expect(both<"sellerType">("bar", { not: ["bar"] })).toBeNull();
  expect(both<"sellerType">({ in: ["restaurant", "bar"] }, { in: ["bar", "bakery"] })).toBe("bar");
  expect(both<"sellerType">({ in: ["restaurant", "bar", "bakery"] }, { not: ["bakery"] })).toEqual({ in: ["restaurant", "bar"] });
  expect(both<"sellerType">({ not: ["bar"] }, { not: ["bakery"] })).toEqual({ not: ["bar", "bakery"] });
  expect(factMatch.safeParse({ sellerType: { in: ["restaurant", "bar"] } }).success).toBe(true);
  expect(factMatch.safeParse({ sellerType: { in: ["restaurant", "diner"] } }).success).toBe(false);
  expect(factMatch.safeParse({ heated: { not: [true] } }).success).toBe(false);

  const facts = (match: object[]) => ({ kind: "facts" as const, match }) as never;
  const restaurant = { when: "A restaurant or bar", treatment: "taxable" as const, resolve: facts([{ sellerType: { in: ["restaurant", "bar"] } }]) };
  // "Any other seller" is apart from the sellers named, and stays so when the field gains a value.
  expect(validDecisions({ treatment: "conditional", conditions: [restaurant,
    { when: "Any other seller", treatment: "exempt", resolve: facts([{ sellerType: { not: ["restaurant", "bar"] } }]) }] })).toBe(true);
  // Two branches a sale can fall in at once must give one answer.
  const hot = (treatment: "taxable" | "exempt") => ({ when: "Sold hot", treatment, resolve: facts([{ heated: true }]) });
  expect(validDecisions({ treatment: "conditional", conditions: [restaurant, hot("taxable")] })).toBe(true);
  expect(validDecisions({ treatment: "conditional", conditions: [restaurant, hot("exempt")] })).toBe(false);
});

it("keeps prescription-only status independent of a prescription used for the sale", () => {
  expect(parseFacts({ item: { prescription: true, prescriptionRequired: false } }))
    .toEqual({ prescription: true, prescriptionRequired: false });
  expect(parseFacts({ item: { prescription: true } })).toEqual({ prescription: true });
});
