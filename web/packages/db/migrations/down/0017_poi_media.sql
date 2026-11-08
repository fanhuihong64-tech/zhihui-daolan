-- 回退 0017：删播放设置表（策略、索引、外键、触发器随表删除），再撤 poi_media 与 media_assets 新增的列和约束。
-- 转码出的 MP4 文件本体在对象存储、元数据在 assets（按哈希去重、可能被别处引用），回退不删它们。
-- poi_media.sort 的重新编号不回退：旧代码按 角色 → sort 排序，编号只改相对次序，结果一致。
DROP TABLE IF EXISTS "poi_playback";
--> statement-breakpoint
ALTER TABLE "poi_media" DROP CONSTRAINT IF EXISTS "poi_media_video_end_check";
--> statement-breakpoint
ALTER TABLE "poi_media" DROP CONSTRAINT IF EXISTS "poi_media_dwell_check";
--> statement-breakpoint
ALTER TABLE "poi_media" DROP COLUMN IF EXISTS "muted";
--> statement-breakpoint
ALTER TABLE "poi_media" DROP COLUMN IF EXISTS "video_end";
--> statement-breakpoint
ALTER TABLE "poi_media" DROP COLUMN IF EXISTS "dwell_ms";
--> statement-breakpoint
ALTER TABLE "poi_media" DROP COLUMN IF EXISTS "caption";
--> statement-breakpoint
ALTER TABLE "media_assets" DROP CONSTRAINT IF EXISTS "media_assets_transcode_check";
--> statement-breakpoint
ALTER TABLE "media_assets" DROP CONSTRAINT IF EXISTS "media_assets_playback_asset_id_assets_id_fk";
--> statement-breakpoint
ALTER TABLE "media_assets" DROP COLUMN IF EXISTS "playback_asset_id";
--> statement-breakpoint
ALTER TABLE "media_assets" DROP COLUMN IF EXISTS "transcode_error";
--> statement-breakpoint
ALTER TABLE "media_assets" DROP COLUMN IF EXISTS "transcode_progress";
--> statement-breakpoint
ALTER TABLE "media_assets" DROP COLUMN IF EXISTS "transcode_status";
