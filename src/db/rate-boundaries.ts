import { pgTable, text, integer, date } from "drizzle-orm/pg-core";
import { multiPolygon } from "./schema/geography.js";

/** Writable projection of geo_boundaries restricted to purpose='rate' by
 * migration 0024. Drizzle requires a table mapping for INSERT and DELETE.
 * Keep this outside the physical schema used by drizzle-kit. */
export const rateBoundaries = pgTable(
  "rate_boundaries",
  {
    state: text("state").notNull(),
    kind: text("kind")
      .$type<"county" | "place" | "cousub" | "district">()
      .notNull(),
    /** County FIPS (three digits), or place or county subdivision FIPS
     *  (five), as the state's boundary files write them; for a special
     *  district, the code its state's rate table uses. */
    fips: text("fips").notNull(),
    name: text("name").notNull(),
    /** A verified complete tax-area outline; removed when its SST area is rebuilt. */
    areaId: integer("area_id"),
    /** The dates the outline is in force. A verified supplemental outline
     *  carries its source period. A loader's outline starts on its
     *  edition's first day (a TIGER year's January 1, a Texas quarter's),
     *  or 0001-01-01 for the first edition loaded, and ends the day before
     *  an edition that changes or drops it; the newest ends 9999-12-31. */
    startsOn: date("starts_on").notNull().default("0001-01-01"),
    endsOn: date("ends_on").notNull().default("9999-12-31"),
    geom: multiPolygon("geom").notNull(),
    /** The file it came from, e.g. "tl_2026_49_place". */
    file: text("file").notNull(),
  },
);
