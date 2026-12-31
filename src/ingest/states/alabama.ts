/**
 * Alabama, from the Department of Revenue's rate file (every county and
 * city, state- and self-administered alike, with active and inactive
 * dates): 4% state, plus the county's rate, plus the city's inside its
 * limits.
 *
 * A county with more than one general code taxes differently inside named
 * cities, outside them, and in their police jurisdictions. Where each code
 * applies is from ALDOR's "City and County Rate and Code Explanations" page
 * (COUNTY_RULES, by locality code): the county's rate outside every named
 * city is its base (00) row; inside a named city, the difference from it
 * (0c); and where a police jurisdiction's county rate differs, the city
 * gets a police jurisdiction (pj) row, so an address within its reach is
 * refused. A county with a code no rule names is refused outright ("no"),
 * as is anything else the file can't place without outlines it doesn't
 * have:
 *   - an address outside a city but within its police jurisdiction's
 *     reach, where the city's police jurisdiction may tax at half its rate.
 *
 * A police jurisdiction reaches three miles past a city of 6,000 or more
 * and a mile and a half past a smaller one (Code of Alabama §11-40-10, as
 * frozen by Act 2021-297 at its January 1, 2021 extent; a town that reached
 * 6,000 at the 2020 census could adopt three miles by ordinance). A city
 * whose 2010 and 2020 Census counts were both under PJ_NEAR_UNDER gets a
 * "pjnear" marker, and only a mile and a half is refused around it; any
 * other city, including one the Census files don't list, keeps three.
 * Codes for abated businesses ("unabated") don't apply to general sales.
 *
 * Each rate keeps the file's Locality Code, County Number and Administered
 * (who collects it: STATE, SELF or a private collector) as its ids, and its
 * Locality Name as its name; a county rate summed from several codes lists
 * each.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { strFromU8 } from "fflate";
import type { ClassRateRow, ClassRateSource, LoadedRates } from "../class-rates.js";
import { copiesByUrl, sourcesRoot } from "../archive.js";
import type { RateClass } from "../../rates/types.js";
import type { LocalRate } from "./tables.js";
import { keyedLocals, stateTable } from "./tables.js";
import { fetchFile, fetchText, isoDay, shiftDay } from "./sources.js";

const FILE = "https://www.revenue.alabama.gov/wp-content/uploads/2024/03/taxrates.csv";
const FROM = "2020-01-01";

/** The Census Bureau's Alabama place populations: the 2010 count
 *  (CENSUS2010POP) and the 2020 base (ESTIMATESBASE2020). */
const POP_2010 = "https://www2.census.gov/programs-surveys/popest/datasets/2010-2020/cities/SUB-EST2020_1.csv";
const POP_2020 = "https://www2.census.gov/programs-surveys/popest/datasets/2020-2024/cities/totals/sub-est2024_1.csv";
/** Below the statute's 6,000, so a 2020 estimates base that differs a
 *  little from the official count can't shorten a three-mile reach. */
const PJ_NEAR_UNDER = 5_700;

/** Cities named by a rule: a list, every city in the file ("any"), or every
 *  city with a sales tax of its own ("taxing"). For police jurisdictions,
 *  "any" and "taxing" mean the cities ALDOR files under the county. */
type Cities = string[] | "any" | "taxing";
interface CountyRule {
  /** Codes summed outside every named city and police jurisdiction. */
  outside: string[];
  /** Codes summed inside the corporate limits of each group's cities. */
  inside: Array<{ cities: Cities; codes: string[] }>;
  /** Codes summed outside the cities but inside their police jurisdiction. */
  pj?: Array<{ cities: Cities; codes: string[] }>;
  /** The outside codes are for unincorporated land, so a city ALDOR files
   *  under the county that no rule names (one incorporated since the
   *  explanations were written) is refused rather than given them. */
  uninc?: boolean;
}

