/**
 * Class-rate readers, from archived files and no database: Utah's rate
 * charts, read for every archived quarter so a new quarter's load keeps the
 * earlier ones, and the same load twice gives the same rows; Illinois's
 * grocery files, where an override flag keeps both rates as cases;
 * Alabama's rate file, each class placed by the general rate's county rules.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertComplete, CLASSES, classLocals, localsOf } from "./states/alabama.js";
import { arizonaClasses } from "./states/arizona.js";
import { illinoisClasses } from "./states/illinois.js";
import { utahClasses } from "./states/utah.js";

// A chart from the real archive, where the test run says its data is (vitest.config.ts).
const CHART = path.join(process.env.OPENTAXRATE_TEST_DATA_DIR ?? "", "evidence/raw/files.tax.utah.gov/tax/salestax/rate/26q4simple.xlsx");

describe.skipIf(!existsSync(CHART))("Utah's restaurant rates", () => {
  const saved = process.env.OPENTAXRATE_DOWNLOAD_DIR;
  beforeAll(() => {
    const root = mkdtempSync(path.join(tmpdir(), "otr-ut-"));
    const dir = path.join(root, "evidence/raw/files.tax.utah.gov/tax/salestax/rate");
    mkdirSync(dir, { recursive: true });
    copyFileSync(CHART, path.join(dir, "26q4simple.xlsx"));
    // The next quarter's chart: the same rates, in effect from January 1, 2027.
    const files = unzipSync(readFileSync(CHART));
    for (const name of ["xl/sharedStrings.xml", "xl/worksheets/sheet2.xml"]) files[name] = strToU8(strFromU8(files[name]).replace("October 1, 2026", "January 1, 2027"));
    writeFileSync(path.join(dir, "27q1simple.xlsx"), zipSync(files));
    process.env.OPENTAXRATE_DOWNLOAD_DIR = root;
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.OPENTAXRATE_DOWNLOAD_DIR;
    else process.env.OPENTAXRATE_DOWNLOAD_DIR = saved;
  });

  const rates = [
    { type: "45", code: "49", rate: 0.0485, startsOn: "2020-01-01", endsOn: "9999-12-31" },
    { type: "00", code: "035", rate: 0.026, startsOn: "2020-01-01", endsOn: "9999-12-31" },
    { type: "01", code: "67000", rate: 0.01, startsOn: "2020-01-01", endsOn: "9999-12-31" },
  ];
  const county = (rows: Awaited<ReturnType<typeof utahClasses.fetch>>["rows"]) => rows.filter((r) => r.code === "035").map((r) => [r.startsOn, r.endsOn, r.rate]);

  it("keeps the earlier quarter when the next is loaded, and reloads the same rows", async () => {
    const q4 = await utahClasses.fetch(undefined, { rates, ratesFile: "UTR2026Q4AUG11" });
    expect(county(q4.rows)).toEqual([["2026-10-01", "2026-12-31", 0.036]]);
    const q1 = await utahClasses.fetch(undefined, { rates, ratesFile: "UTR2027Q1NOV10" });
    expect(county(q1.rows)).toEqual([["2026-10-01", "2026-12-31", 0.036], ["2027-01-01", "2027-03-31", 0.036]]);
    // The city's restaurant rate is its general rate, the tax being the county's.
    expect(q1.rows.filter((r) => r.code === "67000").map((r) => r.rate)).toEqual([0.01, 0.01]);
    expect((await utahClasses.fetch(undefined, { rates, ratesFile: "UTR2027Q1NOV10" })).rows).toEqual(q1.rows);
  });
});

describe("Illinois's grocery rates", () => {
  // IDOR's layout: location, name, county, then the current period's day,
  // high rate, low rate and override flag, then the prior period's.
  const line = (id: string, name: string, county: string, high: string, low: string, flag: string) =>
    `${id}${name.padEnd(25)}${county.padEnd(25)}20260101${high}${low}${flag}19900101202512310000000000${flag}`;
  const saved = process.env.OPENTAXRATE_DOWNLOAD_DIR;
  let dir = "";
  beforeAll(() => {
    const root = mkdtempSync(path.join(tmpdir(), "otr-il-"));
    dir = path.join(root, "files");
    mkdirSync(dir);
    const text = [line("060-5000-2", "MADISON COUNTY", "MADISON", "00250", "00000", "Y"), line("016-0001-1", "CHICAGO", "COOK", "01250", "01250", "N")].join("\r\n");
    for (const edition of ["current", "prior-070126", "prior-010126"]) writeFileSync(path.join(dir, `grocerymache-${edition}.txt`), text);
    // The location and address files: the current day, then general high, drug and medical high,
    // general low, drug and medical low and the receipts flag; purchases and (locations only) auto
    // rates; then the prior period's days and the same fields.
    const rates = (general: string, high: string, low: string, flag: string) => `${general}${high}${general}${low}${flag}`;
    const purchases = "06250010000625001000N";
    const location = (id: string, name: string, county: string, listed: string, now: string, before: string) =>
      `${id}${name.padEnd(25)}${county.padEnd(25)}${listed}20260801${now}${purchases}08750075000000000000Y2016010120260731${before}${purchases}08500072500000000000Y`;
    const address = (id: string, name: string, county: string, street: string, now: string, before: string) =>
      `${id}R01${name.padEnd(25)}${county.padEnd(25)}${street.padEnd(35)}20260801${now}${purchases}2016010120260731${before}${purchases}`;
    const none = rates("00000", "00000", "00000", " ");
    const write = (file: string, lines: string[]) => { for (const edition of ["current", "prior", "prior-010126"]) writeFileSync(path.join(dir, `${file}-${edition}.txt`), lines.join("\r\n")); };
    write("ordmache", [
      location("016-0001-1", "CHICAGO", "COOK", "N", rates("10500", "02500", "02500", "N"), rates("10250", "02250", "02250", "N")),
      location("082-5000-9", "SAINT CLAIR COUNTY", "ST. CLAIR", "N", rates("07350", "01750", "01000", "Y"), rates("07350", "01750", "01000", "Y")),
      location("084-0001-6", "SPRINGFIELD", "SANGAMON", "Y", none, none),
    ]);
    write("ordmacha", [
      address("084-0001-6", "SPRINGFIELD", "SANGAMON", "", rates("10250", "01000", "01000", "N"), rates("09750", "01000", "01000", "N")),
      address("084-0001-6", "SPRINGFIELD", "SANGAMON", "1100 W LEGACY POINTE DR", rates("11250", "01000", "01000", "N"), rates("10750", "01000", "01000", "N")),
    ]);
    process.env.OPENTAXRATE_DOWNLOAD_DIR = root;
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.OPENTAXRATE_DOWNLOAD_DIR;
    else process.env.OPENTAXRATE_DOWNLOAD_DIR = saved;
  });

  it("keeps a flagged location's high and low rates as its cases, and a plain one's single rate", async () => {
    const { rows } = await illinoisClasses.fetch(dir, { rates: [], ratesFile: null });
    expect(rows.filter((r) => r.code === "0605000").map((r) => [r.rate, r.appliesWhen?.slice(0, 26), r.startsOn])).toEqual([
      [0.0025, "The retailer is liable for", "2026-01-01"],
      [0, "The retailer isn't liable ", "2026-01-01"],
    ]);
    expect(rows.filter((r) => r.code === "0160001" && r.class === "grocery").map((r) => [r.rate, r.appliesWhen])).toEqual([[0.0125, undefined]]);
  });

  it("reads each location's and listed address's drug and medical rate, less the state's 1%", async () => {
    const { rows } = await illinoisClasses.fetch(dir, { rates: [], ratesFile: null });
    const medicine = rows.filter((r) => r.class === "medicine");
    expect(medicine.filter((r) => r.code === "0160001").map((r) => [r.rate, r.startsOn, r.endsOn])).toEqual([
      [0.0125, "2016-01-01", "2026-07-31"],
      [0.015, "2026-08-01", "9999-12-31"],
    ]);
    expect(medicine.filter((r) => r.code === "0825000" && r.startsOn === "2026-08-01").map((r) => [r.rate, r.appliesWhen?.slice(0, 26)])).toEqual([
      [0.0075, "The retailer is liable for"],
      [0, "The retailer isn't liable "],
    ]);
    // A location with listed addresses: its default and each address, from the address file.
    expect(medicine.filter((r) => r.code.startsWith("0840001") && r.endsOn === "9999-12-31").map((r) => [r.type, r.rate])).toEqual([["x", 0], ["addr", 0]]);
  });
});

describe("Alabama's class rates", () => {
  // ALDOR's columns: Locality Code, Locality Name, County Number, TaxType, Rate Type, Administered,
  // Active Date, Inactive Date, Rate, Indicator, PJ, County Code, PJ_Rate.
  const row = (code: string, name: string, county: string, tax: string, type: string, rate: string, pj = "", pjRate = "") =>
    [code, name, county, tax, type, "STATE", "20200101", "", rate, "NT", pj, "", pjRate].join(",");
  const csv = [
    "Locality Code,Locality Name,County Number,TaxType,Rate Type,Administered,Active Date,Inactive Date,Rate,Indicator,PJ,County Code,PJ_Rate",
    // Morgan County: its rule's outside code and Priceville's, the same on vending but not in general.
    row("7052", "MORGAN CO UNINCORP AREAS", "52", "ST", "GENER", "3"),
    row("7252", "MORGAN CO CL PRICEVILLE", "52", "ST", "GENER", "2"),
    row("7052", "MORGAN CO UNINCORP AREAS", "52", "ST", "VEND", "1.5"),
    row("7252", "MORGAN CO CL PRICEVILLE", "52", "ST", "VEND", "1.5"),
    row("9701", "PRICEVILLE", "52", "ST", "GENER", "4", "Y", "2"),
    row("9701", "PRICEVILLE", "52", "ST", "VEND", "3", "Y", "1.5"),
    // A city whose rental tax is filed under a code of its own, reaching its police jurisdiction.
    row("9385", "ELBA", "16", "ST", "GENER", "4", "Y", "2"),
    row("9185", "ELBA RENTAL", "16", "RT", "AUTO", "1.5", "Y", "0.75"),
    row("7016", "COFFEE COUNTY", "16", "ST", "GENER", "1"),
    // A town with no rental tax; a county with a rental tax but no AUTO row.
    row("9300", "KINSTON", "16", "ST", "GENER", "2"),
    row("7032", "GREENE COUNTY", "32", "ST", "GENER", "2"),
    row("7032", "GREENE COUNTY", "32", "RT", "GENER", "2"),
    // A city with a further tax on passenger vehicle rentals (TRANV) beside its AUTO rate.
    row("9454", "MONTGOMERY", "51", "ST", "GENER", "3.5"),
    row("9454", "MONTGOMERY", "51", "RT", "AUTO", "1.5"),
    row("9454", "MONTGOMERY", "51", "RT", "TRANV", "3.5"),
    // Calhoun County's rental code, which its rule (by sales tax codes) doesn't name: "rentals made inside the county".
    row("7008", "CALHOUN CO - UNINC AREA & PJ", "8", "ST", "GENER", "3"),
    row("7408", "CALHOUN CO CL OXFORD ETC", "8", "ST", "GENER", "1"),
    row("7608", "CALHOUN COUNTY RENTAL", "8", "RT", "AUTO", "2.25"),
    // Lodgings: Lee County's countywide code; a city's under its own name, with a campsite code and a room fee beside it.
    row("7041", "LEE COUNTY", "41", "ST", "GENER", "4"),
    row("7741", "LEE COUNTY CL AUBURN ETC", "41", "ST", "GENER", "3"),
    row("7541", "LEE COUNTY LODGINGS", "41", "LL", "GENER", "2"),
    row("9388", "AUBURN", "41", "ST", "GENER", "4"),
    row("9510", "SCOTTSBORO LODG-ROOMS&LODGING", "36", "LL", "GENER", "7", "Y", "3.5"),
    row("9210", "SCOTTSBORO LODG - OTHER", "36", "LL", "GENER", "5", "Y", "2.5"),
    row("9410", "SCOTTSBORO", "36", "ST", "GENER", "3", "Y", "1.5"),
    row("9416", "CLANTON", "11", "ST", "GENER", "4"),
    row("9516", "CLANTON LODGINGS", "11", "LL", "RMFEE", "2"),
    // Autauga County's lodgings codes split it at Prattville, where its general rate has no part.
    row("7001", "AUTAUGA COUNTY", "1", "ST", "GENER", "2.5"),
    row("7501", "AUTAUGA CO LODG EXC PRATTVILLE", "1", "LL", "GENER", "10"),
    row("7701", "AUTAUGA CO LODG CL PRATTVILLE", "1", "LL", "GENER", "3"),
  ].join("\r\n");
  const kind = (name: string) => CLASSES.find((c) => c.class === name)!;
  const brief = (rows: ReturnType<typeof classLocals>["rates"]) => rows.map((r) => [r.type, r.name, r.rate]).sort();

  it("reads the file with every value quoted, as published since 2026-12-29, and stops at one it can't read", () => {
    const quoted = csv.split("\r\n").map((line) => line.split(",").map((c) => (c ? `"${c}"` : c)).join(",")).join("\r\n");
    expect(localsOf(quoted)).toEqual(localsOf(csv));
    for (const c of CLASSES) expect(classLocals(quoted, c)).toEqual(classLocals(csv, c));
    expect(() => assertComplete(localsOf(csv.replaceAll(",", ";")))).toThrow("has its layout changed?");
  });

  it("keeps a 0 difference inside a city where its county's class rows agree", () => {
    expect(brief(classLocals(csv, kind("vending")).rates)).toEqual([
      ["00", "MORGAN", 0.015],
      ["01", "PRICEVILLE", 0.03],
      ["0c", "Priceville", 0],
    ]);
  });

  it("reads a rental code onto its city, a countywide one onto its county, refuses TRANV cities, and zeros only localities with no rental tax", () => {
    const { rates, none } = classLocals(csv, kind("vehicle_rental"));
    // Montgomery (TRANV) has none; Calhoun's countywide rental code is its county's, 0 inside the cities its rule names.
    expect(brief(rates).filter(([, name]) => !["Anniston", "Glencoe", "Hobson City", "Jacksonville", "Ohatchee", "Piedmont", "Southside", "Weaver"].includes(name as string))).toEqual([
      ["00", "CALHOUN", 0.0225],
      ["01", "ELBA", 0.015],
      ["0c", "Oxford", 0],
    ]);
    // Greene County charges a rental tax, so has no AUTO rate rather than 0.
    // Lee County has none, so 0 on its county and in-city parts.
    expect(none.map((r) => r.name).sort()).toEqual(["AUBURN", "AUTAUGA", "Auburn", "CLANTON", "COFFEE", "KINSTON", "LEE", "MORGAN", "Opelika", "PRICEVILLE", "Phenix City", "Priceville", "SCOTTSBORO"]);
  });

  it("reads goods and linen rentals from their own rows, and gives no rate where a rental tax has no such row", () => {
    const goods = classLocals(csv, kind("goods_rental"));
    expect(brief(goods.rates)).toEqual([["00", "GREENE", 0.02]]);
    // Elba, Montgomery, Calhoun and Greene charge a rental tax, so none is 0.
    for (const c of ["goods_rental", "linen_rental"])
      expect(classLocals(csv, kind(c)).none.map((r) => r.name)).not.toEqual(expect.arrayContaining(["ELBA"]));
    expect(brief(classLocals(csv, kind("linen_rental")).rates)).toEqual([]);
    expect(goods.none).toEqual(classLocals(csv, kind("vehicle_rental")).none);
  });

  it("reads lodgings rates: a countywide code with 0 inside a ruled county's cities, a city's rooms code, no fee, and no county split where the general rate has no part", () => {
    const { rates, none } = classLocals(csv, kind("lodging"));
    expect(brief(rates)).toEqual([
      ["00", "LEE", 0.02],
      ["01", "SCOTTSBORO", 0.07],
      ["0c", "Auburn", 0],
      ["0c", "Opelika", 0],
      ["0c", "Phenix City", 0],
    ]);
    // Clanton levies a room fee, a lodgings tax with no rate; Autauga County is refused.
    const zeros = none.map((r) => `${r.type} ${r.name}`);
    expect(zeros.filter((z) => !z.startsWith("0c")).sort()).toEqual(["00 CALHOUN", "00 COFFEE", "00 GREENE", "00 MORGAN", "01 AUBURN", "01 ELBA", "01 KINSTON", "01 MONTGOMERY", "01 PRICEVILLE"]);
    expect(zeros).toContain("0c Oxford");
  });
});

describe("Arizona's class rates", () => {
  const saved = process.env.OPENTAXRATE_DOWNLOAD_DIR;
  let dir = "";
  beforeAll(() => {
    const root = mkdtempSync(path.join(tmpdir(), "otr-az-"));
    dir = path.join(root, "files");
    mkdirSync(dir);
    const row = (region: string, name: string, code: string, label: string, rate: string, from = "8/01/2017 0:00") => `${region},${name},${code},${label},${rate},Percent,${from},12/31/9999 0:00`;
    writeFileSync(path.join(dir, "TPT_RATETABLE_ALL_08012025.csv"), [
      "RegionCode,RegionName,BusinessCode,BusinessCodesName,TaxRate,TaxRateType,RateStartDate,RateEndDate",
      row("MAR", "MARICOPA", "017", "RETAIL", "6.3"),
      row("MAR", "MARICOPA", "025", "TRANSIENT LODGING", "7.27"),
      row("MAR", "MARICOPA", "014", "PERSONAL PROPERTY RENTAL", "6.3"),
      row("MAR", "MARICOPA", "053", "RENTAL CAR SURCHARGE (MAR)", "2.5"),
      row("PX", "PHOENIX", "044", "HOTELS", "5.3"),
      row("PX", "PHOENIX", "144", "HOTEL/MOTEL (ADDITIONAL TAX)", "0.5"),
      row("PX", "PHOENIX", "214", "\"Rental, Leasing and Licensing for Use of TPP\"", "2.8", "7/01/2025 0:00"),
      row("PX", "PHOENIX", "114", "SHORT-TERM MOTOR VEHICLE RENTAL", "2", "1/01/2009 0:00"),
    ].join("\r\n"));
    process.env.OPENTAXRATE_DOWNLOAD_DIR = root;
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.OPENTAXRATE_DOWNLOAD_DIR;
    else process.env.OPENTAXRATE_DOWNLOAD_DIR = saved;
  });

  it("reads a county's lodging and rental rates less the state's, and a city's two codes added", async () => {
    const rates = [
      { type: "00", code: "MAR", rate: 0.007, startsOn: "2025-08-01", endsOn: "9999-12-31" },
      { type: "01", code: "PX", rate: 0.028, startsOn: "2025-08-01", endsOn: "9999-12-31" },
    ];
    const { rows } = await arizonaClasses.fetch(dir, { rates, ratesFile: "AZ TPT_RATETABLE_ALL_08012025 and earlier from 2025-08-01" });
    const of = (rateClass: string) => rows.filter((r) => r.class === rateClass).map((r) => [r.code, r.rate, r.startsOn]);
    expect(of("lodging")).toEqual([["MAR", 0.0177, "2017-08-01"], ["PX", 0.058, "2017-08-01"]]);
    // Phoenix's short-term tax (114) only on top of its rental rate (214), from that rate's start.
    expect(of("vehicle_rental")).toEqual([["MAR", 0.007, "2017-08-01"], ["PX", 0.048, "2025-07-01"]]);
  });
});
