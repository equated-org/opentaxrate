-- SQL-only upgrade from 0023. Run in one transaction (pnpm migrate or psql -1).
-- Renames preserve IDs, sequences, foreign keys, checks and every effective date.
ALTER TABLE sales_tax_areas RENAME TO tax_jurisdiction_sets;
--> statement-breakpoint
ALTER TABLE sales_tax_jurisdictions RENAME TO tax_jurisdictions;
--> statement-breakpoint
ALTER TABLE sales_tax_jurisdiction_rates RENAME TO tax_rates;
--> statement-breakpoint
ALTER TABLE sales_tax_class_rates RENAME TO tax_class_rates;
--> statement-breakpoint
ALTER TABLE sales_tax_street_ranges RENAME TO tax_street_ranges;
--> statement-breakpoint
ALTER TABLE sales_tax_zip_ranges RENAME TO tax_zip_ranges;
--> statement-breakpoint
ALTER TABLE taxability_rules RENAME TO product_tax_rules;
--> statement-breakpoint
ALTER TABLE taxability_area_links RENAME TO tax_boundary_links;
--> statement-breakpoint
ALTER TABLE tax_boundary_links RENAME COLUMN fips TO region;
--> statement-breakpoint
ALTER TABLE tax_jurisdiction_sets RENAME CONSTRAINT sales_tax_areas_pkey TO tax_jurisdiction_sets_pkey;
--> statement-breakpoint
ALTER TABLE tax_jurisdiction_sets RENAME CONSTRAINT uq_sales_tax_areas_state_jurisdictions TO uq_tax_jurisdiction_sets_state_jurisdictions;
--> statement-breakpoint
ALTER TABLE tax_class_rates RENAME CONSTRAINT ck_sales_tax_class_rates_class TO ck_tax_class_rates_class;
--> statement-breakpoint
ALTER TABLE tax_class_rates RENAME CONSTRAINT ck_sales_tax_class_rates_dates TO ck_tax_class_rates_dates;
--> statement-breakpoint
ALTER TABLE tax_rates RENAME CONSTRAINT sales_tax_jurisdiction_rates_pkey TO tax_rates_pkey;
--> statement-breakpoint
ALTER TABLE tax_jurisdictions RENAME CONSTRAINT sales_tax_jurisdictions_state_type_code_pk TO tax_jurisdictions_state_type_code_pk;
--> statement-breakpoint
ALTER TABLE tax_boundary_links RENAME CONSTRAINT taxability_area_links_kind TO tax_boundary_links_kind;
--> statement-breakpoint
ALTER TABLE tax_boundary_links RENAME CONSTRAINT taxability_area_links_scope TO tax_boundary_links_scope;
--> statement-breakpoint
ALTER TABLE tax_boundary_links RENAME CONSTRAINT taxability_area_links_version_state_tax_kind_fips_pk TO tax_boundary_links_version_state_tax_kind_region_pk;
--> statement-breakpoint
ALTER TABLE product_tax_rules RENAME CONSTRAINT ck_taxability_rules_base TO ck_product_tax_rules_base;
--> statement-breakpoint
ALTER TABLE product_tax_rules RENAME CONSTRAINT ck_taxability_rules_cited TO ck_product_tax_rules_cited;
--> statement-breakpoint
ALTER TABLE product_tax_rules RENAME CONSTRAINT ck_taxability_rules_conditional TO ck_product_tax_rules_conditional;
--> statement-breakpoint
ALTER TABLE product_tax_rules RENAME CONSTRAINT ck_taxability_rules_dates TO ck_product_tax_rules_dates;
--> statement-breakpoint
ALTER TABLE product_tax_rules RENAME CONSTRAINT ck_taxability_rules_follows TO ck_product_tax_rules_follows;
--> statement-breakpoint
ALTER TABLE product_tax_rules RENAME CONSTRAINT ck_taxability_rules_from_is TO ck_product_tax_rules_from_is;
--> statement-breakpoint
ALTER TABLE product_tax_rules RENAME CONSTRAINT ck_taxability_rules_rate_class TO ck_product_tax_rules_rate_class;
--> statement-breakpoint
ALTER TABLE product_tax_rules RENAME CONSTRAINT ck_taxability_rules_special_rate TO ck_product_tax_rules_special_rate;
--> statement-breakpoint
ALTER TABLE product_tax_rules RENAME CONSTRAINT ck_taxability_rules_treatment TO ck_product_tax_rules_treatment;
--> statement-breakpoint
ALTER TABLE product_tax_rules RENAME CONSTRAINT ex_taxability_rules_no_overlap TO ex_product_tax_rules_no_overlap;
--> statement-breakpoint
ALTER TABLE product_tax_rules RENAME CONSTRAINT taxability_rules_tax_code_starts_on_pk TO product_tax_rules_tax_code_starts_on_pk;
--> statement-breakpoint
ALTER INDEX idx_sales_tax_class_rates_code RENAME TO idx_tax_class_rates_code;
--> statement-breakpoint
ALTER INDEX idx_sales_tax_jurisdiction_rates_code RENAME TO idx_tax_rates_code;
--> statement-breakpoint
ALTER INDEX idx_sales_tax_street_ranges_street RENAME TO idx_tax_street_ranges_street;
--> statement-breakpoint
ALTER INDEX idx_sales_tax_street_ranges_zip RENAME TO idx_tax_street_ranges_zip;
--> statement-breakpoint
ALTER INDEX idx_sales_tax_zip_ranges_zip RENAME TO idx_tax_zip_ranges_zip;
--> statement-breakpoint
ALTER INDEX uq_sales_tax_class_rates RENAME TO uq_tax_class_rates;
--> statement-breakpoint
ALTER SEQUENCE sales_tax_jurisdiction_rates_id_seq RENAME TO tax_rates_id_seq;
--> statement-breakpoint
-- Reference outlines are never implicitly authorized for general sales tax.
-- Keep every original region ID, edition, geometry and publisher field.
ALTER TABLE geographic_boundaries RENAME TO geo_boundaries;
--> statement-breakpoint
ALTER TABLE geo_boundaries
  DROP CONSTRAINT geographic_boundaries_region_starts_on_pk,
  DROP CONSTRAINT boundary_editions,
  ADD COLUMN purpose text NOT NULL DEFAULT 'reference',
  ADD COLUMN area_id integer REFERENCES tax_jurisdiction_sets(id) ON DELETE CASCADE,
  ALTER COLUMN sha256 DROP NOT NULL,
  ALTER COLUMN attributes DROP NOT NULL,
  ALTER COLUMN starts_on SET DEFAULT DATE '0001-01-01';
