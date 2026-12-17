import {
  pgTable,
  serial,
  text,
  integer,
  numeric,
  date,
  timestamp,
  index,
  unique,
  uniqueIndex,
  jsonb,
  primaryKey,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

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

/** One jurisdiction's general sales tax rate over a span of dates. */
export const taxRates = pgTable(
  "tax_rates",
  {
    id: serial("id").primaryKey(),
    state: text("state").notNull(),
    /** The publisher's jurisdiction type: 45 state, 00 county, 01 city, any
     *  other a special district. */
    type: text("type").notNull(),
    code: text("code").notNull(),
    /** General rate on a sale delivered within the state, as a decimal. */
    rate: numeric("rate", { precision: 8, scale: 6 }).notNull(),
    /** The Streamlined files' other rates: the general rate on a sale from
     *  outside the state, and the rate on food and drugs a state taxes at
     *  its food rate, from within and outside the state. Null where the
     *  publisher gives none (map-read states, Missouri). A food rate is the
     *  rate where food is taxed, not whether it is: Ohio's equals its
     *  general rate though Ohio exempts groceries. */
    rateInterstate: numeric("rate_interstate", { precision: 8, scale: 6 }),
    foodDrugRate: numeric("food_drug_rate", { precision: 8, scale: 6 }),
    foodDrugRateInterstate: numeric("food_drug_rate_interstate", { precision: 8, scale: 6 }),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on").notNull(),
  },
  (t) => [
    index("idx_tax_rates_code").on(t.state, t.code),
  ],
);

/** One jurisdiction's rate for one class of sale over a span of dates,
 *  where its publisher rates that class apart from the general sale (the
 *  RATE_CLASSES of src/rates/types.ts): Arizona's city restaurant and bar
 *  rate (business code 011, plus 111's additional tax), Alabama's grocery
 *  (GROC) rate, Illinois's grocery rate file, Utah's restaurant tax on its
 *  county. Keyed like the rate rows (a part's "type:code"), loaded beside
 *  them from the same published files (src/ingest/class-rates.ts), and read
 *  only as a part's `classRates`, which a taxability rule may name
 *  (rateClass); the general rate and its stacking never read it. A part,
 *  class and date with no row has no class rate: never its general rate. */
export const taxClassRates = pgTable(
  "tax_class_rates",
  {
    state: text("state").notNull(),
    type: text("type").notNull(),
    code: text("code").notNull(),
    /** "restaurant" or "grocery" (RATE_CLASSES). */
    class: text("class").notNull(),
    /** This part's rate on a sale of the class, as a decimal. */
    rate: numeric("rate", { precision: 8, scale: 6 }).notNull(),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on").notNull(),
    /** '' where the rate applies throughout the part; else the case it
     *  applies in, as the publisher states it, beside the other case's row
     *  (an Illinois Metro East location: a rate for a retailer liable for
     *  the district's tax and one for a retailer who isn't). A part with
     *  case rows has no one class rate; its answer is conditional on them. */
    appliesWhen: text("applies_when").notNull().default(""),
    /** What it was read from: the file and the publisher's own key for the
     *  class ("TPT_RATETABLE_ALL_11012026.csv business codes 011+111"). */
    source: text("source").notNull(),
  },
  (t) => [
    index("idx_tax_class_rates_code").on(t.state, t.type, t.code),
    uniqueIndex("uq_tax_class_rates").on(t.state, t.type, t.code, t.class, t.startsOn, t.appliesWhen),
    check("ck_tax_class_rates_dates", sql`${t.endsOn} >= ${t.startsOn}`),
    check("ck_tax_class_rates_class", sql`${t.class} in ('restaurant', 'grocery')`),
  ],
);

/** One jurisdiction a rate row names, as its publisher describes it: the
 *  name and every identifying column its source gives, keyed by the
 *  publisher's own column name and kept verbatim ({"Locality Code": "9454",
 *  "Administered": "SELF"} for Montgomery, Alabama). Keyed like the rate rows
 *  and replaced with them, so a part's "type:code" finds its row. A source
 *  with neither names nor ids (the Streamlined rate files) has no rows. */
export const taxJurisdictions = pgTable(
  "tax_jurisdictions",
  {
    state: text("state").notNull(),
    /** The rate row's type, e.g. 00, 01, x, kx, spd, 99. */
    type: text("type").notNull(),
    code: text("code").notNull(),
    /** As the publisher writes it; null when it gives none. */
    name: text("name"),
    ids: jsonb("ids").$type<Record<string, string>>().notNull().default({}),
    /** The release it came from, e.g. "taxrates.csv". */
    file: text("file").notNull(),
  },
  (t) => [primaryKey({ columns: [t.state, t.type, t.code] })],
);
