import {
  pgTable,
  text,
  integer,
  smallint,
  date,
  index,
  unique,
  jsonb,
  primaryKey,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/** Streamlined-style address ranges: a street or ZIP+4 range names a tax set. */

// Answers: Which tax set covers this house number on this street?
// Key: none; looked up by (state, street_key) or (state, zip5).
/** A run of house numbers on one street that falls in one area. */
export const addressRanges = pgTable(
  "address_ranges",
  {
    state: text("state").notNull(),
    /** The street's name as matching compares it (see src/address.ts). */
    streetKey: text("street_key").notNull(),
    /** The street as the file writes it, e.g. "SW 17TH ST". */
    street: text("street").notNull(),
    preDirectional: text("pre_directional").notNull().default(""),
    suffix: text("suffix").notNull().default(""),
    postDirectional: text("post_directional").notNull().default(""),
    /** Numeric house numbers; null when the range uses lettered numbers,
     *  which then match `house_text` exactly. */
    houseLow: integer("house_low"),
    houseHigh: integer("house_high"),
    houseText: text("house_text"),
    /** O, E or B: which side of the street. */
    parity: text("parity").notNull(),
    /** Unit range for a range that covers only some units of a building. */
    unitLow: text("unit_low"),
    unitHigh: text("unit_high"),
    city: text("city").notNull().default(""),
    zip5: text("zip5").notNull().default(""),
    plus4: text("plus4"),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on").notNull(),
    areaId: integer("area_id").notNull(),
  },
  (t) => [
    index("idx_address_ranges_street").on(t.state, t.streetKey),
    index("idx_address_ranges_zip").on(t.state, t.zip5),
  ],
);

// Answers: Which tax set covers this ZIP+4 (or whole ZIP)?
// Key: none; looked up by (state, zip5).
/** A run of ZIP+4 codes (or a whole ZIP) within one ZIP that falls in one
 *  area. A ZIP-wide row is the publisher's default, not an address match. */
export const zipRanges = pgTable(
  "zip_ranges",
  {
    state: text("state").notNull(),
    zip5: text("zip5").notNull(),
    plus4Low: smallint("plus4_low").notNull(),
    plus4High: smallint("plus4_high").notNull(),
    kind: text("kind").$type<"zip4" | "zip5">().notNull(),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on").notNull(),
    areaId: integer("area_id").notNull(),
  },
  (t) => [index("idx_zip_ranges_zip").on(t.state, t.zip5)],
);

// Answers: Which county, place and districts occur together at an address?
// Key: id (state FIPS x 1,000,000 + counter); unique (state, county, place, districts, ids).
/** One combination of taxing jurisdictions an address can fall in. Its id is
 *  given by the loader (state FIPS × 1,000,000 + a counter), so a state's
 *  areas are replaced without a sequence to coordinate. */
export const taxSets = pgTable(
  "tax_sets",
  {
    id: integer("id").primaryKey(),
    state: text("state").notNull(),
    /** County FIPS, three digits. */
    county: text("county"),
    /** Place (city) FIPS, five digits. */
    place: text("place"),
    /** Special districts as sorted "type:code" pairs joined by spaces, e.g.
     *  "63:31000"; empty when there are none. */
    districts: text("districts").notNull().default(""),
    /** The ids its boundary file gives the whole combination, keyed by the
     *  publisher's column name, e.g. {"Composite SER code": "01726"} for a
     *  Washington location; {} when it gives none. */
    ids: jsonb("ids").$type<Record<string, string>>().notNull().default({}),
  },
  (t) => [
    unique("uq_tax_sets_state_jurisdictions").on(
      t.state,
      t.county,
      t.place,
      t.districts,
      t.ids,
    ),
  ],
);

// Answers: Which streets does the Census name in this ZIP?
// Key: (state, zip5, street_key).
/** Every street the Census Bureau's TIGER address features name in a ZIP,
 *  for the map-read states, whose rate files list no streets. Read by the
 *  geocoder matcher to tell a typo ("Mian St", no such street) from a
 *  different street one letter away ("Myers Ln" beside "Byers Ln"). The
 *  Streamlined states' streets come from their range files instead. */
export const zipStreetNames = pgTable(
  "zip_street_names",
  {
    state: text("state").notNull(),
    zip5: text("zip5").notNull(),
    /** The street's name as matching compares it (see src/address.ts). */
    streetKey: text("street_key").notNull(),
    /** The street as TIGER writes it, e.g. "N Main St". */
    street: text("street").notNull(),
    /** Every direction TIGER writes the street with in the ZIP, as
     *  "pre|post" ("N|", "|SE", "|" for none): read by the matcher to take a
     *  typed street missing a direction, or with one too many, as the ZIP's
     *  only such street (directionFromZipStreets). Empty: not yet read. */
    directions: text("directions").array().notNull().default(sql`'{}'::text[]`),
    file: text("file").notNull(),
  },
  (t) => [primaryKey({ columns: [t.state, t.zip5, t.streetKey] })],
);
