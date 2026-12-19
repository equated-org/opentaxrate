import {
  pgTable,
  serial,
  text,
  numeric,
  date,
  boolean,
  doublePrecision,
  index,
  uniqueIndex,
  jsonb,
  primaryKey,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/** An area has taxes; a tax has rates and rules. Read in this order: what
 *  a tax is (tax_definitions), what it charges (tax_rates), where it applies
 *  apart from the rate parts (tax_areas) and how it treats each product
 *  (tax_rules). */

// Answers: What is this rate key, and which rule scopes may it inherit?
// Key: (state, type, code).
/** Every tax a rate or rule can name: who charges it is the jurisdiction;
 *  a tax is one thing they charge. Keyed like the rate rows (state, type,
 *  code), so a part's "type:code" finds its row. `kind` says how it reaches
 *  a sale: a general part of the address's rate (general), a row standing
 *  for several parts at once (combined), a separate tax with its own rate
 *  rows, areas and rules (additional, type "additional", code the rest of
 *  its rule key "XX:additional:<code>"), or a publisher's auxiliary row kept
 *  only for its name and ids (metadata). Dates and amounts belong to the
 *  rate rows and rules, never this row. */
export const taxDefinitions = pgTable(
  "tax_definitions",
  {
    state: text("state").notNull(),
    /** The rate row's type, e.g. 00, 01, x, kx, spd, 99; "additional" for a separate tax. */
    type: text("type").notNull(),
    code: text("code").notNull(),
    /** As the publisher writes it; null when it gives none. */
    name: text("name"),
    ids: jsonb("ids").$type<Record<string, string>>().notNull().default({}),
    kind: text("kind", { enum: ["general", "combined", "additional", "metadata"] }).notNull().default("metadata"),
    /** The rule keys the tax answers to after its own exact key, most
     *  specific first: a general part's broad keys ("XX:local",
     *  "XX:administered", "XX"), or a separate tax's shared keys
     *  ("CA:additional:lodging"). Empty for metadata. */
    scopes: text("scopes").array().notNull().default(sql`'{}'::text[]`),
    /** A separate tax only: where it is owed, "seller" (its seller's
     *  location, the default where the source doesn't say) or
     *  "destination" (where the buyer receives the sale, as its source
     *  says: taxes.json `sourcing`). Null for every other kind. */
    sourcing: text("sourcing", { enum: ["seller", "destination"] }),
    /** The release or file it came from, e.g. "taxrates.csv", "areas.json". */
    file: text("file").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.state, t.type, t.code] }),
    check("ck_tax_definitions_kind", sql`${t.kind} in ('general','combined','additional','metadata')
      and (${t.type} = 'additional') = (${t.kind} = 'additional')
      and (${t.kind} <> 'metadata' or cardinality(${t.scopes}) = 0)`),
    check("ck_tax_definitions_sourcing", sql`(${t.kind} = 'additional') = (${t.sourcing} is not null)
      and (${t.sourcing} is null or ${t.sourcing} in ('seller','destination'))`),
    // A separate tax inherits only its own state's separate-tax keys; a
    // general part never a separate tax's.
    check("ck_tax_definitions_scopes", sql`case when ${t.kind} = 'additional'
      then array_to_string(${t.scopes}, ' ') ~ ('^(' || ${t.state} || ':additional:[^ ]+( |$))*$')
      else array_to_string(${t.scopes}, ' ') not like '%:additional:%' end`),
  ],
);

// Answers: What does this part, class or separate tax charge on this date?
// Key: id; unique (state, type, code, class, starts_on, applies_when).
/** One dated rate per part (or separate tax), class and published condition.
 *  Interstate is a separate axis. A separate tax has at most one rate in
 *  force on a day (an exclusion constraint in the migration). */
export const taxRates = pgTable(
  "tax_rates",
  {
    id: serial("id").primaryKey(),
    state: text("state").notNull(),
    /** The publisher's jurisdiction type: 45 state, 00 county, 01 city, any
     *  other a special district. */
    type: text("type").notNull(),
    code: text("code").notNull(),
    /** general and sst_food_drug: a general part's rates, which feed the
     *  address's rate (byType). additional: a separate tax's own rate (type
     *  "additional"), read only by the product rules. Any other class: a
     *  part's rate for one class of sale, which a rule may name (rateClass). */
    class: text("class").notNull().default("general"),
    rate: numeric("rate", { precision: 8, scale: 6 }).notNull(),
    rateInterstate: numeric("rate_interstate", { precision: 8, scale: 6 }),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on").notNull(),
    /** '' where the rate applies throughout the part; else the case it
     *  applies in, as the publisher states it, beside the other case's row
     *  (an Illinois Metro East location: a rate for a retailer liable for
     *  the district's tax and one for a retailer who isn't). A part with
     *  case rows has no one class rate; its answer is conditional on them. */
    appliesWhen: text("applies_when").notNull().default(""),
    /** What it was read from: the file and the publisher's own key for the
     *  class ("TPT_RATETABLE_ALL_11012026.csv business codes 011+111").
     * Separate taxes store "taxes.json " followed by the dated citation
     * as JSON. Older releases have just the source URL after the prefix. */
    source: text("source").notNull().default(""),
  },
  (t) => [
    index("idx_tax_rates_code").on(t.state, t.code),
    // Alabama police jurisdiction markers can have multiple simultaneous differences.
    uniqueIndex("uq_tax_rates").on(t.state, t.type, t.code, t.class, t.startsOn, t.appliesWhen)
      .where(sql`not (state = 'AL' and type = 'pj' and class = 'general')`),
    check("ck_tax_rates_dates", sql`${t.endsOn} >= ${t.startsOn}`),
    check("ck_tax_rates_class", sql`${t.class} <> ''`),
    // A separate tax's rate never reaches a general rate scan (class = 'general').
    check("ck_tax_rates_additional", sql`(${t.type} = 'additional') = (${t.class} = 'additional')`),
  ],
);

