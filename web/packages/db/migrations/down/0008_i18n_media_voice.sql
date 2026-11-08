-- 回退 0008：删除多语言、媒体、导入、语音 17 张表（策略、索引、外键、触发器随表删除），点位的 placed 列；项目语种 zh-Hans 改回 zh。
-- poi_texts 是从 pois.name / intro 拆出的副本，原列一直保留，回退不丢数据。
DROP TABLE IF EXISTS "tts_job_items";
--> statement-breakpoint
DROP TABLE IF EXISTS "tts_jobs";
--> statement-breakpoint
DROP TABLE IF EXISTS "tts_usage";
--> statement-breakpoint
DROP TABLE IF EXISTS "audio_assets";
--> statement-breakpoint
DROP TABLE IF EXISTS "speech_provider_configs";
--> statement-breakpoint
DROP TABLE IF EXISTS "tenant_secrets";
--> statement-breakpoint
DROP TABLE IF EXISTS "lexicon_entries";
--> statement-breakpoint
DROP TABLE IF EXISTS "glossary_terms";
--> statement-breakpoint
DROP TABLE IF EXISTS "import_templates";
--> statement-breakpoint
DROP TABLE IF EXISTS "import_rows";
--> statement-breakpoint
DROP TABLE IF EXISTS "import_batches";
--> statement-breakpoint
DROP TABLE IF EXISTS "poi_media";
--> statement-breakpoint
DROP TABLE IF EXISTS "media_assets";
--> statement-breakpoint
DROP TABLE IF EXISTS "poi_aliases";
--> statement-breakpoint
DROP TABLE IF EXISTS "poi_text_revisions";
--> statement-breakpoint
DROP TABLE IF EXISTS "poi_texts";
--> statement-breakpoint
DROP TABLE IF EXISTS "project_languages";
--> statement-breakpoint
ALTER TABLE "pois" DROP COLUMN IF EXISTS "placed";
--> statement-breakpoint
UPDATE "projects" SET "languages" = array_replace("languages", 'zh-Hans', 'zh') WHERE 'zh-Hans' = ANY("languages");
--> statement-breakpoint
ALTER TABLE "projects" ALTER COLUMN "languages" SET DEFAULT '{zh}'::text[];
