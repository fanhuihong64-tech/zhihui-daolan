CREATE TABLE "notices" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"title" jsonb NOT NULL,
	"body" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"level" text DEFAULT 'normal' NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"scope_kind" text DEFAULT 'all' NOT NULL,
	"scope_group_id" uuid,
	"scope_slot_id" uuid,
	"created_by" uuid,
	CONSTRAINT "notices_level_check" CHECK ("notices"."level" in ('normal', 'important')),
	CONSTRAINT "notices_scope_kind_check" CHECK ("notices"."scope_kind" in ('all', 'group', 'slot')),
	CONSTRAINT "notices_scope_check" CHECK (("notices"."scope_kind" = 'all' and "notices"."scope_group_id" is null and "notices"."scope_slot_id" is null)
        or ("notices"."scope_kind" = 'group' and "notices"."scope_group_id" is not null and "notices"."scope_slot_id" is null)
        or ("notices"."scope_kind" = 'slot' and "notices"."scope_slot_id" is not null and "notices"."scope_group_id" is null)),
	CONSTRAINT "notices_window_check" CHECK ("notices"."ends_at" is null or "notices"."ends_at" > "notices"."starts_at"),
	CONSTRAINT "notices_json_check" CHECK (jsonb_typeof("notices"."title") = 'object' and jsonb_typeof("notices"."body") = 'object')
);
--> statement-breakpoint
CREATE TABLE "scheduled_publishes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"scheduled_at" timestamp with time zone NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"auto_rollout" jsonb,
	"status" text DEFAULT 'pending' NOT NULL,
	"release_id" uuid,
	"error" text,
	"created_by" uuid,
	"executed_at" timestamp with time zone,
	CONSTRAINT "scheduled_publishes_status_check" CHECK ("scheduled_publishes"."status" in ('pending', 'executing', 'executed', 'cancelled', 'failed')),
	CONSTRAINT "scheduled_publishes_notes_check" CHECK (char_length("scheduled_publishes"."notes") <= 500)
);
--> statement-breakpoint
ALTER TABLE "notices" ADD CONSTRAINT "notices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notices" ADD CONSTRAINT "notices_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notices" ADD CONSTRAINT "notices_scope_group_id_device_groups_id_fk" FOREIGN KEY ("scope_group_id") REFERENCES "public"."device_groups"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notices" ADD CONSTRAINT "notices_scope_slot_id_device_slots_id_fk" FOREIGN KEY ("scope_slot_id") REFERENCES "public"."device_slots"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notices" ADD CONSTRAINT "notices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_publishes" ADD CONSTRAINT "scheduled_publishes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_publishes" ADD CONSTRAINT "scheduled_publishes_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_publishes" ADD CONSTRAINT "scheduled_publishes_release_id_releases_id_fk" FOREIGN KEY ("release_id") REFERENCES "public"."releases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_publishes" ADD CONSTRAINT "scheduled_publishes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notices_tenant_idx" ON "notices" USING btree ("tenant_id","project_id","starts_at");--> statement-breakpoint
CREATE INDEX "scheduled_publishes_tenant_idx" ON "scheduled_publishes" USING btree ("tenant_id","project_id","scheduled_at");--> statement-breakpoint
CREATE INDEX "scheduled_publishes_due_idx" ON "scheduled_publishes" USING btree ("status","scheduled_at") WHERE "scheduled_publishes"."status" = 'pending';--> statement-breakpoint
-- ===== 以下为手写部分：触发器、行级安全（RLS）、授权。drizzle-kit 不生成，修改 schema 后需人工同步 =====
-- 迁移编号固定为 0021（定时发布与公告；在途表已占号，0020 留给同期的现场求助分支）。

CREATE TRIGGER notices_set_updated_at BEFORE UPDATE ON "notices" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER scheduled_publishes_set_updated_at BEFORE UPDATE ON "scheduled_publishes" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
ALTER TABLE "notices" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "notices" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "notices"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "scheduled_publishes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "scheduled_publishes" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "scheduled_publishes"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "notices" TO zhijing_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "scheduled_publishes" TO zhijing_app;
