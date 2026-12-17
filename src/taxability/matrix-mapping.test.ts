import { describe, expect, it } from "vitest";
import { isPublicCode, isTaxCode, TAX_CODES } from "./codes.js";
import { BROADER, codeMapping } from "./matrix-mapping.js";
import { PRODUCTS } from "./matrix-products.js";

describe("Streamlined code mapping", () => {
  const rows = codeMapping().flatMap((s) => s.rows);

  it("lists every Streamlined row exactly once, in a section", () => {
    expect(rows.map((r) => r.reference)).toEqual(Object.keys(PRODUCTS));
    expect(new Set(rows.map((r) => r.reference)).size).toBe(rows.length);
  });

  it("maps only raw sst rows as broader, each to a real public named code", () => {
    for (const [reference, target] of Object.entries(BROADER)) {
      const [code] = PRODUCTS[+reference as keyof typeof PRODUCTS];
      expect(code, reference).toBe(`sst.${reference}`);
      expect(isTaxCode(target) && isPublicCode(target), target).toBe(true);
    }
  });

  it("calls a row exact only where its own code is a named code", () => {
    for (const r of rows) {
      expect(isTaxCode(r.code), r.code).toBe(true);
      if (r.relation === "exact") expect(r.named).toBe(r.code);
      else expect(r.code).toBe(`sst.${r.reference}`);
      if (r.named) expect(isPublicCode(r.named) && r.named in TAX_CODES, r.named).toBe(true);
    }
    expect(rows.filter((r) => r.relation === "broader")).toHaveLength(Object.keys(BROADER).length);
  });
});
