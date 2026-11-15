-- 回退 0041：去掉缩略图派生状态列与索引（存量 AVIF 记录留在 variants 里，不影响读取）。
DROP INDEX IF EXISTS "media_assets_derive_pending_idx";
--> statement-breakpoint
ALTER TABLE "media_assets" DROP CONSTRAINT IF EXISTS "media_assets_derive_check";
--> statement-breakpoint
ALTER TABLE "media_assets" DROP COLUMN "derive_error";
--> statement-breakpoint
ALTER TABLE "media_assets" DROP COLUMN "derive_status";
