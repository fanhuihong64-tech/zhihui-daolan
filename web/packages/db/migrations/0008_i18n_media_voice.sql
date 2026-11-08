CREATE TABLE "audio_assets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"poi_text_id" uuid NOT NULL,
	"lang" text NOT NULL,
	"origin" text DEFAULT 'tts' NOT NULL,
	"provider" text NOT NULL,
	"voice" text NOT NULL,
	"voice_locale" text NOT NULL,
	"rate" double precision DEFAULT 1 NOT NULL,
	"pitch" double precision DEFAULT 0 NOT NULL,
	"style" text,
	"lexicon_hash" text NOT NULL,
	"ssml_hash" text NOT NULL,
	"synth_hash" text NOT NULL,
	"format" text NOT NULL,
	"asset_id" uuid,
	"duration_ms" integer,
	"loudness_lufs" double precision,
	"true_peak_db" double precision,
	"peaks" jsonb,
	"status" text DEFAULT 'pending' NOT NULL,
	"is_current" boolean DEFAULT false NOT NULL,
	"locked" boolean DEFAULT false NOT NULL,
	"job_id" uuid,
	"error_key" text,
	CONSTRAINT "audio_assets_origin_check" CHECK ("audio_assets"."origin" in ('tts', 'human')),
	CONSTRAINT "audio_assets_format_check" CHECK ("audio_assets"."format" in ('opus', 'mp3')),
	CONSTRAINT "audio_assets_status_check" CHECK ("audio_assets"."status" in ('pending', 'generating', 'ready', 'failed', 'stale')),
	CONSTRAINT "audio_assets_synth_check" CHECK ("audio_assets"."synth_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "glossary_terms" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"term" text NOT NULL,
	"source_lang" text NOT NULL,
	"target_lang" text,
	"mode" text NOT NULL,
	"translation" text,
	"case_sensitive" boolean DEFAULT false NOT NULL,
	"note" text,
	CONSTRAINT "glossary_terms_mode_check" CHECK ("glossary_terms"."mode" in ('keep', 'fixed', 'forbid')),
	CONSTRAINT "glossary_terms_fixed_check" CHECK ("glossary_terms"."mode" <> 'fixed' or ("glossary_terms"."translation" is not null and "glossary_terms"."target_lang" is not null))
);
--> statement-breakpoint
CREATE TABLE "import_batches" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"file_asset_id" uuid,
	"file_name" text NOT NULL,
	"encoding" text,
	"layout" text,
	"mapping" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"stats" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'parsing' NOT NULL,
	"error" text,
	"space_id" uuid,
	"created_by" uuid,
	"applied_at" timestamp with time zone,
	"applied_by" uuid,
	"undone_at" timestamp with time zone,
	CONSTRAINT "import_batches_status_check" CHECK ("import_batches"."status" in ('parsing', 'ready', 'applied', 'undone', 'failed')),
	CONSTRAINT "import_batches_layout_check" CHECK ("import_batches"."layout" is null or "import_batches"."layout" in ('wide', 'long', 'sheets'))
);
--> statement-breakpoint
CREATE TABLE "import_rows" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"sheet" text NOT NULL,
	"row_no" integer NOT NULL,
	"raw" jsonb NOT NULL,
	"lang" text,
	"lang_confidence" double precision,
	"lang_decided_by" text DEFAULT 'auto' NOT NULL,
	"match_poi_id" uuid,
	"match_method" text,
	"match_score" double precision,
	"candidates" jsonb,
	"diff" text,
	"resolution" text,
	"applied_poi_id" uuid,
	"applied_text_id" uuid,
	CONSTRAINT "import_rows_match_check" CHECK ("import_rows"."match_method" is null or "import_rows"."match_method" in ('code', 'import_key', 'name', 'alias', 'fuzzy', 'new', 'user')),
	CONSTRAINT "import_rows_diff_check" CHECK ("import_rows"."diff" is null or "import_rows"."diff" in ('new', 'update', 'unchanged', 'conflict', 'unmatched')),
	CONSTRAINT "import_rows_resolution_check" CHECK ("import_rows"."resolution" is null or "import_rows"."resolution" in ('apply', 'skip', 'create', 'overwrite', 'keep'))
);
--> statement-breakpoint
CREATE TABLE "import_templates" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"signature" text NOT NULL,
	"mapping" jsonb NOT NULL,
	"used_count" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lexicon_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"lang" text NOT NULL,
	"grapheme" text NOT NULL,
	"kind" text DEFAULT 'alias' NOT NULL,
	"value" text NOT NULL,
	"alphabet" text,
	"note" text,
	CONSTRAINT "lexicon_entries_kind_check" CHECK ("lexicon_entries"."kind" in ('alias', 'phoneme'))
);
--> statement-breakpoint
CREATE TABLE "media_assets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"asset_id" uuid NOT NULL,
	"sha256" text NOT NULL,
	"title" text NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"width" integer,
	"height" integer,
	"duration_ms" integer,
	"video_codec" text,
	"audio_codec" text,
	"poster_asset_id" uuid,
	"variants" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"needs_hevc" boolean DEFAULT false NOT NULL,
	"ref_count" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	CONSTRAINT "media_assets_kind_check" CHECK ("media_assets"."kind" in ('image', 'video', 'audio')),
	CONSTRAINT "media_assets_sha_check" CHECK ("media_assets"."sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "poi_aliases" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"poi_id" uuid NOT NULL,
	"lang" text,
	"alias" text NOT NULL,
	"alias_norm" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "poi_media" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"poi_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"role" text DEFAULT 'gallery' NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "poi_media_role_check" CHECK ("poi_media"."role" in ('cover', 'gallery', 'video'))
);
--> statement-breakpoint
CREATE TABLE "poi_text_revisions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"poi_text_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"import_batch_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "poi_texts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"poi_id" uuid NOT NULL,
	"lang" text NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"script" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"source_ref" text,
	"detected_lang" text,
	"detect_confidence" double precision,
	"content_hash" text NOT NULL,
	"script_hash" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "poi_texts_status_check" CHECK ("poi_texts"."status" in ('draft', 'machine', 'review', 'approved', 'locked')),
	CONSTRAINT "poi_texts_source_check" CHECK ("poi_texts"."source" in ('manual', 'import', 'mt', 'rewrite', 'migrated')),
	CONSTRAINT "poi_texts_content_hash_check" CHECK ("poi_texts"."content_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "poi_texts_script_hash_check" CHECK ("poi_texts"."script_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "project_languages" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"lang" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"fallback_lang" text,
	"display_name" text NOT NULL,
	"voice_provider" text,
	"voice" text,
	"voice_locale" text,
	"rate" double precision DEFAULT 1 NOT NULL,
	"pitch" double precision DEFAULT 0 NOT NULL,
	"style" text,
	"formats" text[] DEFAULT '{opus,mp3}'::text[] NOT NULL,
	"loudness_target" double precision DEFAULT -16 NOT NULL,
	CONSTRAINT "project_languages_rate_check" CHECK ("project_languages"."rate" between 0.5 and 2),
	CONSTRAINT "project_languages_fallback_check" CHECK ("project_languages"."fallback_lang" is null or "project_languages"."fallback_lang" <> "project_languages"."lang")
);
--> statement-breakpoint
CREATE TABLE "speech_provider_configs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"cloud" text DEFAULT 'global' NOT NULL,
	"region" text,
	"endpoint" text,
	"secret_id" uuid,
	"enabled" boolean DEFAULT true NOT NULL,
	"monthly_free_chars" integer DEFAULT 500000 NOT NULL,
	"alert_ratio" double precision DEFAULT 0.8 NOT NULL,
	"rate_limit" jsonb DEFAULT '{"rps": 5, "concurrency": 2}'::jsonb NOT NULL,
	"circuit" jsonb DEFAULT '{"failures": 0, "openUntil": null}'::jsonb NOT NULL,
	CONSTRAINT "speech_provider_configs_kind_check" CHECK ("speech_provider_configs"."kind" in ('azure-speech', 'edge-readaloud', 'mt')),
	CONSTRAINT "speech_provider_configs_cloud_check" CHECK ("speech_provider_configs"."cloud" in ('global', 'china')),
	CONSTRAINT "speech_provider_configs_alert_check" CHECK ("speech_provider_configs"."alert_ratio" > 0 and "speech_provider_configs"."alert_ratio" <= 1)
);
--> statement-breakpoint
CREATE TABLE "tenant_secrets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"ciphertext" text NOT NULL,
	"last4" text NOT NULL,
	"created_by" uuid,
	"rotated_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "tts_job_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"poi_text_id" uuid NOT NULL,
	"format" text NOT NULL,
	"synth_hash" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error_key" text,
	"audio_asset_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tts_job_items_status_check" CHECK ("tts_job_items"."status" in ('queued', 'running', 'done', 'skipped', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "tts_jobs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"scope" jsonb NOT NULL,
	"requested_by" uuid,
	"provider" text NOT NULL,
	"total" integer DEFAULT 0 NOT NULL,
	"done" integer DEFAULT 0 NOT NULL,
	"skipped" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"chars_estimated" integer DEFAULT 0 NOT NULL,
	"chars_billed" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "tts_jobs_status_check" CHECK ("tts_jobs"."status" in ('queued', 'running', 'paused_quota', 'done', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "tts_usage" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"period" text NOT NULL,
	"provider" text NOT NULL,
	"chars" integer DEFAULT 0 NOT NULL,
	"requests" integer DEFAULT 0 NOT NULL,
	"audio_seconds" integer DEFAULT 0 NOT NULL,
	"alerted_at" timestamp with time zone,
	CONSTRAINT "tts_usage_period_check" CHECK ("tts_usage"."period" ~ '^[0-9]{4}-[0-9]{2}$')
);
--> statement-breakpoint
ALTER TABLE "projects" ALTER COLUMN "languages" SET DEFAULT '{zh-Hans}'::text[];--> statement-breakpoint
ALTER TABLE "pois" ADD COLUMN "placed" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "audio_assets" ADD CONSTRAINT "audio_assets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audio_assets" ADD CONSTRAINT "audio_assets_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audio_assets" ADD CONSTRAINT "audio_assets_poi_text_id_poi_texts_id_fk" FOREIGN KEY ("poi_text_id") REFERENCES "public"."poi_texts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audio_assets" ADD CONSTRAINT "audio_assets_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "glossary_terms" ADD CONSTRAINT "glossary_terms_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "glossary_terms" ADD CONSTRAINT "glossary_terms_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_file_asset_id_assets_id_fk" FOREIGN KEY ("file_asset_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_rows" ADD CONSTRAINT "import_rows_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_rows" ADD CONSTRAINT "import_rows_batch_id_import_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."import_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_templates" ADD CONSTRAINT "import_templates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_templates" ADD CONSTRAINT "import_templates_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lexicon_entries" ADD CONSTRAINT "lexicon_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lexicon_entries" ADD CONSTRAINT "lexicon_entries_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_poster_asset_id_assets_id_fk" FOREIGN KEY ("poster_asset_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "poi_aliases" ADD CONSTRAINT "poi_aliases_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "poi_aliases" ADD CONSTRAINT "poi_aliases_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "poi_aliases" ADD CONSTRAINT "poi_aliases_poi_id_pois_id_fk" FOREIGN KEY ("poi_id") REFERENCES "public"."pois"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "poi_media" ADD CONSTRAINT "poi_media_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "poi_media" ADD CONSTRAINT "poi_media_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "poi_media" ADD CONSTRAINT "poi_media_poi_id_pois_id_fk" FOREIGN KEY ("poi_id") REFERENCES "public"."pois"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "poi_media" ADD CONSTRAINT "poi_media_media_id_media_assets_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media_assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "poi_text_revisions" ADD CONSTRAINT "poi_text_revisions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "poi_text_revisions" ADD CONSTRAINT "poi_text_revisions_poi_text_id_poi_texts_id_fk" FOREIGN KEY ("poi_text_id") REFERENCES "public"."poi_texts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "poi_texts" ADD CONSTRAINT "poi_texts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "poi_texts" ADD CONSTRAINT "poi_texts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "poi_texts" ADD CONSTRAINT "poi_texts_poi_id_pois_id_fk" FOREIGN KEY ("poi_id") REFERENCES "public"."pois"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_languages" ADD CONSTRAINT "project_languages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_languages" ADD CONSTRAINT "project_languages_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "speech_provider_configs" ADD CONSTRAINT "speech_provider_configs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "speech_provider_configs" ADD CONSTRAINT "speech_provider_configs_secret_id_tenant_secrets_id_fk" FOREIGN KEY ("secret_id") REFERENCES "public"."tenant_secrets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_secrets" ADD CONSTRAINT "tenant_secrets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tts_job_items" ADD CONSTRAINT "tts_job_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tts_job_items" ADD CONSTRAINT "tts_job_items_job_id_tts_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."tts_jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tts_job_items" ADD CONSTRAINT "tts_job_items_poi_text_id_poi_texts_id_fk" FOREIGN KEY ("poi_text_id") REFERENCES "public"."poi_texts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tts_jobs" ADD CONSTRAINT "tts_jobs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tts_jobs" ADD CONSTRAINT "tts_jobs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tts_usage" ADD CONSTRAINT "tts_usage_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "audio_assets_synth_key" ON "audio_assets" USING btree ("tenant_id","poi_text_id","synth_hash","format");--> statement-breakpoint
CREATE UNIQUE INDEX "audio_assets_current_key" ON "audio_assets" USING btree ("poi_text_id","format") WHERE "audio_assets"."is_current";--> statement-breakpoint
CREATE INDEX "audio_assets_project_idx" ON "audio_assets" USING btree ("tenant_id","project_id","lang");--> statement-breakpoint
CREATE INDEX "audio_assets_synth_idx" ON "audio_assets" USING btree ("tenant_id","synth_hash","format");--> statement-breakpoint
CREATE INDEX "glossary_terms_project_idx" ON "glossary_terms" USING btree ("tenant_id","project_id");--> statement-breakpoint
CREATE INDEX "import_batches_project_idx" ON "import_batches" USING btree ("tenant_id","project_id","id");--> statement-breakpoint
CREATE INDEX "import_rows_batch_idx" ON "import_rows" USING btree ("batch_id","row_no");--> statement-breakpoint
CREATE UNIQUE INDEX "import_templates_sig_key" ON "import_templates" USING btree ("project_id","signature");--> statement-breakpoint
CREATE UNIQUE INDEX "lexicon_entries_key" ON "lexicon_entries" USING btree ("project_id","lang","grapheme") WHERE "lexicon_entries"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "media_assets_project_sha_key" ON "media_assets" USING btree ("project_id","sha256") WHERE "media_assets"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "media_assets_project_idx" ON "media_assets" USING btree ("tenant_id","project_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "poi_aliases_norm_key" ON "poi_aliases" USING btree ("project_id","alias_norm") WHERE "poi_aliases"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "poi_aliases_poi_idx" ON "poi_aliases" USING btree ("poi_id");--> statement-breakpoint
CREATE UNIQUE INDEX "poi_media_key" ON "poi_media" USING btree ("poi_id","media_id");--> statement-breakpoint
CREATE INDEX "poi_media_media_idx" ON "poi_media" USING btree ("media_id");--> statement-breakpoint
CREATE INDEX "poi_text_revisions_text_idx" ON "poi_text_revisions" USING btree ("poi_text_id","revision");--> statement-breakpoint
CREATE UNIQUE INDEX "poi_texts_poi_lang_key" ON "poi_texts" USING btree ("poi_id","lang") WHERE "poi_texts"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "poi_texts_project_idx" ON "poi_texts" USING btree ("tenant_id","project_id","lang");--> statement-breakpoint
CREATE UNIQUE INDEX "project_languages_lang_key" ON "project_languages" USING btree ("project_id","lang");--> statement-breakpoint
CREATE UNIQUE INDEX "project_languages_default_key" ON "project_languages" USING btree ("project_id") WHERE "project_languages"."is_default";--> statement-breakpoint
CREATE INDEX "project_languages_tenant_idx" ON "project_languages" USING btree ("tenant_id","project_id","sort");--> statement-breakpoint
CREATE UNIQUE INDEX "speech_provider_configs_kind_key" ON "speech_provider_configs" USING btree ("tenant_id","kind") WHERE "speech_provider_configs"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "tenant_secrets_tenant_idx" ON "tenant_secrets" USING btree ("tenant_id","kind");--> statement-breakpoint
CREATE INDEX "tts_job_items_job_idx" ON "tts_job_items" USING btree ("job_id","status");--> statement-breakpoint
CREATE INDEX "tts_jobs_project_idx" ON "tts_jobs" USING btree ("tenant_id","project_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "tts_usage_key" ON "tts_usage" USING btree ("tenant_id","period","provider");

-- ===== 以下为手写部分：触发器、行级安全（RLS）、授权、存量数据迁移。drizzle-kit 不生成，修改 schema 后需人工同步 =====
CREATE TRIGGER project_languages_set_updated_at BEFORE UPDATE ON "project_languages" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER poi_texts_set_updated_at BEFORE UPDATE ON "poi_texts" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER poi_aliases_set_updated_at BEFORE UPDATE ON "poi_aliases" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER media_assets_set_updated_at BEFORE UPDATE ON "media_assets" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER import_batches_set_updated_at BEFORE UPDATE ON "import_batches" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER import_templates_set_updated_at BEFORE UPDATE ON "import_templates" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER glossary_terms_set_updated_at BEFORE UPDATE ON "glossary_terms" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER lexicon_entries_set_updated_at BEFORE UPDATE ON "lexicon_entries" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER tenant_secrets_set_updated_at BEFORE UPDATE ON "tenant_secrets" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER speech_provider_configs_set_updated_at BEFORE UPDATE ON "speech_provider_configs" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER audio_assets_set_updated_at BEFORE UPDATE ON "audio_assets" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER tts_jobs_set_updated_at BEFORE UPDATE ON "tts_jobs" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
ALTER TABLE "project_languages" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "project_languages" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "project_languages"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "poi_texts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "poi_texts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "poi_texts"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "poi_text_revisions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "poi_text_revisions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "poi_text_revisions"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "poi_aliases" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "poi_aliases" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "poi_aliases"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "media_assets" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "media_assets" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "media_assets"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "poi_media" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "poi_media" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "poi_media"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "import_batches" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "import_batches" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "import_batches"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "import_rows" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "import_rows" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "import_rows"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "import_templates" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "import_templates" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "import_templates"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "glossary_terms" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "glossary_terms" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "glossary_terms"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "lexicon_entries" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "lexicon_entries" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "lexicon_entries"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "tenant_secrets" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenant_secrets" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "tenant_secrets"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "speech_provider_configs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "speech_provider_configs" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "speech_provider_configs"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "audio_assets" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "audio_assets" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "audio_assets"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "tts_jobs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tts_jobs" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "tts_jobs"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "tts_job_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tts_job_items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "tts_job_items"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "tts_usage" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tts_usage" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "tts_usage"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "project_languages", "poi_texts", "poi_text_revisions", "poi_aliases", "media_assets", "poi_media", "import_batches", "import_rows", "import_templates", "glossary_terms", "lexicon_entries", "tenant_secrets", "speech_provider_configs", "audio_assets", "tts_jobs", "tts_job_items", "tts_usage" TO zhijing_app;
--> statement-breakpoint
-- 存量数据（多语言与语音 §2.1、§2.2）：项目语种 zh → zh-Hans；每个项目生成语言设置；点位名称 / 介绍拆进 poi_texts（source = migrated）。
-- pois.name / pois.intro 原样保留（作为派生缓存），所以回退不丢数据。
UPDATE "projects" SET "languages" = array_replace("languages", 'zh', 'zh-Hans') WHERE 'zh' = ANY("languages");
--> statement-breakpoint
INSERT INTO "project_languages" ("tenant_id", "project_id", "lang", "enabled", "is_default", "sort", "display_name", "voice_locale")
SELECT p.tenant_id, p.id, l.lang, true, l.ord = 1, (l.ord - 1)::int,
  CASE l.lang WHEN 'zh-Hans' THEN '简体中文' WHEN 'zh-Hant' THEN '繁體中文' WHEN 'en' THEN 'English' WHEN 'ja' THEN '日本語' WHEN 'ko' THEN '한국어' ELSE l.lang END,
  CASE l.lang WHEN 'zh-Hans' THEN 'zh-CN' WHEN 'zh-Hant' THEN 'zh-TW' WHEN 'en' THEN 'en-US' WHEN 'ja' THEN 'ja-JP' WHEN 'ko' THEN 'ko-KR' ELSE NULL END
FROM "projects" p, unnest(p."languages") WITH ORDINALITY AS l(lang, ord)
WHERE p."deleted_at" IS NULL;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pg_temp.zj_norm(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT btrim(regexp_replace(regexp_replace(normalize(coalesce(t, ''), NFC), E'\r\n?', E'\n', 'g'), E'\n{3,}', E'\n\n', 'g'))
$$;
--> statement-breakpoint
INSERT INTO "poi_texts" ("tenant_id", "project_id", "poi_id", "lang", "title", "summary", "status", "source", "content_hash", "script_hash")
SELECT p.tenant_id, p.project_id, p.id, CASE n.key WHEN 'zh' THEN 'zh-Hans' ELSE n.key END,
  pg_temp.zj_norm(n.value), pg_temp.zj_norm(p.intro ->> n.key), 'approved', 'migrated',
  encode(sha256(convert_to(pg_temp.zj_norm(n.value) || chr(31) || pg_temp.zj_norm(p.intro ->> n.key) || chr(31) || chr(31), 'UTF8')), 'hex'),
  encode(sha256(convert_to('', 'UTF8')), 'hex')
FROM "pois" p, jsonb_each_text(p."name") AS n
WHERE p."deleted_at" IS NULL AND n.value IS NOT NULL AND n.value <> '';
--> statement-breakpoint
DROP FUNCTION pg_temp.zj_norm(text);
