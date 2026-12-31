import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compiledOf, parentOf, parseCodes, partShare, ruleSet, selectedCaseOf, settleCases, subcodesOf, TAX_CODES, taxabilityByCode, taxabilityOf, taxabilityWithFacts, type Rule, type Taxability, type TaxCode } from "./index.js";
import { lostRates, parseTaxKey, perOf, readRuleFiles, storedRate } from "./rules/index.js";
import { SELF_COLLECTED } from "./self-collected.js";
import { CHARGES } from "./codes.js";
import { PRODUCTS } from "./matrix-products.js";
import { answerKey } from "../cache.js";
import { AddressRateSchema, TaxabilitySchema } from "../api-schema.js";
import { provinceParts } from "../rates/canada.js";
import type { RatePart } from "../rates/types.js";
import { addNeededFacts, saleFacts, type FactMatch, type SaleFacts } from "./facts.js";
import { resolution, validDecisions } from "./decisions.js";
import type { TaxAreas } from "./compile.js";
import { partsAt, scoreCase } from "./evaluate.js";

const ny: RatePart[] = [
  { kind: "state", name: "New York", code: "45:36", rate: 0.04, ids: {} },
  { kind: "county", name: "Kings", code: "00:047", rate: 0.04875, ids: {} },
];
// A place with no rules at all.
const tx: RatePart[] = [
  { kind: "state", name: "Nowhere", code: "48", rate: 0.0625, ids: {} },
  { kind: "city", name: "Nowhere City", code: "05000", rate: 0.02, ids: {} },
];
const CODES = Object.keys(TAX_CODES) as TaxCode[];
// The reviewed files, read and checked as ingest reads them.
const { rules: rows, separate: SEPARATE } = readRuleFiles();
const RULES = ruleSet(rows as Rule[], SEPARATE);
/** Where the seller stands for every separately mapped tax in the files:
 *  inside those named, outside the rest. Rate parts alone can't place a
 *  seller against a tax keyed to a mapped area (a Census place, a district),
 *  so without this such a tax is unknown and the sale isn't researched. */
const areasOf = (...inside: string[]): TaxAreas =>
  new Map([...rows.filter((r) => r.tax.includes(":additional:")).map((r) => r.tax), ...SEPARATE.keys()].map((tax) => [tax, inside.includes(tax) ? "inside" : "outside"] as const));

/** No outcome pairs conditions of different cases. Where several taxes are
 *  undecided, a combined outcome is one wording every undecided tax's rule
 *  states (one may add a further fact after "; "), or each tax's case
 *  joined, all of one narrower code. An independent answer lists each
 *  tax's cases on their own, each naming its tax. */
function expectSameCases(t: ReturnType<typeof taxabilityOf>, where: string) {
  const open = t.taxes.filter((g) => g.treatment === "conditional");
  if (t.independent) {
    expect(open.length, where).toBeGreaterThan(1);
    expect(t.outcomes!.every((o) => o.tax && o.when.startsWith(`${o.tax}: `)), where).toBe(true);
    expect(t.outcomes!.length, where).toBe(open.reduce((n, g) => n + g.rule!.conditions.length, 0));
    return;
  }
  for (const o of t.outcomes ?? []) {
    expect(o.tax, where).toBeUndefined();
    if (open.length < 2) continue;
    const normal = (when: string) => when.toLowerCase().replace(/[^a-z0-9%]+/g, " ").trim();
    const heads = o.when.split(";").map((_, i, all) => normal(all.slice(0, i + 1).join(";")));
    const worded = open.every((g) => g.rule!.conditions.some((k) => heads.includes(normal(k.when))));
    const coded = o.code !== undefined && open.every((g) => g.rule!.conditions.some((k) => k.code === o.code && o.when.includes(`${g.tax}: ${k.when}`)));
    expect(worded || coded, `${where}: ${o.when}`).toBe(true);
  }
}

