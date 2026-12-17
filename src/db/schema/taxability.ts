import { pgTable, boolean, text, date, jsonb, primaryKey, check, doublePrecision } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/** How one tax treats one kind of sale (a taxability code) over a date
 *  range, read from the official pages in `citations`. Loaded from the
 *  reviewed files in artifacts/taxability-rules by `ingest --kind taxability`;
 *  read whole, once, by the taxability resolver (src/taxability). `tax`
 *  is a US state ("NY"), its local parts ("GA:local"), the federal base
 *  ("CA:GST/HST"), a province's HST ("ON/CA:HST") or a provincial tax
 *  ("BC:PST"). A tax, code and date with no row is not researched. Two
 *  rows for one tax and code never overlap (an exclusion constraint in
 *  the migration). */
export const productTaxRules = pgTable(
  "product_tax_rules",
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
     *  is taxed at its own rate for this class (tax_class_rates),
     *  "restaurant" or "grocery"; a part with none on the date is not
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
    check("ck_product_tax_rules_dates", sql`${t.endsOn} >= ${t.startsOn}`),
    check("ck_product_tax_rules_from_is", sql`${t.fromIs} in ('effective', 'earliest_verified')`),
    check("ck_product_tax_rules_treatment", sql`${t.treatment} in ('taxable', 'special_rate', 'exempt', 'zero_rated', 'conditional', 'follows')`),
    check("ck_product_tax_rules_special_rate", sql`(${t.treatment} = 'special_rate') = (${t.rate} is not null or ${t.rateClass} is not null)`),
    check("ck_product_tax_rules_rate_class", sql`${t.rateClass} is null or (${t.rate} is null and ${t.rateClass} in ('restaurant', 'grocery'))`),
    check("ck_product_tax_rules_base", sql`${t.base} is null or (${t.base} > 0 and ${t.base} < 1 and ${t.treatment} in ('taxable', 'special_rate'))`),
    check("ck_product_tax_rules_follows", sql`(${t.treatment} = 'follows') = (${t.follows} is not null)`),
    check("ck_product_tax_rules_conditional", sql`${t.treatment} <> 'conditional' or jsonb_array_length(${t.conditions}) > 0`),
    check("ck_product_tax_rules_cited", sql`jsonb_typeof(${t.citations}) = 'array' and jsonb_array_length(${t.citations}) > 0`),
  ],
);

/** Immutable batches of reviewed product-tax mappings. Product and boundary
 * dates are resolved from their respective editions at lookup time. */
export const taxBoundaryLinks = pgTable("tax_boundary_links", {
  version: text("version").notNull(),
  state: text("state").notNull(),
  area: text("area").notNull(),
  tax: text("tax").notNull(),
  kind: text("kind").notNull(),
  region: text("region").notNull(),
  excluded: boolean("excluded").notNull().default(false),
}, t => [
  primaryKey({ columns: [t.version, t.state, t.tax, t.kind, t.region] }),
  check("tax_boundary_links_scope", sql`${t.state} ~ '^[A-Z]{2}$' AND ${t.tax} LIKE ${t.state} || ':additional:%'`),
  check("tax_boundary_links_kind", sql`${t.kind} in ('place','county','district','cousub')`),
]);
