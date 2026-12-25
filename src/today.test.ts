import { expect, it } from "vitest";
import { STATES } from "./coverage.js";
import { PROVINCES } from "./rates/canada.js";
import { quarterOf, todayIn } from "./today.js";

const evening = new Date("2027-01-01T04:30:00Z"); // New Year's Eve west of the Atlantic

it("reads the day at the address, not in UTC", () => {
  expect(todayIn("CA", evening)).toBe("2026-12-31");
  expect(todayIn("ca", new Date("2027-01-01T08:00:00Z"))).toBe("2027-01-01");
  expect(todayIn("HI", new Date("2027-01-01T09:59:59Z"))).toBe("2026-12-31");
  expect(todayIn("NL", evening)).toBe("2027-01-01");
});

it("knows every covered state's and province's time zone", () => {
  // Half past midnight UTC is still the day before in all of them.
  const at = new Date("2027-01-01T00:30:00Z");
  for (const place of [...Object.keys(STATES), ...Object.keys(PROVINCES)]) expect(todayIn(place, at), place).toBe("2026-12-31");
});

it("names calendar quarters", () => {
  expect(["2026-12-31", "2027-01-01", "2027-03-31", "2027-04-01"].map(quarterOf)).toEqual(["2026Q4", "2027Q1", "2027Q1", "2027Q2"]);
});
