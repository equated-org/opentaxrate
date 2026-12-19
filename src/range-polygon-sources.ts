/**
 * Provenance and namespaces shared by polygon indexing and lookup: where
 * each range state's tax polygons come from, and the identifiers the
 * writers store (outline prefixes, held markers, built area ids) so the
 * readers can recognise them. Data and pure predicates only; no queries.
 */
export const RANGE_POLYGON_SOURCES = {
  MO: {
    layer: "https://services2.arcgis.com/kNS2ppBA4rwAQQZy/ArcGIS/rest/services/MO_Sales_Tax_Boundaries/FeatureServer/0",
    // MSDIS explicitly discontinued this distribution. Retain its snapshot
    // date in every resulting source citation; it is not a current rate file.
    file: "MO tax polygons (MSDIS archive 2023-05-11)",
    from: "2023-05-11",
  },
  UT: {
    layer: "https://services1.arcgis.com/99lidPhWCzftIe9K/ArcGIS/rest/services/SalesTaxAreas/FeatureServer/0",
    file: "UT tax zones (UGRC/USTC snapshot 2026-02-26)",
    from: "2026-02-26",
  },
} as const;

export type RangePolygonState = keyof typeof RANGE_POLYGON_SOURCES;

/** Prefixes keep tax-specific outlines apart from Census city/county codes. */
export const rangePolygonPrefix = (state: string) => `rp:${state}:`;

/** A supplemental tax-area feature that ingestion found but couldn't verify
 *  is kept as a coverage marker: "held:<source>:<feature>:<from>", with no
 *  area. It says only that a tax here needs verification; it never carries
 *  a rate, and it outranks verified outlines it overlaps. */
export const HELD_PREFIX = "held:";

/** Verification builds a tax area the boundary files don't list (its
 *  complete components dated in the state's rate file) under ids from
 *  state FIPS × 1,000,000 + 900,001; the loader's own count from + 1. No
 *  ZIP's ranges name such an area, so a ZIP's candidates can't exclude it. */
export const BUILT_AREA_BASE = 900_000;
export const isBuiltArea = (id: number) => id % 1_000_000 > BUILT_AREA_BASE;
