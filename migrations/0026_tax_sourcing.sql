ALTER TABLE "tax_definitions" ADD COLUMN "sourcing" text;--> statement-breakpoint
-- Every separate tax is owed at its seller's location until taxes.json says otherwise (the next taxability ingest).
UPDATE "tax_definitions" SET "sourcing" = 'seller' WHERE "kind" = 'additional';--> statement-breakpoint
ALTER TABLE "tax_definitions" ADD CONSTRAINT "ck_tax_definitions_sourcing" CHECK (("tax_definitions"."kind" = 'additional') = ("tax_definitions"."sourcing" is not null)
      and ("tax_definitions"."sourcing" is null or "tax_definitions"."sourcing" in ('seller','destination')));
