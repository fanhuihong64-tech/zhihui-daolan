UPDATE "pois" SET "status" = 'hidden' WHERE "status" = 'closed';--> statement-breakpoint
ALTER TABLE "pois" DROP CONSTRAINT "pois_status_check";--> statement-breakpoint
ALTER TABLE "pois" DROP COLUMN "blocks";--> statement-breakpoint
ALTER TABLE "pois" DROP COLUMN "open_hours";--> statement-breakpoint
ALTER TABLE "pois" DROP COLUMN "closed_reason";--> statement-breakpoint
ALTER TABLE "pois" DROP COLUMN "type_unconfirmed";--> statement-breakpoint
ALTER TABLE "pois" DROP COLUMN "tags";--> statement-breakpoint
ALTER TABLE "pois" ADD CONSTRAINT "pois_status_check" CHECK ("pois"."status" in ('active', 'hidden'));
