-- 回退 0014：先撤语音翻译提供方配置（speech-translate 行与它的密钥、两列、约束恢复原样），
-- 再删除常用短语库三张表（策略、索引、外键、触发器随表删除）。依赖顺序：文字 → 短语 → 分类。
-- 短语音频文件本体在对象存储、元数据在 assets（按哈希去重、可能被别处引用），回退不删它们。
DELETE FROM "tenant_secrets" WHERE "id" IN (
  SELECT "secret_id" FROM "speech_provider_configs" WHERE "kind" = 'speech-translate' AND "secret_id" IS NOT NULL
);
--> statement-breakpoint
DELETE FROM "speech_provider_configs" WHERE "kind" = 'speech-translate';
--> statement-breakpoint
ALTER TABLE "speech_provider_configs" DROP CONSTRAINT IF EXISTS "speech_provider_configs_provider_check";
--> statement-breakpoint
ALTER TABLE "speech_provider_configs" DROP CONSTRAINT IF EXISTS "speech_provider_configs_kind_check";
--> statement-breakpoint
ALTER TABLE "speech_provider_configs" ADD CONSTRAINT "speech_provider_configs_kind_check" CHECK ("speech_provider_configs"."kind" in ('azure-speech', 'edge-readaloud', 'mt'));
--> statement-breakpoint
ALTER TABLE "speech_provider_configs" DROP COLUMN IF EXISTS "options";
--> statement-breakpoint
ALTER TABLE "speech_provider_configs" DROP COLUMN IF EXISTS "provider";
--> statement-breakpoint
DROP TABLE IF EXISTS "phrase_texts";
--> statement-breakpoint
DROP TABLE IF EXISTS "phrases";
--> statement-breakpoint
DROP TABLE IF EXISTS "phrase_categories";
