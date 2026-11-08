CREATE TABLE "poi_playback" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"poi_id" uuid NOT NULL,
	"advance" text DEFAULT 'auto' NOT NULL,
	"image_ms" integer DEFAULT 6000 NOT NULL,
	"narration" text DEFAULT 'pause_narration' NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "poi_playback_advance_check" CHECK ("poi_playback"."advance" in ('auto', 'manual')),
	CONSTRAINT "poi_playback_image_ms_check" CHECK ("poi_playback"."image_ms" between 1000 and 120000),
	CONSTRAINT "poi_playback_narration_check" CHECK ("poi_playback"."narration" in ('pause_narration', 'mute_video'))
);
--> statement-breakpoint
ALTER TABLE "media_assets" ADD COLUMN "transcode_status" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "media_assets" ADD COLUMN "transcode_progress" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "media_assets" ADD COLUMN "transcode_error" text;--> statement-breakpoint
ALTER TABLE "media_assets" ADD COLUMN "playback_asset_id" uuid;--> statement-breakpoint
ALTER TABLE "poi_media" ADD COLUMN "caption" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "poi_media" ADD COLUMN "dwell_ms" integer;--> statement-breakpoint
ALTER TABLE "poi_media" ADD COLUMN "video_end" text DEFAULT 'next' NOT NULL;--> statement-breakpoint
ALTER TABLE "poi_media" ADD COLUMN "muted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "poi_playback" ADD CONSTRAINT "poi_playback_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "poi_playback" ADD CONSTRAINT "poi_playback_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "poi_playback" ADD CONSTRAINT "poi_playback_poi_id_pois_id_fk" FOREIGN KEY ("poi_id") REFERENCES "public"."pois"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "poi_playback_poi_key" ON "poi_playback" USING btree ("poi_id");--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_playback_asset_id_assets_id_fk" FOREIGN KEY ("playback_asset_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_transcode_check" CHECK ("media_assets"."transcode_status" in ('none', 'pending', 'running', 'ready', 'failed'));--> statement-breakpoint
ALTER TABLE "poi_media" ADD CONSTRAINT "poi_media_dwell_check" CHECK ("poi_media"."dwell_ms" is null or "poi_media"."dwell_ms" between 1000 and 120000);--> statement-breakpoint
ALTER TABLE "poi_media" ADD CONSTRAINT "poi_media_video_end_check" CHECK ("poi_media"."video_end" in ('next', 'loop'));--> statement-breakpoint
-- ===== 以下为手写部分：触发器、行级安全（RLS）、授权。drizzle-kit 不生成，修改 schema 后需人工同步 =====
-- 迁移编号：0016 由同期的 feat/poi-content 占用（docs/协作约定.md 在途表），本分支（feat/poi-media）固定为 0017，journal 的 idx 也取 17。
-- 点位图片与视频：播放顺序沿用 poi_media.sort（从此封面、图集、视频共用一个序列），每项加说明、停留秒数、视频播完动作、静音；
-- 每个点位一行 poi_playback（自动轮播 / 手动翻页、图片默认停留、讲解与视频声音的关系）；视频转码状态记在 media_assets。
-- 已有的 poi_media 行：按旧的 角色 → sort 顺序重新编号，保证升级后播放顺序与旧终端看到的一样（封面在前、图集、视频最后）。
UPDATE "poi_media" pm SET "sort" = r.n FROM (
  SELECT "id", row_number() OVER (
    PARTITION BY "poi_id"
    ORDER BY CASE "role" WHEN 'cover' THEN 0 WHEN 'gallery' THEN 1 ELSE 2 END, "sort", "created_at", "id"
  )::int AS n FROM "poi_media"
) r WHERE r."id" = pm."id";
--> statement-breakpoint
CREATE TRIGGER poi_playback_set_updated_at BEFORE UPDATE ON "poi_playback" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
ALTER TABLE "poi_playback" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "poi_playback" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "poi_playback"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "poi_playback" TO zhijing_app;
