import { expect, it } from "vitest";
import { givenFacts, scoreAnswer, scoreCases, type TaxabilityCase } from "./evaluate.js";
import { parseFacts } from "./facts.js";

it("sends the attributes the API takes and lists the rest, so a case scores as a caller would fare today", () => {
  expect(givenFacts({ given: { sale: { sellerProvidesUtensils: false, notAnAttribute: 4 }, buyer: { use: "business" } } }))
    .toEqual({ facts: { sellerProvidesUtensils: false, use: "business" }, unsupported: ["sale.notAnAttribute"], rejected: [] });
  expect(givenFacts({})).toEqual({ facts: {}, unsupported: [], rejected: [] });
});

it("lists, and doesn't send, a value the API's type for that attribute refuses", () => {
  expect(givenFacts({ given: { buyer: { use: "sometimes", exemptStatus: "exempt_organization" }, sale: { sellerPreparedFoodShare: "80", rentalDays: 3 } } }))
    .toEqual({ facts: { rentalDays: 3 }, unsupported: [], rejected: ["buyer.use", "buyer.exemptStatus", "sale.sellerPreparedFoodShare"] });
  // The API's own typing is unchanged: it still refuses them.
  expect(() => parseFacts({ exemptStatus: "exempt_organization" })).toThrow();
  expect(() => parseFacts({ sellerPreparedFoodShare: "80" })).toThrow();
});

const tax = "IL:additional:mpea";
const districtCase: TaxabilityCase = {
  id: "seller", place: "IL", code: "food.prepared.hot", date: "2026-12-04",
  facts: "A qualifying restaurant serves a meal.",
  seller: { lat: 41.87, lon: -87.63, margin: 15 },
  expected: { district: { tax, membership: "inside", increment: 0.01 }, rate: 0.12 },
};

it("checks the district and its increment even if the combined rate looks right", () => {
  const answer = {
    treatment: "partial" as const, rate: 0.12,
    taxes: [{ tax, rate: 0.01, parts: [], treatment: "special_rate" as const, rule: null }],
  };
  const inside = new Map([[tax, "inside"]] as const);
  expect(scoreAnswer(districtCase, [], answer, inside).outcome).toBe("right");
  expect(scoreAnswer(districtCase, [], answer, new Map()).outcome).toBe("wrong");
  expect(scoreAnswer(districtCase, [], { ...answer, taxes: [] }, inside).outcome).toBe("wrong");
  expect(scoreAnswer(districtCase, [], { ...answer, rate: 0.11 }, inside).outcome).toBe("wrong");
});

it("requires an actual outside observation and preserves boundary refusals", () => {
  const outside = { ...districtCase, expected: { district: { tax, membership: "outside" as const, increment: 0 } } };
  const edge = { ...districtCase, expected: { district: { tax, membership: "unknown" as const, increment: null } } };
  const clear = { treatment: "taxable" as const, rate: 0.11, taxes: [] };
  expect(scoreAnswer(outside, [], clear, new Map([[tax, "outside"]])).outcome).toBe("right");
  expect(scoreAnswer(outside, [], clear, new Map()).outcome).toBe("wrong");
  const uncertain = new Map([[tax, "unknown"]] as const);
  expect(scoreAnswer(edge, [], clear, uncertain).outcome).toBe("wrong");
  const refusal = { treatment: "not_researched" as const, rate: null };
  expect(scoreAnswer(edge, [], { ...refusal, taxes: [{ ...refusal, tax, parts: [], rule: null }] }, uncertain).outcome).toBe("right");
});

it("will not substitute the general rate parts for missing district data", async () => {
  await expect(scoreCases([districtCase], new Map())).rejects.toThrow("imported policy");
});
