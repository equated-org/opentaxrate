/**
 * /v1/openapi.json, and real answers read back through the schemas it's
 * generated from. Parsing strips what a schema doesn't name, so an answer
 * equal to its parse has no field the spec leaves out. No database: a
 * statewide state answers without one.
 */
import { describe, expect, it, vi } from "vitest";
import { DOCS_NAV, type DocsLink } from "../client/src/lib/docs/nav.js";
import { RATE_CLASSES, isRateClass } from "./rates/types.js";
import { z } from "@hono/zod-openapi";
import { AddressRateSchema, ErrorSchema, ProductDetailSchema, ProductMatchSchema, RatePartSchema } from "./api-schema.js";

// No database: the products route reads no rules here, so its facts are empty.
vi.mock("./taxability/rules/index.js", async (original) => ({ ...(await original<object>()), loadRules: async () => new Map() }));

const { app } = await import("./server.js");
const DC = "/v1/rate?state=DC&street=1350+Pennsylvania+Ave+NW&city=Washington&date=2026-10-21";

describe("/v1/openapi.json", () => {
  it("describes the rate lookup, both ways of giving the address, and its answers", async () => {
    const response = await app.request("/v1/openapi.json");
    expect(response.status).toBe(200);
    const spec = await response.json();
    expect(spec.openapi).toBe("3.1.0");
    const rate = spec.paths["/v1/rate"].get;
    expect(rate.parameters.map((p: { name: string }) => p.name)).toEqual(["address", "state", "street", "city", "zip", "date", "code", "site", "facts", "describe", "detail", "include"]);
    expect(Object.keys(rate.responses)).toEqual(["200", "400", "401", "402", "403", "422", "429", "502", "504"]);
    expect(rate.responses["200"].content["application/json"].schema).toEqual({ anyOf: [{ $ref: "#/components/schemas/AddressRate" }, { $ref: "#/components/schemas/RateSummary" }] });
    expect(spec.paths["/v1/coverage"].get.responses["200"]).toBeDefined();
    expect(Object.keys(spec.components.schemas)).toEqual(expect.arrayContaining(["AddressRate", "RatePart", "Taxability", "Regions", "Trace", "Error", "Coverage"]));
    expect(Object.keys(spec.components.securitySchemes)).toEqual(["bearer", "apiKey"]);
    // The code parameter names every code, the newest included.
    const code = rate.parameters.find((p: { name: string }) => p.name === "code");
    for (const c of ["goods.general", "clothing", "clothing.accessories", "clothing.equipment", "clothing.other", "alcohol", "alcohol.off_premises", "alcohol.on_premises", "rental", "service.goods", "service.goods.repair", "service.goods.cleaning", "service.goods.other", "nontaxable"])
      expect(code.description, c).toContain(c);
    // Named codes only: Streamlined sst.NNNNN codes are accepted but not enumerated.
    expect(JSON.stringify(spec)).not.toMatch(/sst\.\d/);
  });
});

// The docs sidebar names every public route, so the reference can't fall
// behind the spec: a new route fails here until /docs documents it.
it("lists every route in the spec in the docs navigation", async () => {
  const spec = await (await app.request("/v1/openapi.json")).json();
  const flat = (links: DocsLink[]): string[] => links.flatMap((l) => [l.title, ...flat(l.links ?? [])]);
  const titles = flat(DOCS_NAV.flatMap((g) => g.links));
  const routes = Object.entries(spec.paths as Record<string, object>).flatMap(([path, ops]) => Object.keys(ops).map((m) => `${m.toUpperCase()} ${path}`));
  expect(routes.length).toBeGreaterThan(0);
  for (const route of [...routes, "GET /v1/openapi.json"]) expect(titles, route).toContain(route);
});

