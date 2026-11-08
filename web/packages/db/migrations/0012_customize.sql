CREATE TABLE "terminal_customization_versions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"customization_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"template_id" text,
	"patch" jsonb NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"release_id" uuid,
	"created_by" uuid,
	CONSTRAINT "terminal_customization_versions_notes_check" CHECK (char_length("terminal_customization_versions"."notes") <= 200),
	CONSTRAINT "terminal_customization_versions_version_check" CHECK ("terminal_customization_versions"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "terminal_customizations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"scope_kind" text NOT NULL,
	"scope_group_id" uuid,
	"scope_device_id" uuid,
	"template_id" text,
	"draft" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"published_template_id" text,
	"published" jsonb,
	"published_version" integer DEFAULT 0 NOT NULL,
	"published_at" timestamp with time zone,
	"published_by" uuid,
	"last_release_id" uuid,
	"updated_by" uuid,
	CONSTRAINT "terminal_customizations_scope_check" CHECK (("terminal_customizations"."scope_kind" = 'project' and "terminal_customizations"."scope_group_id" is null and "terminal_customizations"."scope_device_id" is null)
        or ("terminal_customizations"."scope_kind" = 'group' and "terminal_customizations"."scope_group_id" is not null and "terminal_customizations"."scope_device_id" is null)
        or ("terminal_customizations"."scope_kind" = 'device' and "terminal_customizations"."scope_device_id" is not null and "terminal_customizations"."scope_group_id" is null)),
	CONSTRAINT "terminal_customizations_template_check" CHECK (("terminal_customizations"."template_id" is null or ("terminal_customizations"."scope_kind" = 'project' and "terminal_customizations"."template_id" in ('map-dark', 'day-light', 'large-access', 'list-park')))
        and ("terminal_customizations"."published_template_id" is null or ("terminal_customizations"."scope_kind" = 'project' and "terminal_customizations"."published_template_id" in ('map-dark', 'day-light', 'large-access', 'list-park')))),
	CONSTRAINT "terminal_customizations_published_check" CHECK (("terminal_customizations"."published_version" = 0) = ("terminal_customizations"."published" is null)),
	CONSTRAINT "terminal_customizations_json_check" CHECK (jsonb_typeof("terminal_customizations"."draft") = 'object' and ("terminal_customizations"."published" is null or jsonb_typeof("terminal_customizations"."published") = 'object'))
);
--> statement-breakpoint
ALTER TABLE "releases" ADD COLUMN "auto_rollout" jsonb;--> statement-breakpoint
ALTER TABLE "terminal_customization_versions" ADD CONSTRAINT "terminal_customization_versions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terminal_customization_versions" ADD CONSTRAINT "terminal_customization_versions_customization_id_terminal_customizations_id_fk" FOREIGN KEY ("customization_id") REFERENCES "public"."terminal_customizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terminal_customization_versions" ADD CONSTRAINT "terminal_customization_versions_release_id_releases_id_fk" FOREIGN KEY ("release_id") REFERENCES "public"."releases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terminal_customization_versions" ADD CONSTRAINT "terminal_customization_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terminal_customizations" ADD CONSTRAINT "terminal_customizations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terminal_customizations" ADD CONSTRAINT "terminal_customizations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terminal_customizations" ADD CONSTRAINT "terminal_customizations_scope_group_id_device_groups_id_fk" FOREIGN KEY ("scope_group_id") REFERENCES "public"."device_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terminal_customizations" ADD CONSTRAINT "terminal_customizations_scope_device_id_devices_id_fk" FOREIGN KEY ("scope_device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terminal_customizations" ADD CONSTRAINT "terminal_customizations_published_by_users_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terminal_customizations" ADD CONSTRAINT "terminal_customizations_last_release_id_releases_id_fk" FOREIGN KEY ("last_release_id") REFERENCES "public"."releases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terminal_customizations" ADD CONSTRAINT "terminal_customizations_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "terminal_customization_versions_key" ON "terminal_customization_versions" USING btree ("customization_id","version");--> statement-breakpoint
CREATE INDEX "terminal_customization_versions_tenant_idx" ON "terminal_customization_versions" USING btree ("tenant_id","customization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "terminal_customizations_project_key" ON "terminal_customizations" USING btree ("project_id") WHERE "terminal_customizations"."scope_kind" = 'project';--> statement-breakpoint
CREATE UNIQUE INDEX "terminal_customizations_group_key" ON "terminal_customizations" USING btree ("scope_group_id") WHERE "terminal_customizations"."scope_kind" = 'group';--> statement-breakpoint
CREATE UNIQUE INDEX "terminal_customizations_device_key" ON "terminal_customizations" USING btree ("scope_device_id") WHERE "terminal_customizations"."scope_kind" = 'device';--> statement-breakpoint
CREATE INDEX "terminal_customizations_tenant_idx" ON "terminal_customizations" USING btree ("tenant_id","project_id");--> statement-breakpoint
-- ===== 以下为手写部分：触发器、行级安全（RLS）、授权。drizzle-kit 不生成，修改 schema 后需人工同步 =====
-- 迁移编号固定为 0012（M3 终端个性化定制；0011 留给同期的 M3 导航与扫码带走）。

CREATE TRIGGER terminal_customizations_set_updated_at BEFORE UPDATE ON "terminal_customizations" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
ALTER TABLE "terminal_customizations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "terminal_customizations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "terminal_customizations"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "terminal_customization_versions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "terminal_customization_versions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "terminal_customization_versions"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
-- 方案可增删改；发布历史只追加，应用账号只能补填它对应的内容包版本
GRANT SELECT, INSERT, UPDATE, DELETE ON "terminal_customizations" TO zhijing_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON "terminal_customization_versions" TO zhijing_app;
--> statement-breakpoint
GRANT UPDATE ("release_id") ON "terminal_customization_versions" TO zhijing_app;
