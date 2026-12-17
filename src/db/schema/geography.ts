import {
  customType,
  pgTable,
  text,
  integer,
  date,
  timestamp,
  index,
  uniqueIndex,
  foreignKey,
  jsonb,
  primaryKey,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { taxJurisdictionSets } from "./ranges.js";

/** A PostGIS multipolygon in WGS84 longitude and latitude. NAD83, which the
 *  Census files use, is within a metre or two of it across the US. */
export const multiPolygon = customType<{ data: string }>({
  dataType: () => "geometry(MultiPolygon, 4326)",
});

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

/** Immutable evidence snapshots. These are acquisition/verification data,
 * not automatically approved rate-engine inputs. A changed source keeps its
 * previous geometry and attributes instead of rewriting history. */
export const taxSourceSnapshots = pgTable("tax_source_snapshots", {
  id: text("id").primaryKey(),
  source: text("source").notNull(),
  state: text("state").notNull(),
  url: text("url").notNull(),
  sha256: text("sha256").notNull(),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull(),
  rows: integer("rows").notNull(),
  observedAt: timestamp("observed_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [index("idx_tax_source_snapshots_source").on(t.source, t.observedAt),
  check("ck_tax_source_snapshots_no_policies", sql`${t.source} not like 'sst-%' and coalesce(${t.metadata}->>'status', '') not in ('evidence-only', 'needs-normalization')`),
]);

export const taxSourceFeatures = pgTable("tax_source_features", {
  snapshotId: text("snapshot_id").notNull().references(() => taxSourceSnapshots.id, { onDelete: "cascade" }),
  featureId: text("feature_id").notNull(),
  /** Publisher identifiers and rates, with original field names and units. */
  attributes: jsonb("attributes").$type<Record<string, unknown>>().notNull(),
  geom: multiPolygon("geom").notNull(),
}, t => [primaryKey({ columns: [t.snapshotId, t.featureId] }), index("idx_tax_source_features_geom").using("gist", t.geom)]);

/** All dated outlines. A rate outline carries its original file in source.
 * Reference outlines retain the publisher URL, digest and feature attributes. */
export const geoBoundaries = pgTable("geo_boundaries", {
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
  foreignKey({ name: "geo_boundaries_area_id_fkey", columns: [t.areaId], foreignColumns: [taxJurisdictionSets.id] }).onDelete("cascade"),
  uniqueIndex("reference_region_edition").on(t.region, t.startsOn).where(sql`${t.purpose}='reference'`),
  index("boundary_area").on(t.areaId).where(sql`${t.areaId} is not null`),
  check("boundary_purpose", sql`(${t.purpose}='reference' and ${t.areaId} is null and ${t.sha256} is not null and ${t.attributes} is not null)
    or (${t.purpose}='rate' and ${t.sha256} is null and ${t.attributes} is null)`),
  check("boundary_dates", sql`${t.startsOn} <= ${t.endsOn}`),
  check("boundary_nonempty", sql`not st_isempty(${t.geom})`),
  index("boundary_state_kind").on(t.state,t.kind),
  index("boundary_geometry").using("gist",t.geom),
]);