/** ALDOR's county code explanations, as read on 2026-10-21. */
const COUNTY_RULES: Record<string, CountyRule> = {
  CALHOUN: {
    uninc: true,
    outside: ["7008"],
    inside: [{ cities: ["Oxford", "Anniston", "Ohatchee", "Jacksonville", "Piedmont", "Weaver", "Hobson City", "Glencoe", "Southside"], codes: ["7408"] }],
    pj: [
      { cities: ["Oxford", "Southside"], codes: ["7008"] },
      { cities: ["Glencoe", "Hobson City", "Weaver"], codes: ["7108"] },
      { cities: ["Anniston", "Jacksonville", "Piedmont"], codes: ["7208"] },
      { cities: ["Ohatchee"], codes: ["7308"] },
    ],
  },
  CHAMBERS: {
    uninc: true,
    outside: ["7109"],
    inside: [{ cities: ["LaFayette", "Valley", "Lanett", "Waverly", "Five Points"], codes: ["7009"] }],
    pj: [
      { cities: ["Lanett"], codes: ["7209"] },
      { cities: ["Valley"], codes: ["7309"] },
      { cities: ["LaFayette"], codes: ["7409"] },
      { cities: ["Waverly"], codes: ["7609"] },
      { cities: ["Five Points"], codes: ["7070"] },
      { cities: ["Wadley"], codes: ["7170"] },
    ],
  },
  CHILTON: { outside: ["7011"], inside: [{ cities: ["Clanton", "Jemison", "Maplesville", "Thorsby"], codes: ["7711"] }] },
  CULLMAN: { outside: ["7022"], inside: [{ cities: ["Arab"], codes: ["7122"] }], pj: [{ cities: ["Arab"], codes: ["7122"] }] },
  DALE: { outside: ["7023"], inside: [{ cities: ["Daleville", "Ozark"], codes: ["7723"] }] },
  ELMORE: {
    uninc: true,
    outside: ["7026", "7470"],
    inside: [
      { cities: ["Prattville"], codes: ["7726"] },
      { cities: ["Wetumpka"], codes: ["7026", "7471"] },
      { cities: ["Elmore"], codes: ["7026", "7478"] },
      { cities: ["Deatsville"], codes: ["7026", "7480"] },
      { cities: ["Eclectic", "Millbrook", "Tallassee", "Coosada"], codes: ["7026"] },
    ],
    pj: [
      { cities: ["Eclectic"], codes: ["7026", "7473"] },
      { cities: ["Elmore"], codes: ["7026", "7479"] },
      { cities: ["Millbrook"], codes: ["7026", "7475"] },
      { cities: ["Tallassee"], codes: ["7026", "7477"] },
    ],
  },
  ESCAMBIA: {
    outside: ["7727"],
    inside: [{ cities: ["Atmore", "Brewton", "East Brewton", "Flomaton", "Pollard", "Riverview"], codes: ["7027"] }],
    pj: [
      { cities: ["Atmore", "Brewton", "East Brewton", "Flomaton"], codes: ["7127"] },
      { cities: ["Riverview"], codes: ["7227"] },
    ],
  },
  LAUDERDALE: { outside: ["7039"], inside: [{ cities: ["Florence"], codes: ["7739"] }] },
  LEE: {
    outside: ["7041"],
    inside: [{ cities: ["Auburn", "Opelika", "Phenix City"], codes: ["7741"] }],
    pj: [
      { cities: ["Opelika"], codes: ["7141"] },
      { cities: ["Phenix City"], codes: ["7241"] },
    ],
  },
  MADISON: { outside: ["7045", "7745"], inside: [{ cities: ["Huntsville"], codes: ["7745"] }] },
  MARION: { outside: ["7047"], inside: [{ cities: ["Winfield"], codes: ["7747"] }] },
  MARSHALL: { outside: ["7048"], inside: [{ cities: ["Albertville", "Arab", "Boaz", "Guntersville"], codes: ["7748"] }] },
  MOBILE: { outside: ["7049"], inside: [{ cities: ["Prichard", "Mobile"], codes: ["7749"] }] },
  MORGAN: {
    uninc: true,
    outside: ["7052"],
    inside: [
      { cities: ["Priceville"], codes: ["7252"] },
      { cities: ["Somerville"], codes: ["7352"] },
      { cities: ["Eva"], codes: ["7452"] },
      { cities: ["Decatur", "Hartselle", "Falkville", "Trinity"], codes: ["7752"] },
    ],
  },
  PIKE: { outside: ["7055"], inside: [{ cities: ["Troy"], codes: ["7755"] }] },
  RUSSELL: {
    outside: ["7057"],
    inside: [{ cities: ["Hurtsboro", "Phenix City"], codes: ["7757"] }],
    pj: [{ cities: ["Hurtsboro", "Phenix City"], codes: ["7157"] }],
  },
  "ST CLAIR": { outside: ["7059"], inside: [{ cities: ["Pell City"], codes: ["7759"] }] },
  TALLADEGA: { outside: ["7061"], inside: [{ cities: "any", codes: ["7761"] }], pj: [{ cities: "any", codes: ["7161"] }] },
  TUSCALOOSA: { outside: ["7063"], inside: [{ cities: "taxing", codes: ["7763"] }], pj: [{ cities: "taxing", codes: ["7163"] }] },
};

