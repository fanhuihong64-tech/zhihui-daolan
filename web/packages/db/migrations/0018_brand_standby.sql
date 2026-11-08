CREATE TABLE "project_brands" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"logos" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"brand_color" text,
	"welcome" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "project_brands_color_check" CHECK ("project_brands"."brand_color" is null or "project_brands"."brand_color" ~ '^#[0-9A-F]{6}$'),
	CONSTRAINT "project_brands_json_check" CHECK (jsonb_typeof("project_brands"."logos") = 'object' and jsonb_typeof("project_brands"."welcome") = 'array')
);
--> statement-breakpoint
ALTER TABLE "terminal_customizations" DROP CONSTRAINT "terminal_customizations_scope_check";--> statement-breakpoint
ALTER TABLE "terminal_customizations" ADD COLUMN "scope_device_type_id" uuid;--> statement-breakpoint
ALTER TABLE "terminal_customizations" ADD COLUMN "scope_slot_id" uuid;--> statement-breakpoint
ALTER TABLE "project_brands" ADD CONSTRAINT "project_brands_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_brands" ADD CONSTRAINT "project_brands_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_brands" ADD CONSTRAINT "project_brands_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_brands_project_key" ON "project_brands" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "project_brands_tenant_idx" ON "project_brands" USING btree ("tenant_id","project_id");--> statement-breakpoint
ALTER TABLE "terminal_customizations" ADD CONSTRAINT "terminal_customizations_scope_device_type_id_device_types_id_fk" FOREIGN KEY ("scope_device_type_id") REFERENCES "public"."device_types"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terminal_customizations" ADD CONSTRAINT "terminal_customizations_scope_slot_id_device_slots_id_fk" FOREIGN KEY ("scope_slot_id") REFERENCES "public"."device_slots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "terminal_customizations_type_key" ON "terminal_customizations" USING btree ("project_id","scope_device_type_id") WHERE "terminal_customizations"."scope_kind" = 'device_type';--> statement-breakpoint
CREATE UNIQUE INDEX "terminal_customizations_slot_key" ON "terminal_customizations" USING btree ("scope_slot_id") WHERE "terminal_customizations"."scope_kind" = 'slot';--> statement-breakpoint
ALTER TABLE "terminal_customizations" ADD CONSTRAINT "terminal_customizations_scope_check" CHECK (("terminal_customizations"."scope_kind" = 'project' and num_nonnulls("terminal_customizations"."scope_group_id", "terminal_customizations"."scope_device_id", "terminal_customizations"."scope_device_type_id", "terminal_customizations"."scope_slot_id") = 0)
        or ("terminal_customizations"."scope_kind" = 'device_type' and "terminal_customizations"."scope_device_type_id" is not null and num_nonnulls("terminal_customizations"."scope_group_id", "terminal_customizations"."scope_device_id", "terminal_customizations"."scope_slot_id") = 0)
        or ("terminal_customizations"."scope_kind" = 'group' and "terminal_customizations"."scope_group_id" is not null and num_nonnulls("terminal_customizations"."scope_device_id", "terminal_customizations"."scope_device_type_id", "terminal_customizations"."scope_slot_id") = 0)
        or ("terminal_customizations"."scope_kind" = 'slot' and "terminal_customizations"."scope_slot_id" is not null and num_nonnulls("terminal_customizations"."scope_group_id", "terminal_customizations"."scope_device_id", "terminal_customizations"."scope_device_type_id") = 0)
        or ("terminal_customizations"."scope_kind" = 'device' and "terminal_customizations"."scope_device_id" is not null and num_nonnulls("terminal_customizations"."scope_group_id", "terminal_customizations"."scope_device_type_id", "terminal_customizations"."scope_slot_id") = 0));
--> statement-breakpoint
-- ===== 以下为手写部分：触发器、行级安全（RLS）、授权、旧数据迁移。drizzle-kit 不生成，修改 schema 后需人工同步 =====
-- 迁移编号固定为 0018（定制第二版：设备类型 / 设备位层、项目品牌；0016、0017 留给同期分支）。

CREATE TRIGGER project_brands_set_updated_at BEFORE UPDATE ON "project_brands" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
ALTER TABLE "project_brands" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "project_brands" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "project_brands"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "project_brands" TO zhijing_app;
--> statement-breakpoint
-- 旧的「单台」方案（按设备）改挂到设备当前所在的设备位：换机不换配置；设备位已有方案或设备没装到设备位的保持原样
UPDATE "terminal_customizations" c
   SET scope_kind = 'slot', scope_slot_id = d.slot_id, scope_device_id = NULL
  FROM "devices" d
 WHERE c.scope_kind = 'device' AND d.id = c.scope_device_id AND d.slot_id IS NOT NULL
   AND NOT EXISTS (
     SELECT 1 FROM "terminal_customizations" x WHERE x.scope_kind = 'slot' AND x.scope_slot_id = d.slot_id
   );
