CREATE TABLE "insight_daily_hour" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"day" date NOT NULL,
	"hour" integer NOT NULL,
	"sessions" integer DEFAULT 0 NOT NULL,
	"poi_opens" integer DEFAULT 0 NOT NULL,
	"routes" integer DEFAULT 0 NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "insight_daily_poi" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"poi_id" text NOT NULL,
	"day" date NOT NULL,
	"opens" integer DEFAULT 0 NOT NULL,
	"narration_plays" integer DEFAULT 0 NOT NULL,
	"narration_completed" integer DEFAULT 0 NOT NULL,
	"routes" integer DEFAULT 0 NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "insight_daily_project" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"day" date NOT NULL,
	"sessions" integer DEFAULT 0 NOT NULL,
	"ended_sessions" integer DEFAULT 0 NOT NULL,
	"session_duration_ms" bigint DEFAULT 0 NOT NULL,
	"poi_opens" integer DEFAULT 0 NOT NULL,
	"narration_plays" integer DEFAULT 0 NOT NULL,
	"narration_completed" integer DEFAULT 0 NOT NULL,
	"routes" integer DEFAULT 0 NOT NULL,
	"qr_handoffs" integer DEFAULT 0 NOT NULL,
	"assist_requests" integer DEFAULT 0 NOT NULL,
	"notice_opens" integer DEFAULT 0 NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"languages" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "insight_daily_slot" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"slot_id" uuid NOT NULL,
	"day" date NOT NULL,
	"sessions" integer DEFAULT 0 NOT NULL,
	"ended_sessions" integer DEFAULT 0 NOT NULL,
	"session_duration_ms" bigint DEFAULT 0 NOT NULL,
	"poi_opens" integer DEFAULT 0 NOT NULL,
	"narration_plays" integer DEFAULT 0 NOT NULL,
	"narration_completed" integer DEFAULT 0 NOT NULL,
	"routes" integer DEFAULT 0 NOT NULL,
	"qr_handoffs" integer DEFAULT 0 NOT NULL,
	"assist_requests" integer DEFAULT 0 NOT NULL,
	"notice_opens" integer DEFAULT 0 NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "insight_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"slot_id" uuid,
	"session_id" uuid NOT NULL,
	"type" text NOT NULL,
	"lang" text NOT NULL,
	"release_seq" integer,
	"object_id" text,
	"duration_ms" bigint,
	"completed" boolean,
	"to_lang" text,
	"occurred_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"eff_at" timestamp with time zone NOT NULL,
	"day" date NOT NULL
);
--> statement-breakpoint
CREATE TABLE "insight_recompute_days" (
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"day" date NOT NULL,
	"marked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "insight_recompute_days_project_id_day_pk" PRIMARY KEY("project_id","day")
);
--> statement-breakpoint
ALTER TABLE "insight_daily_hour" ADD CONSTRAINT "insight_daily_hour_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insight_daily_hour" ADD CONSTRAINT "insight_daily_hour_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insight_daily_poi" ADD CONSTRAINT "insight_daily_poi_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insight_daily_poi" ADD CONSTRAINT "insight_daily_poi_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insight_daily_project" ADD CONSTRAINT "insight_daily_project_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insight_daily_project" ADD CONSTRAINT "insight_daily_project_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insight_daily_slot" ADD CONSTRAINT "insight_daily_slot_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insight_daily_slot" ADD CONSTRAINT "insight_daily_slot_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insight_daily_slot" ADD CONSTRAINT "insight_daily_slot_slot_id_device_slots_id_fk" FOREIGN KEY ("slot_id") REFERENCES "public"."device_slots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insight_events" ADD CONSTRAINT "insight_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insight_events" ADD CONSTRAINT "insight_events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insight_events" ADD CONSTRAINT "insight_events_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insight_events" ADD CONSTRAINT "insight_events_slot_id_device_slots_id_fk" FOREIGN KEY ("slot_id") REFERENCES "public"."device_slots"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insight_recompute_days" ADD CONSTRAINT "insight_recompute_days_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insight_recompute_days" ADD CONSTRAINT "insight_recompute_days_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "insight_daily_hour_key" ON "insight_daily_hour" USING btree ("project_id","day","hour");--> statement-breakpoint
CREATE UNIQUE INDEX "insight_daily_poi_key" ON "insight_daily_poi" USING btree ("project_id","poi_id","day");--> statement-breakpoint
CREATE UNIQUE INDEX "insight_daily_project_key" ON "insight_daily_project" USING btree ("project_id","day");--> statement-breakpoint
CREATE UNIQUE INDEX "insight_daily_slot_key" ON "insight_daily_slot" USING btree ("project_id","slot_id","day");--> statement-breakpoint
CREATE INDEX "insight_events_project_time_idx" ON "insight_events" USING btree ("project_id","occurred_at");--> statement-breakpoint
CREATE INDEX "insight_events_received_idx" ON "insight_events" USING btree ("received_at");--> statement-breakpoint
CREATE INDEX "insight_events_project_day_idx" ON "insight_events" USING btree ("project_id","day");-- ===== 以下为手写部分：行级安全（RLS）、授权。drizzle-kit 不生成，修改 schema 后需人工同步 =====
-- 迁移编号固定为 0023（数据统计；在途表已占号，0022 留给同期的现场求助分支）。
-- insight 表没有 updated_at（原始表只追加、汇总表整日覆盖重算），不挂 set_updated_at 触发器。
--> statement-breakpoint
ALTER TABLE "insight_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "insight_events" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "insight_events"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "insight_recompute_days" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "insight_recompute_days" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "insight_recompute_days"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "insight_daily_project" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "insight_daily_project" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "insight_daily_project"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "insight_daily_slot" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "insight_daily_slot" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "insight_daily_slot"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "insight_daily_hour" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "insight_daily_hour" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "insight_daily_hour"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "insight_daily_poi" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "insight_daily_poi" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "insight_daily_poi"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "insight_events" TO zhijing_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "insight_recompute_days" TO zhijing_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "insight_daily_project" TO zhijing_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "insight_daily_slot" TO zhijing_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "insight_daily_hour" TO zhijing_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "insight_daily_poi" TO zhijing_app;
