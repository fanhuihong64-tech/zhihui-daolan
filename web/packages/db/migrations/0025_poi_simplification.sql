ALTER TABLE "pois" DROP CONSTRAINT "pois_status_check";--> statement-breakpoint
ALTER TABLE "pois" ADD COLUMN "tags" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "pois" ADD COLUMN "type_unconfirmed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "pois" ADD COLUMN "closed_reason" jsonb;--> statement-breakpoint
ALTER TABLE "pois" ADD COLUMN "open_hours" jsonb;--> statement-breakpoint
ALTER TABLE "pois" ADD COLUMN "blocks" jsonb;--> statement-breakpoint
ALTER TABLE "pois" ADD CONSTRAINT "pois_status_check" CHECK ("pois"."status" in ('active', 'hidden', 'closed'));