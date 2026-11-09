CREATE TABLE "assist_escalations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"level" integer NOT NULL,
	"cause" text NOT NULL,
	"notified_user_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"channels" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "assist_escalations_cause_check" CHECK ("assist_escalations"."cause" in ('initial', 'timeout')),
	CONSTRAINT "assist_escalations_level_check" CHECK ("assist_escalations"."level" >= 0)
);
--> statement-breakpoint
CREATE TABLE "assist_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"device_id" uuid NOT NULL,
	"slot_id" uuid,
	"space_id" uuid,
	"device_name" text NOT NULL,
	"slot_name" text,
	"x" double precision,
	"y" double precision,
	"floor" integer DEFAULT 0 NOT NULL,
	"reason" text NOT NULL,
	"tier" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"local_id" text NOT NULL,
	"merged_local_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"presses" integer DEFAULT 1 NOT NULL,
	"raised_at" timestamp with time zone NOT NULL,
	"last_press_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"queued" boolean DEFAULT false NOT NULL,
	"lang" text,
	"handling" text,
	"handled_by" uuid,
	"accepted_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"escalation_level" integer DEFAULT 0 NOT NULL,
	"escalated_at" timestamp with time zone,
	"note" text,
	"replies" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "assist_requests_reason_check" CHECK ("assist_requests"."reason" in ('unwell', 'directions', 'lost', 'other')),
	CONSTRAINT "assist_requests_tier_check" CHECK ("assist_requests"."tier" in ('video', 'voice', 'text', 'alarm')),
	CONSTRAINT "assist_requests_status_check" CHECK ("assist_requests"."status" in ('pending', 'handling', 'resolved', 'false_alarm')),
	CONSTRAINT "assist_requests_handling_check" CHECK ("assist_requests"."handling" is null or "assist_requests"."handling" in ('video', 'voice', 'text', 'onsite')),
	CONSTRAINT "assist_requests_lifecycle_check" CHECK (("assist_requests"."status" = 'pending' and "assist_requests"."accepted_at" is null and "assist_requests"."closed_at" is null) or ("assist_requests"."status" = 'handling' and "assist_requests"."accepted_at" is not null and "assist_requests"."closed_at" is null) or ("assist_requests"."status" in ('resolved', 'false_alarm') and "assist_requests"."closed_at" is not null)),
	CONSTRAINT "assist_requests_presses_check" CHECK ("assist_requests"."presses" >= 1),
	CONSTRAINT "assist_requests_local_id_check" CHECK ("assist_requests"."local_id" ~ '^[A-Za-z0-9_-]{8,64}$'),
	CONSTRAINT "assist_requests_position_pair_check" CHECK (("assist_requests"."x" is null) = ("assist_requests"."y" is null))
);
--> statement-breakpoint
CREATE TABLE "assist_settings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"rescue_phone" text,
	"primary_user_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"escalation_user_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"channels" text[] DEFAULT '{inapp}'::text[] NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "assist_settings_rescue_phone_check" CHECK ("assist_settings"."rescue_phone" is null or "assist_settings"."rescue_phone" ~ '^[0-9+() -]{3,32}$')
);
--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "capabilities" jsonb;--> statement-breakpoint
ALTER TABLE "assist_escalations" ADD CONSTRAINT "assist_escalations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assist_escalations" ADD CONSTRAINT "assist_escalations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assist_escalations" ADD CONSTRAINT "assist_escalations_request_id_assist_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."assist_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assist_requests" ADD CONSTRAINT "assist_requests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assist_requests" ADD CONSTRAINT "assist_requests_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assist_requests" ADD CONSTRAINT "assist_requests_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assist_requests" ADD CONSTRAINT "assist_requests_slot_id_device_slots_id_fk" FOREIGN KEY ("slot_id") REFERENCES "public"."device_slots"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assist_requests" ADD CONSTRAINT "assist_requests_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assist_requests" ADD CONSTRAINT "assist_requests_handled_by_users_id_fk" FOREIGN KEY ("handled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assist_settings" ADD CONSTRAINT "assist_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assist_settings" ADD CONSTRAINT "assist_settings_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "assist_escalations_level_key" ON "assist_escalations" USING btree ("request_id","level");--> statement-breakpoint
CREATE INDEX "assist_escalations_project_idx" ON "assist_escalations" USING btree ("tenant_id","project_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "assist_requests_device_local_key" ON "assist_requests" USING btree ("tenant_id","device_id","local_id");--> statement-breakpoint
CREATE INDEX "assist_requests_project_idx" ON "assist_requests" USING btree ("tenant_id","project_id","received_at");--> statement-breakpoint
CREATE INDEX "assist_requests_device_idx" ON "assist_requests" USING btree ("tenant_id","device_id","last_press_at");--> statement-breakpoint
CREATE INDEX "assist_requests_open_idx" ON "assist_requests" USING btree ("tenant_id","status","received_at") WHERE "assist_requests"."status" in ('pending', 'handling');--> statement-breakpoint
CREATE UNIQUE INDEX "assist_settings_project_key" ON "assist_settings" USING btree ("project_id");--> statement-breakpoint
-- ===== 以下为手写部分：触发器、行级安全（RLS）、授权。drizzle-kit 不生成，修改 schema 后需人工同步 =====
-- 迁移编号：云后台已跑到 0021（schedule-notices），本分支（feat/assist-call）原占的 0020 合入后会被跳过，顺延为 0022（docs/协作约定.md 在途表），journal 的 idx 取 20（接在 0021 的 idx 19 之后）。
-- 现场求助：求助单、项目求助设置（救援电话、通知接收人）、通知与升级记录；devices 加 capabilities（设备能力）。
-- 三张表都按租户隔离；升级记录只追加（应用账号不给 UPDATE、DELETE）。
CREATE TRIGGER assist_requests_set_updated_at BEFORE UPDATE ON "assist_requests" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER assist_settings_set_updated_at BEFORE UPDATE ON "assist_settings" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
ALTER TABLE "assist_requests" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "assist_requests" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "assist_requests"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "assist_settings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "assist_settings" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "assist_settings"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "assist_escalations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "assist_escalations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "assist_escalations"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "assist_requests" TO zhijing_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "assist_settings" TO zhijing_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON "assist_escalations" TO zhijing_app;
