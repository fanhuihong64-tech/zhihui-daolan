-- 回退 0006：删除底图版本表与空间、点位、点位类型的新增列（策略、索引、外键、触发器随表 / 列删除）。
ALTER TABLE "spaces" DROP CONSTRAINT IF EXISTS "spaces_basemap_version_id_basemap_versions_id_fk";
--> statement-breakpoint
ALTER TABLE "spaces" DROP COLUMN IF EXISTS "basemap_version_id", DROP COLUMN IF EXISTS "georef";
--> statement-breakpoint
DROP TABLE IF EXISTS "basemap_versions";
--> statement-breakpoint
DROP INDEX IF EXISTS "pois_space_code_key";
--> statement-breakpoint
ALTER TABLE "pois" DROP CONSTRAINT IF EXISTS "pois_display_level_check";
--> statement-breakpoint
ALTER TABLE "pois" DROP CONSTRAINT IF EXISTS "pois_status_check";
--> statement-breakpoint
ALTER TABLE "pois" DROP CONSTRAINT IF EXISTS "pois_icon_key_check";
--> statement-breakpoint
ALTER TABLE "pois"
  DROP COLUMN IF EXISTS "code",
  DROP COLUMN IF EXISTS "aliases",
  DROP COLUMN IF EXISTS "icon_key",
  DROP COLUMN IF EXISTS "display_level",
  DROP COLUMN IF EXISTS "status";
--> statement-breakpoint
ALTER TABLE "poi_types" DROP COLUMN IF EXISTS "icon_key";
