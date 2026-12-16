/**
 * Florida: 6% state plus each county's discretionary sales surtax, from the
 * Department of Revenue's Form DR-15DSS for calendar years 2025 through 2027,
 * summed from each surtax's own effective and expiration dates. A surtax on
 * the 2025 form and gone from 2026's was repealed at the end of 2025.
 *
 * Covers 2025-01-01 to 2027-12-31; each November's form extends it. Surtax
 * applies only to the first $5,000 of a single item, which is the caller's
 * to apply.
 */
import { stateTable } from "./tables.js";

const THROUGH = "2027-12-31";

/** [county, surtax, from, to (defaults to last day covered)] */
const SURTAX: Array<[string, number, string, string?]> = [
  ["Alachua", 0.0150, "2025-01-01"],
  ["Baker", 0.0100, "2025-01-01"],
  ["Bay", 0.0100, "2025-01-01"],
  ["Bradford", 0.0100, "2025-01-01"],
  ["Brevard", 0.0100, "2025-01-01"],
  ["Broward", 0.0100, "2025-01-01", "2026-12-31"],
  ["Broward", 0.0125, "2027-01-01"],
  ["Calhoun", 0.0150, "2025-01-01"],
  ["Charlotte", 0.0100, "2025-01-01"],
  ["Clay", 0.0150, "2025-01-01"],
  ["Columbia", 0.0150, "2025-01-01"],
  ["DeSoto", 0.0150, "2025-01-01"],
  ["Dixie", 0.0100, "2025-01-01"],
  ["Duval", 0.0150, "2025-01-01"],
  ["Escambia", 0.0150, "2025-01-01"],
  ["Flagler", 0.0100, "2025-01-01"],
  ["Franklin", 0.0150, "2025-01-01"],
  ["Gadsden", 0.0150, "2025-01-01", "2026-12-31"],
  ["Gadsden", 0.0200, "2027-01-01"],
  ["Gilchrist", 0.0100, "2025-01-01", "2026-12-31"],
  ["Gilchrist", 0.0200, "2027-01-01"],
  ["Glades", 0.0100, "2025-01-01"],
  ["Gulf", 0.0100, "2025-01-01", "2026-12-31"],
  ["Gulf", 0.0150, "2027-01-01"],
  ["Hamilton", 0.0200, "2025-01-01"],
  ["Hardee", 0.0100, "2025-01-01"],
  ["Hendry", 0.0150, "2025-01-01"],
  ["Hernando", 0.0050, "2025-01-01"],
  ["Highlands", 0.0150, "2025-01-01"],
  ["Hillsborough", 0.0150, "2025-01-01"],
  ["Holmes", 0.0150, "2025-01-01"],
  ["Indian River", 0.0100, "2025-01-01"],
  ["Jackson", 0.0150, "2025-01-01"],
  ["Jefferson", 0.0100, "2025-01-01"],
  ["Lafayette", 0.0100, "2025-01-01"],
  ["Lake", 0.0100, "2025-01-01"],
  ["Lee", 0.0050, "2025-01-01"],
  ["Leon", 0.0150, "2025-01-01"],
  ["Levy", 0.0100, "2025-01-01"],
  ["Liberty", 0.0150, "2025-01-01"],
  ["Madison", 0.0150, "2025-01-01"],
  ["Manatee", 0.0100, "2025-01-01"],
  ["Marion", 0.0150, "2025-01-01"],
  ["Martin", 0.0100, "2025-01-01", "2025-12-31"],
  ["Martin", 0.0050, "2026-01-01"],
  ["Miami-Dade", 0.0100, "2025-01-01"],
  ["Monroe", 0.0150, "2025-01-01"],
  ["Nassau", 0.0100, "2025-01-01"],
  ["Okaloosa", 0.0100, "2025-01-01"],
  ["Okeechobee", 0.0100, "2025-01-01"],
  ["Orange", 0.0050, "2025-01-01"],
  ["Osceola", 0.0150, "2025-01-01"],
  ["Palm Beach", 0.0100, "2025-01-01", "2025-12-31"],
  ["Palm Beach", 0.0050, "2026-01-01"],
  ["Pasco", 0.0100, "2025-01-01"],
  ["Pinellas", 0.0100, "2025-01-01"],
  ["Polk", 0.0100, "2025-01-01"],
  ["Putnam", 0.0100, "2025-01-01"],
  ["Santa Rosa", 0.0100, "2025-01-01"],
  ["Sarasota", 0.0100, "2025-01-01"],
  ["Seminole", 0.0100, "2025-01-01"],
  ["St. Johns", 0.0050, "2025-01-01"],
  ["St. Lucie", 0.0100, "2025-01-01"],
  ["Sumter", 0.0100, "2025-01-01"],
  ["Suwannee", 0.0100, "2025-01-01"],
  ["Taylor", 0.0100, "2025-01-01"],
  ["Union", 0.0100, "2025-01-01"],
  ["Volusia", 0.0050, "2025-01-01"],
  ["Wakulla", 0.0150, "2025-01-01"],
  ["Walton", 0.0100, "2025-01-01"],
  ["Washington", 0.0150, "2025-01-01"],
];

export const florida = stateTable("FL", () => ({
  stateRates: [{ rate: 0.06, from: "2025-01-01", to: THROUGH }],
  locals: SURTAX.map(([name, rate, from, to = THROUGH]) => ({ name, rate, from, to, type: "00" as const })),
  source: "FL DR-15DSS 2025 through 2027",
  publications: [
    { url: "https://floridarevenue.com/Forms_library/current/dr15dss_27.pdf", name: "dr15dss_27.pdf" },
    { url: "https://floridarevenue.com/Forms_library/current/dr15dss_26.pdf", name: "dr15dss_26.pdf" },
    { url: "https://floridarevenue.com/Forms_library/current/dr15dss_25.pdf", name: "dr15dss_25.pdf" },
    { url: "https://floridarevenue.com/taxes/taxesfees/Pages/discretionary.aspx", name: "fl-discretionary.html" },
  ],
}));
