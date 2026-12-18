CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text NOT NULL,
	"name" text NOT NULL,
	"finish" text NOT NULL,
	"cost" numeric(14, 2) NOT NULL,
	"unit" text DEFAULT 'm2' NOT NULL,
	"supplier" text DEFAULT '' NOT NULL,
	"maker" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "framework" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "acumatica_quote" text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "products_source_name_idx" ON "products" USING btree ("source","name");