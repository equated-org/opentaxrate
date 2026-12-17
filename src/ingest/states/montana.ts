/**
 * Montana's Department of Revenue lists the resort areas but expressly
 * disclaims administering their taxes. Use its directory for names, the
 * State Library's boundaries for placement and the collectors for rates.
 * Keep "no" rows wherever the area or date cannot be settled. Omitting a
 * rate row would incorrectly leave only Montana's 0% state rate.
 */
import type { GeoRateRow, GeoState, GeoStateData, JurisdictionRow } from "./index.js";
import { bboxOf, fetchFile, fetchLayer, fetchText, shiftDay } from "./sources.js";
import { districtCode } from "../../coverage.js";

const DOR = "https://revenue.mt.gov/taxes/miscellaneous/local-resort-tax";
const FRAMEWORK =
  "https://services.arcgis.com/qnjIrwR8z5Izc0ij/arcgis/rest/services/Montana_Administrative_Boundaries_Framework/FeatureServer";
const UNTIL = "9999-12-31";

// The infrastructure surcharges can end early once the projects are paid.
// Check the collectors' pages on each refresh, including their sunset dates.
const PUBLICATIONS = [
  "https://www.townofwestyellowstone.com/resort-tax-information/",
  "https://ecode360.com/50312382",
  "https://resorttax.org/frequently-asked-questions/",
  "https://www.cityofredlodge.net/1311/Resort-Tax",
  "https://www.cityofredlodge.net/DocumentCenter/View/2864/Authorizing-Red-Lodge-Ordinance-952-",
  "https://www.cityofwhitefish.gov/336/Resort-Tax",
  "https://www.gardinerresorttax.com/about",
];

const FIRST = "2000-01-01";
type Period = [from: string, to: string, rate: number];

// Non-lodging sales. Gardiner extended collection from June–September
// to May–October in 2026. The extra 1% runs at most until 2030.
function gardiner(): Period[] {
  const periods: Period[] = [];
  for (let year = 2014; year < 2030; year++) {
    const extended = year >= 2026;
    periods.push([`${year}-${extended ? "05" : "06"}-01`, `${year}-${extended ? "10-31" : "09-30"}`, year >= 2021 ? 0.04 : 0.03]);
  }
  return periods;
}

const PERIODS: Record<string, Period[]> = {
  // West Yellowstone Municipal Code ch. 3.12, original and additional tax.
  WEST_YELLOWSTONE: [[FIRST, "2019-12-31", 0.03], ["2020-01-01", "2045-12-31", 0.04]],
  // Big Sky's 1% infrastructure vote, effective July 1, 2020.
  BIG_SKY: [[FIRST, "2020-06-30", 0.03], ["2020-07-01", "2032-05-31", 0.04]],
  // Ordinance 952 confirms both taxes in effect by July 9, 2020.
  RED_LODGE: [["2020-07-09", "2045-07-08", 0.04]],
  WHITEFISH: [[FIRST, "2045-01-31", 0.03]],
  GARDINER: gardiner(),
};

/** Explicit refusals before and after verified coverage. Only Gardiner's
 *  known off-season and dates before its first levy have no local row. */
export function resortRates(code: string, outlined: boolean): GeoRateRow[] {
  const unknown = (startsOn: string, endsOn: string) => ({ type: "no", code, rate: 0, startsOn, endsOn });
  const periods = outlined && PERIODS[code];
  if (!periods) return [unknown(FIRST, UNTIL)];
  const rows = periods.map(([startsOn, endsOn, rate]) => ({ type: "rt", code, rate, startsOn, endsOn }));
  if (code !== "GARDINER" && rows[0].startsOn > FIRST)
    rows.unshift(unknown(FIRST, shiftDay(rows[0].startsOn, -1)));
  const after = code === "GARDINER" ? "2030-05-01" : shiftDay(rows.at(-1)!.endsOn, 1);
  rows.push(unknown(after, UNTIL));
  return rows;
}

/** Upper case, punctuation dropped, "Saint" as "St". */
const plain = (s: string) =>
  s.toUpperCase().replace(/[^A-Z0-9 ]/g, " ").replace(/\bSAINT\b/g, "ST").replace(/\s+/g, " ").trim();

export const montana: GeoState = {
  state: "MT",
  async fetch(dir) {
    const areas = resortAreas(await fetchText(DOR, dir, "mt-local-resort-tax.html"));
    if (!areas.length) throw new Error(`No resort areas read from ${DOR}`);
    for (const code of Object.keys(PERIODS))
      if (!areas.some((a) => districtCode(a.name) === code)) throw new Error(`MT: missing resort area ${code} in ${DOR}`);
    for (const url of PUBLICATIONS)
      await fetchFile(url, dir, `mt-${new URL(url).hostname}-${url.split("/").filter(Boolean).at(-1)}`).catch((error: Error) =>
        console.warn(`MT: couldn't keep ${url}: ${error.message}`),
      );
    const towns = await fetchLayer(`${FRAMEWORK}/7`);
    const districts = await fetchLayer(`${FRAMEWORK}/51`);
    const shapes: GeoStateData["shapes"] = [];
    for (const area of areas) {
      const name = plain(area.name);
      const town = towns.filter((f) => plain(String(f.attributes.NAME ?? "")) === name);
      // A district is the area's when it is a resort district whose name
      // holds the area's name ("BIG SKY RESORT", "RESORT DIST - BIG SKY").
      const own = town.length ? town : districts.filter((f) => {
        const district = ` ${plain(String(f.attributes.DistrictName ?? ""))} `;
        return district.includes(" RESORT") && district.includes(` ${name} `);
      });
      for (const f of own)
        if (f.rings.length)
          shapes.push({ kind: "district", fips: districtCode(area.name), name: area.name, rings: f.rings, bbox: bboxOf(f.rings) });
    }
    const outlined = new Set(shapes.map((s) => s.fips));
    const rates: GeoRateRow[] = [
      { type: "45", code: "30", rate: 0, startsOn: "2000-01-01", endsOn: UNTIL },
    ];
    const jurisdictions: JurisdictionRow[] = [];
    for (const { name } of areas) {
      const code = districtCode(name);
      const rows = resortRates(code, outlined.has(code));
      rates.push(...rows);
      for (const type of new Set(rows.map((r) => r.type)))
        jurisdictions.push({ type, code, name, ids: {} });
    }
    return { rates, jurisdictions, shapes, files: { rates: "MT DOR resort directory and local resort tax ordinances", boundaries: "MT Administrative Boundaries Framework layers 7, 51" } };
  },
};

/** Names only. The directory's rate and enactment year cannot date a levy. */
function resortAreas(html: string) {
  const cells = (row: string) =>
    [...row.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((m) => m[1].replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").trim());
  return [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].flatMap((m) => {
    const [name, , year] = cells(m[1]);
    return name && /^\d{4}$/.test(year ?? "") ? [{ name }] : [];
  });
}
