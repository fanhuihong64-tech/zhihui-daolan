-- 0035（B3-4）：知径智慧导览大脑一期的巡检结果。
-- 每次巡检每个检查项写一行（status = ok / warn / error），后台按它画最近 24 小时状态条。
-- 只存平台级结果：租户自己的下发卡住、路网重算失败由租户会话按 RLS 现算，不在这张表里。
-- 每项只保留最近 288 条（5 分钟一次 = 1 天），由巡检任务顺带清理。
CREATE TABLE "system_health_checks" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "check_key" text NOT NULL,
  "status" text NOT NULL,
  "message" text NOT NULL,
  "details" jsonb,
  "checked_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "system_health_checks_status_check" CHECK ("status" in ('ok', 'warn', 'error'))
);
--> statement-breakpoint
CREATE INDEX "system_health_checks_key_idx" ON "system_health_checks" ("check_key", "checked_at" DESC);
--> statement-breakpoint
ALTER TABLE "system_health_checks" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "system_health_checks" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- 读：只有平台方（租户管理员看不到平台级巡检）
CREATE POLICY health_read ON "system_health_checks" FOR SELECT
  USING (app_current_tenant_is_platform());
--> statement-breakpoint
-- 写：巡检 worker 没有设置租户（app.tenant_id 为空），平台方手动「立即巡检」也走平台会话
CREATE POLICY health_insert ON "system_health_checks" FOR INSERT
  WITH CHECK (app_current_tenant_id() IS NULL OR app_current_tenant_is_platform());
--> statement-breakpoint
CREATE POLICY health_update ON "system_health_checks" FOR UPDATE
  USING (app_current_tenant_id() IS NULL OR app_current_tenant_is_platform())
  WITH CHECK (app_current_tenant_id() IS NULL OR app_current_tenant_is_platform());
--> statement-breakpoint
CREATE POLICY health_delete ON "system_health_checks" FOR DELETE
  USING (app_current_tenant_id() IS NULL OR app_current_tenant_is_platform());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "system_health_checks" TO zhijing_app;
--> statement-breakpoint
-- 巡检告警要发给平台管理员：worker 没有租户上下文，需要一个受限的「平台方租户是谁」查询。
CREATE FUNCTION app_brain_platform_tenant_id() RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT id FROM tenants
   WHERE kind = 'platform' AND status = 'active' AND deleted_at IS NULL
   ORDER BY created_at LIMIT 1
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_brain_platform_tenant_id() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_brain_platform_tenant_id() TO zhijing_app;
