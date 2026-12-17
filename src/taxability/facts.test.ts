import { afterAll, expect, it, vi } from "vitest";
import { AddressRateSchema, ProductDetailSchema } from "../api-schema.js";
import { app } from "../server.js";
import { TAX_CODES } from "./codes.js";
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
  expect(products.map(p => p.code)).toEqual(Object.keys(TAX_CODES).filter(c => !c.startsWith("sst.")));
  for (const p of products) expect(p.description, p.code).not.toMatch(/Streamlined definition/);
  const named = Object.entries(PRODUCTS).filter(([, [code]]) => !code.startsWith("sst."));
  expect(products.filter(p => p.sstReference !== null)).toHaveLength(named.length);
  for (const [ref, [code]] of named)
    expect(products.find(p => p.code === code)?.sstReference).toBe(Number(ref));
  expect(await get("/v1/products/hygiene.child_diaper")).toMatchObject({ sstReference: 20011, description: "Children's diapers." });
  expect((await get("/v1/products/sst.52080")).sstReference).toBe(52080);
  expect((await get("/v1/products/software.prewritten")).sstReference).toBeNull();
  expect((await get("/v1/products/food.prepared")).subcodes).toContain("food.prepared.hot");
  expect((await app.request("/v1/products/toString")).status).toBe(400);
});

it("accepts every published value through either spelling, including false", () => {
  const all = definitionsFor(new Set(Object.keys(saleFacts.shape) as FactField[]));
  expect(Object.keys(all)).toHaveLength(17);
  for (const [path, definition] of Object.entries(all)) {
    const [group, key] = path.split(".");
    for (const value of definition.type === "enum" ? definition.values : [true, false]) {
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

it("refuses conflicting, misplaced and invalid facts", async () => {
  for (const bad of [
    { use: "mixed", buyer: { use: "personal" } }, { item: { use: "personal" } },
    { buyer: { use: "private" } }, { buyer: { businessBuyer: "false" } }, { sale: null },
    { buyer: { unknown: true } }, { "buyer.use": "personal" },
  ]) expect((await app.request(saas + facts(bad))).status).toBe(400);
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
