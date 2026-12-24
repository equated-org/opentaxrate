import { mkdtempSync, rmSync, symlinkSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { cityLookupKey, requireDevPath, requireFinalRate } from "./city-inputs.mjs";

it("shares the ordinary rate only for the same location, sale date and label date", () => {
  const address = { id: "a", street: "1 Main", city: "Town", zip: "00000", lon: -85, lat: 41 };
  const sale = { address, state: "IN", date: "2026-12-01" };
  const key = cityLookupKey(sale);
  expect(cityLookupKey({ ...sale, labelDate: null })).toBe(key);
  expect(cityLookupKey({ ...sale, date: "2027-01-01" })).not.toBe(key);
  expect(cityLookupKey({ ...sale, labelDate: "2026-11-01" })).not.toBe(key);
  expect(cityLookupKey({ ...sale, address: { ...address, lat: 42 } })).not.toBe(key);
});

it("keeps held-out folders and links to them out of development coverage", () => {
  const root = mkdtempSync(join(tmpdir(), "city-inputs-"));
  try {
    mkdirSync(join(root, "test"));
    symlinkSync(join(root, "test"), join(root, "alias"));
    for (const dir of ["test/taxability/CO/cities", "evals-cities-relabel", "alias"])
      expect(() => requireDevPath(join(root, dir))).toThrow(/held-out/);
    expect(() => requireDevPath(join(root, "dev/taxability/CO/cities"))).not.toThrow();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("accepts a dated zero and rejects incomplete or stale totals", () => {
  const x = { id: "a", date: "2026-10-21", labelDate: "2026-10-21",
    expected: { rate: 0, leviesComplete: true } };
  expect(() => requireFinalRate(x)).not.toThrow();
  expect(() => requireFinalRate({ ...x, labelDate: "2026-10-20" })).toThrow();
  expect(() => requireFinalRate({ ...x, expected: { rate: 0.07 } })).toThrow();
  expect(() => requireFinalRate({ ...x, expected: { leviesComplete: true } })).toThrow();
});
