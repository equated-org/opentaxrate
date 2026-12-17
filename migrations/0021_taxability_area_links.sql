CREATE TABLE "taxability_area_links" (
	"version" text NOT NULL,
	"state" text NOT NULL,
	"area" text NOT NULL,
	"tax" text NOT NULL,
	"kind" text NOT NULL,
	"fips" text NOT NULL,
	CONSTRAINT "taxability_area_links_version_state_tax_kind_fips_pk" PRIMARY KEY("version","state","tax","kind","fips"),
	CONSTRAINT "taxability_area_links_scope" CHECK ("taxability_area_links"."state" ~ '^[A-Z]{2}$' AND "taxability_area_links"."tax" LIKE "taxability_area_links"."state" || ':additional:%'),
	CONSTRAINT "taxability_area_links_kind" CHECK ("taxability_area_links"."kind" in ('place','county','district','cousub'))
);
