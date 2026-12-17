CREATE TABLE "geographic_boundaries" (
	"region" text NOT NULL,
	"state" text NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date DEFAULT '9999-12-31' NOT NULL,
	"source" text NOT NULL,
	"sha256" text NOT NULL,
	"attributes" jsonb NOT NULL,
	"geom" geometry(MultiPolygon, 4326) NOT NULL,
	CONSTRAINT "geographic_boundaries_region_starts_on_pk" PRIMARY KEY("region","starts_on"),
	CONSTRAINT "boundary_dates" CHECK ("geographic_boundaries"."starts_on" <= "geographic_boundaries"."ends_on"),
	CONSTRAINT "boundary_nonempty" CHECK (not st_isempty("geographic_boundaries"."geom"))
);
--> statement-breakpoint
ALTER TABLE "taxability_rules" ADD COLUMN "area_version" text;--> statement-breakpoint
CREATE INDEX "boundary_state_kind" ON "geographic_boundaries" USING btree ("state","kind");--> statement-breakpoint
CREATE INDEX "boundary_geometry" ON "geographic_boundaries" USING gist ("geom");
--> statement-breakpoint
ALTER TABLE geographic_boundaries ADD CONSTRAINT boundary_editions EXCLUDE USING gist
(region WITH =, daterange(starts_on,ends_on,'[]') WITH &&);
