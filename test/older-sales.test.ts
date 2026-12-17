import { expect, it } from "vitest";
import { ruleSet, taxabilityOf, type TaxCode } from "../src/taxability/index.js";
import { readRuleFiles } from "../src/taxability/rules/index.js";
import { partsAt } from "../src/taxability/evaluate.js";

const rules = ruleSet(readRuleFiles().rules);
const sale = (state: string, code: TaxCode, date: string) =>
  taxabilityOf({ state, parts: partsAt(state, date) }, code, date, rules);

it("honors the start of the design tax and New York City's subsequent local repeal", () => {
  const design = (date: string) => sale("NY", "service.professional.design", date);
  expect(design("1990-05-31").rate).toBeNull();
  expect(design("1990-06-01").treatment).toBe("taxable");
  expect(design("1995-11-30").treatment).toBe("taxable");
  for (const date of ["1995-12-01", "2011-06-01", "2011-06-02"]) {
    expect(design(date).treatment).toBe("conditional");
    expect(design(date).taxes.map(t => t.treatment)).toEqual(["taxable", "conditional"]);
  }
});

it("keeps the Rhode Island hosted software exemption up to the October 2018 change", () => {
  for (const day of ["2011-10-01", "2018-09-03", "2018-09-04", "2018-09-30"])
    expect(sale("RI", "software.saas", day).rate).toBe(0);
  expect(sale("RI", "software.saas", "2018-10-01").treatment).toBe("taxable");
});

it("keeps seller delivery taxable across Mississippi rule revisions", () => {
  for (const day of ["2018-12-01", "2026-08-02", "2026-08-03"])
    expect(sale("MS", "delivery.taxable_goods", day).treatment).toBe("taxable");
});

it("applies Vermont's contractor treatment to both improvements and repairs", () => {
  for (const day of ["2016-07-01", "2026-10-29", "2026-10-30"]) {
    expect(sale("VT", "construction.real_property.improvement.other", day).rate).toBe(0);
    expect(sale("VT", "construction.real_property.repair", day).rate).toBe(0);
  }
});
