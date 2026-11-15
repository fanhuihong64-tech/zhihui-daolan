-- 回退 0035：删掉巡检结果表与平台方租户查询函数。
DROP FUNCTION IF EXISTS app_brain_platform_tenant_id();
--> statement-breakpoint
DROP TABLE IF EXISTS "system_health_checks";
