/**
 * The suggestion relay: what it asks Photon (and, for country=ca, Pelias)
 * for, what it hands back, and how it answers when either fails. Both are
 * stubs; no network.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { suggestFromEnv } from "../src/suggest.js";

function appWith(fetchImpl: typeof fetch) {
  vi.stubGlobal("fetch", fetchImpl);
  const app = new Hono();
  app.get("/v1/suggest", suggestFromEnv({ OPENTAXRATE_PHOTON_URL: "http://photon.internal:2322/" })!);
  return app;
}

afterEach(() => vi.unstubAllGlobals());

describe("suggestFromEnv", () => {
  it("is off without a Photon URL", () => {
    expect(suggestFromEnv({})).toBeUndefined();
  });

  it("relays the query, known layers and bbox, and returns Photon's answer unchanged", async () => {
    const asked: string[] = [];
    const body = { type: "FeatureCollection", features: [{ properties: { housenumber: "1100" } }] };
    const app = appWith(async (url) => {
      asked.push(String(url));
      return Response.json(body);
    });
    const r = await app.request("/v1/suggest?q=1100+Congress&limit=8&bbox=-180,17,-64,72&layer=house&layer=street&layer=bogus");
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual(body);
    const u = new URL(asked[0]);
    expect(u.origin + u.pathname).toBe("http://photon.internal:2322/api");
    expect(u.searchParams.get("q")).toBe("1100 Congress");
    expect(u.searchParams.get("limit")).toBe("8");
    expect(u.searchParams.getAll("layer")).toEqual(["house", "street"]);
    expect(u.searchParams.get("bbox")).toBe("-180,17,-64,72");
  });

  it("refuses a missing query and an oversized limit", async () => {
    const app = appWith(async () => Response.json({}));
    expect((await app.request("/v1/suggest")).status).toBe(400);
    expect((await app.request("/v1/suggest?q=x&limit=500")).status).toBe(400);
  });

  it("answers 502 when Photon fails and 504 when it can't be reached", async () => {
    expect((await appWith(async () => new Response("no", { status: 500 })).request("/v1/suggest?q=x")).status).toBe(502);
    expect((await appWith(async () => { throw new Error("down"); }).request("/v1/suggest?q=x")).status).toBe(504);
  });
});

describe("suggestFromEnv with country", () => {
  const BOTH = { OPENTAXRATE_PHOTON_URL: "http://photon.internal:2322/", PELIAS_URL: "http://pelias.internal:4000/" };

  function app(env: NodeJS.ProcessEnv, fetchImpl: typeof fetch = async () => Response.json({})) {
    vi.stubGlobal("fetch", fetchImpl);
    const a = new Hono();
    a.get("/v1/suggest", suggestFromEnv(env)!);
    return a;
  }

  function recording(body: unknown = { type: "FeatureCollection", features: [] }) {
    const asked: URL[] = [];
    const impl: typeof fetch = async (url) => {
      asked.push(new URL(String(url)));
      return Response.json(body);
    };
    return { asked, impl };
  }

  it("is on with only a Pelias URL", () => {
    expect(suggestFromEnv({ PELIAS_URL: "http://pelias.internal:4000" })).toBeDefined();
  });

  it("sends country=ca to Pelias autocomplete and returns its answer unchanged", async () => {
    const body = { type: "FeatureCollection", features: [{ properties: { housenumber: "100", street: "Queen St W", region_a: "ON" } }] };
    const { asked, impl } = recording(body);
    const r = await app(BOTH, impl).request("/v1/suggest?q=100+queen+st+w+tor&limit=3&country=CA");
    expect(r.status).toBe(200);
    expect(r.headers.get("Cache-Control")).toBe("public, max-age=300");
    expect(await r.json()).toEqual(body);
    const u = asked[0];
    expect(u.origin + u.pathname).toBe("http://pelias.internal:4000/v1/autocomplete");
    expect(u.searchParams.get("text")).toBe("100 queen st w tor");
    expect(u.searchParams.get("size")).toBe("3");
    expect(u.searchParams.get("boundary.country")).toBe("CA");
    expect(u.searchParams.get("layers")).toBe("address");
    expect(u.searchParams.get("lang")).toBe("en");
  });

  it("drops Pelias's attribution link, so the private host never reaches the caller", async () => {
    const body = { geocoding: { version: "0.2", attribution: "http://pelias.internal:4000/attribution", query: { text: "queen" } },
      type: "FeatureCollection", features: [{ properties: { label: "100 Queen St W, Toronto, ON, Canada" } }] };
    const { impl } = recording(body);
    const r = await app(BOTH, impl).request("/v1/suggest?q=queen&country=ca");
    const text = await r.text();
    expect(text).not.toContain(new URL(BOTH.PELIAS_URL).host);
    expect(text).not.toContain("pelias.internal");
    const { attribution: _, ...rest } = body.geocoding;
    expect(JSON.parse(text)).toEqual({ ...body, geocoding: rest });
  });

  it("maps house and street layers, drops the rest, and turns bbox into boundary.rect", async () => {
    const { asked, impl } = recording();
    await app(BOTH, impl).request("/v1/suggest?q=queen&country=ca&layer=street&layer=house&layer=city&lang=fr&bbox=-80,43,-79,44");
    const u = asked[0];
    expect(u.searchParams.get("layers")).toBe("street,address");
    expect(u.searchParams.get("lang")).toBe("fr");
    expect(u.searchParams.get("boundary.rect.min_lon")).toBe("-80");
    expect(u.searchParams.get("boundary.rect.min_lat")).toBe("43");
    expect(u.searchParams.get("boundary.rect.max_lon")).toBe("-79");
    expect(u.searchParams.get("boundary.rect.max_lat")).toBe("44");

    await app(BOTH, impl).request("/v1/suggest?q=queen&country=ca&layer=city&lang=default");
    expect(asked[1].searchParams.get("layers")).toBe("address");
    expect(asked[1].searchParams.has("lang")).toBe(false);
  });

  it("sends no country, an empty one, or country=us to Photon", async () => {
    const { asked, impl } = recording();
    const a = app(BOTH, impl);
    for (const q of ["q=x", "q=x&country=", "q=x&country=US"]) expect((await a.request(`/v1/suggest?${q}`)).status).toBe(200);
    expect(asked.map((u) => u.origin + u.pathname)).toEqual(Array(3).fill("http://photon.internal:2322/api"));
  });

  it("refuses an unknown country", async () => {
    expect((await app(BOTH).request("/v1/suggest?q=x&country=mx")).status).toBe(400);
  });

  it("answers 404 for the geocoder that isn't configured", async () => {
    expect((await app({ PELIAS_URL: "http://pelias.internal:4000" }).request("/v1/suggest?q=x")).status).toBe(404);
    expect((await app({ OPENTAXRATE_PHOTON_URL: "http://photon.internal:2322" }).request("/v1/suggest?q=x&country=ca")).status).toBe(404);
  });

  it("answers 502 when Pelias fails and 504 when it can't be reached", async () => {
    expect((await app(BOTH, async () => new Response("no", { status: 500 })).request("/v1/suggest?q=x&country=ca")).status).toBe(502);
    expect((await app(BOTH, async () => { throw new Error("down"); }).request("/v1/suggest?q=x&country=ca")).status).toBe(504);
  });
});