/** A county code that applies across the whole county, beside its base. */
const COUNTYWIDE = /^[A-Z .']+ (?:COUNTY|CO)(?: SPECIAL REVENUE| EDUCATION| COUNTY-WIDE TAX)?$/;

/** A county's lodgings or rental code that applies across the whole county:
 *  the explanations give each such code as the county's rates "for lodgings
 *  offered inside the county" or "for rentals made inside the county". */
const CLASS_COUNTYWIDE = /^[A-Z .']+ (?:COUNTY|CO)(?: LODGINGS| LODG| LL| RENTAL| LODG & RENTAL)?$/;

/** Counties whose lodgings or rental codes the general rule doesn't place,
 *  from the same explanations. Russell's rental tax: "Russell County Rental
 *  7257 Russell County tax rates for rentals made inside the county", from
 *  2023-04-01, before which it was filed under the general codes. Lodgings
 *  codes that split a county by city limits: "Lauderdale Co Lodg Uninc 7539 ... inside the county but
 *  outside the corporate limits of Anderson, Florence, Killen, Lexington,
 *  Rogersville, St Florian and Waterloo", each of those its own code; "Pike
 *  Co Lodg Uninc 7555 ... outside the corporate limits of Banks, Brundidge,
 *  Goshen, and Troy", likewise. Any other county with codes that aren't
 *  countywide (Autauga, Baldwin's district, Cleburne, DeKalb, Elmore,
 *  Houston, Tallapoosa) uses its general rule if they fit, else is refused. */
const CLASS_COUNTY_RULES: Partial<Record<RateKind["taxType"], Record<string, CountyRule>>> = {
  RT: {
    RUSSELL: {
      outside: ["7057", "7257"],
      inside: [{ cities: ["Hurtsboro", "Phenix City"], codes: ["7757", "7257"] }],
      pj: [{ cities: ["Hurtsboro", "Phenix City"], codes: ["7157", "7257"] }],
    },
  },
  LL: {
    LAUDERDALE: {
      outside: ["7539"],
      inside: [
        { cities: ["Anderson"], codes: ["7139"] },
        { cities: ["Florence"], codes: ["7239"] },
        { cities: ["Killen"], codes: ["7339"] },
        { cities: ["Lexington"], codes: ["7439"] },
        { cities: ["Rogersville"], codes: ["7169"] },
        { cities: ["St. Florian"], codes: ["7639"] },
        { cities: ["Waterloo"], codes: ["7069"] },
      ],
    },
    PIKE: {
      outside: ["7555"],
      inside: [
        { cities: ["Banks"], codes: ["7155"] },
        { cities: ["Brundidge"], codes: ["7255"] },
        { cities: ["Goshen"], codes: ["7355"] },
        { cities: ["Troy"], codes: ["7455"] },
      ],
    },
  },
};

interface CountyCode {
  name: string;
  /** The file's County Number. */
  countyNo: string;
  periods: Period[];
}

interface Period {
  rate: number;
  from: string;
  to?: string;
  /** The row's Administered column. */
  administered: string;
}

/** A row's ids, by the file's column names. */
const idsOf = (code: string, countyNo: string, administered: string) => ({
  "Locality Code": code,
  "County Number": countyNo,
  Administered: administered,
});

/** Stops a file whose layout changed (as when ALDOR began quoting every
 *  value on 2026-12-29) from loading as a state with hardly a local tax. */
export function assertComplete(locals: LocalRate[]) {
  const names = (type: string) => new Set(locals.filter((r) => r.type === type).map((r) => r.name)).size;
  const [counties, cities] = [names("00"), names("01")];
  if (counties < 60 || cities < 300) throw new Error(`AL: taxrates.csv gives rates for only ${counties} counties and ${cities} cities; has its layout changed?`);
}

/** The rate file's text and its edition, the first 12 hex digits of its
 *  SHA-256 (the file carries no date of its own). */
async function rateFile(dir?: string): Promise<{ csv: string; edition: string }> {
  const bytes = await fetchFile(FILE, dir, "taxrates.csv");
  return { csv: strFromU8(bytes), edition: createHash("sha256").update(bytes).digest("hex").slice(0, 12) };
}

export const alabama = stateTable("AL", async (dir) => {
  const { csv, edition } = await rateFile(dir);
  const locals = localsOf(csv);
  assertComplete(locals);
  return {
    stateRates: [{ rate: 0.04, from: FROM }],
    locals: [
      ...locals,
      ...pjNear(
        await fetchText(POP_2010, dir, "SUB-EST2020_1.csv"),
        await fetchText(POP_2020, dir, "sub-est2024_1.csv"),
      ),
    ],
    // The edition is named so the class rates read the same one.
    source: `AL DOR local tax rates file (taxrates.csv sha256:${edition}); Census place populations (police jurisdiction reach)`,
    skipUnmatchedCities: true,
  };
});

/** The file's rows a class is read from (a TaxType and Rate Type), and
 *  what a part with no such row means. Each is read through the same
 *  county rules as the general rate, so it lands on the part its general
 *  rate does; which cities charge a tax of their own is always read from the
 *  general (ST GENER) rows.
 *   - grocery: food, Act 2023-554's local rate on food from 2023-09-01;
 *   - vending: food sold through vending machines (the state's 3%);
 *   - amusement: a place of amusement's receipts (the state's 4%);
 *   - lodging: the lodgings tax (LL), a tax apart from the sales tax, on
 *     rooms and lodgings rented to transients (its general rate, GENER;
 *     a fee per room night, RMFEE, is not a rate and isn't read);
 *   - vehicle_rental: the rental tax (RT), a tax apart from the sales tax,
 *     on leasing or renting automotive vehicles (the state's 1.5%);
 *   - goods_rental: the rental tax on other goods (the state's 4%);
 *   - linen_rental: the rental tax on linens and garments (the state's 2%).
 *  The lodgings and rental codes are placed by their own county rules
 *  (CLASS_COUNTY_RULES), else as countywide where every code of the county
 *  is (CLASS_COUNTYWIDE), else by the general rule.
 *  A sales tax class (ST) with no row for a town whose general rate is 0
 *  is 0 over those days: such a town charges no sales tax at all. A rental
 *  or lodgings class with no row is 0 only for a county or city with no row
 *  of that tax of any kind in the file, ALDOR's register of every local
 *  sales, use, rental and lodgings tax (Act 98-192, Act 2018-150); one with
 *  the tax but no row of the class has no rate. A locality with a row of a
 *  `refusedWith` Rate Type (TRANV, a further rental tax on passenger
 *  vehicles, whose relation to the AUTO rate ALDOR doesn't state) has none. */
export const CLASSES: Array<{ class: RateClass; taxType: RateKind["taxType"]; rateType: string; from: string; refusedWith?: string[] }> = [
  { class: "grocery", taxType: "ST", rateType: "GROC", from: "2023-09-01" },
  { class: "vending", taxType: "ST", rateType: "VEND", from: FROM },
  { class: "amusement", taxType: "ST", rateType: "AMUSE", from: FROM },
  { class: "lodging", taxType: "LL", rateType: "GENER", from: FROM },
  { class: "vehicle_rental", taxType: "RT", rateType: "AUTO", from: FROM, refusedWith: ["TRANV"] },
  { class: "goods_rental", taxType: "RT", rateType: "GENER", from: FROM },
  { class: "linen_rental", taxType: "RT", rateType: "LINEN", from: FROM },
];

/** Alabama's local class rates (CLASSES), from the same file as the
 *  general rates. A refusal has no class rate: a county no rule places, a
 *  city's unplaced district, and a police jurisdiction (pj), which refuses
 *  any address within its reach (and whose rows, like the general ones,
 *  may be two for one city and day). */
export const alabamaClasses: ClassRateSource = {
  state: "AL",
  async fetch(dir, loaded) {
    // The edition the general rates were loaded from, from the archive when
    // a newer one has been saved since.
    const wanted = /taxrates\.csv sha256:([0-9a-f]{12})/.exec(loaded.ratesFile ?? "")?.[1];
    let { csv, edition } = await rateFile(dir);
    if (wanted && edition !== wanted) {
      const copy = copiesByUrl().get(FILE)?.find((c) => c.sha256.startsWith(wanted));
      if (!copy) throw new Error(`AL: the general rates came from taxrates.csv ${wanted}, which the archive doesn't hold; refresh AL to load both from one edition`);
      csv = readFileSync(path.join(sourcesRoot(), copy.file), "utf8");
      edition = wanted;
    }
    const rows: ClassRateRow[] = [];
    for (const c of CLASSES) rows.push(...(await classRows(csv, c, dir, loaded)));
    return { rows, file: `AL DOR taxrates.csv sha256:${edition} (${CLASSES.map((c) => `${c.taxType} ${c.rateType}`).join(", ")})` };
  },
};

type ClassKind = (typeof CLASSES)[number];

/** One class's rows: its keyed rates, then its zeros (see CLASSES). */
async function classRows(csv: string, c: ClassKind, dir: string | undefined, loaded: LoadedRates): Promise<ClassRateRow[]> {
  const source = `AL DOR taxrates.csv, TaxType ${c.taxType}, Rate Type ${c.rateType}`;
  const clip = <R extends { startsOn: string; endsOn: string }>(r: R) => (r.endsOn < c.from ? [] : [{ ...r, startsOn: r.startsOn < c.from ? c.from : r.startsOn }]);
  const { rates, none } = classLocals(csv, c);
  const rows: ClassRateRow[] = (await keyedLocals("AL", rates, dir, true)).rates.flatMap((r) => clip({ ...r, class: c.class, source }));
  if (c.taxType === "ST") {
    // A town with a general rate of 0 charges no sales tax at all.
    const has = new Set(rows.map((r) => `${r.type}:${r.code}`));
    for (const r of loaded.rates)
      if (r.type === "01" && r.rate === 0 && !has.has(`01:${r.code}`))
        rows.push(...clip({ ...r, class: c.class, source: `AL DOR taxrates.csv: no ${c.rateType} row, a GENER rate of 0` }));
  } else {
    const known = new Set(loaded.rates.map((r) => `${r.type}:${r.code}`));
    for (const r of (await keyedLocals("AL", none, dir, true)).rates)
      if (known.has(`${r.type}:${r.code}`))
        rows.push(...clip({ ...r, rate: 0, class: c.class, source: `AL DOR taxrates.csv: no ${c.taxType} row for the county or city` }));
  }
  return rows;
}

/** A class's county, city and in-city (0c) rates, unkeyed, less any
 *  locality a `refusedWith` row refuses; and for a rental class, the
 *  general parts of the counties and cities with no rental tax row at all,
 *  whose rate on it is 0 (none when a rental row names a town no general
 *  row has, since its city can't be told apart). */
export function classLocals(csv: string, c: ClassKind): { rates: LocalRate[]; none: LocalRate[] } {
  const usable = (r: LocalRate) => r.type === "00" || r.type === "01" || r.type === "0c";
  /** The county a county or in-city row is the tax of, else undefined. */
  const countyOf = (r: LocalRate) => (r.type === "00" ? r.name : r.type === "0c" ? r.inCounty?.toUpperCase() : undefined);
  const among = (r: LocalRate, set: { counties: Set<string>; cities: Set<string> }) => {
    const county = countyOf(r);
    return county ? set.counties.has(county) : set.cities.has(r.name);
  };
  const refused = c.refusedWith ? taxing(csv, c.taxType, c.refusedWith) : undefined;
  const read = localsOf(csv, c).filter((r) => usable(r) && !(refused && among(r, refused)));
  // A county whose class rate differs inside a city where its general rate
  // has no in-city part (a lodgings code for Prattville in Autauga County)
  // can't be told apart there, so it has no class rate.
  const inCity = new Set(localsOf(csv).filter((r) => r.type === "0c").map((r) => `${r.name}|${r.inCounty}`));
  const unplaced = new Set(read.filter((r) => r.type === "0c" && r.rate !== 0 && !inCity.has(`${r.name}|${r.inCounty}`)).map((r) => countyOf(r)!));
  if (unplaced.size) console.warn(`AL: ${c.taxType} ${c.rateType} differs inside cities the general rate doesn't part in ${[...unplaced].join(", ")}; no ${c.class} rate there`);
  const rates = read.filter((r) => !unplaced.has(countyOf(r) ?? ""));
  if (c.taxType === "ST") return { rates, none: [] };
  const taxed = taxing(csv, c.taxType);
  if (taxed.unplaced.length) {
    console.warn(`AL: ${c.taxType} rows for towns no general row names (${taxed.unplaced.join(", ")}); no ${c.class} rate read as 0`);
    return { rates, none: [] };
  }
  return { rates, none: localsOf(csv).filter((r) => usable(r) && !among(r, taxed)) };
}

/** The counties and cities with a row of a TaxType (and, if given, one of
 *  some Rate Types) in force on or after FROM, by the names the general
 *  rows give them; and any town whose name no general row has. */
function taxing(csv: string, taxType: string, rateTypes?: string[]) {
  const counties = new Set<string>();
  const cities = new Set<string>();
  const general = new Set<string>();
  const towns: string[] = [];
  for (const row of rowsOf(csv)) {
    if (row.taxType === "ST" && row.type === "GENER" && row.town) general.add(row.city);
    if (row.taxType !== taxType || (rateTypes && !rateTypes.includes(row.type)) || (row.to && row.to < FROM)) continue;
    if (row.code.startsWith("7")) {
      if (row.county) counties.add(row.county);
    } else if (row.town) {
      cities.add(row.city);
      towns.push(row.city);
    }
  }
  return { counties, cities, unplaced: [...new Set(towns.filter((t) => !general.has(t)))] };
}

/** A "pjnear" marker for each incorporated place whose 2010 and 2020
 *  Census counts were both under PJ_NEAR_UNDER, keyed by its place FIPS:
 *  its police jurisdiction reaches a mile and a half, not three. A place
 *  missing from either file gets none. */
export function pjNear(csv2010: string, csv2020: string): LocalRate[] {
  const counts = (csv: string, column: string) => {
    const lines = csv.replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean);
    const head = csvCells(lines[0]);
    const at = (name: string) => {
      const i = head.indexOf(name);
      if (i < 0) throw new Error(`AL: the Census place file has no ${name} column`);
      return i;
    };
    const [sumlev, state, place, funcstat, name, pop] = ["SUMLEV", "STATE", "PLACE", "FUNCSTAT", "NAME", column].map(at);
    const out = new Map<string, { name: string; pop: number }>();
    for (const line of lines.slice(1)) {
      const c = csvCells(line);
      // 162: a place statewide; A: an active government.
      if (c[sumlev] !== "162" || c[state] !== "01" || c[funcstat] !== "A") continue;
      const n = Number(c[pop]);
      if (Number.isFinite(n) && c[pop] !== "") out.set(c[place], { name: c[name], pop: n });
    }
    if (out.size < 300) throw new Error(`AL: the Census place file lists only ${out.size} places`);
    return out;
  };
  const in2010 = counts(csv2010, "CENSUS2010POP");
  const in2020 = counts(csv2020, "ESTIMATESBASE2020");
  const rows: LocalRate[] = [];
  for (const [fips, now] of in2020) {
    const then = in2010.get(fips);
    if (!then || then.pop >= PJ_NEAR_UNDER || now.pop >= PJ_NEAR_UNDER) continue;
    rows.push({
      name: fips,
      rate: 0,
      from: FROM,
      type: "pjnear",
      title: now.name,
      ids: { PLACE: fips, CENSUS2010POP: String(then.pop), ESTIMATESBASE2020: String(now.pop) },
    });
  }
  return rows;
}

/** A CSV line's cells, with quoted cells ("Lynchburg, Moore County") kept
 *  whole and doubled quotes read as one. */
function csvCells(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { cells.push(cell); cell = ""; }
    else cell += ch;
  }
  cells.push(cell);
  return cells;
}

