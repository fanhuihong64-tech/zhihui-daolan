CREATE TABLE "basemap_versions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"import_key" text,
	"space_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"source_asset_id" uuid NOT NULL,
	"archive_asset_id" uuid,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"max_level" integer NOT NULL,
	"zoom_offset" integer NOT NULL,
	"tile_size" integer DEFAULT 512 NOT NULL,
	"tile_count" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"stage" text,
	"progress" double precision DEFAULT 0 NOT NULL,
	"error" text,
	"activate_on_ready" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "basemap_versions_status_check" CHECK ("basemap_versions"."status" in ('queued', 'processing', 'ready', 'failed')),
	CONSTRAINT "basemap_versions_progress_check" CHECK ("basemap_versions"."progress" >= 0 and "basemap_versions"."progress" <= 1),
	CONSTRAINT "basemap_versions_size_check" CHECK ("basemap_versions"."width" > 0 and "basemap_versions"."height" > 0)
);
--> statement-breakpoint
ALTER TABLE "poi_types" ADD COLUMN "icon_key" text;--> statement-breakpoint
ALTER TABLE "pois" ADD COLUMN "code" text;--> statement-breakpoint
ALTER TABLE "pois" ADD COLUMN "aliases" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "pois" ADD COLUMN "icon_key" text;--> statement-breakpoint
ALTER TABLE "pois" ADD COLUMN "display_level" text DEFAULT 'far' NOT NULL;--> statement-breakpoint
ALTER TABLE "pois" ADD COLUMN "status" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "spaces" ADD COLUMN "basemap_version_id" uuid;--> statement-breakpoint
ALTER TABLE "spaces" ADD COLUMN "georef" jsonb;--> statement-breakpoint
ALTER TABLE "basemap_versions" ADD CONSTRAINT "basemap_versions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "basemap_versions" ADD CONSTRAINT "basemap_versions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "basemap_versions" ADD CONSTRAINT "basemap_versions_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "basemap_versions" ADD CONSTRAINT "basemap_versions_source_asset_id_assets_id_fk" FOREIGN KEY ("source_asset_id") REFERENCES "public"."assets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "basemap_versions" ADD CONSTRAINT "basemap_versions_archive_asset_id_assets_id_fk" FOREIGN KEY ("archive_asset_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "basemap_versions_space_seq_key" ON "basemap_versions" USING btree ("space_id","seq");--> statement-breakpoint
CREATE INDEX "basemap_versions_space_idx" ON "basemap_versions" USING btree ("tenant_id","space_id","seq");--> statement-breakpoint
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_basemap_version_id_basemap_versions_id_fk" FOREIGN KEY ("basemap_version_id") REFERENCES "public"."basemap_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pois_space_code_key" ON "pois" USING btree ("space_id","code") WHERE "pois"."code" is not null and "pois"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "pois" ADD CONSTRAINT "pois_display_level_check" CHECK ("pois"."display_level" in ('far', 'mid', 'near'));--> statement-breakpoint
ALTER TABLE "pois" ADD CONSTRAINT "pois_status_check" CHECK ("pois"."status" in ('active', 'hidden'));--> statement-breakpoint
ALTER TABLE "pois" ADD CONSTRAINT "pois_icon_key_check" CHECK ("pois"."icon_key" is null or "pois"."icon_key" ~ '^ic_poi_[a-z_]+$');--> statement-breakpoint


-- ===== 以下为手写部分：触发器、行级安全（RLS）、授权。drizzle-kit 不生成，修改 schema 后需人工同步 =====

CREATE TRIGGER basemap_versions_set_updated_at BEFORE UPDATE ON "basemap_versions" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
ALTER TABLE "basemap_versions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "basemap_versions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "basemap_versions"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "basemap_versions" TO zhijing_app;
