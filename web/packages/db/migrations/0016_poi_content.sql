-- 0016 点位内容：项目自定义点位图标（批量导入 SVG / PNG，按图标位覆盖内置墨白线性图标）。
--   项目语种沿用 0008 的 project_languages；搜索别名的自动项（名称、编号、拼音）由服务端计算，不入库。
CREATE TABLE "project_poi_icons" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"icon_key" text NOT NULL,
	"asset_id" uuid NOT NULL,
	"format" text NOT NULL,
	"file_name" text NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "project_poi_icons_icon_key_check" CHECK ("project_poi_icons"."icon_key" ~ '^ic_poi_[a-z_]+$'),
	CONSTRAINT "project_poi_icons_format_check" CHECK ("project_poi_icons"."format" in ('svg', 'png'))
);
--> statement-breakpoint
ALTER TABLE "project_poi_icons" ADD CONSTRAINT "project_poi_icons_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_poi_icons" ADD CONSTRAINT "project_poi_icons_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_poi_icons" ADD CONSTRAINT "project_poi_icons_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_poi_icons" ADD CONSTRAINT "project_poi_icons_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_poi_icons_key" ON "project_poi_icons" USING btree ("tenant_id","project_id","icon_key") WHERE "project_poi_icons"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "project_poi_icons_project_idx" ON "project_poi_icons" USING btree ("tenant_id","project_id") WHERE "project_poi_icons"."deleted_at" is null;
--> statement-breakpoint
CREATE TRIGGER project_poi_icons_set_updated_at BEFORE UPDATE ON "project_poi_icons" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
ALTER TABLE "project_poi_icons" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "project_poi_icons" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "project_poi_icons"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "project_poi_icons" TO zhijing_app;
