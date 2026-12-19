import { expect, it, vi } from "vitest";
import { RateSummarySchema } from "../api-schema.js";
import { lookUpRate } from "../lookup.js";
import { loadRules, ruleSet } from "./rules/index.js";

vi.mock("./rules/index.js", async importOriginal => ({
  ...await importOriginal<typeof import("./rules/index.js")>(),
  loadRules: vi.fn(),
}));

vi.mock("../rates/index.js", async importOriginal => ({
  ...await importOriginal<typeof import("../rates/index.js")>(),
  addressRates: { at: vi.fn().mockResolvedValue({
    state: "MA",
    rate: 0.0625,
    stateRate: 0.0625,
    localRate: 0,
    parts: [{ code: "MA:state", name: "Massachusetts", kind: "state", rate: 0.0625 }],
  }) },
}));

vi.mocked(loadRules).mockResolvedValue(ruleSet([{
  tax: "MA", code: "clothing.other", from: "2020-01-01", fromIs: "effective",
  treatment: "conditional", summary: "Clothing taxed above $175", citations: [],
  conditions: [{
    when: "The portion of the price above $175", treatment: "taxable",
    bands: [{ above: 175 }], resolve: { kind: "facts", match: [{ unitPrice: { gte: 0 } }] },
  }],
}]));

const sale = { state: "MA", street: "1 Main St", city: "Boston", codes: ["clothing.other"] as const, date: "2026-12-18" };
const query = { ...sale, codes: [...sale.codes] };

it("asks for the price when a price band prevents listing priced outcomes", async () => {
  const bare = await lookUpRate(query);
  expect(bare.taxability?.["clothing.other"]).toMatchObject({ treatment: "conditional", rate: null });
  expect(bare.taxability?.["clothing.other"].neededFacts).toBeUndefined();
  const withFacts = await lookUpRate(query, { includeFacts: true });
  expect(withFacts.taxability?.["clothing.other"].neededFacts).toEqual({
    "item.unitPrice": expect.objectContaining({ type: "number", unit: "dollars" }),
  });
  const settled = await lookUpRate({ ...query, facts: { unitPrice: 200 } }, { includeFacts: true });
  expect(settled.taxability?.["clothing.other"].rate).toBeCloseTo(0.007813, 6);
  expect(settled.taxability?.["clothing.other"].neededFacts).toBeUndefined();
});

it("retains the share and full rate in a summary so the exact charge is computable", async () => {
  const full = await lookUpRate({ ...query, facts: { unitPrice: 200 } });
  const tax = RateSummarySchema.parse(full).taxability?.["clothing.other"].taxes[0];
  expect(tax).toMatchObject({ share: 0.125, fullRate: 0.0625 });
  expect(200 * tax!.share! * tax!.fullRate!).toBe(1.5625);
});
