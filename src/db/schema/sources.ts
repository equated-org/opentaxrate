import {
  pgTable,
  serial,
  text,
  integer,
  date,
  timestamp,
  index,
  unique,
  jsonb,
  primaryKey,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { multiPolygon } from "./areas.js";

/** What was loaded from where: evidence snapshots and their shapes, and the
 *  state files each rate and range came from. */

// Answers: What did a source publish when we downloaded it?
// Key: id (one per source download).
/** Immutable evidence snapshots. These are acquisition/verification data,
 * not automatically approved rate-engine inputs. A changed source keeps its
 * previous geometry and attributes instead of rewriting history. */
export const sourceSnapshots = pgTable("source_snapshots", {
  id: text("id").primaryKey(),
  source: text("source").notNull(),
  state: text("state").notNull(),
  url: text("url").notNull(),
  sha256: text("sha256").notNull(),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull(),
  rows: integer("rows").notNull(),
  observedAt: timestamp("observed_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [index("idx_source_snapshots_source").on(t.source, t.observedAt),
  check("ck_source_snapshots_no_policies", sql`${t.source} not like 'sst-%' and coalesce(${t.metadata}->>'status', '') not in ('evidence-only', 'needs-normalization')`),
]);

// Answers: Which features, with outlines, did a source snapshot hold?
// Key: (snapshot_id, feature_id).
export const sourceShapes = pgTable("source_shapes", {
  snapshotId: text("snapshot_id").notNull().references(() => sourceSnapshots.id, { onDelete: "cascade" }),
  featureId: text("feature_id").notNull(),
  /** Publisher identifiers and rates, with original field names and units. */
  attributes: jsonb("attributes").$type<Record<string, unknown>>().notNull(),
  geom: multiPolygon("geom").notNull(),
}, t => [primaryKey({ columns: [t.snapshotId, t.featureId] }), index("idx_source_shapes_geom").using("gist", t.geom)]);

// Answers: Which state file were these rates or ranges loaded from?
// Key: id; unique (state, kind).
/** One state file Equated loaded, so every rate can name what it came from. */
export const salesTaxDataReleases = pgTable(
  "sales_tax_data_releases",
  {
    id: serial("id").primaryKey(),
    state: text("state").notNull(),
    kind: text("kind").$type<"rates" | "boundaries">().notNull(),
    /** The publisher's file name, e.g. "OHB2026Q4SEP17". */
    file: text("file").notNull(),
    rows: integer("rows").notNull(),
    loadedAt: timestamp("loaded_at").notNull().defaultNow(),
    /** For rates whose source lists some only in its newest edition (Texas's
     *  districts outside cities, from the current quarter's list): that
     *  edition's first day. A rate starting on it may have applied before;
     *  null where every rate's start is the publisher's (rates/map.ts). For
     *  boundaries listing only the ranges in force on their edition
     *  (Missouri's): that edition's first day, before which the ranges
     *  aren't read (rates/ranges.ts). */
    firstListed: date("first_listed"),
  },
  (t) => [unique("uq_sales_tax_data_releases_state_kind").on(t.state, t.kind)],
);