/** A kind of rate in the file: its TaxType and Rate Type. */
interface RateKind {
  taxType: "ST" | "RT" | "LL";
  rateType: string;
}
const GENERAL: RateKind = { taxType: "ST", rateType: "GENER" };

/** The file's rows from FROM on, with each locality's name read: a town's
 *  ("CHELSEA LODGINGS & RENTAL" and "CHELSEA" are one city) and a county
 *  code's county. Abated businesses' codes are left out, and so are a
 *  city's "Lodg – Other" codes, its rates "for lodgings provided at
 *  campsites or RV sites" (the explanations), beside its rooms' code. */
function* rowsOf(csv: string) {
  for (const line of csv.replace(/^\uFEFF/, "").split(/\r?\n/).slice(1)) {
    const [code, name, countyNo, taxType, type, administered, active, inactive, rate, , pj, , pjRate] = csvCells(line).map((c) => c.trim());
    if (!code || !name || /^UNABA/.test(name) || / LODG - OTHER$/.test(name)) continue;
    const from = isoDay(active);
    if (!from) continue;
    const to = inactive ? (isoDay(inactive) ?? undefined) : undefined;
    if (to && to < FROM) continue;
    // A district inside a town is listed like a town but has no outline.
    const town = code.startsWith("9") && !/ DIST$/.test(name);
    const city = name
      .replace(/ (?:WITHIN [A-Z ]+ CO|S&U|SALES & USE|SALES)$/, "")
      .replace(/ (?:RENTAL|RENT & LODG|LODG & RENTAL|LODGINGS & RENTAL|LODGINGS(?: & USE| ROOM FEE)?|LODG-ROOMS?(?: FEE)? ?& ?LODGING)$/, "");
    const county = code.startsWith("7") ? /^([A-Z .']+?) (?:COUNTY|CO)\b/.exec(name)?.[1] : undefined;
    yield { code, name, countyNo, taxType, type, administered, from: from < FROM ? FROM : from, to, rate, pj, pjRate, town, city, county };
  }
}

/** The file's county and city rates of one kind (the general rate, ST
 *  GENER, or a class's), placed by the county rules. Which cities charge a
 *  tax of their own is read from the general rows either way. */
export function localsOf(csv: string, kind: RateKind = GENERAL): LocalRate[] {
  const locals: LocalRate[] = [];
  /** County codes by county, then by locality code. */
  const countyCodes = new Map<string, Map<string, CountyCode>>();
  /** Each city's name as its rows give it, with ALDOR's county number. */
  const cities = new Map<string, { county: number; taxes: boolean }>();
  const countyNames = new Map<number, string>();
  for (const row of rowsOf(csv)) {
    const { code, name, countyNo, type, administered, rate, pj, pjRate, town, city, to } = row;
    const general = row.taxType === "ST" && type === "GENER";
    if (general && town) {
      const seen = cities.get(city);
      const taxes = Number(rate) > 0 && (!to || to >= "2026-01-01");
      cities.set(city, { county: Number(countyNo), taxes: Boolean(seen?.taxes) || taxes });
    }
    if (row.taxType !== kind.taxType || type !== kind.rateType) continue;
    const dated = { from: row.from, to };
    if (code.startsWith("7")) {
      const county = row.county;
      if (!county) continue;
      countyNames.set(Number(countyNo), county);
      const codes = countyCodes.get(county) ?? new Map();
      countyCodes.set(county, codes);
      const known = codes.get(code) ?? { name, countyNo, periods: [] };
      known.periods.push({ rate: Number(rate) / 100, ...dated, administered });
      codes.set(code, known);
    } else if (town) {
      // "TALLASSEE WITHIN ELMORE CO": the city's rate in one of its counties.
      const within = / WITHIN ([A-Z ]+) CO$/.exec(name)?.[1];
      const inCounty = within ? titleCase(within) : undefined;
      const source = { title: name, ids: idsOf(code, countyNo, administered) };
      locals.push({ name: city, rate: Number(rate) / 100, ...dated, type: "01", inCounty, ...source });
      if (pj === "Y" && Number(pjRate) > 0)
        locals.push({ name: city, rate: Number(pjRate) / 100, ...dated, type: "pj", inCounty, ...source });
    }
  }

  const counties: LocalRate[] = [];
  const classKind = kind.taxType !== "ST";
  for (const [county, codes] of countyCodes) {
    const general = COUNTY_RULES[county];
    // A lodgings or rental tax across the whole county keeps a difference
    // of 0 inside each city the general rule names, where the general rate
    // has a part.
    const countywide = classKind && [...codes.values()].every((c) => CLASS_COUNTYWIDE.test(c.name));
    const rule =
      (classKind ? CLASS_COUNTY_RULES[kind.taxType]?.[county] : undefined) ??
      (countywide && general ? { outside: [...codes.keys()], inside: general.inside.map((g) => ({ cities: g.cities, codes: [...codes.keys()] })) } : general);
    if (rule) {
      const named = new Set([...rule.outside, ...rule.inside.flatMap((g) => g.codes), ...(rule.pj ?? []).flatMap((g) => g.codes)]);
      const unnamed = [...codes].filter(([code, c]) => !named.has(code) && c.periods.some((p) => p.rate));
      if (unnamed.length) {
        console.warn(`AL: ${county} County has ${kind.taxType} ${kind.rateType} codes no rule names (${unnamed.map(([c]) => c).join(", ")}); refusing it`);
        counties.push({ name: county, rate: 0, from: FROM, type: "no" });
        continue;
      }
      counties.push(...ruleRows(county, rule, codes, cities, countyNames, kind.taxType !== "ST" || kind.rateType !== "GENER"));
      continue;
    }
    // Without a rule, every code must apply countywide; they add up.
    if (countywide || [...codes.values()].every((c) => COUNTYWIDE.test(c.name)))
      counties.push(
        ...sumByCode(
          [...codes].flatMap(([code, c]) =>
            c.periods.map(({ administered, ...p }) => ({
              name: county,
              ...p,
              type: "00" as const,
              title: c.name,
              ids: idsOf(code, c.countyNo, administered),
            })),
          ),
        ),
      );
    else counties.push({ name: county, rate: 0, from: FROM, type: "no" });
  }
  // A city listed once per county it spans has one rate.
  return sumByCode([...locals, ...counties]);
}

/** A county's rows from its rule: its base outside every named city, each
 *  named city's difference from it, and a police jurisdiction row for each
 *  city whose police jurisdiction changes the county's rate. */
function ruleRows(
  county: string,
  rule: CountyRule,
  codes: Map<string, CountyCode>,
  cities: Map<string, { county: number; taxes: boolean }>,
  countyNames: Map<number, string>,
  /** A class's rows: a city keeps a difference of 0 where its codes and
   *  the outside ones all have a row of the class (or every row of a code
   *  has ended), since its general part there may have one; with a code
   *  missing the difference is unknown. */
  keepZero = false,
): LocalRate[] {
  const days = [
    ...new Set([...codes.values()].flatMap((c) => c.periods.flatMap((p) => [p.from, p.to ? shiftDay(p.to, 1) : null])).filter(Boolean) as string[]),
  ].sort();
  /** The codes' summed rate on a day, or null when none is in effect. */
  const rateOn = (list: string[], day: string) => {
    const live = list.flatMap((code) => (codes.get(code)?.periods ?? []).filter((p) => p.from <= day && (!p.to || p.to >= day)));
    return live.length ? Math.round(live.reduce((sum, p) => sum + p.rate, 0) * 1e6) / 1e6 : null;
  };
  /** A code whose every row ended before the day: replaced, not missing. */
  const ended = (code: string, day: string) => {
    const periods = codes.get(code)?.periods;
    return Boolean(periods?.length) && periods!.every((p) => p.to !== undefined && p.to < day);
  };
  /** The names and ids of the codes in effect on a day, as a row's source. */
  const sourceOn = (list: string[], day: string) =>
    mergeSources(
      list.flatMap((code) => {
        const c = codes.get(code);
        const p = c?.periods.find((p) => p.from <= day && (!p.to || p.to >= day));
        return c && p ? [{ title: c.name, ids: idsOf(code, c.countyNo, p.administered) }] : [];
      }),
    );
  const countyNo = [...countyNames].find(([, name]) => name === county)?.[0];
  const named = (which: Cities, pj: boolean) =>
    Array.isArray(which)
      ? which
      : [...cities]
          .filter(([, c]) => (which === "any" || c.taxes) && (!pj || c.county === countyNo))
          .map(([name]) => name);
  const out: LocalRate[] = [];
  const span = (i: number) => (days[i + 1] ? shiftDay(days[i + 1], -1) : undefined);
  days.forEach((day, i) => {
    const outside = rateOn(rule.outside, day);
    if (outside === null) return;
    out.push({ name: county, rate: outside, from: day, to: span(i), type: "00", ...sourceOn(rule.outside, day) });
    for (const group of rule.inside) {
      const inside = rateOn(group.codes, day) ?? outside;
      const rate = Math.round((inside - outside) * 1e6) / 1e6;
      const listed = [...rule.outside, ...group.codes].every((code) => rateOn([code], day) !== null || ended(code, day));
      if (rate || (keepZero && listed))
        for (const city of named(group.cities, false))
          out.push({ name: city, rate, from: day, to: span(i), type: "0c", inCounty: titleCase(county), ...sourceOn(group.codes, day) });
    }
    // An unnamed city in an "unincorporated areas" county: its rate could be
    // the outside one or the first named group's.
    if (rule.uninc && rule.inside.length) {
      const listed = new Set(rule.inside.flatMap((g) => named(g.cities, false)));
      const first = rateOn(rule.inside[0].codes, day) ?? outside;
      for (const [city, c] of cities)
        if (c.county === countyNo && !listed.has(city) && ![...listed].some((l) => l.toUpperCase() === city))
          out.push({ name: city, rate: Math.round((first - outside) * 1e6) / 1e6 || 0, from: day, to: span(i), type: "maybe", ...sourceOn(rule.inside[0].codes, day) });
    }
    for (const group of rule.pj ?? []) {
      // A police jurisdiction code no longer in effect leaves the county's
      // outside rate there.
      const rate = Math.round(((rateOn(group.codes, day) ?? outside) - outside) * 1e6) / 1e6;
      if (rate)
        for (const city of named(group.cities, true))
          out.push({ name: city, rate, from: day, to: span(i), type: "pj", ...sourceOn(group.codes, day) });
    }
  });
  return out;
}

/** Rows sharing a name and type, summed over each span where they overlap. */
function sumByCode(rows: LocalRate[]): LocalRate[] {
  const groups = new Map<string, LocalRate[]>();
  for (const r of rows) {
    const key = `${r.type}|${r.name}|${r.inCounty ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const out: LocalRate[] = [];
  for (const group of groups.values()) {
    if (group.length === 1) {
      out.push(group[0]);
      continue;
    }
    const days = [...new Set(group.flatMap((r) => [r.from, r.to ? next(r.to) : null]).filter(Boolean) as string[])].sort();
    days.forEach((day, i) => {
      const live = group.filter((r) => r.from <= day && (!r.to || r.to >= day));
      if (!live.length) return;
      // A county's base and countywide codes add up; a city listed once per
      // county it spans has one rate.
      const rate =
        group[0].type === "00"
          ? live.reduce((sum, r) => sum + r.rate, 0)
          : Math.max(...live.map((r) => r.rate));
      const to = days[i + 1] ? prev(days[i + 1]) : undefined;
      out.push({ ...group[0], ...mergeSources(live), rate: Math.round(rate * 1e6) / 1e6, from: day, to });
    });
  }
  return out;
}

/** Several rows' names and ids as one: each distinct value, comma-separated. */
function mergeSources(rows: Array<Pick<LocalRate, "title" | "ids">>): Pick<LocalRate, "title" | "ids"> {
  const join = (values: Array<string | undefined>) => [...new Set(values.filter(Boolean))].join(", ") || undefined;
  if (!rows.some((r) => r.ids)) return { title: join(rows.map((r) => r.title)) };
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r.ids ?? {})))];
  return {
    title: join(rows.map((r) => r.title)),
    ids: Object.fromEntries(keys.map((k) => [k, join(rows.map((r) => r.ids?.[k]))!])),
  };
}

const titleCase = (s: string) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const next = (iso: string) => shiftDay(iso, 1);
const prev = (iso: string) => shiftDay(iso, -1);