describe("answers fit the spec", () => {
  const fits = async (url: string) => {
    const body = await (await app.request(url)).json();
    expect(AddressRateSchema.parse(body)).toEqual(body);
  };

  it("a rate", () => fits(DC));
  it("a rate with its trace and regions", () => fits(`${DC}&include=trace,regions`));
  it("a rate asked as one line", () => fits(`/v1/rate?address=${encodeURIComponent("1350 Pennsylvania Ave NW, Washington, DC")}&date=2026-10-21`));

  it("a refusal and a bad request", async () => {
    for (const [url, status] of [
      ["/v1/rate?state=ZZ&street=1+Main+St&city=Unknown", 422],
      ["/v1/rate?street=1+Main+St", 400],
      [`/v1/rate?address=${encodeURIComponent("1 Main St")}`, 400],
    ] as const) {
      const response = await app.request(url);
      expect(response.status).toBe(status);
      const body = await response.json();
      expect(ErrorSchema.parse(body)).toEqual(body);
    }
  });
});

it("rejects invalid or ambiguous facts before lookup", async () => {
  for (const [code, facts] of [
    ["", "{}"], ["software.saas,food.candy", "{}"], ["software.saas&describe=rent", "{}"],
    ["software.saas", "invalid"], ["software.saas", '{"use":"other"}'], ["software.saas", '{"rate":0}'],
  ]) {
    const response = await app.request(`${DC}&code=${code}&facts=${encodeURIComponent(facts)}`);
    expect(response.status).toBe(400);
  }
});

it("preserves every catalog class in both fixed and conditional rate responses", () => {
  for (const key of RATE_CLASSES) {
    expect(key).toMatch(/^[a-z][a-z0-9_]*$/);
    expect(isRateClass(key)).toBe(true);
    const part = { kind: "city", code: "01:7", rate: 0.04, ids: {} };
    for (const fields of [
      { classRates: { [key]: 0 } },
      { classCases: { [key]: [{ when: "Eligible", rate: 0.01 }] } },
    ]) {
      const answer = { ...part, ...fields };
      expect(RatePartSchema.parse(answer)).toEqual(answer);
    }
  }
  expect(isRateClass("constructor")).toBe(false);
  expect(isRateClass("unregistered_class")).toBe(false);
});

describe("products and catalog mappings", () => {
  it("lists a product's codes in each catalog, as the spec says", async () => {
    const response = await app.request("/v1/products/software.saas");
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(ProductDetailSchema.parse(body)).toEqual(body);
    expect(Object.keys(body.mappings)).toEqual(["streamlined", "stripe", "taxjar", "avalara"]);
    expect(body.mappings.stripe).toContainEqual(expect.objectContaining({ code: "txcd_10103001", fit: "narrower", safe: true, facts: { "buyer.use": "business" } }));
  });

  it("answers a catalog's code with the codes it maps to, closest first", async () => {
    const body = await (await app.request("/v1/products?from=stripe:10103001")).json();
    expect(z.array(ProductMatchSchema).parse(body)).toEqual(body);
    expect(body).toEqual([expect.objectContaining({ code: "software.saas", match: expect.objectContaining({ catalog: "stripe", code: "txcd_10103001", fit: "narrower", safe: true, facts: { "buyer.use": "business" } }) })]);
    const both = await (await app.request("/v1/products?from=taxjar:20010")).json();
    expect(both.map((p: { match: { fit: string } }) => p.match.fit)).toEqual(["narrower", "broader", "broader"]);
    expect(both.some((p: { match: { safe?: true } }) => p.match.safe)).toBe(false);
    expect(await (await app.request("/v1/products?from=avalara:ZZ999999")).json()).toEqual([]);
    const all = await (await app.request("/v1/products")).json();
    expect(all.length).toBeGreaterThan(100);
    expect(all[0].match).toBeUndefined();
  });

  it("refuses from= without a known catalog", async () => {
    for (const from of ["txcd_10103001", "vertex:123", "stripe:"]) {
      const response = await app.request(`/v1/products?from=${encodeURIComponent(from)}`);
      expect(response.status, from).toBe(400);
      const body = await response.json();
      expect(ErrorSchema.parse(body)).toEqual(body);
    }
  });
});