describe("taxability", () => {
  it("accepts composite local part identifiers and resolves only the named component", () => {
    for (const part of ["0c:12345@678", "kx:1234567>4001009", "x:AREA-A-CITY NAME"]) {
      const tax = `ZZ:local:${part}`;
      expect(parseTaxKey(tax)).toEqual({ scope: "part", state: "ZZ", part });
      expect(parseTaxKey(`ZZ:additional:${part}:lodging`)).toEqual({ scope: "additional", state: "ZZ", part });
      const rules = ruleSet([
        { tax: "ZZ", code: "goods.general", from: "2026-01-01", fromIs: "effective", treatment: "taxable", summary: "Ordinary sale", conditions: [], citations: [] },
        { tax, code: "goods.general", from: "2026-01-01", fromIs: "effective", treatment: "exempt", summary: "Local exemption", conditions: [], citations: [] },
      ]);
      const result = taxabilityOf({ state: "ZZ", parts: [{ kind: "city", code: part, rate: 0.02 }, { kind: "county", code: "00:678", rate: 0.01 }] }, "goods.general", "2026-12-18", rules);
      expect(result.rate).toBeCloseTo(0.01);
      expect(result.taxes.find((group) => group.parts.includes(part))?.treatment).toBe("exempt");
    }
    expect(parseTaxKey("ZZ:local:00:123:accidental-tag")).toBeNull();
  });
  it("never falls back: a state with no rules is not researched, with the general rate untouched", () => {
    const t = taxabilityOf({ state: "ZZ", parts: tx }, "food.catering", "2026-06-15", RULES);
    expect(t).toMatchObject({ treatment: "not_researched", rate: null });
    expect(t.taxes).toEqual([{ tax: "ZZ", name: "Nowhere, Nowhere City", kind: "general", parts: ["48", "05000"], treatment: "not_researched", rate: null, rule: null }]);
  });

  it("a nontaxable line is not taxed anywhere, without consulting a rule", () => {
    const t = taxabilityOf({ state: "ZZ", parts: tx }, "nontaxable", "2026-06-15", RULES);
    expect(t).toMatchObject({ treatment: "not_taxed", rate: 0 });
    expect(t.taxes[0]).toMatchObject({ tax: "*", parts: ["48", "05000"], treatment: "not_a_sale", rate: 0 });
  });

  it("rate is null exactly when conditional or not researched, and every part is in one group", () => {
    const places: Array<[string, RatePart[]]> = [["NY", ny], ["TX", tx], ["BC", provinceParts("BC", "2026-06-15")], ["ON", provinceParts("ON", "2026-06-15")]];
    for (const [state, parts] of places)
      for (const code of CODES)
        for (const date of ["2014-06-15", "2026-06-15"]) {
          const t = taxabilityOf({ state, parts }, code, date, RULES);
          expect(t.rate === null).toBe(t.treatment === "conditional" || t.treatment === "not_researched");
          expect(t.taxes.flatMap((g) => g.parts).sort()).toEqual(parts.map((p) => p.code).sort());
          expect(TaxabilitySchema.parse(t)).toBeTruthy();
          if (t.rate !== null) {
            const general = parts.reduce((s, p) => s + p.rate, 0);
            // A class rate can exceed the general one: New York City taxes parking at 6%, not its general 4.5%,
            // and the state's two 6% car rental taxes sit on its 4% part (16%); their subcodes inherit those rates.
            if (!(state === "NY" && /^travel\.(parking|vehicle)\b/.test(code))) expect(t.rate).toBeLessThanOrEqual(general + 1e-9);
            if (t.treatment === "taxable") expect(t.rate).toBeCloseTo(general, 9);
            if (t.treatment === "not_taxed") expect(t.rate).toBe(0);
          }
        }
  });

  it("groups a US state's parts under one rule", () => {
    const t = taxabilityOf({ state: "NY", parts: ny }, "food.catering", "2026-06-15", RULES);
    expect(t.taxes).toHaveLength(1);
    expect(t.taxes[0].parts).toEqual(["45:36", "00:047"]);
    expect(t.taxes[0].rule?.citations.length).toBeGreaterThan(0);
  });

  it("decides each Canadian tax by its own rule", () => {
    const t = taxabilityOf({ state: "BC", parts: provinceParts("BC", "2026-06-15") }, "food.prepared", "2026-06-15", RULES);
    expect(t.taxes.map((g) => g.parts)).toEqual([["CA:GST"], ["BC:PST"]]);
  });

  it("answers one entry per code asked, and parses a code list", () => {
    expect(Object.keys(taxabilityByCode({ state: "ZZ", parts: tx }, ["food.catering", "nontaxable"], "2026-06-15", RULES))).toEqual(["food.catering", "nontaxable"]);
    expect(parseCodes("food.catering, nontaxable,food.catering")).toEqual({ codes: ["food.catering", "nontaxable"] });
    expect(parseCodes("food.cattering")).toEqual({ unknown: "food.cattering" });
  });

  it("accepts every Streamlined row's raw code, a row with a named code answering as that code", () => {
    // Production (e769dff) accepted sst.51300 before 51300 became hygiene.oral.
    for (const ref of Object.keys(PRODUCTS)) expect(parseCodes(`sst.${ref}`), ref).toEqual({ codes: [`sst.${ref}`] });
    expect(parseCodes("sst.99999")).toEqual({ unknown: "sst.99999" });
    const both = taxabilityByCode({ state: "TX", parts: tx }, ["sst.51300", "hygiene.oral"], "2026-12-01", RULES);
    expect(Object.keys(both)).toEqual(["sst.51300", "hygiene.oral"]);
    expect(both["sst.51300"]).toEqual(both["hygiene.oral"]);
  });

  it("keys the cache on the codes asked, and not at all without them", () => {
    const q = { state: "NY", street: "488 14th St", city: "Brooklyn", zip: "11215", date: "2026-10-08" };
    expect(answerKey({ ...q, codes: [] }, [])).toBe(answerKey(q, []));
    expect(answerKey({ ...q, codes: ["food.catering", "nontaxable"] }, [])).toBe(answerKey({ ...q, codes: ["nontaxable", "food.catering"] }, []));
    expect(answerKey({ ...q, codes: ["food.catering"] }, [])).not.toBe(answerKey(q, []));
  });

  it("has clothing and alcohol codes, each kind under its broad code", () => {
    expect(subcodesOf("clothing")).toEqual([
      "clothing.accessories", "clothing.equipment", "clothing.baby", "clothing.children", "clothing.costume",
      "clothing.formal_wear", "clothing.fur", "clothing.work_safety", "clothing.maternity", "clothing.other",
    ]);
    expect(subcodesOf("clothing.equipment")).toEqual(["clothing.equipment.bicycle_helmet", "clothing.equipment.sport_wear", "clothing.equipment.other"]);
    expect(subcodesOf("alcohol")).toEqual(["alcohol.off_premises", "alcohol.on_premises"]);
    expect(parentOf("clothing.other")).toBe("clothing");
    expect(parentOf("alcohol.on_premises")).toBe("alcohol");
    expect(parentOf("clothing")).toBeNull();
    expect(subcodesOf("service.goods")).toEqual(["service.goods.repair", "service.goods.cleaning", "service.goods.lapidary", "service.goods.printing", "service.goods.embroidery", "service.goods.other"]);
    expect(subcodesOf("rental")).toEqual(["rental.recreational", "rental.household", "rental.heavy_equipment", "rental.other"]);
    expect(parentOf("service.goods.repair")).toBe("service.goods");
    expect(parentOf("service.goods")).toBeNull();
  });

  it("answers clothing and alcohol from the researched rules", () => {
    const at = (state: string, parts: RatePart[], code: TaxCode, date = "2026-10-30") => taxabilityOf({ state, parts }, code, date, RULES);
    // New York: under $110 exempt from the state tax, taxed above; the local part depends on the locality's election.
    const nyClothing = at("NY", ny, "clothing.other");
    expect(nyClothing.treatment).toBe("conditional");
    expect(nyClothing.taxes.find((g) => g.parts.includes("45:36"))!.rule!.conditions.map((c) => [c.when, c.treatment])).toEqual(
      expect.arrayContaining([["An item of clothing or footwear sold for less than $110 per item or pair", "exempt"], ["An item of clothing or footwear sold for $110 or more per item or pair", "taxable"]]),
    );
    expect(at("NY", ny, "clothing.accessories")).toMatchObject({ treatment: "taxable", rate: 0.08875 });
    // Massachusetts: the first $175 of an item is exempt, the rest taxed.
    const ma: RatePart[] = [{ kind: "state", name: "Massachusetts", code: "25", rate: 0.0625, ids: {} }];
    const maClothing = at("MA", ma, "clothing.other");
    expect(maClothing.treatment).toBe("conditional");
    expect(maClothing.taxes[0].rule!.conditions.some((c) => c.when.startsWith("An item of clothing or footwear: the first $175") && c.treatment === "taxable" && c.bands?.[0]?.above === 175)).toBe(true);
    // Pennsylvania: everyday clothing is exempt at any price; accessories are taxed.
    const pa: RatePart[] = [{ kind: "state", name: "Pennsylvania", code: "42", rate: 0.06, ids: {} }];
    expect(at("PA", pa, "clothing.other")).toMatchObject({ treatment: "not_taxed", rate: 0 });
    expect(at("PA", pa, "clothing.accessories")).toMatchObject({ treatment: "taxable", rate: 0.06 });
    expect(at("PA", pa, "clothing").treatment).toBe("conditional");
    // British Columbia: 10% PST on liquor, beside the 5% GST.
    expect(at("BC", provinceParts("BC", "2026-10-30"), "alcohol.off_premises")).toMatchObject({ treatment: "partial", rate: 0.15 });
    // Texas: packaged alcohol is taxed at the general rate; a mixed beverage permittee's drink isn't under the sales tax.
    expect(at("TX", tx, "alcohol.off_premises")).toMatchObject({ treatment: "taxable", rate: 0.0825 });
    expect(at("TX", tx, "alcohol").treatment).toBe("conditional");
    // Ontario: children's clothing pays only the 5% federal part of the HST; everyday clothing in adult sizes
    // (clothing.other) the full 13%, and the broad code asks which kind it is.
    const onParts = provinceParts("ON", "2026-10-30");
    expect(at("ON", onParts, "clothing.other")).toMatchObject({ rate: 0.13 });
    expect(at("ON", onParts, "clothing.children")).toMatchObject({ rate: 0.05 });
    expect(at("ON", onParts, "clothing.baby")).toMatchObject({ rate: 0.05 });
    expect(new Set(at("ON", onParts, "clothing").outcomes?.map((o) => o.rate))).toEqual(new Set([0.05, 0.13]));
  });

  it("answers rentals and work on goods from the researched rules", () => {
    const at = (state: string, parts: RatePart[], code: TaxCode, date = "2026-10-30") => taxabilityOf({ state, parts }, code, date, RULES);
    const one = (code: string, rate: number): RatePart[] => [{ kind: "state", name: code, code, rate, ids: {} }];
    // Renting goods is taxed like their sale in New York; Alabama taxes it by its rental tax, not the sales tax,
    // at a rate that turns on what is rented (linens, vehicles, other goods), so the broad code asks which.
    expect(at("NY", ny, "rental")).toMatchObject({ treatment: "taxable", rate: 0.08875 });
    expect(at("AL", one("01", 0.04), "rental").treatment).toBe("conditional");
    // New York taxes repairs but not shoe repair or tailoring: a case for each kind, the rest taxed.
    const nyRepair = at("NY", ny, "service.goods.repair");
    expect(nyRepair.treatment).toBe("conditional");
    expect(nyRepair.taxes[0].rule!.conditions.map((c) => [c.code, c.treatment])).toEqual([
      ["service.goods.repair.footwear", "exempt"], ["service.goods.repair.clothing", "exempt"], ["service.goods.repair.other", "taxable"],
    ]);
    expect(at("NY", ny, "service.goods.repair.other")).toMatchObject({ treatment: "taxable", rate: 0.08875 });
    expect(at("NY", ny, "service.goods.repair.clothing")).toMatchObject({ treatment: "not_taxed", rate: 0 });
    // Laundry and dry cleaning are exempt in Georgia; Hawaii's GET reaches every kind of work.
    expect(at("GA", one("13", 0.04), "service.goods.cleaning")).toMatchObject({ treatment: "not_taxed", rate: 0 });
    expect(at("HI", one("15", 0.04), "service.goods")).toMatchObject({ treatment: "taxable" });
    // Ontario's HST follows the federal base for both.
    expect(at("ON", provinceParts("ON", "2026-10-30"), "service.goods")).toMatchObject({ treatment: "taxable", rate: 0.13 });
  });

  it("reads every reviewed rule file cleanly: dated, cited, no overlaps, every follows resolved", () => {
    expect(rows.length).toBeGreaterThan(100);
    for (const r of rows) expect(r.citations.every((c) => /^https?:\/\//.test(c.url)), `${r.tax} ${r.code}`).toBe(true);
    // Every HST province reads a rule of its own for every researched code.
    for (const p of ["ON", "NS", "NB", "NL", "PE"])
      for (const code of CODES.filter((c) => !parentOf(c) && rows.some((r) => r.tax === "CA:GST/HST" && r.code === c)))
        expect(rows.some((r) => r.tax === `${p}/CA:HST` && r.code === code), `${p} ${code}`).toBe(true);
  });

  it("an HST province follows the federal base only through its own checked rule", () => {
    const ns = taxabilityOf({ state: "NS", parts: provinceParts("NS", "2026-06-15") }, "food.catering", "2026-06-15", RULES);
    expect(ns).toMatchObject({ treatment: "taxable", rate: 0.14 });
    expect(ns.taxes[0].tax).toBe("CA:GST/HST");
    expect(ns.taxes[0].rule?.citations.some((c) => c.url.includes("reason-code-16"))).toBe(true);
    const without = ruleSet(rows.filter((r) => r.tax !== "NS/CA:HST") as Rule[], SEPARATE);
    expect(taxabilityOf({ state: "NS", parts: provinceParts("NS", "2026-06-15") }, "food.catering", "2026-06-15", without).treatment).toBe("not_researched");
  });

  it("a broad code with differing subcodes is conditional, and .other settles the rest by the broad rule", () => {
    const ky: RatePart[] = [{ kind: "state", name: "Kentucky", code: "21", rate: 0.06, ids: {} }];
    const broad = taxabilityOf({ state: "KY", parts: ky }, "service.professional", "2026-10-30", RULES);
    expect(broad).toMatchObject({ treatment: "conditional", rate: null });
    const when = broad.taxes[0].rule!.conditions.map((c) => [c.when.split(":")[0], c.treatment]);
    expect(when).toEqual(expect.arrayContaining([["service.professional.design", "taxable"], ["service.professional.lobbying", "taxable"], ["service.professional.other", "exempt"]]));
    expect(taxabilityOf({ state: "KY", parts: ky }, "service.professional.other", "2026-10-30", RULES)).toMatchObject({ treatment: "not_taxed", rate: 0 });
    // Taxed unless the caller says the seller is small enough for the $12,000 exemption (KRS 139.470).
    const design = (facts = {}) => taxabilityWithFacts({ state: "KY", parts: ky }, "service.professional.design", "2026-10-30", RULES, { facts }).answer;
    expect(design()).toMatchObject({ treatment: "taxable", rate: 0.06 });
    expect(design({ sellerAnnualSales: 50_000 }).rate).toBe(0.06);
    expect(design({ sellerAnnualSales: 8_000 }).rate).toBeNull();
    // Before Kentucky taxed design it was exempt; pet care, taxed since July 2018, still leaves the broad code open. So does IT consulting needed to complete a taxable sale.
    expect(taxabilityOf({ state: "KY", parts: ky }, "service.professional.design", "2022-06-01", RULES)).toMatchObject({ treatment: "not_taxed", rate: 0 });
    const earlier = taxabilityOf({ state: "KY", parts: ky }, "service.professional", "2022-06-01", RULES);
    expect(earlier).toMatchObject({ treatment: "conditional", rate: null });
    expect(earlier.taxes[0].rule!.conditions.filter((c) => c.treatment === "taxable").every((c) => /^service\.professional\.(veterinary|other: .*, except service\.professional\.it\.consulting)/.test(c.when))).toBe(true);
  });

  it("refuses rule files that can't be right: an impossible day, a zero rate, overlaps, a special rate whose local parts go uncovered", () => {
    const cite = [{ title: "A bulletin", url: "https://example.gov/x", quote: "Groceries are exempt." }];
    const base = { fromIs: "effective", summary: "How groceries are taxed here.", conditions: [], citations: cite };
    const problems = (rules: object[], taxes?: object[] | null) => {
      const dir = mkdtempSync(path.join(tmpdir(), "otr-rules-"));
      writeFileSync(path.join(dir, "us-ZZ.json"), JSON.stringify(rules));
      writeFileSync(path.join(dir, "areas.json"), JSON.stringify([{ state: "ZZ", area: "seven", kind: "place", ids: ["7"], taxes: ["ZZ:additional:01:7:food", "ZZ:additional:01:8:food"] }]));
      if (taxes !== null) writeFileSync(path.join(dir, "taxes.json"), JSON.stringify(taxes ?? []));
      try {
        readRuleFiles(dir);
        return "";
      } catch (error) {
        return (error as Error).message;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    };
    expect(problems([{ ...base, tax: "ZZ", code: "food.grocery", from: "2021-01-01", treatment: "exempt" }])).toBe("");
    expect(problems([{ ...base, tax: "ZZ", code: "food.grocery", from: "2021-02-30", treatment: "exempt" }])).not.toBe("");
    expect(problems([{ ...base, tax: "ZZ", code: "food.grocery", from: "2021-01-01", treatment: "special_rate", rate: 0 }])).not.toBe("");
    expect(problems([
      { ...base, tax: "ZZ", code: "food.grocery", from: "2021-01-01", treatment: "exempt" },
      { ...base, tax: "ZZ", code: "food.grocery", from: "2022-01-01", treatment: "taxable" },
    ])).not.toBe("");
    // A state special rate needs its local parts settled for every day it's in force.
    const special = { ...base, tax: "ZZ", code: "food.grocery", from: "2021-01-01", treatment: "special_rate", rate: 0.02 };
    expect(problems([special, { ...base, tax: "ZZ:local", code: "food.grocery", from: "2021-01-01", treatment: "exempt" }])).toBe("");
    expect(problems([special, { ...base, tax: "ZZ:local", code: "food.grocery", from: "2022-01-01", treatment: "exempt" }])).toContain("ZZ:local");
    // Only a province's HST follows another rule.
    expect(problems([{ ...base, tax: "ZZ", code: "food.grocery", from: "2021-01-01", treatment: "exempt" }, { ...base, tax: "ZZ:local", code: "food.grocery", from: "2021-01-01", treatment: "follows", follows: "ZZ" }])).toContain("HST");
    // A taxed share of the charge is a fraction, and only of a taxed case.
    const taxed = { ...base, tax: "ZZ", code: "food.grocery", from: "2021-01-01", treatment: "taxable" };
    const extra = { ...taxed, tax: "ZZ:additional:01:7:food" };
    // A separate tax is taxable at its own rate, or at a rate its rule states; never a part's class rate.
    expect(problems([extra])).toBe("");
    expect(problems([{ ...extra, treatment: "special_rate", rateClass: "restaurant" }])).toContain("a separate tax");
    expect(problems([{ ...extra, treatment: "conditional", conditions: [{ when: "Local sale", treatment: "taxable" }, { when: "Other", treatment: "zero_rated" }] }])).toContain("a separate tax");
    expect(problems([{ ...extra, treatment: "special_rate", rate: 0.01 }])).toBe("");
    // An exemption on a narrower code, so the tax's broader rule doesn't reach it.
    expect(problems([{ ...extra, code: "food.prepared" }, { ...extra, code: "food.prepared.hot", treatment: "exempt" }])).toBe("");
    // A package mapping separate taxes states their rates: no taxes.json is a partial package.
    expect(problems([extra], null)).toContain("taxes.json is missing");
    expect(lostRates(["ZZ:additional:01:7:food", "ZZ:additional:01:9:food"], new Map([["ZZ:additional:01:7:food", { scopes: [], rates: [] }]]))).toEqual(["ZZ:additional:01:7:food"]);
    expect(lostRates(["ZZ:additional:01:7:food"], new Map([["ZZ:additional:01:7:food", { scopes: [], rates: [{ from: "2020-01-01", to: "9999-12-31", rate: 0.01 }] }]]))).toEqual([]);
    // Its rule key must be a mapped tax, or a shared key a tax lists.
    expect(problems([{ ...extra, tax: "ZZ:additional:01:9:food" }])).toContain("no tax answers to");
    expect(problems([{ ...extra, tax: "ZZ:additional:food" }])).toContain("no tax answers to");
    expect(problems([{ ...extra, tax: "ZZ:additional:food" }], [{ tax: "ZZ:additional:01:7:food", shared: ["ZZ:additional:food"] }])).toBe("");
    // Scopes: only its own state's separate-tax keys, never itself, never a tax, never twice.
    for (const shared of [["AA:additional:food"], ["ZZ"], ["ZZ:local"], ["ZZ:additional:01:7:food"], ["ZZ:additional:01:8:food"], ["ZZ:additional:food", "ZZ:additional:food"]])
      expect(problems([extra], [{ tax: "ZZ:additional:01:7:food", shared }])).not.toBe("");
    // Rates: one in force on a day, and only for a mapped tax.
    const source = { url: "https://example.gov/x" };
    expect(problems([extra], [{ tax: "ZZ:additional:01:7:food", rates: [{ rate: 0.01, from: "2020-01-01", to: "2020-12-31", source }, { rate: 0.02, from: "2021-01-01", source }] }])).toBe("");
    expect(problems([extra], [{ tax: "ZZ:additional:01:7:food", rates: [{ rate: 0.01, from: "2020-01-01", source }, { rate: 0.02, from: "2021-01-01", source }] }])).toContain("two rates in force on 2021-01-01");
    expect(problems([extra], [{ tax: "ZZ:additional:01:9:food", rates: [{ rate: 0.01, from: "2020-01-01", source }] }])).toContain("isn't mapped");
    expect(problems([{ ...taxed, base: 0.8 }])).toBe("");
    expect(problems([{ ...taxed, base: 1 }])).not.toBe("");
    expect(problems([{ ...taxed, treatment: "exempt", base: 0.8 }])).toContain("base");
    expect(problems([{ ...taxed, treatment: "conditional", conditions: [{ when: "Data processing", treatment: "taxable", base: 0.8, resolve: { kind: "choice", topic: "service" } }, { when: "Consulting", treatment: "exempt", resolve: { kind: "choice", topic: "service" } }] }])).toBe("");
    expect(problems([{ ...taxed, treatment: "conditional", conditions: [{ when: "Consulting", treatment: "exempt", base: 0.8 }] }])).toContain("base");
  });

  it("before a rule's earliest verified day, a code isn't researched rather than inheriting a broader rule", () => {
    const cite = [{ title: "A bulletin", url: "https://example.gov/x", quote: "q" }];
    const r = (tax: string, code: string, from: string, fromIs: "effective" | "earliest_verified", treatment: Rule["treatment"]) =>
      ({ tax, code, from, fromIs, treatment, summary: "s", conditions: [], citations: cite }) as Rule;
    const zz: RatePart[] = [{ kind: "state", name: "Z", code: "ZZ", rate: 0.07, ids: {} }];
    const set = ruleSet([r("ZZ", "construction.real_property", "2001-01-01", "effective", "exempt"), r("ZZ", "construction.real_property.improvement.flooring", "2025-02-05", "earliest_verified", "taxable")]);
    expect(taxabilityOf({ state: "ZZ", parts: zz }, "construction.real_property.improvement.flooring", "2024-06-15", set).treatment).toBe("not_researched");
    expect(taxabilityOf({ state: "ZZ", parts: zz }, "construction.real_property.improvement.flooring", "2025-06-15", set)).toMatchObject({ treatment: "taxable", rate: 0.07 });
    // A change in law (fromIs effective) leaves the broader rule in force before it.
    const law = ruleSet([r("ZZ", "construction.real_property", "2001-01-01", "effective", "exempt"), r("ZZ", "construction.real_property.improvement.flooring", "2025-02-05", "effective", "taxable")]);
    expect(taxabilityOf({ state: "ZZ", parts: zz }, "construction.real_property.improvement.flooring", "2024-06-15", law).treatment).toBe("not_taxed");
  });

  it("a local tax's own rule for a narrower code makes the broad code conditional", () => {
    const cite = [{ title: "A bulletin", url: "https://example.gov/x", quote: "q" }];
    const r = (tax: string, code: string, treatment: Rule["treatment"]) => ({ tax, code, from: "2021-01-01", fromIs: "effective", treatment, summary: "s", conditions: [], citations: cite }) as Rule;
    const set = ruleSet([r("ZZ", "service.professional", "exempt"), r("ZZ:local", "service.professional.design", "taxable")]);
    const zz: RatePart[] = [{ kind: "state", name: "Z", code: "ZZ", rate: 0.05, ids: {} }, { kind: "city", name: "Zc", code: "ZZ1", rate: 0.02, ids: {} }];
    expect(taxabilityOf({ state: "ZZ", parts: zz }, "service.professional", "2026-01-01", set)).toMatchObject({ treatment: "conditional", rate: null });
    expect(taxabilityOf({ state: "ZZ", parts: zz }, "service.professional.design", "2026-01-01", set)).toMatchObject({ rate: 0.02 });
  });

  it("a parent settled from its subcodes sees their own narrower codes", () => {
    const cite = [{ title: "A bulletin", url: "https://example.gov/x", quote: "q" }];
    const r = (code: string, treatment: Rule["treatment"]) => ({ tax: "ZZ", code, from: "2021-01-01", fromIs: "effective", treatment, summary: "s", conditions: [], citations: cite }) as Rule;
    const set = ruleSet([r("construction.real_property.improvement", "exempt"), r("construction.real_property.improvement.flooring", "taxable"), r("construction.real_property.repair", "exempt")]);
    const zz: RatePart[] = [{ kind: "state", name: "Z", code: "ZZ", rate: 0.07, ids: {} }];
    expect(taxabilityOf({ state: "ZZ", parts: zz }, "construction.real_property", "2026-01-01", set).treatment).toBe("conditional");
    expect(taxabilityOf({ state: "ZZ", parts: zz }, "construction.real_property.improvement.flooring", "2026-01-01", set)).toMatchObject({ treatment: "taxable", rate: 0.07 });
  });

  it("answers a kind split from siblings as they are until a rule names it, and leaves a broad code's answer as it was", () => {
    const cite = [{ title: "A bulletin", url: "https://example.gov/x", quote: "q" }];
    const r = (code: string, treatment: Rule["treatment"], tax = "ZZ") => ({ tax, code, from: "2021-01-01", fromIs: "effective", treatment, summary: "s", conditions: [], citations: cite }) as Rule;
    const zz: RatePart[] = [{ kind: "state", name: "Z", code: "ZZ", rate: 0.07, ids: {} }];
    const at = (code: TaxCode, set: ReturnType<typeof ruleSet>) => taxabilityOf({ state: "ZZ", parts: zz }, code, "2026-01-01", set);
    // A costume was everyday clothing: it follows clothing.other's own rule, not the broad clothing rule.
    const clothing = ruleSet([r("clothing", "taxable"), r("clothing.other", "exempt")]);
    expect(at("clothing.costume", clothing)).toMatchObject({ treatment: "not_taxed", rate: 0 });
    expect(at("clothing.maternity", clothing)).toMatchObject({ treatment: "not_taxed", rate: 0 });
    // Codes added since: each answers as the code it was cut from, not as the broad code, until a rule names it.
    for (const [code, source, parent] of [
      ["service.professional.veterinary", "service.professional.other", "service.professional"],
      ["service.professional.surveying", "service.professional.other", "service.professional"],
      ["service.professional.real_estate", "service.professional.other", "service.professional"],
      ["service.goods.lapidary", "service.goods.other", "service.goods"],
      ["rental.heavy_equipment", "rental.other", "rental"],
      ["service.goods.printing", "service.goods.other", "service.goods"],
      ["service.goods.embroidery", "service.goods.other", "service.goods"],
      ["service.professional.it.consulting", "service.professional.it.other", "service.professional.it"],
      ["food.catering.customer_food", "food.catering.other", "food.catering"],
    ] as const)
      expect(at(code, ruleSet([r(parent, "taxable"), r(source, "exempt")])), code).toMatchObject({ treatment: "not_taxed", rate: 0 });
    // A bicycle has no broad code: it answers as general goods, whose own answer a bicycle rule never turns into a question.
    expect(at("goods.bicycle", ruleSet([r("goods.general", "taxable")]))).toMatchObject({ treatment: "taxable", rate: 0.07 });
    expect(at("goods.general", ruleSet([r("goods.general", "taxable"), r("goods.bicycle", "exempt")]))).toMatchObject({ treatment: "taxable", rate: 0.07 });
    expect(at("clothing.costume", ruleSet([...clothing.values()].flat().concat(r("clothing.costume", "taxable"))))).toMatchObject({ treatment: "taxable", rate: 0.07 });
    // A salad to go was cold food from a store or a restaurant: conditional on which, each case sending that code.
    const kinds = ["hot", "dine_in", "sandwich", "cold", "cold_restaurant", "bakery", "platter"] as const;
    const food = ruleSet(kinds.map((k) => r(`food.prepared.${k}`, k === "cold" ? "exempt" : "taxable")));
    const salad = at("food.prepared.salad", food);
    expect(salad.treatment).toBe("conditional");
    expect(salad.taxes[0].rule!.conditions.map((c) => [c.code, c.treatment])).toEqual([["food.prepared.cold", "exempt"], ["food.prepared.cold_restaurant", "taxable"]]);
    // The broad code, answered from its kinds, lists the same kinds as before the salad had a code.
    expect(at("food.prepared", food).taxes[0].rule!.conditions.map((c) => c.code)).toEqual(kinds.map((k) => `food.prepared.${k}`));
    const alike = ruleSet(kinds.map((k) => r(`food.prepared.${k}`, "taxable")));
    expect(at("food.prepared", alike)).toMatchObject({ treatment: "taxable", rate: 0.07 });
    expect(at("food.prepared.salad", alike)).toMatchObject({ treatment: "taxable", rate: 0.07 });
  });

  it("an added kind inherits its parent's rule, and a broad code answered from its kinds answers for those researched", () => {
    const cite = [{ title: "A bulletin", url: "https://example.gov/x", quote: "q" }];
    const r = (code: string, treatment: Rule["treatment"]) => ({ tax: "ZZ", code, from: "2021-01-01", fromIs: "effective", treatment, summary: "s", conditions: [], citations: cite }) as Rule;
    const zz: RatePart[] = [{ kind: "state", name: "Z", code: "ZZ", rate: 0.07, ids: {} }];
    const at = (code: TaxCode, set: ReturnType<typeof ruleSet>) => taxabilityOf({ state: "ZZ", parts: zz }, code, "2026-01-01", set);
    const kinds = ruleSet([r("construction.real_property.improvement", "exempt"), r("construction.real_property.repair", "exempt")]);
    expect(at("construction.real_property", kinds)).toMatchObject({ treatment: "not_taxed", rate: 0 });
    expect(at("construction.real_property.landscaping", kinds).treatment).toBe("not_researched");
    expect(at("construction.real_property.landscaping", ruleSet([r("construction.real_property", "exempt")]))).toMatchObject({ treatment: "not_taxed" });
  });

  it("answers a broad code without the separately stated charges billed with it, which answer on their own", () => {
    const cite = [{ title: "A bulletin", url: "https://example.gov/x", quote: "q" }];
    const r = (code: string, treatment: Rule["treatment"]) => ({ tax: "ZZ", code, from: "2021-01-01", fromIs: "effective", treatment, summary: "s", conditions: [], citations: cite }) as Rule;
    const zz: RatePart[] = [{ kind: "state", name: "Z", code: "ZZ", rate: 0.07, ids: {} }];
    const at = (code: TaxCode, set: ReturnType<typeof ruleSet>) => taxabilityOf({ state: "ZZ", parts: zz }, code, "2026-01-01", set);
    // Catering billed in one price is taxed; a separately stated serving charge isn't.
    const own = ruleSet([r("food.catering", "taxable"), r("food.catering.service", "exempt")]);
    expect(at("food.catering", own)).toMatchObject({ treatment: "taxable", rate: 0.07 });
    expect(at("food.catering.other", own)).toMatchObject({ treatment: "taxable", rate: 0.07 });
    expect(at("food.catering.service", own)).toMatchObject({ treatment: "not_taxed", rate: 0 });
    // A broad code answered from its kinds: the one-price kind alone.
    const kinds = ruleSet([r("food.catering.other", "taxable"), r("food.catering.service", "exempt")]);
    expect(at("food.catering", kinds)).toMatchObject({ treatment: "taxable", rate: 0.07 });
    // The charge inherits the broad code's rule where it has none.
    expect(at("food.catering.service", ruleSet([r("food.catering", "taxable")]))).toMatchObject({ treatment: "taxable", rate: 0.07 });
  });

  it("a separate tax on a code reaches its narrower codes, and a split kind's siblings' tax reaches it", () => {
    const parts: RatePart[] = [{ kind: "state", code: "45:37", rate: 0.0475 }, { kind: "county", code: "00:183", rate: 0.02 }];
    const here = { state: "NC", parts, taxAreas: areasOf("NC:additional:00:183:prepared-food") };
    // Wake County has a salad rule of its own; without it a salad is one of its siblings' sales.
    const unsplit = ruleSet((rows as Rule[]).filter((r) => r.tax.startsWith("NC") && (r.tax !== "NC:additional:00:183:prepared-food" || r.code !== "food.prepared.salad")), SEPARATE);
    const result = taxabilityByCode(here, ["food.prepared.cold", "food.prepared.cold_restaurant", "food.prepared.salad"], "2026-12-17", unsplit);
    const extra = (code: string) => result[code].taxes.find((g) => g.tax === "NC:additional:00:183:prepared-food");
    expect(extra("food.prepared.cold_restaurant")).toMatchObject({ rate: 0.01 });
    // Wake County's tax treats store and restaurant cold food apart, so a salad's share of it is conditional on which.
    expect(extra("food.prepared.salad")?.treatment).toBe("conditional");
    expect(extra("food.prepared.salad")?.rule?.conditions.some((c) => c.code === "food.prepared.cold_restaurant" && c.rate === 0.01)).toBe(true);
  });

  it("a conditional answer lists each case with its combined rate, and the code to send where a case is one", () => {
    const ky: RatePart[] = [{ kind: "state", name: "Kentucky", code: "21", rate: 0.06, ids: {} }];
    const broad = taxabilityOf({ state: "KY", parts: ky }, "service.professional", "2026-10-30", RULES);
    expect(broad.outcomes).toEqual(expect.arrayContaining([
      expect.objectContaining({ rate: 0.06, code: "service.professional.lobbying" }),
      expect.objectContaining({ rate: 0, code: "service.professional.other" }),
    ]));
    // Sending the code an outcome names gives that outcome's rate, settled.
    const sent = (code: TaxCode, facts = {}) => taxabilityWithFacts({ state: "KY", parts: ky }, code, "2026-10-30", RULES, { facts }).answer.rate;
    expect(sent("service.professional.other")).toBe(0);
    expect(sent("service.professional.lobbying", { sellerAnnualSales: 50_000 })).toBe(0.06);
    // Two taxes, one undecided: the settled federal 5% is in every case.
    const mb = taxabilityOf({ state: "MB", parts: provinceParts("MB", "2026-10-31") }, "food.prepared.sandwich", "2026-10-31", RULES);
    expect(mb.outcomes?.map((o) => o.rate).sort()).toEqual([0.05, 0.12]);
    // A settled answer has none.
    expect(taxabilityOf({ state: "KY", parts: ky }, "service.professional.other", "2026-10-30", RULES).outcomes).toBeUndefined();
  });

  it("combines two undecided taxes' conditions only where they describe the same case, else lists each tax's on its own", () => {
    const base = { from: "2020-01-01", fromIs: "effective" as const, summary: "A test rule, nothing more.", citations: [{ title: "t", url: "https://example.gov/t" }] };
    const pizza = "A whole uncooked pizza for take-out";
    const kit = "Other food to cook, prepackaged";
    const meal = "Other food to cook, sold by a restaurant";
    const state = { ...base, tax: "ZZ", code: "food.uncooked", treatment: "conditional", conditions: [
      { when: pizza, treatment: "exempt" }, { when: kit, treatment: "exempt" }, { when: meal, treatment: "special_rate", rate: 0.09 },
    ] };
    // The local rule says the state's cases in its words, the meal split by a fact of the town's.
    const mirrored = { ...base, tax: "ZZ:local", code: "food.uncooked", treatment: "conditional", conditions: [
      { when: `${pizza}.`, treatment: "exempt" }, { when: kit.toUpperCase(), treatment: "exempt" },
      { when: `${meal}; in a town with the meals tax`, treatment: "special_rate", rate: 0.01 }, { when: `${meal}; in a town without it`, treatment: "exempt" },
    ] };
    const zz: RatePart[] = [{ kind: "state", name: "Z", code: "ZZ", rate: 0.06, ids: {} }, { kind: "city", name: "Zc", code: "ZZ1", rate: 0.01, ids: {} }];
    const paired = taxabilityOf({ state: "ZZ", parts: zz }, "food.uncooked", "2026-01-01", ruleSet([state, mirrored] as Rule[]));
    expect(paired.independent).toBeUndefined();
    expect(paired.outcomes?.map((o) => [o.when, o.rate])).toEqual([
      [`${pizza}.`, 0], [kit, 0], [`${meal}; in a town with the meals tax`, 0.1], [`${meal}; in a town without it`, 0.09],
    ]);
    expectSameCases(paired, "mirrored");
    // Worded otherwise, the cases can't be paired: never a pizza with a taxable meal.
    const other = { ...mirrored, conditions: [
      { when: "Not a taxable meal (a whole uncooked pizza, or other food to cook prepackaged)", treatment: "exempt" },
      { when: "A taxable meal other than a whole uncooked pizza, in a town with the meals tax", treatment: "special_rate", rate: 0.01 },
    ] };
    const apart = taxabilityOf({ state: "ZZ", parts: zz }, "food.uncooked", "2026-01-01", ruleSet([state, other] as Rule[]));
    expect(apart).toMatchObject({ treatment: "conditional", rate: null, independent: true });
    expect(apart.outcomes?.map((o) => [o.tax, o.rate])).toEqual([["ZZ", 0], ["ZZ", 0], ["ZZ", 0.09], ["ZZ:local", 0], ["ZZ:local", 0.01]]);
    expect(apart.outcomes?.[3].when).toBe(`ZZ:local: ${other.conditions[0].when}`);
    const extended = taxabilityByCode({ state: "ZZ", parts: zz }, ["food.uncooked"], "2026-01-01", ruleSet([state, other] as Rule[]))["food.uncooked"];
    expect(extended).toMatchObject(apart);
    expect(extended.question).toBeUndefined();
    expect(extended.outcomes?.every(o => o.id && o.label && o.tax)).toBe(true);
    expectSameCases(apart, "apart");
    expect(TaxabilitySchema.parse(apart)).toBeTruthy();
  });

  it("a broad code answers a local part from the local tax's own rules for its kinds, not from the state's alone", () => {
    const base = { from: "2020-01-01", fromIs: "effective" as const, summary: "A test rule, nothing more.", citations: [{ title: "t", url: "https://example.gov/t" }] };
    // The state has a rule per kind; the local tax only for platters.
    const set = ruleSet([
      ...(["hot", "dine_in", "sandwich", "cold", "cold_restaurant", "bakery"] as const).map((k) => ({ ...base, tax: "ZZ", code: `food.prepared.${k}`, treatment: "taxable", conditions: [] })),
      { ...base, tax: "ZZ", code: "food.prepared.platter", treatment: "exempt", conditions: [] },
      { ...base, tax: "ZZ:local", code: "food.prepared.platter", treatment: "taxable", conditions: [] },
    ] as Rule[]);
    const zz: RatePart[] = [{ kind: "state", name: "Z", code: "ZZ", rate: 0.06, ids: {} }, { kind: "city", name: "Zc", code: "ZZ1", rate: 0.02, ids: {} }];
    const t = taxabilityOf({ state: "ZZ", parts: zz }, "food.prepared", "2026-01-01", set);
    expect(t.taxes.map((g) => g.tax)).toEqual(["ZZ", "ZZ:local"]);
    // Locally every kind is taxable, the platter by the local rule: settled.
    expect(t.taxes.find((g) => g.tax === "ZZ:local")).toMatchObject({ treatment: "taxable", rate: 0.02 });
    expect(t.taxes.find((g) => g.tax === "ZZ")!.rule!.conditions.find((k) => k.code === "food.prepared.platter")!.treatment).toBe("exempt");
    // The platter outcome is the state's exemption plus the local tax.
    expect(t.outcomes?.find((o) => o.code === "food.prepared.platter")?.rate).toBe(0.02);
  });

  it("pairs Montpelier's take-and-bake pizza with its own local case: 4 outcomes, not 9", () => {
    const vt: RatePart[] = [{ kind: "state", name: "Vermont", code: "VT-S", rate: 0.06, ids: {} }, { kind: "city", name: "Montpelier", code: "VT-C", rate: 0.01, ids: {} }];
    const t = taxabilityOf({ state: "VT", parts: vt }, "food.uncooked", "2026-11-02", RULES);
    expect(t.independent).toBeUndefined();
    expect(t.outcomes?.map((o) => o.rate)).toEqual([0, 0, 0.1, 0.09]);
    expect(t.outcomes?.[0].when).toMatch(/^A whole uncooked pizza/);
    expectSameCases(t, "VT food.uncooked");
  });

  describe("bands of the price a rate applies to", () => {
    const cite = [{ title: "A bulletin", url: "https://example.gov/x" }];
    const parts: RatePart[] = [{ kind: "state", code: "45:99", rate: 0.0625 }, { kind: "city", code: "01:1", rate: 0.02 }];
    const at = (conditions: Rule["conditions"], facts: SaleFacts = {}) =>
      taxabilityWithFacts({ state: "ZZ", parts }, "clothing", "2026-06-01", ruleSet([{ tax: "ZZ", code: "clothing", from: "2020-01-01", fromIs: "effective", treatment: "conditional", summary: "Clothing by price", conditions, citations: cite }]), { facts }).answer;
    const above = { resolve: { kind: "facts" as const, match: [{ unitPrice: { gt: 0 } }] }, when: "Taxed only on the price above $175", treatment: "taxable" as const, bands: [{ above: 175 }] };

    it("taxes only the slice of the price inside the band, at the item's price", () => {
      expect(at([above], { unitPrice: 200 })).toMatchObject({ treatment: "partial", rate: 0.010313 });
      expect(at([above], { unitPrice: 175 })).toMatchObject({ treatment: "not_taxed", rate: 0 });
      expect(at([above], { unitPrice: 50 }).rate).toBe(0);
      // An item under the threshold is exempt in each part, not taxed at nothing.
      expect(at([above], { unitPrice: 60 }).taxes.map((g) => g.treatment)).toEqual(["exempt"]);
      // Without the price nothing is charged, and no case is priced.
      const open = at([above]);
      expect(open).toMatchObject({ treatment: "conditional", rate: null });
      expect(open.outcomes).toBeUndefined();
    });

    it("counts each band once: two whole-price bands charge the part's rate twice, with no price needed", () => {
      const twice = { resolve: { kind: "facts" as const, match: [{ rentalDays: { lt: 30 } }] }, when: "Its sales tax and a tax equal to it", treatment: "taxable" as const, bands: [{}, {}] };
      expect(at([twice], { rentalDays: 1 }).rate).toBe(0.165);
      expect(at([twice]).outcomes?.map((o) => o.rate)).toEqual([0.165]);
      expect(at([{ ...above, bands: [{ upTo: 100 }, { above: 100, upTo: 300 }] }], { unitPrice: 400 }).rate).toBe(0.061875);
    });

    it("refuses bands a file can't price: a limit without the price, beside base, on an exemption", () => {
      const rule = (k: object) => ({ tax: "ZZ", code: "clothing", from: "2020-01-01", fromIs: "effective", treatment: "conditional", summary: "Clothing by price", conditions: [k], citations: cite });
      const dir = mkdtempSync(path.join(tmpdir(), "otr-bands-"));
      const problems = (k: object) => {
        writeFileSync(path.join(dir, "us-ZZ.json"), JSON.stringify([rule(k)]));
        try { readRuleFiles(dir); return ""; } catch (error) { return (error as Error).message; }
      };
      expect(problems(above)).toBe("");
      expect(problems({ ...above, resolve: { kind: "facts", match: [{ rentalDays: { lt: 30 } }] } })).toContain("needs the price");
      expect(problems({ ...above, base: 0.5 })).toContain("bands");
      expect(problems({ ...above, treatment: "exempt" })).toContain("bands");
      expect(problems({ ...above, bands: [{ above: 300, upTo: 100 }] })).toContain("upTo");
      expect(problems({ ...above, resolve: { kind: "facts", match: [{ rentalDays: { lt: 30 } }] }, bands: [{}, {}] })).toBe("");
    });
  });

  it("taxes a share of the charge where the law does (base), on the whole charge", () => {
    const base = { from: "2020-01-01", fromIs: "effective" as const, summary: "A test rule, nothing more.", citations: [{ title: "t", url: "https://example.gov/t" }] };
    const zz: RatePart[] = [{ kind: "state", name: "Z", code: "ZZ", rate: 0.0625, ids: {} }, { kind: "city", name: "Zc", code: "ZZ1", rate: 0.02, ids: {} }];
    const set = ruleSet([
      { ...base, tax: "ZZ", code: "software.saas", treatment: "taxable", base: 0.8, conditions: [] },
      { ...base, tax: "ZZ", code: "service.professional.it", treatment: "conditional", conditions: [{ when: "Data processing", treatment: "taxable", base: 0.8 }, { when: "Consulting", treatment: "exempt" }] },
    ] as Rule[]);
    const saas = taxabilityOf({ state: "ZZ", parts: zz }, "software.saas", "2026-01-01", set);
    expect(saas).toMatchObject({ treatment: "partial", rate: 0.066 });
    expect(saas.taxes[0]).toMatchObject({ treatment: "taxable", rate: 0.066, rule: { base: 0.8 } });
    expect(taxabilityOf({ state: "ZZ", parts: zz }, "service.professional.it", "2026-01-01", set).outcomes?.map((o) => o.rate)).toEqual([0.066, 0]);
    // Texas's SaaS and data processing, on 8.25%.
    const tx: RatePart[] = [{ kind: "state", name: "Texas", code: "TX-S", rate: 0.0625, ids: {} }, { kind: "city", name: "Austin", code: "TX-C", rate: 0.02, ids: {} }];
    expect(taxabilityOf({ state: "TX", parts: tx }, "software.saas", "2026-11-02", RULES)).toMatchObject({ treatment: "partial", rate: 0.066 });
    // The narrower consulting and training code excludes hardware work.
    // A caller who explicitly identifies the non-data-processing service settles it.
    expect(new Set(taxabilityOf({ state: "TX", parts: tx }, "service.professional.it.other", "2026-11-02", RULES).outcomes?.map((o) => o.rate))).toEqual(new Set([0.066, 0]));
    expect(taxabilityWithFacts({ state: "TX", parts: tx }, "service.professional.it.other", "2026-11-02", RULES, { facts: { primaryService: "other" } }).answer.rate).toBe(0);
    expect(taxabilityOf({ state: "TX", parts: tx }, "service.professional.it.hardware", "2026-11-02", RULES)).toMatchObject({ treatment: "taxable", rate: 0.0825 });
    expect(TaxabilitySchema.parse(saas)).toBeTruthy();
  });

  it("lists every utensil case Michigan's statute states for a bakery item", () => {
    const mi: RatePart[] = [{ kind: "state", name: "Michigan", code: "MI-S", rate: 0.06, ids: {} }];
    const t = taxabilityOf({ state: "MI", parts: mi }, "food.prepared.bakery", "2026-11-02", RULES);
    const cases = t.outcomes!.map((o) => [o.when, o.rate] as const);
    const has = (pattern: RegExp, rate: number) => expect(cases.some(([when, r]) => pattern.test(when) && r === rate), `${pattern}`).toBe(true);
    has(/over 75%: the item is 4 or more servings packaged as 1 item sold for a single price/, 0);
    has(/over 75%: it makes no eating utensils available/, 0);
    has(/over 75%: it gives or hands an eating utensil \(a napkin counts\)/, 0.06);
    has(/75% or less: its business practice is to give or hand/, 0.06);
    has(/places an eating utensil in the package/, 0.06);
  });

  it("fits the API schema with and without a code", () => {
    const base = {
      state: "NY", rate: 0.08875, stateRate: 0.04, localRate: 0.04875,
      byType: { general: 0.08875, generalInterstate: null, foodDrug: null, foodDrugInterstate: null },
      parts: ny, match: "map", locationCode: "36-047", jurisdictions: "settled", alternatives: [], locationIds: {}, zip4: null,
      source: "test", reporting: null,
    } as const;
    expect(AddressRateSchema.parse(base)).toBeTruthy();
    expect(AddressRateSchema.parse({ ...base, taxability: taxabilityByCode(base, ["food.catering", "nontaxable"], "2026-10-08", RULES) })).toBeTruthy();
    expect(AddressRateSchema.parse({ ...base, state: "KY", taxability: taxabilityByCode({ ...base, state: "KY" }, ["service.professional"], "2026-10-30", RULES) })).toBeTruthy();
  });

  it("a subcode answers from its parent's rule; a parent with only subcode rules is settled from them", () => {
    const base = { fromIs: "effective" as const, summary: "A test rule, nothing more.", conditions: [], citations: [{ title: "t", url: "https://example.gov/t" }] };
    const set = ruleSet([
      { ...base, tax: "ZZ", code: "food.prepared", from: "2020-01-01", treatment: "taxable" },
      { ...base, tax: "ZZ", code: "food.prepared.bakery", from: "2020-01-01", treatment: "exempt" },
      { ...base, tax: "ZZ", code: "service.professional.legal", from: "2020-01-01", treatment: "exempt" },
      { ...base, tax: "ZZ", code: "service.professional.accounting", from: "2020-01-01", treatment: "exempt" },
    ] as Rule[]);
    const at = (code: TaxCode) => taxabilityOf({ state: "ZZ", parts: [{ kind: "state", code: "ZZ", rate: 0.05 }] }, code, "2026-06-15", set);
    expect(at("food.prepared.hot")).toMatchObject({ treatment: "taxable", rate: 0.05 });
    expect(at("food.prepared.bakery")).toMatchObject({ treatment: "not_taxed", rate: 0 });
    expect(at("service.professional.legal").treatment).toBe("not_taxed");
    // Some professional subcodes have no rule: the parent can't be settled.
    expect(at("service.professional").treatment).toBe("not_researched");
  });

  it("charges a reduced rate on the state part only", () => {
    const base = { fromIs: "effective" as const, summary: "A test rule, nothing more.", conditions: [], citations: [{ title: "t", url: "https://example.gov/t" }] };
    const set = ruleSet([
      { ...base, tax: "ZZ", code: "food.grocery", from: "2020-01-01", treatment: "special_rate", rate: 0.04 },
      { ...base, tax: "ZZ:local", code: "food.grocery", from: "2020-01-01", treatment: "taxable" },
    ] as Rule[]);
    const t = taxabilityOf({ state: "ZZ", parts: [{ kind: "state", code: "ZZ", rate: 0.07 }, { kind: "city", code: "ZZ-C", rate: 0.0225 }] }, "food.grocery", "2026-06-15", set);
    expect(t).toMatchObject({ treatment: "partial", rate: 0.0625 });
    // A reduced local rule's rate is for all the local parts together, charged once.
    const local = ruleSet([
      { ...base, tax: "ZZ", code: "food.grocery", from: "2020-01-01", treatment: "special_rate", rate: 0.0175 },
      { ...base, tax: "ZZ:local", code: "food.grocery", from: "2020-01-01", treatment: "special_rate", rate: 0.0125 },
    ] as Rule[]);
    const three = [{ kind: "state" as const, code: "ZZ", rate: 0.0485 }, { kind: "county" as const, code: "ZZ-1", rate: 0.01 }, { kind: "city" as const, code: "ZZ-2", rate: 0.01 }, { kind: "district" as const, code: "ZZ-3", rate: 0.0025 }];
    expect(taxabilityOf({ state: "ZZ", parts: three }, "food.grocery", "2026-06-15", local).rate).toBe(0.03);
  });

  it("a rule for one local part decides that part alone, at its own special rate", () => {
    const base = { from: "2020-01-01", fromIs: "effective" as const, summary: "A test rule, nothing more.", conditions: [], citations: [{ title: "t", url: "https://example.gov/t" }] };
    const set = ruleSet([
      { ...base, tax: "ZZ", code: "food.prepared", treatment: "taxable" },
      { ...base, tax: "ZZ:local", code: "food.grocery", treatment: "taxable" },
      { ...base, tax: "ZZ", code: "food.grocery", treatment: "exempt" },
      { ...base, tax: "ZZ:local:01:7", code: "food.prepared", treatment: "special_rate", rate: 0.04 },
      { ...base, tax: "ZZ:local:01:7", code: "food.grocery", treatment: "exempt" },
    ] as Rule[]);
    const parts: RatePart[] = [
      { kind: "state", code: "45:1", rate: 0.03 },
      { kind: "city", code: "01:7", rate: 0.05 },
      { kind: "district", code: "d:9", rate: 0.01 },
    ];
    const hot = taxabilityOf({ state: "ZZ", parts }, "food.prepared.hot", "2026-01-01", set);
    expect(hot).toMatchObject({ treatment: "partial", rate: 0.08 });
    expect(hot.taxes.map((g) => [g.tax, g.parts])).toEqual([["ZZ", ["45:1", "d:9"]], ["ZZ:local:01:7", ["01:7"]]]);
    // The most specific rule wins over "ZZ:local" too; the other local part keeps it.
    const grocery = taxabilityOf({ state: "ZZ", parts }, "food.grocery", "2026-01-01", set);
    expect(grocery.taxes.map((g) => [g.tax, g.parts, g.rate])).toEqual([["ZZ", ["45:1"], 0], ["ZZ:local:01:7", ["01:7"], 0], ["ZZ:local", ["d:9"], 0.01]]);
    // Another city's part is untouched.
    const other = taxabilityOf({ state: "ZZ", parts: [parts[0], { kind: "city", code: "01:8", rate: 0.05 }] }, "food.prepared.hot", "2026-01-01", set);
    expect(other).toMatchObject({ treatment: "taxable", rate: 0.08 });
  });

  it("taxes Denver's food and drink at its own 4.00%, and exempts pop sold for home consumption (Topic 32, Rule 002)", () => {
    // 200 E Colfax Ave, Denver, CO 80203, as the rate lookup answers it.
    const denver: RatePart[] = [
      { kind: "state", name: "Colorado", code: "45:1", rate: 0.029 },
      { kind: "city", name: "Denver, City and County", code: "01:ttr17", rate: 0.0515 },
      { kind: "district", name: "Colorado RTD", code: "d:ttr528", rate: 0.01 },
      { kind: "district", name: "Scientific and Cultural Facilities District", code: "d:ttr555", rate: 0.001 },
    ];
    // Hot takeaway lasagna: CO 2.9% + RTD 1% + SCFD 0.1% + Denver 4%.
    // Denver is outside the mapped restaurant excise tax areas.
    const hot = taxabilityOf({ state: "CO", parts: denver, taxAreas: areasOf() }, "food.prepared.hot", "2026-11-03", RULES);
    expect(hot).toMatchObject({ treatment: "partial", rate: 0.08 });
    expect(hot.taxes.find((g) => g.parts.includes("01:ttr17"))).toMatchObject({ tax: "CO:local:01:ttr17", parts: ["01:ttr17"], treatment: "special_rate", rate: 0.04 });
    // An unopened six-pack of ginger ale from a store: state and district taxes only.
    const pop = taxabilityOf({ state: "CO", parts: denver, taxAreas: areasOf() }, "food.soft_drink", "2026-11-03", RULES);
    expect(pop).toMatchObject({ treatment: "partial", rate: 0.04 });
    expect(pop.taxes.find((g) => g.parts.includes("01:ttr17"))).toMatchObject({ treatment: "exempt", rate: 0 });
    // A general sale is still at Denver's general rate.
    expect(taxabilityOf({ state: "CO", parts: denver, taxAreas: areasOf() }, "goods.general", "2026-11-03", RULES)).toMatchObject({ treatment: "taxable", rate: 0.0915 });
    // Another Colorado city's part keeps the CO rules.
    const elsewhere = denver.map((p) => (p.code === "01:ttr17" ? { ...p, code: "01:ttr999999" } : p));
    expect(taxabilityOf({ state: "CO", parts: elsewhere, taxAreas: areasOf() }, "food.prepared.hot", "2026-11-03", RULES)).toMatchObject({ treatment: "taxable", rate: 0.0915 });
  });

  it("a state's administered-only rule never decides a self-collected home-rule city's part", () => {
    const parts = (city: string): RatePart[] => [
      { kind: "state", code: "45:1", rate: 0.029 },
      { kind: "city", code: city, rate: 0.0375 },
      { kind: "district", code: "d:ttr528", rate: 0.01 },
    ];
    // Thornton collects its own tax (DR 1002) and has no software rule: not
    // researched, before and after HB 26-1223, never the state's answer.
    for (const date of ["2026-11-03", "2027-01-01"]) {
      const t = taxabilityOf({ state: "CO", parts: parts("01:ttr238") }, "software.saas", date, RULES);
      expect(t.treatment, date).toBe("not_researched");
      expect(t.taxes.find((g) => g.parts.includes("01:ttr238"))?.treatment, date).toBe("not_researched");
      expect(t.taxes.find((g) => g.parts.includes("45:1"))?.tax, date).toBe("CO:administered");
    }
    // A city the state collects for (any part not on the list) follows the state.
    const t = taxabilityOf({ state: "CO", parts: parts("01:ttr999999") }, "software.saas", "2027-01-01", RULES);
    expect(t).toMatchObject({ treatment: "taxable", rate: 0.0765 });
    // Rules the state's guidance doesn't limit still reach every part.
    expect(taxabilityOf({ state: "CO", parts: parts("01:ttr238") }, "goods.general", "2026-11-03", RULES).treatment).toBe("taxable");
  });

  it("taxes each part at its own rate for a class a rule names, and never at its general rate when it has none", () => {
    const base = { from: "2020-01-01", fromIs: "effective" as const, summary: "A test rule, nothing more.", conditions: [], citations: [{ title: "t", url: "https://example.gov/t" }] };
    const set = ruleSet([
      { ...base, tax: "ZZ", code: "food.prepared", treatment: "taxable" },
      { ...base, tax: "ZZ:local", code: "food.prepared.dine_in", treatment: "special_rate", rateClass: "restaurant" },
      { ...base, tax: "ZZ:local", code: "food.prepared.hot", treatment: "conditional", conditions: [
        { when: "Sold by a restaurant", treatment: "special_rate", rateClass: "restaurant" },
        { when: "Sold by a store", treatment: "taxable" },
      ] },
    ] as Rule[]);
    const parts: RatePart[] = [
      { kind: "state", code: "45:1", rate: 0.056 },
      { kind: "county", code: "00:3", rate: 0.007, classRates: { restaurant: 0.007 } },
      { kind: "city", code: "01:7", rate: 0.029, classRates: { restaurant: 0.039, grocery: 0.025 } },
    ];
    const dineIn = taxabilityOf({ state: "ZZ", parts }, "food.prepared.dine_in", "2026-01-01", set);
    expect(dineIn).toMatchObject({ treatment: "partial", rate: 0.102 });
    expect(dineIn.taxes.map((g) => [g.tax, g.parts, g.treatment, g.rate])).toEqual([["ZZ", ["45:1"], "taxable", 0.056], ["ZZ:local", ["00:3", "01:7"], "special_rate", 0.046]]);
    expect(dineIn.taxes[1].rule).toMatchObject({ rateClass: "restaurant" });
    // A case naming a class counts each part's rate for it.
    const hot = taxabilityOf({ state: "ZZ", parts }, "food.prepared.hot", "2026-01-01", set);
    expect(hot.outcomes).toEqual([{ when: "Sold by a restaurant", rate: 0.102 }, { when: "Sold by a store", rate: 0.092 }]);
    const zeroClass = parts.map((p) => p.kind === "city" ? { ...p, classRates: { restaurant: 0 } } : p);
    const open = taxabilityOf({ state: "ZZ", parts: zeroClass }, "food.prepared.hot", "2026-01-01", set);
    const settled = settleCases(open, zeroClass, new Map([[1, open.taxes[1].rule!.conditions[0]]]));
    const chosen = selectedCaseOf(settled.taxes[1]);
    expect(chosen).toMatchObject({ treatment: "special_rate", rateClass: "restaurant" });
    expect(partShare(chosen!, zeroClass[1], true)).toBe(0.007);
    expect(partShare(chosen!, zeroClass[2], false)).toBe(0);
    expect(settled.taxes[1].rule).toEqual(open.taxes[1].rule);
    // A part with no restaurant rate isn't taxed at its general rate: it's not researched.
    const missing = parts.map((p) => (p.code === "01:7" ? { ...p, classRates: { grocery: 0.025 } } : p));
    const unknown = taxabilityOf({ state: "ZZ", parts: missing }, "food.prepared.dine_in", "2026-01-01", set);
    expect(unknown).toMatchObject({ treatment: "not_researched", rate: null });
    expect(unknown.taxes.find((g) => g.parts.includes("01:7"))).toMatchObject({ treatment: "not_researched", rule: null });
    expect(taxabilityOf({ state: "ZZ", parts: missing }, "food.prepared.hot", "2026-01-01", set).outcomes).toBeUndefined();
    // The general rate is untouched.
    expect(taxabilityOf({ state: "ZZ", parts }, "food.prepared.sandwich", "2026-01-01", set)).toMatchObject({ treatment: "taxable", rate: 0.092 });
  });

  it("taxes a drink served in Glendale, Arizona at the restaurants and bars rate, and a bottle to go at retail (ADOR's table, A.R.S. 42-5074)", () => {
    const glendale: RatePart[] = [
      { kind: "state", name: "Arizona", code: "45:04", rate: 0.056 },
      { kind: "county", name: "MARICOPA", code: "00:MAR", rate: 0.007, classRates: { restaurant: 0.007 } },
      { kind: "city", name: "GLENDALE", code: "01:GE", rate: 0.029, classRates: { restaurant: 0.039, grocery: 0.025 } },
    ];
    expect(taxabilityOf({ state: "AZ", parts: glendale }, "alcohol.on_premises", "2026-11-03", RULES)).toMatchObject({ treatment: "partial", rate: 0.102 });
    expect(taxabilityOf({ state: "AZ", parts: glendale }, "alcohol.off_premises", "2026-11-03", RULES)).toMatchObject({ treatment: "taxable", rate: 0.092 });
    const any = taxabilityOf({ state: "AZ", parts: glendale }, "alcohol", "2026-11-03", RULES);
    expect(any).toMatchObject({ treatment: "conditional", rate: null });
    expect([...new Set(any.outcomes?.map((o) => o.rate))].sort()).toEqual([0.092, 0.102]);
    // Utah: the county restaurant tax on a drink at a bar, as on a meal.
    const slc: RatePart[] = [
      { kind: "state", code: "45:49", rate: 0.0485, classRates: { restaurant: 0.0485 } },
      { kind: "county", code: "00:035", rate: 0.026, classRates: { restaurant: 0.036 } },
      { kind: "city", code: "01:67000", rate: 0.01, classRates: { restaurant: 0.01 } },
    ];
    expect(taxabilityOf({ state: "UT", parts: slc }, "alcohol.on_premises", "2026-11-03", RULES)).toMatchObject({ treatment: "partial", rate: 0.0945 });
    expect(taxabilityOf({ state: "UT", parts: slc }, "alcohol.off_premises", "2026-11-03", RULES)).toMatchObject({ treatment: "taxable", rate: 0.0845 });
  });

  it("answers a Metro East grocery conditional on the retailer's liability for the district's tax, never one rate chosen (IDOR's file guide)", () => {
    // Madison County, unincorporated (060-5000-2): the file's high and low rates.
    const madison: RatePart[] = [
      { kind: "state", code: "45:17", rate: 0.0625 },
      { kind: "district", code: "x:0605000", rate: 0.0225, classCases: { grocery: [
        { when: "The retailer is liable for the Metro East Mass Transit District's tax (IDOR's high rate for the location)", rate: 0.0025 },
        { when: "The retailer isn't liable for the Metro East Mass Transit District's tax (IDOR's low rate for the location)", rate: 0 },
      ] } },
    ];
    const t = taxabilityOf({ state: "IL", parts: madison }, "food.grocery", "2026-11-03", RULES);
    expect(t).toMatchObject({ treatment: "conditional", rate: null });
    expect(t.outcomes?.map((o) => [o.when.slice(0, 26), o.rate])).toEqual([["The retailer is liable for", 0.0025], ["The retailer isn't liable ", 0]]);
    // A location the flag doesn't touch has its one rate.
    const chicago: RatePart[] = [{ kind: "state", code: "45:17", rate: 0.0625 }, { kind: "district", code: "x:0160001", rate: 0.0425, classRates: { grocery: 0.015 } }];
    expect(taxabilityOf({ state: "IL", parts: chicago }, "food.grocery", "2026-11-03", RULES)).toMatchObject({ treatment: "partial", rate: 0.015 });
  });

  it("compiles the rules into chains and dated segments: parts without a rule of their own share a chain, Boulder's starts on its verified day", () => {
    const c = compiledOf(RULES);
    expect(c.chainOf("CO", { kind: "state", code: "45:1" })).toEqual(["CO:state", "CO:administered", "CO"]);
    // Any two local parts without a key of their own ask the same chain; a
    // self-collected city's skips CO:administered; Boulder's starts with its own.
    // (The codes are made up: real districts and counties now have rules of their own.)
    const shared = c.chainOf("CO", { kind: "district", code: "d:unkeyed" });
    expect(shared).toEqual(["CO:local", "CO:administered", "CO"]);
    expect(c.chainOf("CO", { kind: "county", code: "00:unkeyed" })).toEqual(shared);
    expect(c.chainOf("CO", { kind: "district", code: "d:ttr528" })).toEqual(["CO:local:d:ttr528", ...shared]);
    // The published city product matrix now supplies this city's own rules.
    expect(c.chainOf("CO", { kind: "city", code: "01:ttr255" })).toEqual(["CO:local:01:ttr255", "CO:local", "CO"]);
    const boulder = c.chainOf("CO", { kind: "city", code: "01:ttr209" });
    expect(boulder).toEqual(["CO:local:01:ttr209", "CO:local", "CO"]);
    expect(c.chains.map((k) => k.join(" "))).toContain(boulder.join(" "));
    const segments = c.segments(boulder, "food.prepared.dine_in");
    expect(segments.map((s) => [s.from, s.to, s.rule?.tax ?? null])).toEqual([[undefined, "2026-05-31", null], ["2026-06-01", undefined, "CO:local:01:ttr209"]]);
    // A place with no rules has no chain, and nothing is researched there.
    expect(c.chainOf("ZZ", { kind: "state", code: "48" })).toEqual([]);
    expect(c.segments([], "food.grocery")).toEqual([{ rule: null }]);
  });

  it("doesn't fill a city's unverified earlier period from the state's rules: Boulder before 2026-06-01, Denver before 2019", () => {
    const boulder: RatePart[] = [
      { kind: "state", code: "45:1", rate: 0.029 },
      { kind: "city", code: "01:ttr209", rate: 0.0386 },
      { kind: "county", code: "00:ttr16", rate: 0.01335 },
      { kind: "district", code: "d:ttr528", rate: 0.01 },
      { kind: "district", code: "d:ttr555", rate: 0.001 },
    ];
    // The seller is outside every separately mapped restaurant tax (Telluride's, Mountain Village's).
    const taxAreas = areasOf();
    const before = taxabilityOf({ state: "CO", parts: boulder, taxAreas }, "food.prepared.dine_in", "2026-05-31", RULES);
    expect(before).toMatchObject({ treatment: "not_researched", rate: null });
    expect(before.taxes.find((g) => g.parts.includes("01:ttr209"))).toMatchObject({ treatment: "not_researched" });
    expect(before.taxes.find((g) => g.parts.includes("45:1"))).toMatchObject({ treatment: "taxable" });
    expect(taxabilityOf({ state: "CO", parts: boulder, taxAreas }, "food.prepared.dine_in", "2026-06-01", RULES)).toMatchObject({ rate: 0.09345 });
    // A code Boulder has no rule of its own for still answers by Colorado's.
    expect(taxabilityOf({ state: "CO", parts: boulder }, "goods.general", "2026-05-31", RULES)).toMatchObject({ treatment: "taxable", rate: 0.09195 });
    const denver: RatePart[] = [{ kind: "state", code: "45:1", rate: 0.029 }, { kind: "city", code: "01:ttr17", rate: 0.0515 }, { kind: "district", code: "d:ttr528", rate: 0.01 }];
    expect(taxabilityOf({ state: "CO", parts: denver }, "food.prepared.hot", "2018-06-01", RULES)).toMatchObject({ treatment: "not_researched" });
  });

  it("lists no outcomes, rather than failing, when nothing undecided is left to list", () => {
    const rule = { from: "2020-01-01", fromIs: "effective" as const, treatment: "special_rate" as const, summary: "A test rule, nothing more.", conditions: [], citations: [{ title: "t", url: "https://example.gov/t" }] };
    const odd: Taxability = { treatment: "partial", rate: null, taxes: [{ tax: "ZZ", parts: ["01:1"], treatment: "special_rate", rate: null, rule }] };
    expect(settleCases(odd, [{ kind: "city", code: "01:1", rate: 0.02 }], new Map())).toMatchObject({ treatment: "conditional", rate: null });
  });

  it("taxes dine-in food in Glendale, Arizona at its city's restaurant rate: 10.2%, against 9.2% retail", () => {
    // 5850 W Glendale Ave, Glendale, AZ 85301, as the rate lookup answers it.
    const glendale: RatePart[] = [
      { kind: "state", name: "Arizona", code: "45:04", rate: 0.056 },
      { kind: "county", name: "MARICOPA", code: "00:MAR", rate: 0.007, classRates: { restaurant: 0.007 } },
      { kind: "city", name: "GLENDALE", code: "01:GE", rate: 0.029, classRates: { restaurant: 0.039, grocery: 0.025 } },
    ];
    expect(taxabilityOf({ state: "AZ", parts: glendale }, "food.prepared.dine_in", "2026-11-03", RULES)).toMatchObject({ treatment: "partial", rate: 0.102 });
    expect(taxabilityOf({ state: "AZ", parts: glendale }, "food.catering", "2026-11-03", RULES)).toMatchObject({ rate: 0.102 });
    expect(taxabilityOf({ state: "AZ", parts: glendale }, "goods.general", "2026-11-03", RULES)).toMatchObject({ treatment: "taxable", rate: 0.092 });
  });

  it("adds only the product taxes for that part and day, preserving the general answer", () => {
    const parts: RatePart[] = [{ kind: "state", code: "45:17", rate: 0.0625 }, { kind: "district", code: "x:0160001", rate: 0.0425 }];
    // In Chicago and the MPEA district, outside every other city's mapped tax.
    const taxAreas = areasOf("IL:additional:x:0160001:restaurant", "IL:additional:x:0160001:soft-drink", "IL:additional:mpea");
    const answer = { state: "IL", parts, taxAreas };
    const before = structuredClone(answer);
    const date = "2026-12-04";
    const results = taxabilityByCode(answer, ["food.prepared.dine_in", "food.soft_drink", "goods.general", "food.prepared"], date, RULES);
    const meal = results["food.prepared.dine_in"];
    expect(meal).toMatchObject({ treatment: "conditional", rate: null, independent: true });
    // Separate taxes in key order.
    expect(meal.taxes.map((g) => g.tax)).toEqual(["IL", "IL:additional:mpea", "IL:additional:x:0160001:restaurant"]);
    expect(meal.taxes.flatMap((g) => g.parts)).toEqual(parts.map((p) => p.code));
    expect(meal.taxes.slice(1).every((g) => g.rule?.citations.length && !("notes" in g.rule))).toBe(true);
    expect(TaxabilitySchema.parse(meal)).toMatchObject({ rate: null });
    const pick = (t: Taxability, choices: number[]) =>
      settleCases(t, parts, new Map(choices.map((choice, i) => [i + 1, t.taxes[i + 1].rule!.conditions[choice]]))).rate;
    expect(pick(meal, [0])).toBeNull();
    expect(pick(meal, [0, 0])).toBe(0.12);
    expect(pick(meal, [1, 0])).toBe(0.11);
    expect(results["food.soft_drink"].taxes.map((g) => g.tax)).toEqual(["IL", "IL:additional:mpea", "IL:additional:x:0160001:restaurant", "IL:additional:x:0160001:soft-drink"]);
    expect(pick(results["food.soft_drink"], [0, 0, 0])).toBe(0.15);
    expect(pick(results["food.soft_drink"], [1, 1, 0])).toBe(0.135);
    expect(results["goods.general"].rate).toBe(0.105);
    expect(results["food.prepared"].rate).toBeNull();
    expect(taxabilityOf(answer, "food.soft_drink", "2026-11-02", RULES)).toMatchObject({ treatment: "not_researched", rate: null });
    expect(taxabilityOf({ state: "IL", parts: [parts[0], { ...parts[1], code: "x:other" }] }, "food.prepared.dine_in", date, RULES).rate).toBeNull();
    expect(answer).toEqual(before);
  });

  it("adds a fixed restaurant tax once and leaves unrelated products alone", () => {
    const parts: RatePart[] = [{ kind: "state", code: "45:27", rate: 0.06875 }, { kind: "city", code: "01:39878", rate: 0.005 }, { kind: "county", code: "00:013", rate: 0.005 }];
    // The sale is at a Mankato restaurant. A general rate part alone cannot
    // locate the seller relative to a separately mapped charge.
    const membership = new Map([...RULES.values()].map(([r]) =>
      [r.tax, r.tax === "MN:additional:01:39878:food-beverage" ? "inside" : "outside"] as const));
    const t = taxabilityByCode({ state: "MN", parts, taxAreas: membership }, ["food.prepared.dine_in", "goods.general"], "2026-12-17", RULES);
    expect(t["food.prepared.dine_in"]).toMatchObject({ rate: 0.08375, treatment: "partial" });
    expect(t["food.prepared.dine_in"].taxes.at(-1)).toMatchObject({ rate: 0.005, parts: [] });
    expect(t["goods.general"].rate).toBe(0.07875);
  });

  // Wake County's tax is dated from its 1993 effective day, so it stacks the
  // day before too; Aberdeen's is verified only from the July 2026 Municipal
  // Tax Guide, so the day before that edition isn't researched; Medina's
  // starts on its effective day.
  it.each([
    ["NC", "45:37", 0.0475, "00:183", 0.02, "county", 0.0825, "prepared-food", "2026-12-17", "2026-12-16", 0.0825],
    ["SD", "45:46", 0.042, "01:00100", 0.02, "city", 0.072, "municipal-gross-receipts", "2026-12-17", "2026-06-30", null],
    ["ND", "45:38", 0.05, "01:51860", 0.01, "city", 0.07, "lodging-restaurant", "2026-01-01", "2025-12-31", 0.06],
  ] as const)("stacks the %s meal tax only on the identified part", (state, stateCode, rate, code, local, kind, combined, tag, day, prior, earlierRate) => {
    const parts: RatePart[] = [{ kind: "state", code: stateCode, rate }, { kind, code, rate: local }];
    if (state === "NC") parts.push({ kind: "district", code: "79:99183", rate: 0.005 });
    const tax = `${state}:additional:${code}:${tag}`;
    // The seller is in this tax's area and outside every other mapped tax of the state.
    const here = { state, parts, taxAreas: areasOf(tax) };
    const result = taxabilityByCode(here, ["food.prepared.dine_in", "goods.general"], day, RULES);
    const meal = result["food.prepared.dine_in"];
    expect(meal.rate).toBe(combined);
    expect(meal.taxes.at(-1)).toMatchObject({ tax, rate: 0.01, parts: [], treatment: "special_rate" });
    expect(result["goods.general"].rate).toBeCloseTo(combined - 0.01);
    const earlier = taxabilityOf(here, "food.prepared.dine_in", prior, RULES);
    if (earlierRate === null) expect(earlier).toMatchObject({ treatment: "not_researched", rate: null });
    else expect(earlier.rate).toBe(earlierRate);
    const elsewhere = parts.map((p) => p.code === code ? { ...p, code: "01:other" } : p);
    expect(taxabilityOf({ state, parts: elsewhere, taxAreas: areasOf() }, "food.prepared.dine_in", day, RULES).rate).toBeCloseTo(combined - 0.01);
    // Without seller geography the rate part alone identifies this tax: charged with it, absent without it.
    const taxOf = (sale: { state: string; parts: RatePart[] }) => taxabilityOf(sale, "food.prepared.dine_in", day, RULES).taxes.find((g) => g.tax === tax);
    expect(taxOf({ state, parts })).toMatchObject({ rate: 0.01, treatment: "special_rate" });
    expect(taxOf({ state, parts: elsewhere })).toBeUndefined();
  });

  it("limits extra charges to the named part, inclusive dates and product", () => {
    const parts: RatePart[] = [{ kind: "city", code: "01:77", rate: 0.03 }];
    const answer = { state: "ZZ", parts };
    const base: Rule = { tax: "ZZ", code: "food.prepared", treatment: "taxable", from: "2025-01-01", fromIs: "effective", summary: "General rate", conditions: [], citations: [] };
    const meal: Rule = { ...base, tax: "ZZ:additional:01:77:meal", code: "food.prepared.hot", treatment: "special_rate", rate: 0.01, from: "2026-06-01", to: "2026-06-30" };
    const registry = new Map([[meal.tax, { scopes: [], rates: [] }]]);
    const rules = ruleSet([base, meal], registry);
    const hot = (day: string) => taxabilityOf(answer, "food.prepared.hot", day, rules).rate;
    expect(["2026-05-31", "2026-06-01", "2026-06-30", "2026-07-01"].map(hot)).toEqual([0.03, 0.04, 0.04, 0.03]);
    expect(taxabilityOf(answer, "food.prepared", "2026-06-10", rules).rate).toBeNull();
    expect(taxabilityOf(answer, "food.prepared.cold", "2026-06-10", rules).rate).toBe(0.03);
    expect(taxabilityOf(answer, "food.prepared.hot", "2026-06-10", ruleSet([meal], registry)).rate).toBeNull();
    // A rule key no registered tax answers to charges nothing.
    expect(taxabilityOf(answer, "food.prepared.hot", "2026-06-10", ruleSet([base, meal])).rate).toBe(0.03);
  });

  describe("separate taxes at their own dated rate", () => {
    const parts: RatePart[] = [{ kind: "city", code: "01:77", rate: 0.03 }];
    const answer = { state: "ZZ", parts };
    const base: Rule = { tax: "ZZ", code: "food.prepared", treatment: "taxable", from: "2020-01-01", fromIs: "effective", summary: "General rate", conditions: [], citations: [] };
    const tax = "ZZ:additional:01:77:meal";
    const shared = "ZZ:additional:meal";
    const taxed = (key: string, treatment: Rule["treatment"] = "taxable"): Rule => ({ ...base, tax: key, treatment, summary: "Meals tax" });
    const rates = [{ from: "2025-01-01", to: "2026-06-30", rate: 0.01 }, { from: "2026-07-01", to: "9999-12-31", rate: 0.02 }];
    const of = (rules: Rule[], scopes: string[] = [], day = "2026-06-10") =>
      taxabilityOf(answer, "food.prepared", day, ruleSet([base, ...rules], new Map([[tax, { scopes, rates }]])));

    it("cites the shared rule and only the separate rate in force on the sale date", () => {
      const rule = { title: "Taxability", url: "https://example.gov/law" };
      const dated = rates.map(r => ({ ...r, citation: { title: r.from, url: "https://example.gov/" + r.from } }));
      const set = ruleSet([base, { ...taxed(shared), citations: [rule] }], new Map([[tax, { scopes: [shared], rates: dated }]]));
      for (const row of dated) {
        const result = taxabilityOf(answer, "food.prepared", row.from, set);
        expect(result.taxes.find(g => g.tax === tax)?.rule?.citations).toEqual([rule, row.citation]);
      }
    });

    it("answers from the rate row, and from the new row once the rate changes", () => {
      const before = of([taxed(tax)], [], "2026-06-30");
      expect(before.rate).toBe(0.04);
      expect(before.taxes.find((g) => g.tax === tax)).toMatchObject({ treatment: "special_rate", rate: 0.01, parts: [] });
      expect(of([taxed(tax)], [], "2026-07-01").rate).toBe(0.05);
    });

    it("is not researched, never 0 or the general rate, on a date with no rate row", () => {
      expect(of([taxed(tax)], [], "2024-06-01")).toMatchObject({ treatment: "not_researched", rate: null });
      // An exemption needs no rate.
      expect(of([taxed(tax, "exempt")], [], "2024-06-01").rate).toBe(0.03);
    });

    it("follows a shared rule through its scopes, its own rule first, and counts once", () => {
      expect(of([taxed(shared)]).rate).toBe(0.03);
      expect(of([taxed(shared)], [shared]).rate).toBe(0.04);
      expect(of([taxed(tax, "exempt"), taxed(shared)], [shared]).rate).toBe(0.03);
      const both = of([taxed(tax), taxed(shared)], [shared]);
      expect(both.rate).toBe(0.04);
      expect(both.taxes.filter((g) => g.tax === tax)).toHaveLength(1);
    });

    it("asks its keys by date: an own rule that has ended leaves the shared one in force", () => {
      const ended = { ...taxed(tax, "special_rate"), rate: 0.04, to: "2025-12-31" };
      expect(of([ended, taxed(shared)], [shared], "2025-12-31").rate).toBe(0.07);
      expect(of([ended, taxed(shared)], [shared], "2026-01-01").rate).toBe(0.04);
      // Before its own key's earliest verified day the tax stays unknown, never the shared rule's.
      const later = { ...taxed(tax, "exempt"), from: "2026-01-01", fromIs: "earliest_verified" as const };
      expect(of([later, taxed(shared)], [shared], "2025-06-01")).toMatchObject({ treatment: "not_researched", rate: null });
    });

    it("charges a fixed amount beside the rate, never in it, and only where its rule taxes the sale", () => {
      const fee = "ZZ:additional:01:77:room-fee";
      const night = { amount: 5, per: "night" as const };
      const feeRates = new Map([[fee, { scopes: [], rates: [{ from: "2025-01-01", to: "9999-12-31", amount: night }] }]]);
      const lodging = { ...base, code: "travel.lodging" as TaxCode };
      const short = { when: "A stay under 30 days", treatment: "taxable" as const, resolve: { kind: "facts" as const, match: [{ rentalDays: { lt: 30 } }] } };
      const long = { when: "A stay of 30 days or more", treatment: "exempt" as const, resolve: { kind: "facts" as const, match: [{ rentalDays: { gte: 30 } }] } };
      const set = ruleSet([lodging, { ...lodging, tax: fee, summary: "Room fee", treatment: "conditional", conditions: [short, long] }], feeRates);
      const ask = (facts?: SaleFacts, day = "2026-06-10") => taxabilityWithFacts(answer, "travel.lodging", day, set, { facts }).answer;
      const stay = ask({ rentalDays: 2 });
      expect(stay).toMatchObject({ treatment: "taxable", rate: 0.03, amounts: [{ tax: fee, amount: 5, per: "night" }] });
      expect(stay.taxes.find((g) => g.tax === fee)).toMatchObject({ treatment: "taxable", rate: 0, amount: night });
      expect(ask({ rentalDays: 40 })).toMatchObject({ rate: 0.03 });
      expect(ask({ rentalDays: 40 }).amounts).toBeUndefined();
      // Undecided: each case says what it charges.
      const open = ask();
      expect(open.rate).toBeNull();
      expect(open.amounts).toBeUndefined();
      expect(open.outcomes).toEqual([
        expect.objectContaining({ rate: 0.03, amounts: [{ tax: fee, amount: 5, per: "night" }] }),
        expect.not.objectContaining({ amounts: expect.anything() }),
      ]);
      // No amount on the date: not researched, never nothing.
      expect(ask({ rentalDays: 2 }, "2024-06-10")).toMatchObject({ treatment: "not_researched", rate: null });
      expect(TaxabilitySchema.safeParse(stay).success).toBe(true);
    });

    it("stores a fixed amount as its dollars marked per unit, and reads it back", () => {
      const amount = { from: "2025-01-01", to: "9999-12-31", amount: { amount: 2.5, per: "night" as const } };
      expect(perOf(amount)).toBe("per night");
      expect(storedRate(amount.from, amount.to, 2.5, perOf(amount))).toEqual(amount);
      expect(storedRate("2025-01-01", "9999-12-31", 0.07, "")).toEqual({ from: "2025-01-01", to: "9999-12-31", rate: 0.07 });
      expect(() => storedRate("2025-01-01", "9999-12-31", 2.5, "per week")).toThrow(/not a unit/);
    });

    it("lets a narrower code's own exemption win, and makes the broad code conditional on the kind", () => {
      const hot = { ...taxed(tax, "exempt"), code: "food.prepared.hot" as TaxCode };
      const at = (code: TaxCode) => taxabilityOf(answer, code, "2026-06-10", ruleSet([base, taxed(tax), hot], new Map([[tax, { scopes: [], rates }]])));
      expect(at("food.prepared.hot").rate).toBe(0.03);
      expect(at("food.prepared.cold").rate).toBe(0.04);
      const broad = at("food.prepared");
      expect(broad.treatment).toBe("conditional");
      expect(broad.outcomes?.map((o) => o.rate).sort()).toEqual([0.03, 0.04]);
    });
  });

  describe("separate taxes when the request doesn't say where the seller is", () => {
    const parts: RatePart[] = [{ kind: "city", name: "Shoreline", code: "01:77", rate: 0.03 }];
    const base: Rule = { tax: "ZZ", code: "food.prepared", treatment: "taxable", from: "2020-01-01", fromIs: "effective", summary: "General rate", conditions: [], citations: [{ title: "Law", url: "https://example.gov/law" }] };
    const meals = "ZZ:additional:meals";
    const resort = "ZZ:additional:resort";
    const rates = [{ from: "2020-01-01", to: "9999-12-31", rate: 0.01 }];
    const taxed = (tax: string, more: Partial<Rule> = {}): Rule => ({ ...base, tax, summary: "Separate tax", ...more });
    const registry = new Map([
      [meals, { scopes: [], rates, name: "Shoreline meals tax", area: "Shoreline" }],
      [resort, { scopes: [], rates, name: "Shoreline resort tax", area: "Shoreline", sourcing: "destination" as const }],
    ]);
    const set = (...rules: Rule[]) => ruleSet([base, ...rules], registry);
    // Where the delivery address is, for each tax; the seller's location unknown.
    const delivery = (status: "inside" | "outside" | "unknown"): TaxAreas => Object.assign(new Map([[meals, status], [resort, status]] as const), { sellerUnknown: true as const });
    const at = (taxAreas: TaxAreas | undefined, rules = set(taxed(meals), taxed(resort))) => taxabilityOf({ state: "ZZ", parts, taxAreas }, "food.prepared", "2026-06-10", rules);

    it("reads where each tax is owed from taxes.json: the destination only where its source says so", () => {
      expect(SEPARATE.get("WI:additional:01:05350:prat")?.sourcing).toBe("destination");
      expect(SEPARATE.get("IL:additional:chicago-lease")?.sourcing).toBe("destination");
      expect(SEPARATE.get("IL:additional:rockford-food-beverage")?.sourcing).toBeUndefined();
    });

    it("charges a tax that follows the destination where the delivery address is in its area, and not elsewhere", () => {
      const inside = at(delivery("inside"), set(taxed(resort)));
      expect(inside).toMatchObject({ treatment: "partial", rate: 0.04 });
      expect(inside.taxes.find((g) => g.tax === resort)).toMatchObject({ treatment: "special_rate", rate: 0.01 });
      expect(at(delivery("outside"), set(taxed(resort)))).toMatchObject({ treatment: "taxable", rate: 0.03 });
    });

    it("asks whether the sale is made at a seller location in the area for a tax that follows the seller: never not researched, applied or dropped", () => {
      const open = at(delivery("inside"), set(taxed(meals)));
      expect(open.treatment).toBe("conditional");
      const group = open.taxes.find((g) => g.tax === meals)!;
      expect(group.treatment).toBe("conditional");
      expect(group.rule!.conditions.map((k) => k.when)).toEqual([
        "The sale is made at a seller location inside Shoreline",
        "The sale is not made at a seller location inside Shoreline",
      ]);
      expect(open.outcomes?.map((o) => o.rate)).toEqual([0.04, 0.03]);
      expect(TaxabilitySchema.safeParse(open).success).toBe(true);
      // The address is the seller's (site=seller): settled from the address.
      expect(at(new Map([[meals, "inside"]]), set(taxed(meals)))).toMatchObject({ rate: 0.04 });
      expect(at(new Map([[meals, "outside"]]), set(taxed(meals)))).toMatchObject({ rate: 0.03 });
      // A delivery address outside the area: no seller there is asked about.
      expect(at(delivery("outside"), set(taxed(meals)))).toMatchObject({ treatment: "taxable", rate: 0.03 });
    });

    it("asks about each of a conditional rule's cases at a seller location, beside the case where it isn't", () => {
      const hot = { when: "Sold hot", treatment: "taxable" as const };
      const cold = { when: "Sold cold", treatment: "exempt" as const };
      const open = at(delivery("inside"), set(taxed(meals, { treatment: "conditional", conditions: [hot, cold] })));
      expect(open.taxes.find((g) => g.tax === meals)!.rule!.conditions.map((k) => [k.when, k.treatment])).toEqual([
        ["The sale is made at a seller location inside Shoreline; Sold hot", "special_rate"],
        ["The sale is made at a seller location inside Shoreline; Sold cold", "exempt"],
        ["The sale is not made at a seller location inside Shoreline", "exempt"],
      ]);
      expect(open.outcomes?.map((o) => o.rate).sort()).toEqual([0.03, 0.03, 0.04]);
    });

    it("asks where the place is unknown, for either kind of tax, and needs no question where the tax charges nothing", () => {
      const unknown = at(delivery("unknown"));
      expect(unknown.treatment).toBe("conditional");
      expect(unknown.taxes.find((g) => g.tax === resort)!.rule!.conditions[0].when).toBe("The buyer receives it inside Shoreline");
      expect(at(undefined, set(taxed(meals)))).toMatchObject({ treatment: "conditional" });
      expect(at(delivery("inside"), set(taxed(meals, { treatment: "exempt" })))).toMatchObject({ treatment: "taxable", rate: 0.03 });
      // A tax with no rule reaching the code is not listed at all.
      expect(at(delivery("inside"), set(taxed(meals, { code: "food.grocery" })))).toMatchObject({ treatment: "taxable", rate: 0.03 });
    });
  });

  it("keeps its promises for every place, every code and dates from 2013 to 2027, on the real rules", () => {
    const provinces = ["AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT"];
    // Every US state with rules ("CA" here is California; Canada's federal
    // rules are reached through the provinces).
    const places = [...new Set(rows.map((r) => r.tax.slice(0, 2)))].filter((p) => !provinces.includes(p));
    // Each part a one-part rule names, and a few self-collected parts.
    const ownParts = (place: string) => [...new Set([...rows.flatMap((r) => (r.tax.startsWith(`${place}:local:`) ? [r.tax.slice(`${place}:local:`.length)] : [])), ...(SELF_COLLECTED[place] ? [...Object.keys(SELF_COLLECTED[place].parts).slice(0, 4), "01:ttr238"] : [])])];
    const dates = ["2013-06-01", "2016-01-01", "2019-07-01", "2021-03-15", "2023-01-01", "2024-12-20", "2025-07-01", "2025-10-15", "2026-06-15", "2026-10-30", "2027-03-01"];
    let answers = 0;
    for (const date of dates)
      for (const place of [...places, ...provinces]) {
        const parts: RatePart[] = provinces.includes(place)
          ? provinceParts(place, date)
          : [
              { kind: "state", code: `${place}-S`, rate: 0.05 },
              { kind: "county", code: `${place}-C`, rate: 0.01 },
              { kind: "city", code: `${place}-T`, rate: 0.015 },
              // Each local part a rule of its own is keyed to ("CO:local:01:ttr17").
              ...ownParts(place).map((code) => ({ kind: "city" as const, code, rate: 0.03 })),
            ];
        const general = parts.reduce((sum, p) => sum + p.rate, 0);
        for (const code of CODES) {
          const t = taxabilityOf({ state: place, parts }, code, date, RULES);
          answers++;
          const where = `${place} ${code} ${date}`;
          expect(t.rate === null, where).toBe(t.treatment === "conditional" || t.treatment === "not_researched");
          expect(t.taxes.flatMap((g) => g.parts).sort(), where).toEqual(parts.map((p) => p.code).sort());
          for (const g of t.taxes) {
            expect(g.rate === null, where).toBe(g.treatment === "conditional" || g.treatment === "not_researched");
            if (g.treatment === "not_researched") expect(g.rule, where).toBeNull();
            else expect(g.rule?.citations.length, where).toBeGreaterThan(code === "nontaxable" ? -1 : 0);
          }
          // A settled broad code never hides a narrower code taxed
          // differently. (A narrower code researched only from a later day
          // is not researched before it, which hides nothing. A charge
          // billed with the sale, CHARGES, is no kind of it.)
          if (t.rate !== null)
            for (const narrower of CODES.filter((c) => c.startsWith(`${code}.`) && ![...CHARGES].some((x) => x.startsWith(`${code}.`) && (c === x || c.startsWith(`${x}.`))))) {
              const n = taxabilityOf({ state: place, parts }, narrower, date, RULES);
              if (n.treatment !== "not_researched") expect(n.rate, `${where} vs ${narrower}`).toBe(t.rate);
            }
          // An outcome that names a code is what sending that code gives,
          // wherever that answer is settled.
          if (t.treatment !== "conditional") expect(t.outcomes, where).toBeUndefined();
          // On an independent answer an outcome is one tax's case: what
          // sending its code gives that tax, plus the settled taxes.
          const fixed = t.taxes.reduce((sum, g) => sum + (g.rate ?? 0), 0);
          for (const o of t.outcomes ?? []) {
            if (!o.code || t.outcomes!.some((p) => p !== o && p.code === o.code && p.tax === o.tax)) continue;
            const sent = taxabilityOf({ state: place, parts }, o.code as TaxCode, date, RULES);
            if (!t.independent) {
              if (sent.rate !== null) expect(sent.rate, `${where} → ${o.code}`).toBe(o.rate);
              continue;
            }
            const own = sent.taxes.find((g) => g.tax === o.tax);
            // A settled group whose parts the sent code's rule decides too
            // ("LA:local" beside "LA") is counted once, in own.
            const within = t.taxes.filter((g) => g.rate !== null && g.parts.length && g.parts.every((p) => own?.parts.includes(p)));
            const counted = fixed - within.reduce((sum, g) => sum + g.rate!, 0);
            if (own?.rate != null) expect(counted + own.rate, `${where} → ${o.tax} ${o.code}`).toBeCloseTo(o.rate, 9);
          }
          expectSameCases(t, where);
          if (t.rate !== null) {
            const special = t.taxes.some((g) => g.treatment === "special_rate");
            if (!special) expect(t.rate, where).toBeLessThanOrEqual(general + 1e-9);
            expect(t.rate, where).toBeGreaterThanOrEqual(0);
            if (t.treatment === "taxable") expect(t.rate, where).toBeCloseTo(general, 9);
            if (t.treatment === "not_taxed") expect(t.rate, where).toBe(0);
          }
        }
      }
    expect(answers).toBeGreaterThan(200_000);
  }, 180_000);
});

describe("a broad code whose kinds are treated alike", () => {
  const BASE = { from: "2020-01-01", fromIs: "effective" as const, summary: "A test rule, nothing more.", citations: [{ title: "t", url: "https://example.gov/t" }] };
  const ZZ = [{ kind: "state" as const, name: "Z", code: "ZZ", rate: 0.06, ids: {} }];
  const exception = { when: "The floor is ceramic tile", treatment: "exempt" as const };
  it("keeps each kind's exceptions, from the kinds alone or beside the broad code's own rule", () => {
    const kinds = [
      { ...BASE, tax: "ZZ", code: "construction.real_property.improvement.flooring", treatment: "taxable", conditions: [exception] },
      { ...BASE, tax: "ZZ", code: "construction.real_property.improvement.other", treatment: "taxable", conditions: [] },
    ];
    for (const rules of [kinds, [...kinds, { ...BASE, tax: "ZZ", code: "construction.real_property.improvement", treatment: "taxable", conditions: [] }]]) {
      const t = taxabilityOf({ state: "ZZ", parts: ZZ }, "construction.real_property.improvement", "2026-11-02", ruleSet(rules as Rule[]));
      expect(t).toMatchObject({ treatment: "taxable", rate: 0.06 });
      expect(t.taxes[0].rule?.conditions).toEqual([
        { when: "construction.real_property.improvement.flooring: " + TAX_CODES["construction.real_property.improvement.flooring"].replace(/\.$/, "") + ", except the floor is ceramic tile", treatment: "exempt", code: "construction.real_property.improvement.flooring" },
      ]);
    }
  });

  it("asks which product where one kind's exception, decided by facts, can set it apart", () => {
    // Parking taxed at 8%; residential parking alike, except exempt for 30 days or more.
    const P = [{ kind: "state" as const, name: "Z", code: "ZZ", rate: 0.08, ids: {} }];
    const longStay = { when: "Parking rented for 30 days or more", treatment: "exempt" as const, resolve: { kind: "facts" as const, match: [{ rentalDays: { gte: 30 } }] } };
    const residential = { ...BASE, tax: "ZZ", code: "travel.parking.residential", treatment: "taxable", conditions: [longStay] };
    for (const rules of [
      [{ ...BASE, tax: "ZZ", code: "travel.parking", treatment: "taxable", conditions: [] }, residential],
      [residential, { ...BASE, tax: "ZZ", code: "travel.parking.other", treatment: "taxable", conditions: [] }],
    ]) {
      const set = ruleSet(rules as Rule[]);
      const at = (facts?: SaleFacts) => taxabilityWithFacts({ state: "ZZ", parts: P }, "travel.parking", "2026-11-02", set, { facts });
      // Residential would be 0%, any other kind 8%: the broad code can't answer 8%.
      const long = at({ rentalDays: 31 });
      expect(long.answer.rate).toBeNull();
      expect(long.pending.map((p) => p.decision.kind)).toEqual(["product"]);
      // Facts outside the exception settle every kind alike; with none, each kind's usual treatment does.
      expect(at({ rentalDays: 3 }).answer).toMatchObject({ treatment: "taxable", rate: 0.08 });
      expect(at().answer).toMatchObject({ treatment: "taxable", rate: 0.08 });
      expect(taxabilityWithFacts({ state: "ZZ", parts: P }, "travel.parking.residential", "2026-11-02", set, { facts: { rentalDays: 31 } }).answer.rate).toBe(0);
    }
    // Every kind with the same exception, in its own words: the facts settle the broad code, no question.
    const kinds = [residential, { ...residential, code: "travel.parking.other", conditions: [{ ...longStay, when: "Monthly parking, 30 days or more" }] }];
    const same = (facts?: SaleFacts) => taxabilityWithFacts({ state: "ZZ", parts: P }, "travel.parking", "2026-11-02", ruleSet(kinds as Rule[]), { facts }).answer;
    expect(same()).toMatchObject({ treatment: "taxable", rate: 0.08 });
    expect(same({ rentalDays: 31 })).toMatchObject({ treatment: "not_taxed", rate: 0 });
    expect(JSON.stringify(same())).not.toContain('"resolve"');
  });
});

describe("sale facts and choices", () => {
  const rows = readRuleFiles().rules;
  const rules = ruleSet(rows.map(({ file, ...rule }) => rule), SEPARATE);
  const place = (state: string) => ({
    state, parts: [{ kind: "state" as const, name: state, code: state, rate: 0.06, ids: {} }],
  });
  const date = "2026-12-16";

  it("keeps the public answer unchanged and asks only for facts still needed", () => {
    const lookup = (facts = {}) => taxabilityWithFacts(place("CT"), "software.saas", date, rules, { facts });
    const usual = taxabilityOf(place("CT"), "software.saas", date, rules);
    expect(JSON.stringify(usual)).not.toContain('"resolve"');
    expect(lookup().answer).toMatchObject(usual);
    expect(lookup({ use: "business" }).pending[0].decision).toEqual({ kind: "facts", missing: ["businessBuyer"] });
    expect(lookup({ use: "business", businessBuyer: true }).answer.rate).toBe(0.01);
    expect(lookup({ use: "personal" }).answer.rate).toBe(0.06);
    expect(lookup({ use: "mixed" }).answer.rate).toBeNull();
    expect(() => lookup({ businessBuyer: "true" })).toThrow();
    expect(() => lookup({ rate: 0 })).toThrow();
  });

  it("distinguishes false from absent and respects dates and group scope", () => {
    const input = { facts: { sellerProvidesUtensils: false } };
    const nj = place("NJ");
    expect(taxabilityWithFacts(nj, "food.prepared.bakery", date, rules, input).answer.rate).toBe(0);
    expect(taxabilityWithFacts(nj, "food.prepared.bakery", date, rules).answer.rate).toBeNull();
    expect(taxabilityWithFacts(nj, "food.prepared.bakery", "2022-07-05", rules, input).answer.rate).toBeNull();
    const va = place("VA");
    const parts = [...va.parts, { ...va.parts[0], kind: "city" as const, code: "city" }];
    const sale = taxabilityWithFacts({ state: "VA", parts }, "hygiene.child_diaper", date, rules, { facts: { diaper: "disposable" } });
    expect(sale.answer.taxes.map(t => t.rate)).toEqual([0, 0.01]);
    expect(sale.answer.rate).toBe(0.01);
  });

  it("binds a compound choice to the dated rule and rejects stale or invented picks", () => {
    const row = rows.find(r => r.tax === "CA:GST/HST" && r.code === "alcohol" && r.treatment === "conditional")!;
    const rule = { ...row, tax: "ZZ" };
    const lookup = (choices = {}, r: Rule = rule) => taxabilityWithFacts(place("ZZ"), r.code, r.from, ruleSet([r]), { choices });
    const q = lookup().pending[0].decision;
    if (q.kind !== "choice") throw new Error(q.kind);
    const choices = { [q.id]: q.options[0].id };
    expect(lookup(choices).answer.taxes[0].treatment).toBe(rule.conditions[0].treatment);
    expect(() => lookup({ [q.id]: "exempt" })).toThrow();
    expect(() => lookup(choices, { ...rule, from: "2024-12-15" })).toThrow();
  });

  it("refuses calculations and settles a broad code only where every kind agrees under the facts", () => {
    // Massachusetts taxes only the part of an item's price above $175: the price settles it, never a single rate without one.
    expect(taxabilityWithFacts(place("MA"), "clothing.other", date, rules).pending[0].decision).toEqual({ kind: "facts", missing: ["unitPrice"] });
    expect(taxabilityWithFacts(place("MA"), "clothing.other", date, rules, { facts: { unitPrice: 200 } }).answer.rate).toBeCloseTo(0.0075);
    const base = { tax: "ZZ", from: "2020-01-01", fromIs: "effective" as const, summary: "Example", citations: [] };
    const when = (sellerType: string, treatment: "taxable" | "exempt") =>
      ({ when: `Sold by a ${sellerType}`, treatment, resolve: { kind: "facts" as const, match: [{ sellerType }] } });
    const set = ruleSet([
      { ...base, code: "food.prepared", treatment: "taxable", conditions: [] },
      { ...base, code: "food.prepared.cold", treatment: "conditional", conditions: [when("restaurant", "taxable"), when("grocery", "exempt")] },
    ] as Rule[]);
    const lookup = (facts = {}) => taxabilityWithFacts(place("ZZ"), "food.prepared", date, set, { facts });
    // Every kind taxable from a restaurant: settled without the narrower code.
    expect(lookup({ sellerType: "restaurant" }).pending).toEqual([]);
    expect(lookup({ sellerType: "restaurant" }).answer.treatment).toBe("taxable");
    // The kinds differ from a grocery, a kind stays open without its fact,
    // and no facts leave the answer as it was by code alone.
    for (const facts of [{ sellerType: "grocery" }, { heated: true }, {}]) {
      const result = lookup(facts);
      expect(result.pending[0].decision.kind).toBe("product");
      expect(result.answer.rate).toBeNull();
      expect(JSON.stringify(result.answer)).not.toContain('"resolve"');
    }
  });

  it("rejects missing metadata, overlapping predicates and unpriced caller choices", () => {
    const c = { when: "Example", treatment: "taxable" as const };
    const a = { ...c, resolve: { kind: "facts" as const, match: [{ businessBuyer: true }] } };
    expect(validDecisions({ treatment: "conditional", conditions: [c] })).toBe(false);
    // Two cases a sale can fall in at once: refused unless they give the same answer.
    const overlapping = { ...a, resolve: { kind: "facts" as const, match: [{ directBusinessUse: true }] } };
    expect(validDecisions({ treatment: "conditional", conditions: [a, { ...overlapping, treatment: a.treatment === "exempt" ? "taxable" : "exempt" }] })).toBe(false);
    expect(validDecisions({ treatment: "conditional", conditions: [a, overlapping] })).toBe(true);
    expect(validDecisions({ treatment: "conditional", conditions: [{ ...a, treatment: "special_rate" }] })).toBe(false);
    // A rate class prices the case from each part's own published rate.
    expect(validDecisions({ treatment: "conditional", conditions: [{ ...a, treatment: "special_rate", rateClass: "restaurant" }] })).toBe(true);
  });

  it("ends a facts rule with the rest of its cases: asked as a choice, or held by its blocker, when the facts fit no branch", () => {
    const base = { tax: "ZZ", code: "alcohol.on_premises" as TaxCode, from: "2020-01-01", fromIs: "effective" as const, treatment: "conditional" as const, summary: "Drinks served", citations: [] };
    const spirits = { when: "Spirits served", treatment: "special_rate" as const, rate: 0.2, resolve: { kind: "facts" as const, match: [{ alcoholKind: "spirits" as const }] } };
    const club = { when: "Beer or wine served by a private club", treatment: "special_rate" as const, rate: 0.16, resolve: { kind: "choice" as const, topic: "seller" as const } };
    const other = { when: "Beer or wine served by any other seller", treatment: "taxable" as const, resolve: { kind: "choice" as const, topic: "seller" as const } };
    const open = { when: "Beer or wine served: turns on the seller's permit", treatment: "taxable" as const, resolve: { kind: "research" as const, reason: "statutory_scope" as const } };
    const chosen = { ...base, conditions: [spirits, club, other] };
    const held = { ...base, conditions: [spirits, open] };
    expect([chosen, held].map((r) => validDecisions(r))).toEqual([true, true]);
    // Facts first; a lone choice, two blockers or a facts branch after the rest are refused.
    expect(validDecisions({ ...base, conditions: [spirits, club] })).toBe(false);
    expect(validDecisions({ ...base, conditions: [spirits, open, { ...open, resolve: { kind: "calculation", reason: "allocation" } }] })).toBe(false);
    expect(validDecisions({ ...base, conditions: [open, spirits] })).toBe(false);
    const lookup = (rule: Rule, input: { facts?: SaleFacts; choices?: Record<string, string> } = {}) => taxabilityWithFacts(place("ZZ"), rule.code, "2026-01-01", ruleSet([rule]), input);
    expect(lookup(chosen, { facts: { alcoholKind: "spirits" } }).answer.rate).toBe(0.2);
    // Without the fact the fact is asked; with facts no branch fits, the rest.
    expect(lookup(chosen).pending[0].decision).toEqual({ kind: "facts", missing: ["alcoholKind"] });
    expect(lookup(held, { facts: { alcoholKind: "beer" } }).pending[0].decision).toEqual({ kind: "research", reason: "statutory_scope" });
    const q = lookup(chosen, { facts: { alcoholKind: "beer" } }).pending[0].decision;
    if (q.kind !== "choice") throw new Error(q.kind);
    expect(q.options.map((o) => o.label)).toEqual([club.when, other.when]);
    expect(lookup(chosen, { facts: { alcoholKind: "beer" }, choices: { [q.id]: q.options[0].id } }).answer.rate).toBe(0.16);
  });

  it("matches any complete alternative without filling in an omitted field", () => {
    const lookup = (facts = {}) => taxabilityWithFacts(place("IL"), "delivery.taxable_goods", date, rules, { facts });
    expect(lookup({ deliveryOptional: false }).answer.rate).toBe(0.06);
    expect(lookup({ deliverySeparatelyStated: false }).answer.rate).toBe(0.06);
    expect(lookup({ deliveryOptional: true }).answer.rate).toBeNull();
    expect(lookup({ deliveryOptional: true, deliverySeparatelyStated: true }).answer.rate).toBe(0);
  });

  it("keeps a class gap and a legacy rule open", () => {
    const part = { kind: "district" as const, code: "x:0605000", rate: 0.0225,
      classCases: { grocery: [{ when: "High", rate: 0.0025 }, { when: "Low", rate: 0 }] } };
    const il = taxabilityWithFacts({ state: "IL", parts: [part] }, "food.grocery", date, rules);
    expect(il.answer.rate).toBeNull();
    expect(il.pending[0].decision).toEqual({ kind: "jurisdiction", reason: "rate_class" });
    const row = rows.find(r => r.tax === "CT" && r.code === "software.saas" && r.treatment === "conditional")!;
    const old = ruleSet([{ ...row, conditions: row.conditions.map(({ resolve, ...c }) => c) }]);
    const result = taxabilityWithFacts(place("CT"), row.code, date, old, { facts: { use: "personal" } });
    expect(result.answer.rate).toBeNull();
    expect(result.pending[0].decision.kind).toBe("legacy");
  });

  it("keeps an unresearched part open when another part matches", () => {
    const va = place("VA");
    const parts = [...va.parts, { ...va.parts[0], kind: "city" as const, code: "city" }];
    const stateOnly = ruleSet(rows.filter(r => r.tax === "VA:state" && r.code === "hygiene.child_diaper"));
    const result = taxabilityWithFacts({ state: "VA", parts }, "hygiene.child_diaper", date, stateOnly, { facts: { diaper: "disposable" } });
    expect(result.answer.taxes[0].rate).toBe(0);
    expect(result.answer.treatment).toBe("not_researched");
    expect(result.answer.rate).toBeNull();
  });

  it("exposes the priced alternatives and round-trips their facts", () => {
    const lookup = (facts = {}) => taxabilityByCode(place("CT"), ["software.saas"], date, rules, facts)["software.saas"];
    const answer = lookup();
    expect(TaxabilitySchema.parse(answer)).toEqual(answer);
    expect(answer.question).toBe("Will the purchase be used only for personal purposes, only for business, or both?");
    expect(answer.outcomes).toMatchObject([
      { id: expect.any(String), label: "Business purchase for business use", facts: { businessBuyer: true, use: "business" }, rate: 0.01 },
      { id: expect.any(String), label: "Personal use", facts: { use: "personal" }, rate: 0.06 },
    ]);
    for (const option of answer.outcomes!) {
      const selected = lookup(option.facts);
      expect(selected.rate).toBe(option.rate);
      expect(selected.question).toBeUndefined();
      expect(selected.outcomes).toBeUndefined();
    }
    expect(lookup({ use: "business" }).question).toBe("Is the purchaser a business?");
    expect(lookup({ use: "business" }).outcomes).toEqual([answer.outcomes![0]]);
    expect(lookup({ use: "mixed" }).outcomes).toBeUndefined();
  });

  it("distinguishes alternatives from required fields and pairs state and local cases", () => {
    const delivery = (facts = {}) => taxabilityByCode(place("IL"), ["delivery.taxable_goods"], date, rules, facts)["delivery.taxable_goods"];
    const [first] = delivery().outcomes!;
    expect(first.anyOf).toEqual([{ deliveryOptional: false }, { deliverySeparatelyStated: false }]);
    expect(first.facts).toBeUndefined();
    for (const option of first.anyOf!) expect(delivery(option).rate).toBe(first.rate);
    const va = place("VA");
    const parts = [...va.parts, { ...va.parts[0], kind: "city" as const, code: "city" }];
    const diapers = taxabilityByCode({ state: "VA", parts }, ["hygiene.child_diaper"], date, rules)["hygiene.child_diaper"];
    expect(diapers.outcomes).toMatchObject([{ facts: { diaper: "disposable" }, rate: 0.01 }, { facts: { diaper: "reusable_cloth" }, rate: 0.12 }]);
  });

  it("isolates cached facts and normalizes field order", () => {
    const q = { state: "CT", street: "", city: "", date, codes: ["software.saas" as const] };
    const key = answerKey({ ...q, facts: { use: "business", businessBuyer: true } }, []);
    expect(key).toBe(answerKey({ ...q, facts: { businessBuyer: true, use: "business" } }, []));
    expect(key).not.toBe(answerKey({ ...q, facts: { use: "personal" } }, []));
    expect(key).not.toBe(answerKey(q, []));
  });

  it("requires separately stated transportation for the Nevada delivery exemption", () => {
    const lookup = (facts = {}) => taxabilityByCode(place("NV"), ["delivery.taxable_goods"], date, rules, facts)["delivery.taxable_goods"];
    const transport = { deliveryCharge: "transportation_only" };
    expect(lookup(transport).rate).toBeNull();
    expect(lookup({ ...transport, deliverySeparatelyStated: false }).rate).toBe(0.06);
    expect(lookup({ ...transport, deliverySeparatelyStated: true }).rate).toBe(0);
    expect(lookup({ deliveryCharge: "includes_handling_or_packing" }).rate).toBe(0.06);
    expect(lookup().outcomes![0].facts).toEqual({ ...transport, deliverySeparatelyStated: true });
  });

  it("does not offer portions of a clothing price as a single selection", () => {
    const broad = taxabilityByCode(place("MA"), ["clothing"], date, rules).clothing;
    expect(broad.rate).toBeNull();
    expect(broad.outcomes?.filter(o => o.code === "clothing.other").length ?? 0).toBeLessThanOrEqual(1);
    expect(broad.question).toBeUndefined();
  });

  it("accepts narrower facts already covered by the dated rule", () => {
    for (const code of ["food.prepared.hot", "food.prepared.bakery"] as const) {
      const result = taxabilityWithFacts(place("OH"), code, date, rules, { facts: { consumption: "home" } });
      expect(result.answer.rate).toBe(0);
    }
    const personal = { facts: { use: "personal" as const } };
    expect(taxabilityWithFacts(place("MD"), "software.saas", "2025-06-30", rules, personal).answer.rate).toBe(0.06);
    expect(taxabilityWithFacts(place("MD"), "software.saas", "2025-07-01", rules, personal).answer.rate).toBeNull();
  });

  it("never drops a required tax from independent previews after a fact excludes all its cases", () => {
    const row = rows.find(r => r.tax === "CT" && r.code === "software.saas" && r.treatment === "conditional")!;
    const local: Rule = { ...row, tax: "CT:local", conditions: [
      { when: "Small seller", treatment: "exempt", resolve: { kind: "choice", topic: "service" } },
      { when: "Large seller", treatment: "taxable", resolve: { kind: "choice", topic: "service" } },
    ] };
    const ct = place("CT");
    const parts = [...ct.parts, { ...ct.parts[0], kind: "city" as const, code: "city" }];
    const set = ruleSet([row, local]);
    const input = { state: "CT", parts };
    expect(taxabilityWithFacts(input, row.code, date, set).answer.independent).toBe(true);
    const mixed = taxabilityWithFacts(input, row.code, date, set, { facts: { use: "mixed" } }).answer;
    expect(mixed.rate).toBeNull();
    expect(mixed.outcomes).toBeUndefined();
    expect(mixed.independent).toBeUndefined();
  });

  describe("Minnesota food districts", () => {
    const downtown = "MN:additional:mpls-downtown";
    const live = "MN:additional:01:43000:entertainment";
    const ridge = "MN:additional:giants-ridge-food";
    const sale = (inside: string[], facts: SaleFacts, unknown?: string, livePerformance?: boolean) => {
      const taxAreas = new Map([...rules.values()].map(([r]) => [
        r.tax, r.tax === unknown ? "unknown" : inside.includes(r.tax) ? "inside" : "outside",
      ] as const));
      const lookup = (choices = {}) => taxabilityWithFacts({ ...place("MN"), taxAreas }, "food.prepared.dine_in", date, rules, { facts, choices });
      const first = lookup();
      if (livePerformance === undefined) return first.answer;
      const pending = first.pending.find(p => first.answer.taxes[p.group]?.tax === live);
      if (pending?.decision.kind !== "choice") throw Error("Missing entertainment question");
      const q = pending.decision;
      const option = q.options.find(o => o.label.startsWith(livePerformance ? "Sold in a public place" : "No live performance"));
      if (!option) throw Error("Missing entertainment option");
      return lookup({ [q.id]: option.id }).answer;
    };
    const caterer = { sellerType: "caterer" as const };

    it("charges the two Minneapolis increments independently", () => {
      const both = [downtown, live];
      expect(sale(both, caterer, undefined, false).rate).toBe(0.09);
      expect(sale(both, { sellerType: "bar" }, undefined, true).rate).toBe(0.12);
      expect(sale(both, { sellerType: "grocery" }, undefined, false).rate).toBe(0.06);
      expect(sale([live], {}, undefined, false).rate).toBe(0.06);
      expect(sale(both, {}, undefined, false).rate).toBeNull();
      expect(sale([live], caterer, downtown, false).rate).toBeNull();
    });

    // The published taxing-area map includes its geographic exclusions.
    it("settles a restaurant's downtown tax with verified area membership", () => {
      const both = [downtown, live];
      const answer = sale(both, { sellerType: "restaurant" }, undefined, false);
      expect(answer.rate).toBe(0.09);
      expect(answer.taxes.find(t => t.tax === downtown)).toMatchObject({ treatment: "special_rate", rate: 0.03 });
      expect(answer.taxes.find(t => t.tax === live)?.rate).toBe(0);
      expect(sale([live], { sellerType: "restaurant" }, undefined, true).rate).toBe(0.09);
      expect(sale([live], { sellerType: "restaurant" }, downtown, false).rate).toBeNull();
    });

    it("requires both recreation area membership and a qualifying establishment", () => {
      expect(sale([ridge], { sellerType: "restaurant" }).rate).toBe(0.07);
      expect(sale([ridge], { sellerType: "bar" }).rate).toBe(0.07);
      expect(sale([ridge], { sellerType: "grocery" }).rate).toBe(0.06);
      expect(sale([ridge], { sellerType: "other" }).rate).toBeNull();
      expect(sale([ridge], {}).rate).toBeNull();
      expect(sale([], { sellerType: "restaurant" }).rate).toBe(0.06);
    });
  });

  describe("Chicago seller eligibility", () => {
    const restaurant = "IL:additional:x:0160001:restaurant";
    const mpea = "IL:additional:mpea";
    const parts: RatePart[] = [{ kind: "state", code: "45:17", rate: .0625 }, { kind: "district", code: "x:0160001", rate: .0425 }];
    const seller = { sellerType: "restaurant" as const };
    const meal = { ...seller, consumption: "on_premises" as const };
    const site = (status: "inside" | "outside" | "unknown") => ({
      // Outside every other Illinois city's mapped tax.
      state: "IL", parts, taxAreas: new Map([...areasOf(restaurant), [mpea, status]]),
    });

    it("requires verified seller geography independently of the Chicago rate part", () => {
      const lookup = (sale: Parameters<typeof taxabilityWithFacts>[0]) =>
        taxabilityWithFacts(sale, "food.prepared.dine_in", date, rules, { facts: meal }).answer.rate;
      expect(lookup(site("inside"))).toBe(0.12);
      expect(lookup(site("outside"))).toBe(0.11);
      expect(lookup(site("unknown"))).toBeNull();
      expect(lookup({ state: "IL", parts })).toBeNull();
      expect(lookup({ state: "IL", parts, taxAreas: new Map() })).toBeNull();
    });

    it("keeps the restaurant tax independent of the district tax", () => {
      const lookup = (facts: SaleFacts) =>
        taxabilityWithFacts(site("inside"), "food.prepared.dine_in", date, rules, { facts }).answer.rate;
      expect(lookup({ ...meal, sellerType: "bar" })).toBe(0.12);
      expect(lookup({ ...meal, sellerType: "grocery" })).toBe(0.115);
      expect(lookup({ ...meal, sellerType: "caterer" })).toBeNull();
      expect(lookup({ consumption: "on_premises" })).toBeNull();
    });

    it("tests the seller's prepared-food share strictly above half for off-site sales", () => {
      const lookup = (facts: SaleFacts) =>
        taxabilityWithFacts(site("inside"), "food.prepared.hot", date, rules, { facts: { ...seller, ...facts } }).answer.rate;
      expect(lookup({ consumption: "off_premises", sellerPreparedFoodShare: 80 })).toBe(0.12);
      expect(lookup({ consumption: "home", sellerPreparedFoodShare: 50.5 })).toBe(0.12);
      expect(lookup({ consumption: "off_premises" })).toBeNull();
      expect(lookup({ sellerPreparedFoodShare: 80 })).toBeNull();
    });

    // A boat leaving from and returning to the lakeshore is taxed whatever
    // its receipts, and no general fact names it: only a store on land settles.
    it("settles the exempt off-site case only for a store", () => {
      const lookup = (facts: SaleFacts) =>
        taxabilityWithFacts(site("inside"), "food.prepared.hot", date, rules, { facts }).answer;
      const store = lookup({ sellerType: "grocery", consumption: "home", sellerPreparedFoodShare: 50 });
      expect(store.rate).toBe(0.105);
      expect(store.taxes.find(t => t.tax === mpea)).toMatchObject({ treatment: "exempt", rate: 0 });
      expect(lookup({ sellerType: "grocery", consumption: "home", sellerPreparedFoodShare: 50.01 }).rate).toBe(0.115);
      const open = lookup({ sellerType: "restaurant", consumption: "off_premises", sellerPreparedFoodShare: 50 });
      expect(open.rate).toBeNull();
      expect(open.taxes.find(t => t.tax === restaurant)?.rate).toBe(0.005);
      expect(open.taxes.find(t => t.tax === mpea)?.rate).toBeNull();
    });

    it("prints a threshold as its range on the outcome and asks for the number", () => {
      const answer = taxabilityWithFacts(site("inside"), "food.prepared.hot", date, rules, { facts: { ...seller, consumption: "off_premises" } }).answer;
      // A restaurant can't be in the exempt case, which is a store's.
      expect(answer.outcomes?.map(o => o.facts ?? o.anyOf)).toEqual([{ consumption: "off_premises", sellerPreparedFoodShare: { gt: 50 } }]);
      addNeededFacts(answer, { ...seller, consumption: "off_premises" });
      expect(answer.neededFacts).toEqual({
        "sale.sellerPreparedFoodShare": { type: "number", unit: "percent", min: 0, max: 100, question: expect.any(String) },
      });
      expect(TaxabilitySchema.parse(answer).outcomes?.[0].facts).toEqual({ consumption: "off_premises", sellerPreparedFoodShare: { gt: 50 } });
    });
  });

  describe("number facts and ranges", () => {
    const base = { tax: "ZZ", code: "travel.lodging" as const, from: "2020-01-01", fromIs: "effective" as const, summary: "A test rule, nothing more.", citations: [] };
    const when = (match: FactMatch[], rest: Omit<Rule["conditions"][number], "when" | "resolve">) =>
      ({ when: JSON.stringify(match), ...rest, resolve: { kind: "facts" as const, match } });
    const rooms: Rule = { ...base, treatment: "conditional", conditions: [
      when([{ sellerRooms: { gte: 50 } }], { treatment: "special_rate", rate: 0.07 }),
      when([{ sellerRooms: { gte: 10, lt: 50 } }], { treatment: "special_rate", rate: 0.03 }),
      when([{ sellerRooms: { lt: 10 } }], { treatment: "exempt" }),
    ] };
    const lookup = (facts: SaleFacts, rule: Rule = rooms) => taxabilityWithFacts(place("ZZ"), rule.code, date, ruleSet([rule]), { facts });

    it("settles a number against each bound, open or closed", () => {
      expect(validDecisions(rooms)).toBe(true);
      for (const [n, rate] of [[0, 0], [9, 0], [10, 0.03], [49, 0.03], [50, 0.07], [400, 0.07]])
        expect(lookup({ sellerRooms: n }).answer.rate, String(n)).toBe(rate);
      const open = lookup({ stayType: "transient" });
      expect(open.answer.rate).toBeNull();
      expect(open.pending[0].decision).toEqual({ kind: "facts", missing: ["sellerRooms"] });
      expect(open.answer.outcomes?.map(o => o.facts)).toEqual([
        { sellerRooms: { gte: 50 } }, { sellerRooms: { gte: 10, lt: 50 } }, { sellerRooms: { lt: 10 } },
      ]);
    });

    it("uses the actual supplied amount before a seller-type fallback scoped to omission", () => {
      const fallback: Rule = { ...base, treatment: "conditional", conditions: [
        when([{ sellerPreparedFoodShare: { gt: 75 } }], { treatment: "special_rate", rate: 0.08 }),
        when([{ sellerPreparedFoodShare: { lte: 75 } },
          { sellerType: "grocery", sellerPreparedFoodShare: { absent: true } }], { treatment: "taxable" }),
      ] };
      expect(validDecisions(fallback)).toBe(true);
      expect(lookup({ sellerType: "grocery" }, fallback).answer.rate).toBe(0.06);
      expect(lookup({ sellerPreparedFoodShare: 80 }, fallback).answer.rate).toBe(0.08);
      expect(lookup({ sellerType: "grocery", sellerPreparedFoodShare: 80 }, fallback).answer.rate).toBe(0.08);
      expect(lookup({ sellerType: "restaurant", sellerPreparedFoodShare: 70 }, fallback).answer.rate).toBe(0.06);
      const unanswered = lookup({}, fallback);
      expect(unanswered.answer.rate).toBeNull();
      expect(unanswered.answer.outcomes?.some(o => o.anyOf?.some(m =>
        m.sellerType === "grocery" && typeof m.sellerPreparedFoodShare === "object" && "absent" in m.sellerPreparedFoodShare))).toBe(true);
      expect(TaxabilitySchema.safeParse(unanswered.answer).success).toBe(true);
      expect(saleFacts.safeParse({ sellerPreparedFoodShare: { absent: true } }).success).toBe(false);
      expect(lookup({ sellerType: "restaurant" }, fallback).answer.rate).toBeNull();
    });

    it("pairs two taxes' cases only where their ranges share a number, and prints the shared range", () => {
      const local: Rule = { ...base, tax: "ZZ:local", treatment: "conditional", conditions: [
        { ...rooms.conditions[0], when: "A", resolve: { kind: "facts", match: [{ sellerRooms: { gt: 100 } }] } },
        { ...rooms.conditions[2], when: "B", resolve: { kind: "facts", match: [{ sellerRooms: { lte: 100 } }] } },
      ] };
      const zz = { state: "ZZ", parts: [{ kind: "state" as const, code: "ZZ:state", rate: 0.06 }, { kind: "city" as const, code: "ZZ:local", rate: 0.02 }] };
      const answer = taxabilityWithFacts(zz, base.code, date, ruleSet([{ ...rooms, tax: "ZZ:state" }, local])).answer;
      expect(answer.independent).toBe(true);
      expect(taxabilityWithFacts(zz, base.code, date, ruleSet([{ ...rooms, tax: "ZZ:state" }, local]), { facts: { sellerRooms: 100 } }).answer.rate).toBe(0.07);
      expect(taxabilityWithFacts(zz, base.code, date, ruleSet([{ ...rooms, tax: "ZZ:state" }, local]), { facts: { sellerRooms: 101 } }).answer.rate).toBe(0.14);
    });

    it("rejects ranges that share a number, and accepts ranges that only touch", () => {
      const pair = (a: FactMatch, b: FactMatch) => validDecisions({ treatment: "conditional", conditions: [
        when([a], { treatment: "taxable" }), when([b], { treatment: "exempt" }),
      ] });
      expect(pair({ sellerPreparedFoodShare: { gt: 50 } }, { sellerPreparedFoodShare: { lte: 50 } })).toBe(true);
      expect(pair({ sellerPreparedFoodShare: { gte: 50 } }, { sellerPreparedFoodShare: { lte: 50 } })).toBe(false);
      expect(pair({ sellerPreparedFoodShare: { gt: 40 } }, { sellerPreparedFoodShare: { lt: 60 } })).toBe(false);
      expect(pair({ unitPrice: { lt: 110 } }, { unitPrice: { gte: 110, lt: 1000 } })).toBe(true);
      expect(pair({ unitPrice: { lt: 110 } }, { rentalDays: { gte: 30 } })).toBe(false);
      expect(pair({ unitPrice: { lt: 110 }, heated: true }, { unitPrice: { lt: 200 }, heated: false })).toBe(true);
    });

    it("takes a range only on a number field, with a bound and a number in it", () => {
      const ok = (match: unknown) => resolution.safeParse({ kind: "facts", match: [match] }).success;
      expect(ok({ unitPrice: { lt: 110 } })).toBe(true);
      expect(ok({ unitPrice: { gt: 0, lte: 110 } })).toBe(true);
      expect(ok({ unitPrice: 110 })).toBe(false);
      expect(ok({ unitPrice: {} })).toBe(false);
      expect(ok({ unitPrice: { lt: 110, lte: 110 } })).toBe(false);
      expect(ok({ unitPrice: { gt: 110, lt: 110 } })).toBe(false);
      expect(ok({ unitPrice: { gte: 110, lte: 110 } })).toBe(true);
      expect(ok({ unitPrice: { below: 110 } })).toBe(false);
      expect(ok({ heated: { lt: 1 } })).toBe(false);
      expect(ok({ sellerType: "restaurant" })).toBe(true);
    });
  });

  describe("an exception on a settled rule", () => {
    const base = { code: "clothing" as const, from: "2020-01-01", fromIs: "effective" as const, summary: "A test rule, nothing more.", citations: [] };
    const priced: Rule = { ...base, tax: "ZZ", treatment: "exempt", conditions: [
      { when: "An item priced at $110 or more", treatment: "taxable", resolve: { kind: "facts", match: [{ unitPrice: { gte: 110 } }] } },
      { when: "Sold to a costume rental business", treatment: "taxable" },
    ] };
    const plain: Rule = { ...priced, conditions: priced.conditions.map(({ resolve, ...c }) => c) };
    const local: Rule = { ...base, tax: "ZZ:local", treatment: "taxable", conditions: [
      { when: "An item priced under $110", treatment: "special_rate", rate: 0.01, resolve: { kind: "facts", match: [{ unitPrice: { lt: 110 } }] } },
    ] };
    const zz = { state: "ZZ", parts: [{ kind: "state" as const, code: "ZZ:state", rate: 0.06 }, { kind: "city" as const, code: "ZZ:local", rate: 0.02 }] };
    const lookup = (facts?: SaleFacts, set = [priced, local]) => taxabilityWithFacts(zz, "clothing", date, ruleSet(set), { facts });

    it("answers exactly as before when no fact is sent, or none puts the sale in an exception", () => {
      const before = taxabilityOf(zz, "clothing", date, ruleSet([plain, { ...local, conditions: local.conditions.map(({ resolve, ...c }) => c) }]));
      expect(before.rate).toBe(0.02);
      for (const facts of [undefined, {}, { heated: true }, { use: "business" as const }]) {
        const { answer, pending } = lookup(facts);
        expect(JSON.stringify(answer)).toBe(JSON.stringify(before));
        expect(pending).toEqual([]);
        addNeededFacts(answer, facts);
        expect(answer.neededFacts).toBeUndefined();
      }
      expect(JSON.stringify(taxabilityOf(zz, "clothing", date, ruleSet([priced, local])))).toBe(JSON.stringify(before));
    });

    it("applies the exception whose facts are all sent and hold, tax by tax", () => {
      const dear = lookup({ unitPrice: 110 }).answer;
      expect(dear.taxes.map(t => [t.tax, t.treatment, t.rate])).toEqual([["ZZ", "taxable", 0.06], ["ZZ:local", "taxable", 0.02]]);
      expect(dear).toMatchObject({ treatment: "taxable", rate: 0.08 });
      const cheap = lookup({ unitPrice: 109.99 }).answer;
      expect(cheap.taxes.map(t => [t.tax, t.treatment, t.rate])).toEqual([["ZZ", "exempt", 0], ["ZZ:local", "special_rate", 0.01]]);
      expect(cheap).toMatchObject({ treatment: "partial", rate: 0.01 });
      // The rule stays as cited, without the predicate.
      expect(dear.taxes[0].rule).toMatchObject({ treatment: "exempt", conditions: plain.conditions });
      expect(JSON.stringify(dear)).not.toContain('"resolve"');
    });

    it("checks a settled rule's exceptions as it checks cases", () => {
      const c = priced.conditions[0];
      expect(validDecisions(priced)).toBe(true);
      const dearer = { ...c, resolve: { kind: "facts" as const, match: [{ unitPrice: { gte: 500 } }] } };
      expect(validDecisions({ treatment: "exempt", conditions: [c, { ...dearer, treatment: "special_rate", rate: 0.03 }] })).toBe(false);
      expect(validDecisions({ treatment: "exempt", conditions: [c, dearer] })).toBe(true);
      expect(validDecisions({ treatment: "exempt", conditions: [{ ...c, treatment: "special_rate" }] })).toBe(false);
      expect(validDecisions({ treatment: "exempt", conditions: [{ ...c, resolve: { kind: "choice", topic: "clothing" } }] })).toBe(false);
    });

    it("keeps a narrower code's exception out of the broader code's answer: facts that would set one kind apart ask which", () => {
      const child: Rule = { ...priced, code: "clothing.accessories" };
      const set = ruleSet([{ ...plain, conditions: [] }, child]);
      const { answer: broad, pending } = taxabilityWithFacts(zz, "clothing", date, set, { facts: { unitPrice: 500 } });
      expect(broad.taxes[0]).toMatchObject({ treatment: "conditional", rate: null });
      expect(pending.map((p) => p.decision.kind)).toEqual(["product"]);
      expect(taxabilityWithFacts(zz, "clothing", date, set, { facts: { unitPrice: 50 } }).answer.taxes[0]).toMatchObject({ treatment: "exempt", rate: 0 });
      expect(JSON.stringify(broad)).not.toContain('"resolve"');
      expect(taxabilityWithFacts(zz, "clothing.accessories", date, set, { facts: { unitPrice: 500 } }).answer.taxes[0]).toMatchObject({ treatment: "taxable", rate: 0.08 });
    });
  });
});

describe("rules read from state publications", () => {
  const rules = ruleSet(readRuleFiles().rules as Rule[], SEPARATE);
  const date = "2026-12-16";

  describe("Virginia Tax Bulletins 19-8 and 22-12", () => {
    // The locality part includes a regional component on general merchandise.
    const sale = { state: "VA", parts: [
      { kind: "state" as const, code: "45:51", rate: 0.043 },
      { kind: "county" as const, code: "00:810", rate: 0.017 },
    ] };
    const result = (code: TaxCode, day = date) => taxabilityOf(sale, code, day, rules);

    it.each(["hygiene.child_diaper", "hygiene.adult_diaper"] as const)("distinguishes reusable and disposable %s", (code) => {
      const diapers = result(code);
      expect(diapers.rate).toBeNull();
      expect(diapers.outcomes?.map((o) => [o.when, o.rate])).toEqual([
        ["Disposable diapers", 0.01], ["Reusable cloth diapers", 0.06],
      ]);
      expect(result(code, "2022-12-31").outcomes?.map((o) => o.rate)).toEqual([0.025, 0.06]);
    });

    it.each(["hygiene.menstrual", "sst.51176"] as const)("applies the correct state and local split for %s", (code) => {
      expect(result(code, "2019-12-31").treatment).toBe("not_researched");
      expect(result(code, "2020-01-01").rate).toBe(0.025);
      expect(result(code, "2023-01-01").taxes.map((t) => t.rate)).toEqual([0, 0.01]);
      expect(result(code).rate).toBe(0.01);
    });
  });

  describe("Illinois qualifying medicines and medical appliances", () => {
    // A NITA-county location: 1% on medicines, 1.5% on groceries, 4% general.
    const district = { kind: "district" as const, code: "x:example", rate: 0.04, classRates: { grocery: 0.015, medicine: 0.01 } };
    const sale = { state: "IL", parts: [{ kind: "state" as const, code: "45:17", rate: 0.0625 }, district] };
    it.each(["health.rx", "health.insulin", "health.insulin_rx", "sst.51140", "sst.54190", "sst.54200"] as const)(
      "reports the 1% state rate for %s without reusing the local grocery rate", (code) => {
        // Only the transit taxes reach medicines: the local part charges the
        // location's medicine class rate, never its grocery or general rate.
        const result = taxabilityOf(sale, code, date, rules);
        expect(result.taxes.map((t) => [t.tax, t.treatment, t.rate])).toEqual([["IL:state", "special_rate", 0.01], ["IL:local", "special_rate", 0.01]]);
        expect(result.rate).toBe(0.02);
        expect(result.outcomes).toBeUndefined();
        // A location without a published medicine rate is left open, with
        // its grocery rate never standing in for it.
        const unknown = taxabilityOf({ ...sale, parts: [sale.parts[0], { ...district, classRates: { grocery: 0.015 } }] }, code, date, rules);
        expect(unknown.taxes.map((t) => [t.tax, t.treatment, t.rate])).toEqual([["IL:state", "special_rate", 0.01], ["IL", "not_researched", null]]);
        expect(unknown.treatment).toBe("not_researched");
        expect(unknown.rate).toBeNull();
        // Before the transit rates' verified day the local part isn't researched.
        const earlier = taxabilityOf(sale, code, "2026-07-31", rules);
        expect(earlier.taxes.map((t) => t.rate)).toEqual([0.01, null]);
        expect(earlier.treatment).toBe("not_researched");
        expect(earlier.rate).toBeNull();
      },
    );

    // The code is a medicine with a medicinal claim by definition; a medicated
    // grooming or hygiene product is another code (sst.51171), with no rule here.
    it("settles the 1% state rate for an OTC medicine, not for medicated personal care", () => {
      const state = { ...sale, parts: sale.parts.slice(0, 1) };
      const result = taxabilityOf(state, "health.otc", date, rules);
      expect(result).toMatchObject({ treatment: "partial", rate: 0.01 });
      expect(result.outcomes).toBeUndefined();
      expect(taxabilityOf(state, "sst.51171", date, rules)).toMatchObject({ treatment: "not_researched", rate: null });
    });
  });

  describe("historical product rules", () => {
    function rate(state: "WY" | "WV", code: TaxCode, day: string) {
      return taxabilityOf({
        state,
        parts: [
          { kind: "state", name: state, code: state === "WY" ? "45:56" : "45:54", rate: state === "WY" ? 0.04 : 0.06, ids: {} },
          { kind: "city", name: "Example City", code: "01:city", rate: 0.01, ids: {} },
        ],
      }, code, day, rules).rate;
    }
    const sale = (state: string, code: TaxCode, day: string) =>
      taxabilityOf({ state, parts: partsAt(state, day) }, code, day, rules);

    it("West Virginia reduced the grocery rate in stages while the example city kept its 1% until exemption", () => {
      expect(rate("WV", "food.grocery", "2008-06-30")).toBeNull();
      expect(rate("WV", "food.grocery", "2008-07-01")).toBeCloseTo(0.04);
      expect(rate("WV", "food.grocery", "2011-12-31")).toBeCloseTo(0.04);
      expect(rate("WV", "food.grocery", "2012-01-01")).toBeCloseTo(0.03);
      expect(rate("WV", "food.grocery", "2012-06-30")).toBeCloseTo(0.03);
      expect(rate("WV", "food.grocery", "2012-07-01")).toBeCloseTo(0.02);
      expect(rate("WV", "food.grocery", "2013-06-30")).toBeCloseTo(0.02);
      expect(rate("WV", "food.grocery", "2013-07-01")).toBe(0);
    });

    it.each(["2025-08-01", "2026-06-15", "2026-07-31", "2026-08-01"])("Wyoming state and local product rules on %s", (day) => {
      for (const code of ["food.candy", "food.soft_drink", "food.prepared.bakery", "software.custom", "software.custom.modification", "construction.real_property"] as const)
        expect(rate("WY", code, day), code).toBe(0);
      for (const code of ["goods.general", "food.prepared.hot", "food.prepared.dine_in", "food.catering", "food.prepared.sandwich", "software.prewritten"] as const)
        expect(rate("WY", code, day), code).toBeCloseTo(0.05);
    });

    it("Wyoming leaves earlier unsupported sales unresolved", () => {
      expect(rate("WY", "food.candy", "2025-07-31")).toBeNull();
      expect(rate("WY", "software.saas", "2026-06-15")).toBeNull();
    });

    it("honors the start of the design tax and New York City's subsequent local repeal", () => {
      const design = (day: string) => sale("NY", "service.professional.design", day);
      expect(design("1990-05-31").rate).toBeNull();
      expect(design("1990-06-01").treatment).toBe("taxable");
      expect(design("1995-11-30").treatment).toBe("taxable");
      for (const day of ["1995-12-01", "2011-06-01", "2011-06-02"]) {
        expect(design(day).treatment).toBe("conditional");
        expect(design(day).taxes.map(t => t.treatment)).toEqual(["taxable", "conditional"]);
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
  });

  describe("municipal food rules", () => {
    function juneau(code: TaxCode, day = "2025-11-20", local = "00:ttr686") {
      const parts = [
        { kind: "state", code: "45:595", rate: 0, name: "Alaska", ids: {} },
        { kind: "county", code: local, rate: 0.05, name: "Borough", ids: {} },
      ] as const;
      return taxabilityOf({ state: "AK", parts: [...parts] }, code, day, rules);
    }

    it("limits Juneau's essential food exemption by date, locality and seller", () => {
      expect(juneau("food.grocery").rate).toBe(0);
      expect(juneau("food.grocery", "2025-11-19").rate).toBeNull();
      // Sitka's independently researched grocery rule has a different base.
      expect(juneau("food.grocery", "2025-11-20", "00:ttr680").rate).toBe(0.05);
      expect(juneau("food.prepared.dine_in").rate).toBe(0.05);
      expect(juneau("food.prepared.cold_restaurant").rate).toBe(0.05);
      expect(juneau("food.prepared.sandwich").rate).toBeNull();
      expect(juneau("food.candy").rate).toBeNull();
    });

    it.each([
      ["01:ttr292", 0.0375, 0.0665],
      ["01:ttr93", 0.0435, 0.0725],
      ["01:ttr241", 0.0346, 0.0636],
    ] as const)("checks the home-rule city separately for restaurant meals in %s", (code, rate, expected) => {
      const parts = [
        { kind: "state", code: "45:1", rate: 0.029, name: "Colorado", ids: {} },
        { kind: "city", code, rate, name: "City", ids: {} },
      ] as const;
      for (const meal of ["food.prepared.hot", "food.prepared.dine_in", "food.prepared.cold_restaurant"] as const) {
        // Outside the separately mapped restaurant taxes (Telluride's, Mountain Village's).
        expect(taxabilityOf({ state: "CO", parts: [...parts], taxAreas: areasOf() }, meal, "2026-12-16", rules).rate).toBe(expected);
      }
    });

    it("scores only the municipality named in a local example", () => {
      const grocery = { id: "milk", place: "AK", date: "2026-12-16", code: "food.grocery", facts: "Milk for home", expected: { local: "not_taxed" } } as const;
      expect(scoreCase({ ...grocery, localCode: "00:ttr686" }, rules).outcome).toBe("right");
      expect(scoreCase({ ...grocery, localCode: "00:ttr680" }, rules).outcome).toBe("wrong");
      expect(scoreCase(grocery, rules).outcome).toBe("not_researched");
      expect(() => scoreCase({ ...grocery, localCode: "AK:state" }, rules)).toThrow("Invalid local code");
    });
  });

  describe("item distinctions from state publications", () => {
    const sale = (state: string, rate: number, code: TaxCode, local?: RatePart, day = date) =>
      taxabilityOf({ state, parts: [{ kind: "state", code: state, rate }, ...(local ? [local] : [])] }, code, day, rules);

    it("Texas 96-280 distinguishes a one-ounce bag of chips from a six-pack of them", () => {
      const t = sale("TX", 0.0625, "food.snack", { kind: "city", code: "city", rate: 0.02 });
      expect(t).toMatchObject({ treatment: "conditional", rate: null });
      expect(t.outcomes).toEqual(expect.arrayContaining([
        { when: expect.stringContaining("under 2.5 ounces"), rate: 0.0825 },
        { when: expect.stringContaining("multipack"), rate: 0 },
        { when: expect.stringContaining("vending machine"), rate: 0.0825 },
      ]));
      expect(sale("TX", 0.0625, "food.grocery").rate).toBe(0);
    });

    it("includes a retailer's separately stated Texas card charge on a taxable purchase", () => {
      const city: RatePart = { kind: "city", code: "city", rate: 0.02 };
      expect(sale("TX", 0.0625, "fee.card", city).rate).toBe(0.0825);
      expect(sale("TX", 0.0625, "fee.card", city, "2024-06-30").rate).toBeNull();
    });

    it("distinguishes exempt Texas water from medicine and supplement labeling cases", () => {
      expect(sale("TX", 0.0625, "food.water").rate).toBe(0);
      // Every over-the-counter drug carries the Drug Facts panel; a remedy without one is the exception.
      const otc = sale("TX", 0.0625, "health.otc");
      expect(otc).toMatchObject({ treatment: "not_taxed", rate: 0 });
      expect(otc.taxes[0].rule!.conditions).toEqual([expect.objectContaining({ treatment: "taxable", when: expect.stringContaining("no Drug Facts") })]);
      const supplement = sale("TX", 0.0625, "food.supplement");
      expect(supplement).toMatchObject({ treatment: "not_taxed", rate: 0 });
      expect(supplement.taxes[0].rule!.conditions).toEqual([expect.objectContaining({ treatment: "taxable", when: expect.stringContaining("containing CBD") })]);
    });

    it("Florida DR-46NT distinguishes a pint or box of novelties from a quart tub", () => {
      const t = sale("FL", 0.06, "food.ice_cream");
      expect(t).toMatchObject({ treatment: "conditional", rate: null });
      expect(t.outcomes).toEqual([
        { when: expect.stringContaining("larger than one pint"), rate: 0 },
        { when: expect.stringContaining("multipack"), rate: 0.06 },
      ]);
      expect(sale("FL", 0.06, "food.ice_cream", undefined, "2025-11-30").treatment).toBe("not_researched");
    });

    it("Pennsylvania REV-717 exempts unheated grocery tea, while soda is taxable", () => {
      expect(sale("PA", 0.06, "food.tea").rate).toBe(0);
      expect(sale("PA", 0.06, "food.soft_drink").rate).toBe(0.06);
      expect(sale("TX", 0.0625, "food.tea").outcomes?.map((o) => o.rate)).toEqual([0.0625, 0]);
      expect(sale("FL", 0.06, "food.tea").outcomes?.map((o) => o.rate)).toEqual([0, 0.06]);
    });

    it("uses the New York TB-ST-65 cutoff for a 60% juice drink and taxes sparkling juice", () => {
      expect(sale("NY", 0.04, "food.juice").outcomes).toEqual([
        { when: expect.stringContaining("Carbonated, or less than 70%"), rate: 0.04 },
        { when: expect.stringContaining("Noncarbonated with 70%"), rate: 0 },
      ]);
      expect(sale("TX", 0.0625, "food.juice").rate).toBe(0);
    });

    it("applies the Illinois grocery class only for sweets that require refrigeration", () => {
      const local: RatePart = { kind: "city", code: "location", rate: 0.04, classRates: { grocery: 0.015 } };
      expect(sale("IL", 0.0625, "food.refrigerated_confection", local).rate).toBe(0.015);
      expect(sale("IL", 0.0625, "food.candy", local).rate).toBe(0.1025);
      expect(sale("IL", 0.0625, "food.refrigerated_confection", { ...local, classRates: undefined }).rate).toBeNull();
    });

    it.each([
      ["00:047", 0.04875, 0], // Kings County, NYC
      ["00:001", 0.04, 0.04], // Albany County
      ["00:017", 0.04, 0], // Chenango County outside Norwich
      ["01x:53979", 0.04, 0.015], // Norwich replaces Chenango County: the city taxes at 1½% what the county exempts
    ] as const)("applies New York Publication 718-C to %s from March 2025", (code, rate, below) => {
      const part: RatePart = { kind: code.startsWith("00:") ? "county" : "city", code, rate };
      const full = Math.round((rate + 0.04) * 1e6) / 1e6;
      // Everyday clothing and sport wear follow the $110 test; a costume (its own code) is taxed in full.
      for (const kind of ["clothing.other", "clothing.equipment.sport_wear"] as const) {
        const t = sale("NY", 0.04, kind, part, "2025-03-01");
        expect(t.outcomes?.map((o) => o.rate)).toEqual([below, full]);
      }
      expect(sale("NY", 0.04, "clothing.costume", part, "2025-03-01").rate).toBe(full);
      expect(sale("NY", 0.04, "clothing.accessories", part).rate).toBe(full);
      expect(new Set(sale("NY", 0.04, "clothing", part).outcomes?.map((o) => o.rate))).toEqual(new Set([below, full]));
    });

    it("keeps the state dining rule out of Colorado self-collected cities without a researched override", () => {
      for (const code of Object.keys(SELF_COLLECTED.CO.parts)) {
        const city: RatePart = { kind: "city", code, rate: 0.02 };
        for (const item of ["food.prepared.dine_in", "food.prepared.hot", "food.catering"] as const) {
          const t = sale("CO", 0.029, item, city);
          expect(t.taxes[0].tax).toBe("CO:administered");
          const local = t.taxes.find((g) => g.parts.includes(code))!;
          if (local.rule) expect(local.tax).toBe(`CO:local:${code}`);
          else expect(t).toMatchObject({ treatment: "not_researched", rate: null });
        }
      }
    });
  });
});

describe("local taxes that turn on the buyer or the seller", () => {
  const rules = ruleSet(readRuleFiles().rules as Rule[], SEPARATE);
  const date = "2026-12-17";
  /** The combined rate once the caller picks option `pick` of the one question asked. */
  const settled = (sale: { state: string; parts: RatePart[] }, code: TaxCode, pick: number, on = date) => {
    const { pending } = taxabilityWithFacts(sale, code, on, rules);
    expect(pending).toHaveLength(1);
    const question = pending[0].decision;
    if (question.kind !== "choice") throw new Error(question.kind);
    expect(question.options).toHaveLength(2);
    return taxabilityWithFacts(sale, code, on, rules, { choices: { [question.id]: question.options[pick].id } }).answer.rate;
  };
  const nyc = (county: string) => ({ state: "NY", parts: [
    { kind: "state" as const, name: "New York", code: "45:36", rate: 0.04, ids: {} },
    { kind: "county" as const, name: county, code: `00:${county}`, rate: 0.04875, ids: {} },
  ] });
  const wi = (county: string, city: string) => ({ state: "WI", parts: [
    { kind: "state" as const, name: "Wisconsin", code: "45:55", rate: 0.05, ids: {} },
    { kind: "county" as const, name: county, code: `00:${county}`, rate: 0.005, ids: {} },
    { kind: "city" as const, name: city, code: `01:${city}`, rate: 0, ids: {} },
  ], taxAreas: areasOf(...rows.flatMap((r) => (r.tax.startsWith(`WI:additional:01:${city}:`) ? [r.tax] : []))) });

  it("charges Manhattan's 8% parking tax unless the purchaser is a certified exempt resident (TB-ST-679)", () => {
    expect(taxabilityOf(nyc("061"), "travel.parking", date, rules).rate).toBeNull();
    expect(settled(nyc("061"), "travel.parking", 0)).toBeCloseTo(0.18375, 9);
    expect(settled(nyc("061"), "travel.parking", 1)).toBeCloseTo(0.10375, 9);
    // The other boroughs have no additional tax: 4% + 6% + 0.375%, no question.
    for (const county of ["005", "047", "081", "085"])
      expect(taxabilityOf(nyc(county), "travel.parking", date, rules).rate).toBeCloseTo(0.10375, 9);
    // Outside the city the county's general rate applies.
    const albany = { state: "NY", parts: [nyc("001").parts[0], { kind: "county" as const, name: "Albany", code: "00:001", rate: 0.04, ids: {} }] };
    expect(taxabilityOf(albany, "travel.parking", date, rules).rate).toBeCloseTo(0.08, 9);
  });

  it("adds Wisconsin's premier resort area tax only for a listed seller, from the tax's start (Publication 403)", () => {
    // A restaurant is a listed business, a vending operator isn't; without either, the caller is asked.
    const rate = (sale: { state: string; parts: RatePart[] }, sellerType?: "restaurant" | "vending") =>
      taxabilityWithFacts(sale, "goods.general", date, rules, { facts: sellerType ? { sellerType } : {} }).answer.rate;
    const sturgeonBay = wi("029", "77875");
    expect(rate(sturgeonBay)).toBeNull();
    expect(rate(sturgeonBay, "restaurant")).toBeCloseTo(0.06, 9);
    expect(rate(sturgeonBay, "vending")).toBeCloseTo(0.055, 9);
    expect(taxabilityOf(sturgeonBay, "goods.general", "2026-06-30", rules).rate).toBeCloseTo(0.055, 9);
    expect(rate(wi("021", "88150"), "restaurant")).toBeCloseTo(0.0675, 9);
    expect(rate(wi("111", "41300"), "restaurant")).toBeCloseTo(0.0675, 9);
    // A city with no premier resort area tax asks nothing.
    expect(taxabilityOf(wi("025", "48000"), "goods.general", date, rules).rate).toBeCloseTo(0.055, 9);
    // Minocqua is a town with no rate part: its tax is matched by its outline.
    const minocqua = { ...wi("085", "53225"), taxAreas: areasOf("WI:additional:minocqua-prat") };
    expect(rate(minocqua, "restaurant")).toBeCloseTo(0.06, 9);
    expect(taxabilityOf(minocqua, "goods.general", "2026-06-30", rules).rate).toBeCloseTo(0.055, 9);
  });

  it("charges each South Carolina county's unprepared-food rate from ST-575", () => {
    const sc = (county: string, rate: number) => ({ state: "SC", parts: [
      { kind: "state" as const, name: "South Carolina", code: "45:45", rate: 0.06, ids: {} },
      { kind: "county" as const, name: county, code: `00:${county}`, rate, ids: {} },
    ] });
    for (const [county, general, food] of [["079", 0.02, 0.02], ["019", 0.03, 0.02], ["053", 0.03, 0.01], ["051", 0.02, 0], ["045", 0, 0]] as const)
      expect(taxabilityOf(sc(county, general), "food.grocery", date, rules).rate).toBeCloseTo(food, 9);
    // Before the form's revision the county's own rule isn't verified.
    expect(taxabilityOf(sc("079", 0.02), "food.grocery", "2025-06-01", rules).rate).toBeNull();
  });
});

describe("each tax named for a caller, with its level, kind and share of the charge", () => {
  const ma: RatePart[] = [{ kind: "state", name: "Massachusetts", code: "MA", rate: 0.0625, ids: {} }];
  const MEALS = "MA:additional:meals-2009-10-01";
  const date = "2026-12-18";

  it("names Boston's separate meals tax from the data: the matched place with the stored name, else the area as stored", () => {
    // The seller matched inside the tax's area, in the outline whose place name is Boston (censusAttributes).
    const taxAreas = Object.assign(areasOf(MEALS), { places: new Map([[MEALS, "Boston"]]) });
    const meals = (rules: typeof RULES) => taxabilityOf({ state: "MA", parts: ma, taxAreas }, "food.catering.other", date, rules).taxes.find((g) => g.tax === MEALS)!;
    // taxes.json names the tax with {place}: it reads as the place the seller was matched in.
    expect(SEPARATE.get(MEALS)!.name).toBe("{place} local option meals excise");
    const named = meals(RULES);
    expect(named).toMatchObject({ tax: MEALS, name: "Boston local option meals excise", kind: "additional", parts: [], treatment: "special_rate", rate: 0.0075 });
    // Nothing records the level of a tax mapped by area alone: omitted, not guessed.
    expect(named).not.toHaveProperty("level");
    expect(named).not.toHaveProperty("share");
    // Without the matched place, or with no name stored, the area as it was mapped.
    const area = SEPARATE.get(MEALS)!.area!;
    expect(area).toMatch(/^Local option meals excise effective 2009-10-01: .*Boston/);
    expect(taxabilityOf({ state: "MA", parts: ma, taxAreas: areasOf(MEALS) }, "food.catering.other", date, RULES).taxes.find((g) => g.tax === MEALS)!.name).toBe(area);
    const unnamed = new Map(SEPARATE);
    const { name: _, ...rest } = SEPARATE.get(MEALS)!;
    unnamed.set(MEALS, rest);
    expect(meals(ruleSet(rows as Rule[], unnamed)).name).toBe(area);
    const [general] = taxabilityOf({ state: "MA", parts: ma, taxAreas }, "food.catering.other", date, RULES).taxes;
    expect(general).toMatchObject({ tax: "MA", name: "Massachusetts", level: "state", kind: "general" });
  });

  it("gives a separate tax keyed to a part that part's name and level", () => {
    const parts: RatePart[] = [{ kind: "state", name: "Illinois", code: "45:17", rate: 0.0625 }, { kind: "district", name: "Chicago", code: "x:0160001", rate: 0.0425 }];
    const taxAreas = areasOf("IL:additional:x:0160001:restaurant");
    const g = taxabilityOf({ state: "IL", parts, taxAreas }, "food.prepared.dine_in", "2026-12-04", RULES).taxes.find((t) => t.tax === "IL:additional:x:0160001:restaurant")!;
    expect(g).toMatchObject({ kind: "additional", level: "district" });
    // Its stored name; a name with no {place} needs no matched place.
    expect(g.name).toBe("Chicago restaurant tax");
  });

  it("states Massachusetts clothing at $200 as a share of the charge at the full rate, exactly", () => {
    const t = taxabilityWithFacts({ state: "MA", parts: ma }, "clothing.other", date, RULES, { facts: { unitPrice: 200 } }).answer;
    expect(t.rate).toBe(0.007813);
    const [g] = t.taxes;
    expect(g).toMatchObject({ tax: "MA", name: "Massachusetts", level: "state", kind: "general", rate: 0.007813, share: 0.125, fullRate: 0.0625 });
    // price × share × fullRate is the exact tax: $1.5625, where rate gives $1.5626.
    expect(200 * g.share! * g.fullRate!).toBe(1.5625);
    expect(TaxabilitySchema.parse(t).taxes[0]).toMatchObject({ share: 0.125, fullRate: 0.0625 });
  });

  it("leaves an ordinary multi-part answer as it was, with only the new fields added", () => {
    const t = taxabilityOf({ state: "NY", parts: ny }, "goods.general", "2026-11-02", RULES);
    expect(t).toMatchObject({ treatment: "taxable", rate: 0.08875 });
    expect(t.taxes).toHaveLength(1);
    const [g] = t.taxes;
    const { name, kind, ...was } = g;
    expect(was).toEqual({ tax: "NY", parts: ["45:36", "00:047"], treatment: "taxable", rate: 0.08875, rule: was.rule });
    // Two parts of different levels: named together, no one level.
    expect(name).toBe("New York, Kings");
    expect(kind).toBe("general");
    expect(TaxabilitySchema.parse(t).taxes[0]).toMatchObject({ name, kind });
  });
});
