-- 回退 0042：先删依赖 publishes 的函数，再删表，最后去掉 poi_media 的水位用 updated_at。
DROP FUNCTION IF EXISTS app_platform_publish_pending();
--> statement-breakpoint
DROP FUNCTION IF EXISTS app_project_module_marks(uuid);
--> statement-breakpoint
DROP TABLE IF EXISTS "publishes";
--> statement-breakpoint
DROP TRIGGER IF EXISTS poi_media_set_updated_at ON "poi_media";
--> statement-breakpoint
ALTER TABLE "poi_media" DROP COLUMN IF EXISTS "updated_at";
