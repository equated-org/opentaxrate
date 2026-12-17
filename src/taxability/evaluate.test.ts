import { expect, it } from "vitest";
import { givenFacts } from "./evaluate.js";

it("sends the attributes the API takes and lists the rest, so a case scores as a caller would fare today", () => {
  expect(givenFacts({ given: { sale: { sellerProvidesUtensils: false, notAnAttribute: 4 }, buyer: { use: "business" } } }))
    .toEqual({ facts: { sellerProvidesUtensils: false, use: "business" }, unsupported: ["sale.notAnAttribute"] });
  expect(givenFacts({})).toEqual({ facts: {}, unsupported: [] });
});

it("rejects a bad value for an attribute the API takes", () => {
  expect(() => givenFacts({ given: { buyer: { use: "sometimes" } } })).toThrow();
});