// Answers: Which outlines include or exclude this separate tax?
// Key: (version, state, tax, kind, region).
/** Immutable batches of reviewed product-tax mappings. Product and boundary
 * dates are resolved from their respective editions at lookup time. */
export const taxAreas = pgTable("tax_areas", {
  version: text("version").notNull(),
  state: text("state").notNull(),
  area: text("area").notNull(),
  tax: text("tax").notNull(),
  kind: text("kind").notNull(),
  region: text("region").notNull(),
  excluded: boolean("excluded").notNull().default(false),
}, t => [
  primaryKey({ columns: [t.version, t.state, t.tax, t.kind, t.region] }),
  check("ck_tax_areas_scope", sql`${t.state} ~ '^[A-Z]{2}$' AND ${t.tax} LIKE ${t.state} || ':additional:%'`),
  check("ck_tax_areas_kind", sql`${t.kind} in ('place','county','district','cousub')`),
]);

// Answers: How does this tax treat this product on this date?
// Key: (tax, code, starts_on).
/** How one tax treats one kind of sale (a taxability code) over a date
 *  range, read from the official pages in `citations`. Loaded from the
 *  reviewed files in artifacts/taxability/rules by `ingest --kind taxability`;
 *  read whole, once, by the taxability resolver (src/taxability). `tax`
 *  is a US state ("NY"), its local parts ("GA:local"), the federal base
 *  ("CA:GST/HST"), a province's HST ("ON/CA:HST") or a provincial tax
 *  ("BC:PST"). A tax, code and date with no row is not researched. Two
 *  rows for one tax and code never overlap (an exclusion constraint in
 *  the migration). */
export const taxRules = pgTable(
  "tax_rules",
  {
    tax: text("tax").notNull(),
    code: text("code").notNull(),
    areaVersion: text("area_version"),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on").notNull().default("9999-12-31"),
    /** effective: starts_on is the day the rule took effect; earliest_verified:
     *  the earliest day it was confirmed in force. */
    fromIs: text("from_is").notNull(),
    treatment: text("treatment").notNull(),
    /** For treatment "special_rate": the rate this tax charges on the code. */
    rate: doublePrecision("rate"),
    /** For treatment "special_rate" instead of `rate`: each part it decides
     *  is taxed at its own rate for this class (tax_rates),
     *  keyed by the application catalog. A part with none on the date is not
     *  researched. */
    rateClass: text("rate_class"),
    /** The share of the charge taxed, where the law taxes only part of it
     *  (Texas's 80% of a data processing charge); null for the whole. */
    base: doublePrecision("base"),
    /** For treatment "follows": the tax whose rule for the code applies. */
    follows: text("follows"),
    summary: text("summary").notNull(),
    conditions: jsonb("conditions").$type<Array<{ when: string; treatment: string; rate?: number; rateClass?: string; base?: number }>>().notNull().default([]),
    citations: jsonb("citations").$type<Array<{ title: string; url: string; quote?: string }>>().notNull(),
    /** What couldn't be verified, for a reviewer; never shown in answers. */
    notes: text("notes"),
    /** The reviewed file it came from, e.g. "us-NY.json". */
    file: text("file").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tax, t.code, t.startsOn] }),
    check("ck_tax_rules_dates", sql`${t.endsOn} >= ${t.startsOn}`),
    check("ck_tax_rules_from_is", sql`${t.fromIs} in ('effective', 'earliest_verified')`),
    check("ck_tax_rules_treatment", sql`${t.treatment} in ('taxable', 'special_rate', 'exempt', 'zero_rated', 'conditional', 'follows')`),
    check("ck_tax_rules_special_rate", sql`(${t.treatment} = 'special_rate') = (${t.rate} is not null or ${t.rateClass} is not null)`),
    check("ck_tax_rules_rate_class", sql`${t.rateClass} is null or (${t.rate} is null and ${t.rateClass} <> '')`),
    check("ck_tax_rules_base", sql`${t.base} is null or (${t.base} > 0 and ${t.base} < 1 and ${t.treatment} in ('taxable', 'special_rate'))`),
    check("ck_tax_rules_follows", sql`(${t.treatment} = 'follows') = (${t.follows} is not null)`),
    check("ck_tax_rules_conditional", sql`${t.treatment} <> 'conditional' or jsonb_array_length(${t.conditions}) > 0`),
    check("ck_tax_rules_cited", sql`jsonb_typeof(${t.citations}) = 'array' and jsonb_array_length(${t.citations}) > 0`),
  ],
);
