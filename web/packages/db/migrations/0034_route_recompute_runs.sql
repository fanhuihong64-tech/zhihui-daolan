-- 0034（B3-3）：设备位 / 点位挪动后，路网自动重算的运行记录。
-- 一个空间一个（去抖后的）任务，跑完写一行摘要：这次重挂了几个入口、剩多少问题、
-- 多少台设备算出了路线。后台按它显示「路网已自动重新挂接（3 处），发布后大屏才更新」，
-- 失败时显示错误并让用户重试。每个空间只保留最近 100 条，由写入方顺带清理。
CREATE TABLE "route_recompute_runs" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7(),
  "tenant_id" uuid NOT NULL REFERENCES "tenants" ("id") ON DELETE RESTRICT,
  "project_id" uuid NOT NULL REFERENCES "projects" ("id") ON DELETE CASCADE,
  "space_id" uuid NOT NULL REFERENCES "spaces" ("id") ON DELETE CASCADE,
  "network_version" integer NOT NULL DEFAULT 0,
  -- slot_moved / poi_moved / route_saved / manual / retry
  "trigger" text NOT NULL,
  -- queued / running / ok / deferred / failed
  "status" text NOT NULL DEFAULT 'running',
  "changed_nodes" integer NOT NULL DEFAULT 0,
  "changed_edges" integer NOT NULL DEFAULT 0,
  "reattached" integer NOT NULL DEFAULT 0,
  "issues" integer NOT NULL DEFAULT 0,
  "reachable" integer NOT NULL DEFAULT 0,
  "total" integer NOT NULL DEFAULT 0,
  "duration_ms" integer,
  "error" text,
  "details" jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "route_recompute_runs_space_idx" ON "route_recompute_runs" ("space_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX "route_recompute_runs_tenant_idx" ON "route_recompute_runs" ("tenant_id", "created_at" DESC);
--> statement-breakpoint
ALTER TABLE "route_recompute_runs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "route_recompute_runs" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "route_recompute_runs"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "route_recompute_runs" TO zhijing_app;
