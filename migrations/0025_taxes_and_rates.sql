-- Table names say what each holds. Renamed in place: a database at 0024
-- keeps every row. The rate engines read geo_areas with purpose 'rate'
-- instead of the rate_boundaries view.
DROP VIEW "rate_boundaries";--> statement-breakpoint
ALTER TABLE "geo_boundaries" RENAME TO "geo_areas";--> statement-breakpoint
ALTER TABLE "geo_areas" RENAME CONSTRAINT "geo_boundaries_state_kind_region_starts_on_pk" TO "geo_areas_state_kind_region_starts_on_pk";--> statement-breakpoint
ALTER TABLE "geo_areas" RENAME CONSTRAINT "geo_boundaries_area_id_fkey" TO "geo_areas_area_id_fkey";--> statement-breakpoint
ALTER TABLE "geo_areas" RENAME CONSTRAINT "boundary_purpose" TO "ck_geo_areas_purpose";--> statement-breakpoint
ALTER TABLE "geo_areas" RENAME CONSTRAINT "boundary_dates" TO "ck_geo_areas_dates";--> statement-breakpoint
ALTER TABLE "geo_areas" RENAME CONSTRAINT "boundary_nonempty" TO "ck_geo_areas_nonempty";--> statement-breakpoint
ALTER TABLE "geo_areas" RENAME CONSTRAINT "boundary_editions" TO "ex_geo_areas_editions";--> statement-breakpoint
ALTER INDEX "reference_region_edition" RENAME TO "uq_geo_areas_reference_edition";--> statement-breakpoint
ALTER INDEX "boundary_area" RENAME TO "idx_geo_areas_area";--> statement-breakpoint
ALTER INDEX "boundary_state_kind" RENAME TO "idx_geo_areas_state_kind";--> statement-breakpoint
ALTER INDEX "boundary_geometry" RENAME TO "idx_geo_areas_geom";--> statement-breakpoint
ALTER TABLE "tax_jurisdiction_sets" RENAME TO "tax_sets";--> statement-breakpoint
ALTER TABLE "tax_sets" RENAME CONSTRAINT "tax_jurisdiction_sets_pkey" TO "tax_sets_pkey";--> statement-breakpoint
ALTER TABLE "tax_sets" RENAME CONSTRAINT "uq_tax_jurisdiction_sets_state_jurisdictions" TO "uq_tax_sets_state_jurisdictions";--> statement-breakpoint
ALTER TABLE "tax_street_ranges" RENAME TO "address_ranges";--> statement-breakpoint
ALTER INDEX "idx_tax_street_ranges_street" RENAME TO "idx_address_ranges_street";--> statement-breakpoint
ALTER INDEX "idx_tax_street_ranges_zip" RENAME TO "idx_address_ranges_zip";--> statement-breakpoint
ALTER TABLE "tax_zip_ranges" RENAME TO "zip_ranges";--> statement-breakpoint
ALTER INDEX "idx_tax_zip_ranges_zip" RENAME TO "idx_zip_ranges_zip";--> statement-breakpoint
ALTER TABLE "tax_source_snapshots" RENAME TO "source_snapshots";--> statement-breakpoint
ALTER TABLE "source_snapshots" RENAME CONSTRAINT "tax_source_snapshots_pkey" TO "source_snapshots_pkey";--> statement-breakpoint
ALTER TABLE "source_snapshots" RENAME CONSTRAINT "ck_tax_source_snapshots_no_policies" TO "ck_source_snapshots_no_policies";--> statement-breakpoint
ALTER INDEX "idx_tax_source_snapshots_source" RENAME TO "idx_source_snapshots_source";--> statement-breakpoint
ALTER TABLE "tax_source_features" RENAME TO "source_shapes";--> statement-breakpoint
ALTER TABLE "source_shapes" RENAME CONSTRAINT "tax_source_features_snapshot_id_feature_id_pk" TO "source_shapes_snapshot_id_feature_id_pk";--> statement-breakpoint
ALTER TABLE "source_shapes" RENAME CONSTRAINT "tax_source_features_snapshot_id_tax_source_snapshots_id_fk" TO "source_shapes_snapshot_id_source_snapshots_id_fk";--> statement-breakpoint
ALTER INDEX "idx_tax_source_features_geom" RENAME TO "idx_source_shapes_geom";--> statement-breakpoint
ALTER TABLE "tax_boundary_links" RENAME TO "tax_areas";--> statement-breakpoint
ALTER TABLE "tax_areas" RENAME CONSTRAINT "tax_boundary_links_version_state_tax_kind_region_pk" TO "tax_areas_version_state_tax_kind_region_pk";--> statement-breakpoint
ALTER TABLE "tax_areas" RENAME CONSTRAINT "tax_boundary_links_kind" TO "ck_tax_areas_kind";--> statement-breakpoint
ALTER TABLE "tax_areas" RENAME CONSTRAINT "tax_boundary_links_scope" TO "ck_tax_areas_scope";--> statement-breakpoint
ALTER TABLE "product_tax_rules" RENAME TO "tax_rules";--> statement-breakpoint
ALTER TABLE "tax_rules" RENAME CONSTRAINT "product_tax_rules_tax_code_starts_on_pk" TO "tax_rules_tax_code_starts_on_pk";--> statement-breakpoint
ALTER TABLE "tax_rules" RENAME CONSTRAINT "ex_product_tax_rules_no_overlap" TO "ex_tax_rules_no_overlap";--> statement-breakpoint
ALTER TABLE "tax_rules" RENAME CONSTRAINT "ck_product_tax_rules_base" TO "ck_tax_rules_base";--> statement-breakpoint
ALTER TABLE "tax_rules" RENAME CONSTRAINT "ck_product_tax_rules_cited" TO "ck_tax_rules_cited";--> statement-breakpoint
ALTER TABLE "tax_rules" RENAME CONSTRAINT "ck_product_tax_rules_conditional" TO "ck_tax_rules_conditional";--> statement-breakpoint
ALTER TABLE "tax_rules" RENAME CONSTRAINT "ck_product_tax_rules_dates" TO "ck_tax_rules_dates";--> statement-breakpoint
ALTER TABLE "tax_rules" RENAME CONSTRAINT "ck_product_tax_rules_follows" TO "ck_tax_rules_follows";--> statement-breakpoint
ALTER TABLE "tax_rules" RENAME CONSTRAINT "ck_product_tax_rules_from_is" TO "ck_tax_rules_from_is";--> statement-breakpoint
ALTER TABLE "tax_rules" RENAME CONSTRAINT "ck_product_tax_rules_special_rate" TO "ck_tax_rules_special_rate";--> statement-breakpoint
ALTER TABLE "tax_rules" RENAME CONSTRAINT "ck_product_tax_rules_treatment" TO "ck_tax_rules_treatment";--> statement-breakpoint
-- One rate table: every dated rate is a row with a class (general, the
-- Streamlined food and drug rate sst_food_drug, a class of sale such as
-- restaurant or grocery, or additional: a separate tax's own rate).
ALTER TABLE "tax_rates" ADD COLUMN "class" text DEFAULT 'general' NOT NULL;--> statement-breakpoint
ALTER TABLE "tax_rates" ADD COLUMN "applies_when" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "tax_rates" ADD COLUMN "source" text DEFAULT '' NOT NULL;--> statement-breakpoint
-- Old table-only releases can restore explicit ids without advancing the sequence.
SELECT setval('tax_rates_id_seq', greatest((SELECT last_value FROM tax_rates_id_seq),
  coalesce((SELECT max(id) FROM tax_rates), 0)), true);
--> statement-breakpoint
-- Preserve zero and missing values separately. An interstate-only span would
-- violate the non-null rate constraint and roll back the migration.
INSERT INTO tax_rates (state, type, code, class, rate, rate_interstate, starts_on, ends_on)
SELECT state, type, code, 'sst_food_drug', food_drug_rate, food_drug_rate_interstate, starts_on, ends_on
FROM tax_rates WHERE food_drug_rate IS NOT NULL OR food_drug_rate_interstate IS NOT NULL;
--> statement-breakpoint
INSERT INTO tax_rates (state, type, code, class, rate, starts_on, ends_on, applies_when, source)
SELECT state, type, code, class, rate, starts_on, ends_on, applies_when, source FROM tax_class_rates;
--> statement-breakpoint
-- Only general Alabama police jurisdiction markers have distinct concurrent values.
CREATE UNIQUE INDEX "uq_tax_rates" ON "tax_rates" USING btree ("state","type","code","class","starts_on","applies_when") WHERE not (state = 'AL' and type = 'pj' and class = 'general');--> statement-breakpoint
ALTER TABLE "tax_rates" DROP COLUMN "food_drug_rate";--> statement-breakpoint
ALTER TABLE "tax_rates" DROP COLUMN "food_drug_rate_interstate";--> statement-breakpoint
ALTER TABLE "tax_rates" ADD CONSTRAINT "ck_tax_rates_dates" CHECK ("tax_rates"."ends_on" >= "tax_rates"."starts_on");--> statement-breakpoint
ALTER TABLE "tax_rates" ADD CONSTRAINT "ck_tax_rates_class" CHECK ("tax_rates"."class" <> '');--> statement-breakpoint
-- A separate tax's rate never reaches a general rate scan (class = 'general').
ALTER TABLE "tax_rates" ADD CONSTRAINT "ck_tax_rates_additional" CHECK (("tax_rates"."type" = 'additional') = ("tax_rates"."class" = 'additional'));--> statement-breakpoint
-- A separate tax has one rate on a day: two in force at once is a load error.
ALTER TABLE "tax_rates" ADD CONSTRAINT "ex_tax_rates_additional" EXCLUDE USING gist
  ("state" WITH =, "code" WITH =, daterange("starts_on", "ends_on", '[]') WITH &&) WHERE ("class" = 'additional');--> statement-breakpoint
DROP TABLE "tax_class_rates";--> statement-breakpoint
-- A rule naming a class of sale names any class the rate table holds.
ALTER TABLE "tax_rules" DROP CONSTRAINT "ck_product_tax_rules_rate_class";--> statement-breakpoint
ALTER TABLE "tax_rules" ADD CONSTRAINT "ck_tax_rules_rate_class" CHECK ("tax_rules"."rate_class" is null or ("tax_rules"."rate" is null and "tax_rules"."rate_class" <> ''));--> statement-breakpoint
-- Tax definitions: every tax a rate or rule names (a jurisdiction is who charges it),
-- with how it reaches a sale (kind) and the rule keys it answers to after
-- its own (scopes).
ALTER TABLE "tax_jurisdictions" RENAME TO "tax_definitions";--> statement-breakpoint
ALTER TABLE "tax_definitions" RENAME CONSTRAINT "tax_jurisdictions_state_type_code_pk" TO "tax_definitions_state_type_code_pk";--> statement-breakpoint
ALTER TABLE "tax_definitions" ADD COLUMN "kind" text DEFAULT 'metadata' NOT NULL;--> statement-breakpoint
ALTER TABLE "tax_definitions" ADD COLUMN "scopes" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
-- Every general rate key is a tax, with or without a publisher's name.
-- Mirrors registerTaxes (src/ingest/tax-definitions.ts) for already loaded data.
INSERT INTO tax_definitions (state, type, code, file, kind, scopes)
SELECT DISTINCT r.state, r.type, r.code, coalesce(d.file, 'tax_rates (legacy)'),
  CASE WHEN (r.type = 'x' AND (r.state <> 'TX' OR r.code LIKE '6%'))
         OR (r.state, r.type) IN (('LA','01x'), ('LA','rc'), ('NY','00'), ('NY','01x'),
                                  ('VA','00'), ('MO','99'), ('CA','tac'))
       THEN 'combined' ELSE 'general' END,
  CASE WHEN r.type = '45' THEN ARRAY[r.state || ':state', r.state || ':administered', r.state]
    -- Frozen self-collected list at migration time (self-collected.ts).
    WHEN r.state = 'CO' AND r.type = '01' AND r.code IN (
        'ttr241','ttr292','ttr255','ttr331','ttr209','ttr116','ttr220','ttr22',
        'ttr288','ttr174','ttr271','ttr213','ttr264','ttr128','ttr293','ttr83',
        'ttr98','ttr90','ttr101','ttr133','ttr17','ttr327','ttr315','ttr304',
        'ttr294','ttr93','ttr79','ttr269','ttr227','ttr319','ttr249','ttr225',
        'ttr316','ttr280','ttr334','ttr325','ttr171248','ttr285','ttr321','ttr173',
        'ttr107','ttr198','ttr278','ttr146','ttr139','ttr282','ttr254','ttr231',
        'ttr122','ttr310','ttr190','ttr247','ttr270','ttr234','ttr125','ttr113',
        'ttr137','ttr252','ttr238','ttr279','ttr307','ttr295','ttr320','ttr102',
        'ttr89','ttr140'
    ) THEN ARRAY[r.state || ':local', r.state]
    ELSE ARRAY[r.state || ':local', r.state || ':administered', r.state] END
FROM tax_rates r
LEFT JOIN sales_tax_data_releases d ON d.state = r.state AND d.kind = 'rates'
WHERE r.class = 'general' AND r.type NOT IN ('addr', 'maybe', 'no', 'need', 'pj', 'pjnear')
ON CONFLICT (state, type, code) DO UPDATE SET kind = excluded.kind, scopes = excluded.scopes;
--> statement-breakpoint
-- Every separate tax a rule names ("XX:additional:<code>", the code being
-- the whole rest of the key, colons and all). Their rates stay in those
-- rules until the next taxability load moves them to rate rows.
INSERT INTO tax_definitions (state, type, code, file, kind)
SELECT left(tax, 2), 'additional', substr(tax, 15), 'areas.json', 'additional'
FROM tax_rules WHERE tax LIKE '__:additional:%' GROUP BY tax;
--> statement-breakpoint
ALTER TABLE "tax_definitions" ADD CONSTRAINT "ck_tax_definitions_kind" CHECK ("tax_definitions"."kind" in ('general','combined','additional','metadata')
      and ("tax_definitions"."type" = 'additional') = ("tax_definitions"."kind" = 'additional')
      and ("tax_definitions"."kind" <> 'metadata' or cardinality("tax_definitions"."scopes") = 0));--> statement-breakpoint
ALTER TABLE "tax_definitions" ADD CONSTRAINT "ck_tax_definitions_scopes" CHECK (case when "tax_definitions"."kind" = 'additional'
      then array_to_string("tax_definitions"."scopes", ' ') ~ ('^(' || "tax_definitions"."state" || ':additional:[^ ]+( |$))*$')
      else array_to_string("tax_definitions"."scopes", ' ') not like '%:additional:%' end);
