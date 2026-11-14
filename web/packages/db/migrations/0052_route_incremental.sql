-- 0052（二期 2C）：路网增量重算 —— 运行记录补「增量 / 全量、受影响数量、退回原因」，
-- 并新增结果缓存表：每台设备位一行，存上次算好的「到全部点位」路线（JSON）。
-- 下一次只重算受影响的配对，其余原样复用；缓存指纹对不上或受影响范围过大时退回全量。
-- 全部是可空列 / 新表 / 带默认值的新列，旧数据不迁也能跑。
ALTER TABLE "route_recompute_runs" ADD COLUMN "mode" text NOT NULL DEFAULT 'full';
--> statement-breakpoint
ALTER TABLE "route_recompute_runs" ADD COLUMN "affected_pairs" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "route_recompute_runs" ADD COLUMN "total_pairs" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "route_recompute_runs" ADD COLUMN "fallback_reason" text;
--> statement-breakpoint
ALTER TABLE "route_recompute_runs" ADD CONSTRAINT "route_recompute_runs_mode_check"
  CHECK ("mode" in ('incremental', 'full'));
--> statement-breakpoint
CREATE TABLE "route_recompute_results" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7(),
  "tenant_id" uuid NOT NULL REFERENCES "tenants" ("id") ON DELETE RESTRICT,
  "project_id" uuid NOT NULL REFERENCES "projects" ("id") ON DELETE CASCADE,
  "space_id" uuid NOT NULL REFERENCES "spaces" ("id") ON DELETE CASCADE,
  "slot_id" uuid NOT NULL REFERENCES "device_slots" ("id") ON DELETE CASCADE,
  "network_version" integer NOT NULL DEFAULT 0,
  -- 算这一行时的整图指纹（节点 / 边 / 设置规范化后 SHA-256）
  "graph_hash" text NOT NULL,
  "unit" text NOT NULL DEFAULT 'px',
  "origin_on_network" boolean NOT NULL DEFAULT false,
  "origin_node_id" text,
  "origin_x" double precision,
  "origin_y" double precision,
  -- PrecomputedRoute[]（服务端内部缓存，不经契约输出）
  "routes" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "route_recompute_results_unit_check" CHECK ("unit" in ('m', 'px'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "route_recompute_results_slot_key" ON "route_recompute_results" ("space_id", "slot_id");
--> statement-breakpoint
CREATE INDEX "route_recompute_results_tenant_idx" ON "route_recompute_results" ("tenant_id", "updated_at" DESC);
--> statement-breakpoint
ALTER TABLE "route_recompute_results" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "route_recompute_results" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "route_recompute_results"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "route_recompute_results" TO zhijing_app;