--> statement-breakpoint
ALTER TABLE geo_boundaries
  ALTER COLUMN purpose SET DEFAULT 'rate',
  ADD CONSTRAINT geo_boundaries_state_kind_region_starts_on_pk PRIMARY KEY (state,kind,region,starts_on),
  ADD CONSTRAINT boundary_purpose CHECK (
    (purpose='reference' AND area_id IS NULL AND sha256 IS NOT NULL AND attributes IS NOT NULL)
    OR (purpose='rate' AND sha256 IS NULL AND attributes IS NULL)
  ),
  ADD CONSTRAINT boundary_editions EXCLUDE USING gist
    (region WITH =, daterange(starts_on,ends_on,'[]') WITH &&) WHERE (purpose='reference');
--> statement-breakpoint
CREATE UNIQUE INDEX reference_region_edition ON geo_boundaries(region,starts_on) WHERE purpose='reference';
--> statement-breakpoint
CREATE INDEX boundary_area ON geo_boundaries(area_id) WHERE area_id IS NOT NULL;
--> statement-breakpoint
LOCK TABLE sales_tax_shapes IN ACCESS EXCLUSIVE MODE;
--> statement-breakpoint
INSERT INTO geo_boundaries (purpose,state,kind,region,name,source,area_id,starts_on,ends_on,geom)
SELECT 'rate',state,kind,fips,name,file,area_id,starts_on,ends_on,geom FROM sales_tax_shapes;
--> statement-breakpoint
CREATE VIEW rate_boundaries AS
  SELECT state,kind,region AS fips,name,area_id,starts_on,ends_on,geom,source AS file
  FROM geo_boundaries WHERE purpose='rate' WITH CASCADED CHECK OPTION;
--> statement-breakpoint
-- Compare every copied value, including the exact geometry bytes, before retiring the old table.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM sales_tax_shapes a FULL JOIN rate_boundaries b USING (state,kind,fips,starts_on)
    WHERE a.state IS NULL OR b.state IS NULL OR
      (a.name,a.area_id,a.ends_on,a.file,ST_AsEWKB(a.geom)) IS DISTINCT FROM
      (b.name,b.area_id,b.ends_on,b.file,ST_AsEWKB(b.geom))
  ) THEN RAISE EXCEPTION 'Rate boundary migration mismatch';
  END IF;
END $$;
--> statement-breakpoint
DROP TABLE sales_tax_shapes;
--> statement-breakpoint
ANALYZE geo_boundaries;
