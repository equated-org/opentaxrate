import {
  customType,
  pgTable,
  text,
  integer,
  date,
  index,
  uniqueIndex,
  foreignKey,
  jsonb,
  primaryKey,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { taxSets } from "./ranges.js";

/** Where things are: dated outlines (rate and reference) and ZIP areas. */

/** A PostGIS multipolygon in WGS84 longitude and latitude. NAD83, which the
 *  Census files use, is within a metre or two of it across the US. */
export const multiPolygon = customType<{ data: string }>({
  dataType: () => "geometry(MultiPolygon, 4326)",
});

// Answers: Which dated outlines contain this point (purpose 'rate' or 'reference')?
// Key: (state, kind, region, starts_on); one rate edition in force per region and day.
/** All dated outlines. A rate outline carries its original file in source.
 * Reference outlines retain the publisher URL, digest and feature attributes. */
export const geoAreas = pgTable("geo_areas", {
  purpose: text("purpose").$type<"rate" | "reference">().notNull().default("rate"),
  areaId: integer("area_id"),
  region: text("region").notNull(),
  state: text("state").notNull(),
  kind: text("kind").notNull(),
  name: text("name").notNull(),
  startsOn: date("starts_on").notNull().default("0001-01-01"),
  endsOn: date("ends_on").notNull().default("9999-12-31"),
  source: text("source").notNull(),
  sha256: text("sha256"),
  attributes: jsonb("attributes"),
  geom: multiPolygon("geom").notNull(),
}, t => [
  primaryKey({ columns: [t.state, t.kind, t.region, t.startsOn] }),
  foreignKey({ name: "geo_areas_area_id_fkey", columns: [t.areaId], foreignColumns: [taxSets.id] }).onDelete("cascade"),
  uniqueIndex("uq_geo_areas_reference_edition").on(t.region, t.startsOn).where(sql`${t.purpose}='reference'`),
  index("idx_geo_areas_area").on(t.areaId).where(sql`${t.areaId} is not null`),
  check("ck_geo_areas_purpose", sql`(${t.purpose}='reference' and ${t.areaId} is null and ${t.sha256} is not null and ${t.attributes} is not null)
    or (${t.purpose}='rate' and ${t.sha256} is null and ${t.attributes} is null)`),
  check("ck_geo_areas_dates", sql`${t.startsOn} <= ${t.endsOn}`),
  check("ck_geo_areas_nonempty", sql`not st_isempty(${t.geom})`),
  index("idx_geo_areas_state_kind").on(t.state,t.kind),
  index("idx_geo_areas_geom").using("gist",t.geom),
]);

// Answers: Which Census area does this ZIP cover?
// Key: zip5.
/** Each ZIP's area as the Census Bureau draws it (a ZIP Code Tabulation
 *  Area: the census blocks where most addresses use that ZIP), from its
 *  cartographic boundary file, kept for ZIPs in the map-read states. Read
 *  only to tell whether a whole ZIP has one rate, for an address no
 *  geocoder could place (rates/map.ts). */
export const zipAreas = pgTable(
  "zip_areas",
  {
    zip5: text("zip5").primaryKey(),
    geom: multiPolygon("geom").notNull(),
    /** The file it came from, e.g. "cb_2020_us_zcta520_500k". */
    file: text("file").notNull(),
  },
  (t) => [index("idx_zip_areas_geom").using("gist", t.geom)],
);
