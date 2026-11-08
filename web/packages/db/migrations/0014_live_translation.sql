CREATE TABLE "phrase_categories" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"key" text NOT NULL,
	"names" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"preset_key" text,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "phrase_categories_key_check" CHECK ("key" ~ '^[a-z][a-z0-9_]{0,31}$')
);
--> statement-breakpoint
CREATE TABLE "phrase_texts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"phrase_id" uuid NOT NULL,
	"lang" text NOT NULL,
	"text" text NOT NULL,
	"text_hash" text NOT NULL,
	"audio_status" text DEFAULT 'none' NOT NULL,
	"synth_hash" text,
	"provider" text,
	"voice" text,
	"opus_asset_id" uuid,
	"mp3_asset_id" uuid,
	"duration_ms" integer,
	"loudness_lufs" real,
	"error_key" text,
	"audio_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "phrase_texts_text_check" CHECK (char_length("phrase_texts"."text") between 1 and 500),
	CONSTRAINT "phrase_texts_hash_check" CHECK ("text_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "phrase_texts_audio_status_check" CHECK ("phrase_texts"."audio_status" in ('none', 'pending', 'ready', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "phrases" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"intent" text NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"preset_key" text,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "phrases_intent_check" CHECK ("intent" ~ '^[a-z][a-z0-9_]{0,31}$')
);
--> statement-breakpoint
ALTER TABLE "phrase_categories" ADD CONSTRAINT "phrase_categories_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phrase_categories" ADD CONSTRAINT "phrase_categories_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phrase_texts" ADD CONSTRAINT "phrase_texts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phrase_texts" ADD CONSTRAINT "phrase_texts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phrase_texts" ADD CONSTRAINT "phrase_texts_phrase_id_phrases_id_fk" FOREIGN KEY ("phrase_id") REFERENCES "public"."phrases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phrase_texts" ADD CONSTRAINT "phrase_texts_opus_asset_id_assets_id_fk" FOREIGN KEY ("opus_asset_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phrase_texts" ADD CONSTRAINT "phrase_texts_mp3_asset_id_assets_id_fk" FOREIGN KEY ("mp3_asset_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phrases" ADD CONSTRAINT "phrases_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phrases" ADD CONSTRAINT "phrases_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phrases" ADD CONSTRAINT "phrases_category_id_phrase_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."phrase_categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "phrase_categories_key" ON "phrase_categories" USING btree ("project_id","key") WHERE "phrase_categories"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "phrase_categories_project_idx" ON "phrase_categories" USING btree ("tenant_id","project_id","sort");--> statement-breakpoint
CREATE UNIQUE INDEX "phrase_texts_lang_key" ON "phrase_texts" USING btree ("phrase_id","lang") WHERE "phrase_texts"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "phrase_texts_project_idx" ON "phrase_texts" USING btree ("tenant_id","project_id","lang");--> statement-breakpoint
CREATE INDEX "phrase_texts_synth_idx" ON "phrase_texts" USING btree ("tenant_id","synth_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "phrases_intent_key" ON "phrases" USING btree ("project_id","intent") WHERE "phrases"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "phrases_category_idx" ON "phrases" USING btree ("tenant_id","category_id","sort");--> statement-breakpoint
-- ===== 以下为手写部分：触发器、行级安全（RLS）、授权。drizzle-kit 不生成，修改 schema 后需人工同步 =====
-- 迁移编号说明：0012 / 0013 由同期的 feat/m3-customize、feat/device-hardening 占用（docs/协作约定.md 在途表），
-- 本分支（feat/voice-translate，实时语音翻译第一期）固定为 0014；journal 的 idx 也取 14，合并后按 idx 排序不冲突。
-- 本迁移目前只有常用短语库三张表；第一期后续的会话元数据等合入 dev 前追加在本文件（合入 dev 之后只能新写迁移）。
CREATE TRIGGER phrase_categories_set_updated_at BEFORE UPDATE ON "phrase_categories" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER phrases_set_updated_at BEFORE UPDATE ON "phrases" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER phrase_texts_set_updated_at BEFORE UPDATE ON "phrase_texts" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
ALTER TABLE "phrase_categories" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "phrase_categories" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "phrase_categories"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "phrases" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "phrases" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "phrases"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "phrase_texts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "phrase_texts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "phrase_texts"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
-- 应用账号：增删改查（删除走软删除，硬删除只随项目级联）；不给 TRUNCATE
GRANT SELECT, INSERT, UPDATE, DELETE ON "phrase_categories", "phrases", "phrase_texts" TO zhijing_app;
--> statement-breakpoint
-- 语音翻译提供方配置（第 2 步 提供方抽象，§6.3）：沿用 speech_provider_configs，新增种类 speech-translate；
-- provider = 选用的实现（api 里登记的提供方 id），options = 提供方声明的非密设置；密钥照旧只进 tenant_secrets（密文）
ALTER TABLE "speech_provider_configs" DROP CONSTRAINT "speech_provider_configs_kind_check";--> statement-breakpoint
ALTER TABLE "speech_provider_configs" ADD COLUMN "provider" text;--> statement-breakpoint
ALTER TABLE "speech_provider_configs" ADD COLUMN "options" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "speech_provider_configs" ADD CONSTRAINT "speech_provider_configs_provider_check" CHECK ("speech_provider_configs"."kind" <> 'speech-translate' or "speech_provider_configs"."provider" ~ '^[a-z][a-z0-9-]{1,39}$');--> statement-breakpoint
ALTER TABLE "speech_provider_configs" ADD CONSTRAINT "speech_provider_configs_kind_check" CHECK ("speech_provider_configs"."kind" in ('azure-speech', 'edge-readaloud', 'mt', 'speech-translate'));
