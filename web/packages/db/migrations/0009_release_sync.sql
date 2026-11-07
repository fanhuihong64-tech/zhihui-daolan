CREATE TABLE "device_groups" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"device_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	CONSTRAINT "device_groups_name_check" CHECK (char_length("device_groups"."name") between 1 and 60)
);
--> statement-breakpoint
CREATE TABLE "release_artifacts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"release_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"base_release_id" uuid,
	"storage_key" text NOT NULL,
	"size" bigint NOT NULL,
	"sha256" text NOT NULL,
	CONSTRAINT "release_artifacts_kind_check" CHECK ("release_artifacts"."kind" in ('full', 'delta')),
	CONSTRAINT "release_artifacts_base_check" CHECK (("release_artifacts"."kind" = 'full') = ("release_artifacts"."base_release_id" is null))
);
--> statement-breakpoint
CREATE TABLE "releases" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"status" text DEFAULT 'building' NOT NULL,
	"stage" text,
	"content_hash" text,
	"key_id" text,
	"signature" text,
	"manifest" jsonb,
	"notes" text DEFAULT '' NOT NULL,
	"error" text,
	"stats" jsonb,
	"changes" jsonb,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" uuid,
	"built_at" timestamp with time zone,
	CONSTRAINT "releases_status_check" CHECK ("releases"."status" in ('building', 'ready', 'failed')),
	CONSTRAINT "releases_ready_check" CHECK ("releases"."status" <> 'ready' or ("releases"."content_hash" is not null and "releases"."signature" is not null and "releases"."manifest" is not null)),
	CONSTRAINT "releases_notes_check" CHECK (char_length("releases"."notes") <= 500)
);
--> statement-breakpoint
CREATE TABLE "rollout_targets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"rollout_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"batch" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"progress" integer DEFAULT 0 NOT NULL,
	"bytes" bigint DEFAULT 0 NOT NULL,
	"total" bigint DEFAULT 0 NOT NULL,
	"via" text,
	"command_id" uuid,
	"error_code" text,
	"error_message" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "rollout_targets_status_check" CHECK ("rollout_targets"."status" in ('pending', 'queued', 'downloading', 'verifying', 'waiting_idle', 'switching', 'active', 'failed', 'cancelled', 'superseded')),
	CONSTRAINT "rollout_targets_progress_check" CHECK ("rollout_targets"."progress" between 0 and 100),
	CONSTRAINT "rollout_targets_via_check" CHECK ("rollout_targets"."via" is null or "rollout_targets"."via" in ('delta', 'full', 'none'))
);
--> statement-breakpoint
CREATE TABLE "rollouts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"release_id" uuid NOT NULL,
	"kind" text DEFAULT 'deploy' NOT NULL,
	"target_kind" text NOT NULL,
	"target_group_id" uuid,
	"target_device_id" uuid,
	"target_label" text NOT NULL,
	"strategy" text DEFAULT 'immediate' NOT NULL,
	"scheduled_at" timestamp with time zone,
	"batch_percent" integer,
	"failure_threshold" integer DEFAULT 20 NOT NULL,
	"switch_when" text DEFAULT 'immediate' NOT NULL,
	"max_bytes_per_second" integer,
	"status" text DEFAULT 'running' NOT NULL,
	"paused_reason" text,
	"current_batch" integer DEFAULT 0 NOT NULL,
	"batches" integer DEFAULT 1 NOT NULL,
	"created_by" uuid,
	"completed_at" timestamp with time zone,
	CONSTRAINT "rollouts_kind_check" CHECK ("rollouts"."kind" in ('deploy', 'rollback')),
	CONSTRAINT "rollouts_target_check" CHECK ("rollouts"."target_kind" in ('all', 'group', 'device')),
	CONSTRAINT "rollouts_strategy_check" CHECK ("rollouts"."strategy" in ('immediate', 'scheduled', 'staged')),
	CONSTRAINT "rollouts_status_check" CHECK ("rollouts"."status" in ('scheduled', 'running', 'paused', 'completed', 'cancelled')),
	CONSTRAINT "rollouts_switch_check" CHECK ("rollouts"."switch_when" in ('immediate', 'idle')),
	CONSTRAINT "rollouts_batch_check" CHECK ("rollouts"."batch_percent" is null or "rollouts"."batch_percent" between 1 and 100),
	CONSTRAINT "rollouts_threshold_check" CHECK ("rollouts"."failure_threshold" between 0 and 100)
);
--> statement-breakpoint
ALTER TABLE "device_groups" ADD CONSTRAINT "device_groups_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_groups" ADD CONSTRAINT "device_groups_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "release_artifacts" ADD CONSTRAINT "release_artifacts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "release_artifacts" ADD CONSTRAINT "release_artifacts_release_id_releases_id_fk" FOREIGN KEY ("release_id") REFERENCES "public"."releases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "release_artifacts" ADD CONSTRAINT "release_artifacts_base_release_id_releases_id_fk" FOREIGN KEY ("base_release_id") REFERENCES "public"."releases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "releases" ADD CONSTRAINT "releases_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "releases" ADD CONSTRAINT "releases_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "releases" ADD CONSTRAINT "releases_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rollout_targets" ADD CONSTRAINT "rollout_targets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rollout_targets" ADD CONSTRAINT "rollout_targets_rollout_id_rollouts_id_fk" FOREIGN KEY ("rollout_id") REFERENCES "public"."rollouts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rollout_targets" ADD CONSTRAINT "rollout_targets_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rollouts" ADD CONSTRAINT "rollouts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rollouts" ADD CONSTRAINT "rollouts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rollouts" ADD CONSTRAINT "rollouts_release_id_releases_id_fk" FOREIGN KEY ("release_id") REFERENCES "public"."releases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rollouts" ADD CONSTRAINT "rollouts_target_group_id_device_groups_id_fk" FOREIGN KEY ("target_group_id") REFERENCES "public"."device_groups"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rollouts" ADD CONSTRAINT "rollouts_target_device_id_devices_id_fk" FOREIGN KEY ("target_device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rollouts" ADD CONSTRAINT "rollouts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "device_groups_name_key" ON "device_groups" USING btree ("project_id","name") WHERE "device_groups"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "device_groups_tenant_idx" ON "device_groups" USING btree ("tenant_id","project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "release_artifacts_full_key" ON "release_artifacts" USING btree ("release_id") WHERE "release_artifacts"."kind" = 'full';--> statement-breakpoint
CREATE UNIQUE INDEX "release_artifacts_delta_key" ON "release_artifacts" USING btree ("release_id","base_release_id") WHERE "release_artifacts"."kind" = 'delta';--> statement-breakpoint
CREATE INDEX "release_artifacts_tenant_idx" ON "release_artifacts" USING btree ("tenant_id","release_id");--> statement-breakpoint
CREATE UNIQUE INDEX "releases_project_seq_key" ON "releases" USING btree ("project_id","seq");--> statement-breakpoint
CREATE INDEX "releases_tenant_idx" ON "releases" USING btree ("tenant_id","project_id","seq" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "rollout_targets_device_key" ON "rollout_targets" USING btree ("rollout_id","device_id");--> statement-breakpoint
CREATE INDEX "rollout_targets_command_idx" ON "rollout_targets" USING btree ("command_id");--> statement-breakpoint
CREATE INDEX "rollout_targets_device_idx" ON "rollout_targets" USING btree ("tenant_id","device_id");--> statement-breakpoint
CREATE INDEX "rollouts_tenant_idx" ON "rollouts" USING btree ("tenant_id","project_id","id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "rollouts_open_idx" ON "rollouts" USING btree ("status","scheduled_at") WHERE "rollouts"."status" in ('scheduled', 'running');
-- ===== 以下为手写部分：触发器、行级安全（RLS）、授权。drizzle-kit 不生成，修改 schema 后需人工同步 =====
-- 迁移编号说明：0008 留给同期的媒体与多语言迁移（feat/m2-content），本迁移固定为 0009。

CREATE TRIGGER device_groups_set_updated_at BEFORE UPDATE ON "device_groups" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER rollouts_set_updated_at BEFORE UPDATE ON "rollouts" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
ALTER TABLE "device_groups" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "device_groups" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "device_groups"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "releases" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "releases" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "releases"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "release_artifacts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "release_artifacts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "release_artifacts"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "rollouts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "rollouts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "rollouts"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "rollout_targets" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "rollout_targets" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "rollout_targets"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
-- 版本快照不可变：应用账号不能删除版本与产物（回滚靠新下发，不靠改历史）
GRANT SELECT, INSERT, UPDATE ON "releases", "release_artifacts" TO zhijing_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "device_groups", "rollouts", "rollout_targets" TO zhijing_app;
