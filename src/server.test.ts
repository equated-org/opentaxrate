import { afterEach, describe, expect, it, vi } from "vitest";
import { answerKey } from "./cache.js";

const { lookup } = vi.hoisted(() => ({ lookup: vi.fn() }));
vi.mock("./lookup.js", () => ({ lookUpRate: lookup }));
import { app } from "./server.js";

const base = { state: "CT", rate: 0.0635, parts: [] };
afterEach(() => vi.clearAllMocks());
it("keeps the 422 code and returns the specific reason with or without a trace", async () => {
  const { RateError } = await import("./errors.js");
  for (const include of ["", "&include=trace"]) {
    lookup.mockRejectedValueOnce(RateError.address("NEAR_BOUNDARY", "Too close to tell."));
    const response = await app.request("/v1/rate?state=TX" + include);
    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body).toMatchObject({ code: "ADDRESS_NEEDS_CONFIRMATION", reason: "NEAR_BOUNDARY" });
    expect("trace" in body).toBe(Boolean(include));
  }
});

describe("regional API expansion", () => {
  it("passes regions independently of trace and leaves plain requests unexpanded", async () => {
    lookup.mockImplementation(async (_q, options) => options.regions ? { ...base, regions: { matches: [], coverage: [] } } : base);
    for (const include of ["", "regions", "trace,regions", "regions,regions"]) {
      const response = await app.request(`/v1/rate?state=CT&include=${include}`);
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.rate).toBe(0.0635);
      expect("regions" in body).toBe(include.includes("regions"));
      expect("trace" in body).toBe(include.includes("trace"));
      expect(lookup.mock.lastCall?.[1].regions).toBe(include.includes("regions"));
    }
  });
  it("separates regional cache keys from ordinary and trace answers", () => {
    const q = { state: "WA", street: "400 Broad St", city: "Seattle", date: "2026-10-22" };
    const keys = [[], ["regions"], ["trace"], ["trace", "regions"]].map(i => answerKey(q, i));
    expect(new Set(keys).size).toBe(4);
    expect(answerKey(q, ["regions", "trace"])).toBe(keys[3]);
  });
  it("expands and logs keyed requests using the same regional contract", async () => {
    const key = `otr_master_${"ab".repeat(24)}`;
    vi.stubEnv("OPENTAXRATE_MASTER_KEYS", `regions-test=${key}`);
    vi.resetModules();
    const log = vi.fn();
    vi.doMock("./requests.js", async original => ({
      ...(await original<typeof import("./requests.js")>()),
      cachedAnswer: async (_: unknown, key: string) => log.mock.calls.find(([, entry]) => entry.answerKey === key)?.[1].response,
      logRequest: log,
    }));
    try {
      const { app: keyed } = await import("./server.js");
      lookup.mockResolvedValue({ ...base, regions: { matches: [], coverage: [] } });
      const response = await keyed.request("/v1/rate?state=CT&include=regions", { headers: { "x-api-key": key } });
      expect(response.status).toBe(200);
      expect((await response.json()).regions).toEqual({ matches: [], coverage: [] });
      expect(lookup.mock.lastCall?.[1]).toMatchObject({ regions: true });
      expect(log).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
        response: expect.objectContaining({ regions: { matches: [], coverage: [] } }),
      }));
      lookup.mockResolvedValue({ ...base, stateRate: base.rate, localRate: 0, regions: { matches: [], coverage: [] } });
      for (const cache of ["miss", "hit"]) {
        const compact = await keyed.request("/v1/rate?state=CT&include=regions&detail=summary", { headers: { "x-api-key": key } });
        expect(compact.headers.get("X-OpenTaxRate-Cache")).toBe(cache);
        const body = await compact.json();
        expect(body).not.toHaveProperty("parts");
        expect(body.regions).toEqual({ matches: [], coverage: [] });
        expect(log.mock.lastCall?.[1].response).toEqual(body);
      }
      const { RateError } = await import("./errors.js");
      const attempt = { provider: "census", outcome: "no-match" };
      lookup.mockImplementationOnce(async (_, options) => {
        options.geocoding.push(attempt);
        throw RateError.address("ADDRESS_UNPLACED", "No placement.");
      });
      const declined = await keyed.request("/v1/rate?state=TX&include=trace", { headers: { "x-api-key": key } });
      expect(declined.status).toBe(422);
      const { trace, ...body } = await declined.json();
      expect(trace).toBeDefined();
      expect(body).toEqual({ error: "No placement.", code: "ADDRESS_NEEDS_CONFIRMATION", reason: "ADDRESS_UNPLACED" });
      expect(log.mock.lastCall?.[1].response).toEqual({ ...body, geocoding: [attempt] });
    } finally {
      vi.doUnmock("./requests.js");
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});

describe("rate response detail", () => {
  const path = "/v1/rate?state=CT&code=goods.general";
  const rule = { summary: "Only if eligible", conditions: [{ when: "Eligible" }], citations: [{ title: "Source" }] };
  const amount = { amount: 5, per: "night" };
  const neededFacts = { eligible: { type: "boolean", question: "Eligible?" } };
  const item = {
    treatment: "conditional", rate: null, neededFacts,
    taxes: [
      { tax: "CT", rate: null, rule },
      { tax: "fee", rate: 0, amount, rule: null },
    ],
    amounts: [{ tax: "fee", ...amount }],
  };
  const rate = { ...base, stateRate: base.rate, localRate: 0, taxability: { "goods.general": item } };

  it("preserves unresolved rates, fixed charges and requested facts without leaking rules", async () => {
    lookup.mockResolvedValue(rate);
    const response = await app.request(path + "&detail=summary&include=facts,trace");
    expect(await response.json()).toEqual({
      state: "CT", stateRate: base.rate, localRate: 0, rate: base.rate, trace: expect.any(Object),
      taxability: { "goods.general": {
        treatment: "conditional", rate: null, neededFacts, amounts: item.amounts,
        taxes: [{ tax: "CT", rate: null }, { tax: "fee", rate: 0, amount }],
      } },
    });
  });

  it("removes only citations in rules mode and leaves default and full answers intact", async () => {
    lookup.mockResolvedValue(rate);
    const rules = await (await app.request(path + "&detail=rules")).json();
    expect(rules.taxability["goods.general"].taxes.map((t: { rule: unknown }) => t.rule)).toEqual([
      { summary: rule.summary, conditions: rule.conditions }, null,
    ]);
    for (const suffix of ["", "&detail=full"]) {
      const full = await (await app.request(path + suffix)).json();
      expect(full).toEqual(rate);
      expect(full.taxability["goods.general"].taxes[0].rule.citations).toHaveLength(1);
    }
  });

  it("rejects unknown detail levels before lookup", async () => {
    expect((await app.request(path + "&detail=short")).status).toBe(400);
    expect(lookup).not.toHaveBeenCalled();
  });

  it("isolates compact answers while retaining the default cache key", () => {
    const q = { state: "CT", date: "2026-12-18" };
    const keys = (["summary", "rules", "full"] as const).map(detail => answerKey({ ...q, detail }, []));
    expect(new Set(keys).size).toBe(3);
    expect(answerKey(q, [])).toBe(keys[2]);
  });
});
